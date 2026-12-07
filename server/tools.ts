// Department tools: email, purchases and HTTP APIs.
//
// Everything here runs in a SANDBOX. Nothing is actually emailed, bought or fetched:
// emails land in a sandbox outbox, purchases get a sandbox order number, and API calls
// return canned sample data. To connect real providers, replace the bodies of
// sendEmail / buy / callApi below — the approval gates in gate() stay in front of them.
import crypto from "node:crypto";
import type { Department, Harness, Policy, ToolCall, ToolKind } from "../shared/types";
import { fmtUsd, harnessOf } from "../shared/harness";

/** What an agent asks to do (before the guardrails look at it). */
export interface ToolRequest {
  kind: ToolKind;
  title: string;
  input: Record<string, string | number>;
}

const LABEL: Record<ToolKind, string> = { email: "Email", purchase: "Purchases", api: "HTTP APIs" };

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Apply the department's guardrails: is the tool on, within limits, and does the CEO need to approve? */
export function gate(req: ToolRequest, h: Harness, policy?: Policy): ToolCall {
  const call: ToolCall = { id: crypto.randomUUID().slice(0, 8), kind: req.kind, title: req.title.slice(0, 140), input: req.input, status: "needs_approval" };
  if (!h.tools[req.kind]) return { ...call, status: "blocked", reason: `${LABEL[req.kind]} is turned off for this department. Turn it on in the agent harness to allow it.` };
  if (req.kind === "purchase") {
    const amount = Number(req.input.amountUsd ?? 0);
    if (!(amount > 0)) return { ...call, status: "blocked", reason: "No valid amount." };
    if (amount > h.purchaseLimitUsd) return { ...call, status: "blocked", reason: `${fmtUsd(amount)} is over this department's purchase limit of ${fmtUsd(h.purchaseLimitUsd)}.` };
    if (policy && policy.autoApprovePurchaseUsd > 0 && amount <= policy.autoApprovePurchaseUsd) {
      return { ...call, status: "approved", reason: `Auto-approved by company policy (purchases up to ${fmtUsd(policy.autoApprovePurchaseUsd)}).` };
    }
  }
  if (req.kind === "email" && policy?.internalEmailDomains.length) {
    const to = String(req.input.to ?? "").split(/[,;\s]+/).filter(Boolean);
    const internal = to.length > 0 && to.every((addr) => policy.internalEmailDomains.includes(addr.split("@")[1]?.toLowerCase() ?? ""));
    if (internal) return { ...call, status: "approved", reason: "Auto-approved by company policy (internal email)." };
  }
  if (req.kind === "api") {
    const url = String(req.input.url ?? "");
    const host = hostOf(url);
    if (!host || !/^https:/.test(url)) return { ...call, status: "blocked", reason: "Only https URLs are allowed." };
    if (h.apiAllowlist.includes(host)) return { ...call, status: "approved", reason: `${host} is on the allowlist, so it runs without asking.` };
  }
  return call; // email and purchases always wait for the CEO
}

/** Execute an approved call (sandbox). */
export async function execute(call: ToolCall, d: Department): Promise<ToolCall> {
  try {
    const result = call.kind === "email" ? await sendEmail(call) : call.kind === "purchase" ? await buy(call, d) : await callApi(call);
    return { ...call, status: "done", result, at: new Date().toISOString() };
  } catch (err) {
    return { ...call, status: "failed", result: err instanceof Error ? err.message : String(err), at: new Date().toISOString() };
  }
}

// ---------------- sandbox implementations ----------------

async function sendEmail(call: ToolCall): Promise<string> {
  await new Promise((r) => setTimeout(r, 300));
  return `Delivered to the sandbox outbox for ${call.input.to}${call.input.from ? ` from ${call.input.from}` : ""}. (Sandbox: no real email was sent.)`;
}

async function buy(call: ToolCall, d: Department): Promise<string> {
  await new Promise((r) => setTimeout(r, 300));
  const amount = Number(call.input.amountUsd);
  d.purchasedUsd = (d.purchasedUsd ?? 0) + amount;
  const ref = "SBX-" + crypto.randomUUID().slice(0, 6).toUpperCase();
  return `Sandbox order ${ref}: ${call.input.item} from ${call.input.vendor} for ${fmtUsd(amount)}. (Sandbox: nothing was charged.)`;
}

async function callApi(call: ToolCall): Promise<string> {
  await new Promise((r) => setTimeout(r, 300));
  const url = String(call.input.url);
  const host = hostOf(url);
  let body: unknown;
  if (host.includes("frankfurter") || /rate|fx|currency|exchange/i.test(url)) {
    body = { base: "USD", date: new Date().toISOString().slice(0, 10), rates: { AED: 3.6725, EUR: 0.92, GBP: 0.79, SAR: 3.75 } };
  } else if (/weather/i.test(url)) {
    body = { location: "Dubai", tempC: 29, conditions: "Sunny" };
  } else {
    body = { ok: true, items: 3, note: "Sample data" };
  }
  return `GET ${url} → 200 (sandbox sample data)\n${JSON.stringify(body)}`;
}

/** A short line describing a call, for chat messages. */
export function describe(c: ToolCall): string {
  if (c.kind === "email") return `📧 email to ${c.input.to}: "${c.input.subject}"`;
  if (c.kind === "purchase") return `🛒 ${fmtUsd(Number(c.input.amountUsd))} purchase: ${c.input.item} (${c.input.vendor})`;
  return `🔌 API call: ${c.input.url}`;
}

export { harnessOf };

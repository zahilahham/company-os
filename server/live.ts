// Live updates to open clients, the CEO inbox, the audit log, and the spend ledger.
import crypto from "node:crypto";
import type { Response } from "express";
import type { AuditEntry, Department, InboxItem, LiveEvent } from "../shared/types";
import { fmtUsd, harnessOf } from "../shared/harness";
import { companyMonthSpend, dayKey, deptMonthSpend, monthKey, policyOf } from "../shared/ops";
import { getCompany, save } from "./store";

const clients = new Set<Response>();

export function addClient(res: Response) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.write(": hello\n\n");
  clients.add(res);
  res.on("close", () => clients.delete(res));
}

export function broadcast(ev: LiveEvent) {
  const data = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) c.write(data);
}

// Keep proxies from closing idle connections.
setInterval(() => {
  for (const c of clients) c.write(": ping\n\n");
}, 25000).unref();

let changedTimer: NodeJS.Timeout | null = null;
/** Tell clients to refresh (debounced). */
export function changed() {
  if (changedTimer) return;
  changedTimer = setTimeout(() => {
    changedTimer = null;
    broadcast({ type: "changed" });
  }, 250);
}

const uid = () => crypto.randomUUID().slice(0, 8);

export function audit(e: Omit<AuditEntry, "id" | "at">) {
  const c = getCompany();
  c.audit.push({ id: uid(), at: new Date().toISOString(), ...e, text: e.text.slice(0, 400) });
  if (c.audit.length > 500) c.audit.splice(0, c.audit.length - 500);
  save();
}

export function notify(item: Omit<InboxItem, "id" | "at" | "read">): InboxItem {
  const c = getCompany();
  const full: InboxItem = { id: uid(), at: new Date().toISOString(), read: false, ...item };
  c.inbox.push(full);
  if (c.inbox.length > 200) c.inbox.splice(0, c.inbox.length - 200);
  save();
  broadcast({ type: "inbox", item: full });
  return full;
}

/** Roll a department's monthly counters over when the month changes. */
export function rollMonth(d: Department) {
  const m = monthKey();
  if (d.spentMonth !== m) {
    d.spentMonth = m;
    d.spentUsd = 0;
    d.purchasedUsd = 0;
  }
}

/** Record AI spend in the ledger (and on the department), and raise budget alerts once per month. */
export function recordSpend(deptId: string, usd: number) {
  if (!(usd > 0)) return;
  const c = getCompany();
  const day = dayKey();
  c.spend[day] ??= {};
  c.spend[day][deptId] = (c.spend[day][deptId] ?? 0) + usd;
  const month = monthKey();
  c.alerts ??= {};
  const p = policyOf(c);
  const once = (key: string, fn: () => void) => {
    if (c.alerts![key] === month) return;
    c.alerts![key] = month;
    fn();
  };

  const d = c.departments.find((x) => x.id === deptId);
  if (d) {
    rollMonth(d);
    d.spentUsd = (d.spentUsd ?? 0) + usd;
    const cap = harnessOf(d).costCapUsd;
    const spent = deptMonthSpend(d);
    if (cap > 0 && spent >= cap) {
      once(`${d.id}:100`, () => {
        notify({ kind: "alert", title: `⛔ ${d.name} hit its monthly AI budget`, body: `${fmtUsd(spent)} of ${fmtUsd(cap)}. New work for ${d.name} is paused until you raise the budget or the month rolls over.`, deptId: d.id });
        audit({ actor: "Policy", kind: "budget", text: `${d.name} reached 100% of its ${fmtUsd(cap)} monthly budget; work paused.`, deptId: d.id });
      });
    } else if (cap > 0 && spent >= (cap * p.alertAtPct) / 100) {
      once(`${d.id}:alert`, () => {
        notify({ kind: "alert", title: `🟠 ${d.name} used ${p.alertAtPct}% of its monthly AI budget`, body: `${fmtUsd(spent)} of ${fmtUsd(cap)} so far this month.`, deptId: d.id });
        audit({ actor: "Policy", kind: "budget", text: `${d.name} passed ${p.alertAtPct}% of its ${fmtUsd(cap)} monthly budget.`, deptId: d.id });
      });
    }
  }

  const total = companyMonthSpend(c, month);
  if (p.monthlyBudgetUsd > 0) {
    if (total >= p.monthlyBudgetUsd) {
      once("company:100", () => {
        notify({ kind: "alert", title: "⛔ Company AI budget reached", body: `${fmtUsd(total)} of ${fmtUsd(p.monthlyBudgetUsd)} this month. All AI work is paused until you raise the company budget.` });
        audit({ actor: "Policy", kind: "budget", text: `Company reached its ${fmtUsd(p.monthlyBudgetUsd)} monthly AI budget; all work paused.` });
      });
    } else if (total >= (p.monthlyBudgetUsd * p.alertAtPct) / 100) {
      once("company:alert", () => {
        notify({ kind: "alert", title: `🟠 Company used ${p.alertAtPct}% of its monthly AI budget`, body: `${fmtUsd(total)} of ${fmtUsd(p.monthlyBudgetUsd)} so far this month.` });
        audit({ actor: "Policy", kind: "budget", text: `Company passed ${p.alertAtPct}% of its ${fmtUsd(p.monthlyBudgetUsd)} monthly budget.` });
      });
    }
  }
  save();
  changed();
}

import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import type { Action, ActionStatus, AskRequest, Backfill, Cadence, Company, Department, Harness, Hire, MissionEvent, Person, Policy, QaResult, RunRequest, Schedule, Seniority, ServerInfo, Speaker, Thread, ThreadMsg, ToolCall } from "../shared/types";
import { cleanAvatar, cleanEmail, MAX_SEATS } from "../shared/people";
import { cleanHuman, matchHuman, toolLabel } from "../shared/handoff";
import { companionOf, headAsPerson, headIsHuman, isHead, personIn } from "../shared/people";
import type { Handoff } from "../shared/types";
import { availability, cleanWorkplace, isSensitive, modeOf, scoreReply, TRUST, workplaceOf } from "../shared/comms";
import { assignable, emptyProfile, isHuman, isVacant, managerOf, memberHarness, memberOf, MUST_COVER, ONBOARDING, sanitizeProfile } from "../shared/people";
import type { Engine, Finding, Line, OnUsage, ProposedAction, Upstream, Usage } from "./engine";
import { costUsd, DEFAULT_HARNESS, fmtUsd, harnessForSeniority, harnessOf, modelInfo, sanitizeHarness, seniorityOf, SENIORITY } from "../shared/harness";
import { companyMonthSpend, describeCadence, deptMonthSpend, nextRun, overCompanyBudget, overDeptBudget, policyOf } from "../shared/ops";
import { depState, nextBatch, wouldCycle } from "../shared/queue";
import { describe, execute, gate } from "./tools";
import { getCompany, nextColor, resetCompany, save } from "./store";
import { DemoEngine } from "./demo";
import { getBrand, resetBrand, updateBrand } from "./brand";
import { addClient, audit, broadcast, changed, notify, recordSpend, rollMonth } from "./live";

try {
  process.loadEnvFile(".env");
} catch {
  /* no .env file — fine */
}

async function makeEngine(): Promise<Engine> {
  const hasCreds = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
  const forceDemo = process.argv.includes("--demo") || process.env.COMPANY_OS_DEMO === "1";
  if (forceDemo || !hasCreds) return new DemoEngine();
  const { ClaudeEngine } = await import("./claude");
  return new ClaudeEngine();
}

const engine = await makeEngine();
const app = express();
app.use(express.json({ limit: "400kb" })); // brand logos may be data: URLs

const id = () => crypto.randomUUID().slice(0, 8);

function addTokens(u: Usage) {
  const s = getCompany().stats;
  s.inputTokens += u.inputTokens;
  s.outputTokens += u.outputTokens;
  save();
}

/** Usage that isn't a department's (routing, reports): charged to the courier / chief of staff. */
function relayUsage(u: Usage) {
  addTokens(u);
  recordSpend("_relay", costUsd({ ...DEFAULT_HARNESS, model: engine.model }, u));
}

/** Usage callback that charges the department (and action) at the department's model price. */
function meter(dept: Department, action: Action | undefined, tick: OnUsage, harness?: Harness): OnUsage {
  return (u) => {
    tick(u);
    addTokens(u);
    const cost = costUsd(harness ?? harnessOf(dept), u);
    if (action) action.costUsd = (action.costUsd ?? 0) + cost;
    recordSpend(dept.id, cost);
  };
}

/** Why a department can't spend right now (department or company budget), or null. */
function budgetBlock(c: Company, d: Department): string | null {
  if (overCompanyBudget(c)) {
    const p = policyOf(c);
    return `the company's monthly AI budget is used up (${fmtUsd(companyMonthSpend(c))} of ${fmtUsd(p.monthlyBudgetUsd)})`;
  }
  if (overDeptBudget(d)) return `${d.name}'s monthly AI budget is used up (${fmtUsd(deptMonthSpend(d))} of ${fmtUsd(harnessOf(d).costCapUsd)})`;
  return null;
}

const capLine = (why: string) => `Sorry, we can't start: ${why}. Raise the budget in the CEO office or our agent harness and I'll pick this up.`;

app.get("/api/info", (_req, res) => {
  const info: ServerInfo = { mode: engine.mode, model: engine.model };
  res.json(info);
});

app.get("/api/events", (_req, res) => addClient(res));

app.get("/api/brand", (_req, res) => res.json(getBrand()));
app.put("/api/brand", (req, res) => res.json(updateBrand(req.body)));
app.post("/api/brand/reset", (_req, res) => res.json(resetBrand()));

app.get("/api/company", (_req, res) => {
  const c = getCompany();
  c.departments.forEach(rollMonth);
  res.json(c);
});

app.put("/api/company", (req, res) => {
  const c = getCompany();
  const { name, description } = req.body ?? {};
  if (typeof name === "string") c.name = name.trim().slice(0, 60);
  if (typeof description === "string") c.description = description.trim().slice(0, 600);
  save();
  res.json(c);
});

app.post("/api/company/reset", (_req, res) => {
  resetCompany();
  res.json(getCompany());
});

app.post("/api/departments", async (req, res) => {
  const name = String(req.body?.name ?? "").trim().slice(0, 40);
  const brief = String(req.body?.brief ?? "").trim().slice(0, 500);
  if (!name) return res.status(400).json({ error: "Department name is required" });
  const c = getCompany();
  if (c.departments.length >= 12) return res.status(400).json({ error: "Your campus is full (12 departments max)." });
  try {
    const ch = await engine.charter(c, name, brief, relayUsage);
    const dept: Department = {
      id: id(),
      name: ch.name,
      emoji: ch.emoji,
      color: nextColor(),
      mission: ch.mission,
      head: ch.head,
      team: ch.team.slice(0, 3),
      responsibilities: ch.responsibilities.slice(0, 6),
      createdAt: new Date().toISOString(),
      memory: [],
    };
    c.departments.push(dept);
    audit({ actor: "CEO", kind: "hire", text: `Opened ${dept.name} (head: ${dept.head.name}).`, deptId: dept.id });
    save();
    res.json(dept);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create department" });
  }
});

app.put("/api/departments/:id/harness", (req, res) => {
  const d = getCompany().departments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: "Department not found" });
  const before = harnessOf(d);
  d.harness = sanitizeHarness(req.body);
  const after = d.harness;
  const diffs: string[] = [];
  if (before.model !== after.model) diffs.push(`model ${before.model} → ${after.model}`);
  if (before.effort !== after.effort) diffs.push(`effort ${before.effort} → ${after.effort}`);
  if (before.costCapUsd !== after.costCapUsd) diffs.push(`monthly budget ${fmtUsd(before.costCapUsd)} → ${fmtUsd(after.costCapUsd)}`);
  if (before.purchaseLimitUsd !== after.purchaseLimitUsd) diffs.push(`purchase limit ${fmtUsd(before.purchaseLimitUsd)} → ${fmtUsd(after.purchaseLimitUsd)}`);
  for (const k of ["email", "purchase", "api"] as const) if (before.tools[k] !== after.tools[k]) diffs.push(`${k} ${after.tools[k] ? "on" : "off"}`);
  if (before.instructions !== after.instructions) diffs.push("standing instructions edited");
  if (diffs.length) audit({ actor: "CEO", kind: "harness", text: `${d.name}: ${diffs.join(", ")}.`, deptId: d.id });
  save();
  res.json(d);
});

/** Promote or re-level a department head: seniority sets the model, effort and default budget. */
app.put("/api/departments/:id/seniority", (req, res) => {
  const d = getCompany().departments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: "Department not found" });
  const level = req.body?.seniority as Seniority;
  const s = SENIORITY.find((x) => x.level === level);
  if (!s) return res.status(400).json({ error: "Unknown seniority" });
  const from = seniorityOf(d.seniority);
  const h = harnessOf(d);
  d.seniority = level;
  d.harness = { ...h, model: s.model, effort: s.effort, costCapUsd: Math.max(h.costCapUsd, s.costCapUsd) };
  const dir = SENIORITY.indexOf(s) > SENIORITY.indexOf(from) ? "Promoted" : SENIORITY.indexOf(s) < SENIORITY.indexOf(from) ? "Re-levelled" : "Kept";
  audit({ actor: "CEO", kind: "seniority", text: `${dir} ${d.head.name} (${d.name}) from ${from.label} to ${s.label}: now on ${modelInfo(s.model)?.label ?? s.model}.`, deptId: d.id });
  save();
  changed();
  res.json(d);
});

app.post("/api/departments/:id/spend/reset", (req, res) => {
  const d = getCompany().departments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: "Department not found" });
  audit({ actor: "CEO", kind: "budget", text: `Reset ${d.name}'s month-to-date spend counter (was ${fmtUsd(deptMonthSpend(d))}). The ledger keeps the history.`, deptId: d.id });
  d.spentUsd = 0;
  d.purchasedUsd = 0;
  save();
  res.json(d);
});

app.delete("/api/departments/:id", (req, res) => {
  const c = getCompany();
  const d = c.departments.find((x) => x.id === req.params.id);
  if (d?.recruiter) {
    return res.status(400).json({ error: "People & HR recruits every other team, so it can't be dissolved." });
  }
  c.departments = c.departments.filter((x) => x.id !== req.params.id);
  const dropped = c.schedules.filter((s) => s.deptId === req.params.id).length;
  c.schedules = c.schedules.filter((s) => s.deptId !== req.params.id);
  for (const b of c.backfills) if (b.deptId === req.params.id && b.status !== "onboarded") b.status = "cancelled";
  // Nobody works for, or waits on approval from, a team that no longer exists.
  for (const x of c.departments) for (const t of x.team) if (t.supports?.includes(req.params.id)) t.supports = t.supports.filter((id) => id !== req.params.id).length ? t.supports.filter((id) => id !== req.params.id) : undefined;
  for (const s of c.schedules) if (s.approvers?.includes(req.params.id)) s.approvers = s.approvers.filter((id) => id !== req.params.id);
  for (const a of c.actions) if (a.approvals?.some((x) => x.deptId === req.params.id && x.status !== "approved")) decideApproval(a, req.params.id, true, "Department closed; approval no longer needed.", "System");
  if (d) audit({ actor: "CEO", kind: "dissolve", text: `Dissolved ${d.name}${dropped ? ` and cancelled its ${dropped} standing order${dropped > 1 ? "s" : ""}` : ""}.`, deptId: d.id });
  save();
  res.json({ ok: true });
});

let busy = false;
/** What the courier is doing right now, for "busy" messages. */
let busyWith = "";
const busyMsg = () => `${getBrand().courierName} is ${busyWith || "already on a mission"}. Wait for it to come back.`;

/** Mission I/O: either a client's SSE stream, or a headless run (scheduled work) that only broadcasts. */
interface IO {
  st: { closed: boolean };
  send: (ev: MissionEvent) => void;
  /** Department usage: tokens counter + stream event (spend is recorded by meter()). */
  tick: OnUsage;
  /** Courier usage (routing, reports). */
  onUsage: OnUsage;
  say: (
    speaker: Speaker,
    to: Speaker,
    produce: (onDelta: (t: string) => void) => Promise<string>,
    extra?: { final?: boolean; deliverable?: { actionId: string; title: string; type: string } },
  ) => Promise<string>;
  instant: (text: string) => (d: (t: string) => void) => Promise<string>;
}

const instant = (text: string) => async (d: (t: string) => void) => (d(text), text);

/** Open an SSE response and return helpers for emitting mission events. */
function openStream(res: express.Response): IO {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const st = { closed: false };
  res.on("close", () => (st.closed = true));
  const send = (ev: MissionEvent) => {
    if (!st.closed) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  };
  const tick = (u: Usage) => send({ type: "usage", ...u });
  const onUsage = (u: Usage) => {
    relayUsage(u);
    tick(u);
  };
  async function say(speaker: Speaker, to: Speaker, produce: (onDelta: (t: string) => void) => Promise<string>, extra: { final?: boolean; deliverable?: { actionId: string; title: string; type: string } } = {}) {
    const msgId = id();
    send({ type: "msg_start", msgId, speaker, to, ...extra });
    const text = await produce((t) => send({ type: "msg_delta", msgId, text: t }));
    send({ type: "msg_end", msgId });
    return text;
  }
  return { st, send, tick, onUsage, say, instant };
}

/** Headless I/O for scheduled runs: no transcript, but desks light up and boards refresh in every open client. */
function headless(): IO {
  const send = (ev: MissionEvent) => {
    if (ev.type === "work_start" || ev.type === "work_end") broadcast(ev);
    else if (ev.type === "action") changed();
  };
  return {
    st: { closed: false },
    send,
    tick: () => {},
    onUsage: relayUsage,
    say: (_s, _t, produce) => produce(() => {}),
    instant,
  };
}

function newAction(p: ProposedAction, status: ActionStatus, origin?: string, dependsOn: string[] = []): Action {
  const a: Action = {
    id: id(),
    deptId: p.deptId,
    title: p.title.trim().slice(0, 120),
    brief: p.brief.trim().slice(0, 1200),
    deliverableType: p.deliverableType.trim().slice(0, 40) || "Document",
    status,
    origin,
    createdAt: new Date().toISOString(),
    revisions: 0,
    dependsOn,
  };
  const c = getCompany();
  c.actions.push(a);
  // Keep the board bounded: drop the oldest finished/dismissed items first.
  while (c.actions.length > 120) {
    const i = c.actions.findIndex((x) => x.status === "dismissed" || x.status === "done" || x.status === "failed");
    c.actions.splice(i >= 0 ? i : 0, 1);
  }
  save();
  return a;
}

app.post("/api/ask", async (req, res) => {
  const { question, depth } = (req.body ?? {}) as AskRequest;
  if (!question?.trim()) return res.status(400).json({ error: "Question is required" });
  if (busy) return res.status(409).json({ error: busyMsg() });
  busy = true;
  busyWith = "on a mission";
  const { st, send, onUsage, tick, say } = openStream(res);

  const c = getCompany();
  const q = question.trim().slice(0, 2000);
  try {
    send({ type: "mission_start", missionId: id(), question: q });
    const plan = await engine.route(c, q, onUsage);
    send({ type: "route", reasoning: plan.reasoning, steps: plan.steps.map(({ deptId, why }) => ({ deptId, why })) });

    if (!plan.steps.length) {
      await say({ kind: "relay" }, { kind: "ceo" }, instant(plan.directReply), { final: true });
    } else {
      const findings: Finding[] = [];
      for (const step of plan.steps) {
        if (st.closed) break;
        const dept = c.departments.find((d) => d.id === step.deptId);
        if (!dept) continue;
        const head: Speaker = { kind: "head", deptId: dept.id };
        send({ type: "walk", to: dept.id });

        const lines: Line[] = [{ from: "relay", text: step.ask }];
        await say({ kind: "relay" }, head, instant(step.ask));
        const blocked = budgetBlock(c, dept);
        if (blocked) {
          lines.push({ from: "head", text: await say(head, { kind: "relay" }, instant(capLine(blocked))) });
          findings.push({ dept, lines });
          continue;
        }
        const deptUsage = meter(dept, undefined, tick);
        lines.push({ from: "head", text: await say(head, { kind: "relay" }, (d) => engine.headReply(c, dept, q, lines, findings, d, deptUsage)) });

        if (depth === "thorough" && !st.closed) {
          const fu = await engine.followUp(c, dept, q, lines, onUsage);
          if (fu) {
            lines.push({ from: "relay", text: fu });
            await say({ kind: "relay" }, head, instant(fu));
            lines.push({ from: "head", text: await say(head, { kind: "relay" }, (d) => engine.headReply(c, dept, q, lines, findings, d, deptUsage)) });
          }
        }
        findings.push({ dept, lines });
        dept.memory.push({
          question: q,
          answer: lines.filter((l) => l.from === "head").map((l) => l.text).join(" ").slice(0, 600),
          at: new Date().toISOString(),
        });
        dept.memory = dept.memory.slice(-12);
      }
      if (!st.closed) {
        send({ type: "walk", to: "ceo" });
        const report = await say({ kind: "relay" }, { kind: "ceo" }, (d) => engine.report(c, q, findings, d, onUsage), { final: true });
        // Turn the report into action items the CEO can approve.
        try {
          const proposals = await engine.proposeActions(c, q, findings, report, onUsage);
          const made: Action[] = [];
          for (const p of proposals) {
            const a = newAction(p, "proposed", q, (p.dependsOn ?? []).map((i) => made[i]?.id).filter(Boolean));
            made.push(a);
            send({ type: "action", action: a });
          }
        } catch (err) {
          console.error("proposeActions failed", err);
        }
      }
    }
    c.stats.missions += 1;
    save();
  } catch (err) {
    console.error(err);
    send({ type: "error", message: err instanceof Error ? err.message : String(err) });
    send({ type: "walk", to: "ceo" });
  } finally {
    busy = false;
    send({ type: "mission_end" });
    res.end();
  }
});

// ---------------- actions ----------------

app.patch("/api/actions/:id", (req, res) => {
  const c = getCompany();
  const a = c.actions.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: "Action not found" });
  const { status, feedback, dependsOn, move } = req.body ?? {};
  if (status === "queued" || status === "dismissed" || status === "proposed") {
    if (a.status === "working") return res.status(409).json({ error: "That action is being worked on right now." });
    if (a.status === "review" && status !== "dismissed") return res.status(409).json({ error: "Approve or reject its pending actions first." });
    a.status = status;
    if (status === "queued") a.error = undefined;
  }
  if (typeof feedback === "string") a.feedback = feedback.trim().slice(0, 1000);
  if (Array.isArray(dependsOn)) {
    const ids = [...new Set(dependsOn.map(String))].filter((d) => d !== a.id && c.actions.some((x) => x.id === d)).slice(0, 6);
    if (wouldCycle(a.id, ids, c.actions)) return res.status(400).json({ error: "That would make the actions wait on each other forever." });
    a.dependsOn = ids;
  }
  if (move === "up" || move === "down") {
    // Swap with the neighbouring item in the same status group.
    const i = c.actions.indexOf(a);
    const same = c.actions.map((x, j) => ({ x, j })).filter(({ x }) => x.status === a.status);
    const k = same.findIndex(({ j }) => j === i);
    const other = same[move === "up" ? k - 1 : k + 1];
    if (other) [c.actions[i], c.actions[other.j]] = [c.actions[other.j], c.actions[i]];
  }
  save();
  res.json(a);
});

/** The CEO approves or rejects one pending tool call (email, purchase, API). */
app.post("/api/actions/:id/tools/:callId", async (req, res) => {
  const c = getCompany();
  const a = c.actions.find((x) => x.id === req.params.id);
  const call = a?.toolCalls?.find((t) => t.id === req.params.callId);
  if (!a || !call) return res.status(404).json({ error: "Not found" });
  if (call.status !== "needs_approval") return res.status(409).json({ error: "That one has already been handled." });
  const dept = c.departments.find((d) => d.id === a.deptId);
  const approve = req.body?.approve === true;
  let next: ToolCall = { ...call, status: approve ? "approved" : "rejected", at: new Date().toISOString() };
  if (approve) {
    if (!dept) return res.status(409).json({ error: "That department no longer exists." });
    const regated = gate({ kind: call.kind, title: call.title, input: call.input }, harnessOf(dept)); // limits may have changed
    next = regated.status === "blocked" ? { ...call, status: "blocked", reason: regated.reason } : await execute(next, dept);
  }
  a.toolCalls = a.toolCalls!.map((t) => (t.id === call.id ? next : t));
  if (a.status === "review" && !a.toolCalls.some((t) => t.status === "needs_approval") && !heldBy(a).length) a.status = "done";
  audit({
    actor: "CEO",
    kind: approve ? "approve" : "reject",
    text: `${approve ? "Approved" : "Rejected"} ${describe(call)}${dept ? ` for ${dept.name}` : ""}${next.status === "blocked" ? ` (then blocked: ${next.reason})` : next.status === "failed" ? " (failed)" : ""}.`,
    deptId: a.deptId,
    actionId: a.id,
  });
  // The matching approval request in the inbox is handled now.
  for (const item of c.inbox) if (item.kind === "approval" && item.actionId === a.id && !a.toolCalls.some((t) => t.status === "needs_approval")) item.read = true;
  if (dept && next.status === "done") {
    dept.memory.push({ question: `[Action] ${call.title}`, answer: next.result ?? "", at: new Date().toISOString() });
    dept.memory = dept.memory.slice(-12);
  }
  save();
  changed();
  res.json(a);
});

/** Approvals still missing on a deliverable (heads who haven't approved yet). */
function heldBy(a: Action) {
  return (a.approvals ?? []).filter((x) => x.status !== "approved");
}

/** Record one head's decision; when every head has approved, the report goes to the CEO. */
function decideApproval(a: Action, deptId: string, approve: boolean, note: string, actor: string) {
  const c = getCompany();
  const ap = a.approvals?.find((x) => x.deptId === deptId);
  if (!ap) return;
  const d = c.departments.find((x) => x.id === deptId);
  if (d) ap.head = d.head.name;
  ap.status = approve ? "approved" : "changes";
  ap.note = note || (approve ? "Approved." : "Needs changes.");
  ap.at = new Date().toISOString();
  audit({ actor, kind: "qa", text: `${ap.head} ${approve ? "approved" : "sent back"} "${a.title}"${actor === "CEO" ? " (recorded by the CEO)" : ""}.`, deptId, actionId: a.id });
  for (const item of c.inbox) if (item.kind === "approval" && item.actionId === a.id && item.deptId === deptId) item.read = true;
  const done = !heldBy(a).length;
  if (done && a.status === "review" && !(a.toolCalls ?? []).some((t) => t.status === "needs_approval")) a.status = "done";
  if (done || !approve) finishScheduled(a);
}

/** Approve or send back a deliverable for a head (a human head's decision, recorded in the app). */
app.post("/api/actions/:id/approvals/:deptId", (req, res) => {
  const c = getCompany();
  const a = c.actions.find((x) => x.id === req.params.id);
  const ap = a?.approvals?.find((x) => x.deptId === req.params.deptId);
  if (!a || !ap) return res.status(404).json({ error: "No such approval" });
  if (a.status === "working") return res.status(409).json({ error: "It's being reworked right now. Try again when it's back." });
  if (ap.status === "approved" && req.body?.approve !== false) return res.json(a);
  decideApproval(a, ap.deptId, req.body?.approve !== false, String(req.body?.note ?? "").trim().slice(0, 600), "CEO");
  save();
  changed();
  res.json(a);
});

/** An AI head reviews a deliverable that is waiting for them (e.g. the head was human and is now an AI agent). */
async function aiApprove(a: Action, deptId: string) {
  const c = getCompany();
  const d = c.departments.find((x) => x.id === deptId);
  const ap = a.approvals?.find((x) => x.deptId === deptId);
  if (!d || !ap || ap.status === "approved" || headIsHuman(d) || !a.deliverable) return;
  const usage = meter(d, a, () => {});
  const rv = await engine.review(c, d, a, a.deliverable, usage);
  const note = rv.pass ? await engine.signoff(c, d, a, a.assignee ?? "the team", a.deliverable, () => {}, usage) : rv.fix;
  decideApproval(a, deptId, rv.pass, note, d.name);
  save();
  changed();
}

app.post("/api/actions/:id/approvals/:deptId/ai", async (req, res) => {
  const c = getCompany();
  const a = c.actions.find((x) => x.id === req.params.id);
  const d = c.departments.find((x) => x.id === req.params.deptId);
  if (!a || !d || !a.approvals?.some((x) => x.deptId === d.id)) return res.status(404).json({ error: "No such approval" });
  if (headIsHuman(d)) return res.status(400).json({ error: `${d.head.name} is human: their approval has to come from them.` });
  try {
    await aiApprove(a, d.id);
    res.json(a);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** Keep every standing order a person owns in step with who they work for: each supported head approves. */
function syncApprovers(d: Department, p: Person, before: string[]) {
  const c = getCompany();
  const now = p.supports ?? [];
  const removed = before.filter((id) => !now.includes(id));
  for (const s of c.schedules) {
    if (s.deptId !== d.id || s.assignee !== p.name) continue;
    const kept = (s.approvers ?? []).filter((id) => !removed.includes(id));
    const next = now.length ? [...new Set([d.id, ...kept, ...now])] : kept.filter((id) => id !== d.id || kept.length > 1);
    s.approvers = next.length ? next : undefined;
  }
}

app.post("/api/actions/clear", (_req, res) => {
  const c = getCompany();
  const tracked = new Set(c.schedules.map((s) => s.basedOn).filter(Boolean));
  c.actions = c.actions.filter((a) => tracked.has(a.id) || (a.status !== "dismissed" && a.status !== "done" && a.status !== "failed"));
  save();
  res.json(c.actions);
});

// ---------------- hiring (through HR) ----------------

/** The CEO asks HR to hire: HR opens a requisition and comes back with a shortlist (junior → principal). */
app.post("/api/hire", async (req, res) => {
  const brief = String(req.body?.brief ?? "").trim().slice(0, 4000);
  if (!brief) return res.status(400).json({ error: "Describe the team you need, or paste a job description." });
  const c = getCompany();
  const hr = c.departments.find((d) => d.recruiter);
  if (!hr) return res.status(400).json({ error: "There's no People & HR department to run hiring." });
  if (c.departments.length >= 12) return res.status(400).json({ error: "Your campus is full (12 departments max)." });
  if (busy) return res.status(409).json({ error: busyMsg() });
  busy = true;
  busyWith = "on a hiring mission";
  const { send, tick, say } = openStream(res);
  const relay: Speaker = { kind: "relay" };
  const ceo: Speaker = { kind: "ceo" };
  const head: Speaker = { kind: "head", deptId: hr.id };
  const first = hr.head.name.split(" ")[0];
  const excerpt = brief.length > 140 ? brief.slice(0, 137).trimEnd() + "…" : brief;
  const isJD = brief.length > 160 || brief.includes("\n");
  try {
    send({ type: "mission_start", missionId: id(), question: `Hire: ${excerpt}` });
    send({ type: "route", reasoning: `Hiring goes through ${hr.name}. Taking it to ${first}.`, steps: [{ deptId: hr.id, why: "Recruiting" }] });
    send({ type: "walk", to: hr.id });
    await say(relay, head, instant(isJD ? `${first}, the CEO wants to hire for this job description: "${excerpt}" Can you put a shortlist together?` : `${first}, the CEO wants to hire: "${excerpt}". Can you put a shortlist together?`));
    const blocked = budgetBlock(c, hr);
    if (blocked) {
      await say(head, relay, instant(capLine(blocked)));
      send({ type: "walk", to: "ceo" });
      await say(relay, ceo, instant(`⛔ Hiring is paused: ${blocked}. Raise the budget in the CEO office.`), { final: true });
      return;
    }
    const recruiter = hr.team[0] ?? { name: hr.head.name, role: hr.head.title };
    await say(head, relay, instant(`Love it. ${recruiter.name.split(" ")[0]}, open a requisition and pull candidates at every level, junior to principal. Seniority sets the model, so the CEO gets a real quality-versus-cost choice.`));
    const hireId = id();
    send({ type: "work_start", actionId: hireId, deptId: hr.id, assignee: recruiter.name, title: "Recruiting…" });
    const sl = await engine.recruit(c, hr, brief, meter(hr, undefined, tick));
    send({ type: "work_end", actionId: hireId });

    const hire: Hire = { id: hireId, brief, status: "open", createdAt: new Date().toISOString(), role: sl.role, summary: sl.summary, candidates: sl.candidates };
    c.hires.push(hire);
    c.hires = c.hires.slice(-20);
    save();
    await say(head, relay, instant(`Here's the shortlist for **${sl.role.name}**: ${sl.candidates.map((x) => `${x.name} (${seniorityOf(x.seniority).label.toLowerCase()})`).join(", ")}. ${sl.summary}`));
    send({ type: "walk", to: "ceo" });
    await say(relay, ceo, instant(`📋 ${hr.name} has a shortlist for **${sl.role.emoji} ${sl.role.name}**. Pick who to hire: seniority decides the model and the budget.`), { final: true });
    send({ type: "hire", hire });
  } catch (err) {
    console.error(err);
    send({ type: "error", message: err instanceof Error ? err.message : String(err) });
    send({ type: "walk", to: "ceo" });
  } finally {
    busy = false;
    send({ type: "mission_end" });
    res.end();
  }
});

/** The CEO picks a candidate: the department opens with that head, and runs on the model their seniority implies. */
app.post("/api/hires/:id/accept", (req, res) => {
  const c = getCompany();
  const hire = c.hires.find((h) => h.id === req.params.id);
  if (!hire) return res.status(404).json({ error: "Shortlist not found" });
  if (hire.status !== "open") return res.status(409).json({ error: "This shortlist is already closed." });
  const level = req.body?.seniority as Seniority;
  const cand = hire.candidates.find((x) => x.seniority === level);
  if (!cand) return res.status(400).json({ error: "Pick one of the shortlisted candidates." });
  if (c.departments.length >= 12) return res.status(400).json({ error: "Your campus is full (12 departments max)." });
  let name = hire.role.name.trim().slice(0, 40) || "New Team";
  for (let n = 2; c.departments.some((d) => d.name.toLowerCase() === name.toLowerCase()); n++) name = `${hire.role.name} ${n}`;
  const dept: Department = {
    id: id(),
    name,
    emoji: hire.role.emoji || "🏢",
    color: nextColor(),
    mission: hire.role.mission,
    head: { name: cand.name, title: cand.title, personality: cand.personality },
    team: cand.team.slice(0, 3),
    responsibilities: hire.role.responsibilities.slice(0, 6),
    createdAt: new Date().toISOString(),
    memory: [],
    seniority: cand.seniority,
    harness: harnessForSeniority(cand.seniority),
  };
  c.departments.push(dept);
  hire.status = "hired";
  hire.hiredDeptId = dept.id;
  const hr = c.departments.find((d) => d.recruiter);
  const model = modelInfo(dept.harness!.model)?.label ?? dept.harness!.model;
  if (hr) {
    hr.memory.push({ question: `[Hired] ${name}`, answer: `${cand.name} hired as ${cand.title} (${seniorityOf(cand.seniority).label}, ${model}).`, at: dept.createdAt });
    hr.memory = hr.memory.slice(-12);
  }
  audit({ actor: "CEO", kind: "hire", text: `Hired ${cand.name} as ${cand.title} to open ${name} (${seniorityOf(cand.seniority).label}, ${model}, ${fmtUsd(dept.harness!.costCapUsd)}/month AI budget).`, deptId: dept.id });
  save();
  res.json(dept);
});

app.post("/api/hires/:id/close", (req, res) => {
  const hire = getCompany().hires.find((h) => h.id === req.params.id);
  if (!hire) return res.status(404).json({ error: "Shortlist not found" });
  if (hire.status === "open") hire.status = "closed";
  save();
  res.json(hire);
});

// ---------------- running actions (in parallel) ----------------

/** Run actions: the courier hands each order to its department, the departments produce IN PARALLEL,
 *  then the courier collects sign-offs, runs tool guardrails, and reports back. Also files direct orders. */
app.post("/api/run", async (req, res) => {
  const { actionIds, actionId, feedback, order } = (req.body ?? {}) as RunRequest;
  const c = getCompany();
  const revision = typeof feedback === "string" ? feedback.trim().slice(0, 1000) : "";
  const ids = actionIds?.length ? [...new Set(actionIds)].slice(0, 6) : actionId ? [actionId] : [];
  let batch: Action[] = [];
  for (const aid of ids) {
    const a = c.actions.find((x) => x.id === aid);
    if (!a) return res.status(404).json({ error: "Action not found" });
    if (a.status === "working") return res.status(409).json({ error: `"${a.title}" is already in progress` });
    if (a.status === "review") return res.status(409).json({ error: "Approve or reject its pending actions first." });
    const isRevision = !!revision && ids.length === 1 && !!a.deliverable;
    if (!isRevision) {
      const ds = depState(a, c.actions);
      if (!ds.ready) {
        if (ids.length === 1) return res.status(409).json({ error: `Waiting on: ${[...ds.waiting, ...ds.broken].map((d) => d.title).join(", ")}` });
        continue;
      }
    }
    if (batch.some((b) => b.deptId === a.deptId)) continue; // one order per department at a time
    batch.push(a);
  }
  if (ids.length && !batch.length) return res.status(409).json({ error: "None of those actions can start yet." });
  if (!batch.length && !order?.trim()) return res.status(400).json({ error: "Nothing to run" });
  if (busy) return res.status(409).json({ error: busyMsg() });
  busy = true;
  busyWith = "delivering orders";
  const io = openStream(res);
  const { send, onUsage, say } = io;
  const relay: Speaker = { kind: "relay" };
  const ceo: Speaker = { kind: "ceo" };

  try {
    let later: Action[] = [];
    if (!batch.length) {
      const text = order!.trim().slice(0, 2000);
      send({ type: "mission_start", missionId: id(), question: text });
      const plan = await engine.planOrder(c, text, onUsage);
      if ("reply" in plan) {
        send({ type: "route", reasoning: plan.reply, steps: [] });
        await say(relay, ceo, instant(plan.reply), { final: true });
        return;
      }
      const made: Action[] = [];
      for (const step of plan.steps) {
        const a = newAction(step, "queued", undefined, (step.dependsOn ?? []).map((i) => made[i]?.id).filter(Boolean));
        made.push(a);
        send({ type: "action", action: a });
      }
      batch = nextBatch(made.map((a) => a)).filter((a) => made.includes(a));
      if (!batch.length) batch = [made[0]];
      later = made.filter((a) => !batch.includes(a));
      send({ type: "route", reasoning: plan.reasoning, steps: batch.map((a) => ({ deptId: a.deptId, why: a.deliverableType })) });
    } else {
      if (revision && batch.length === 1) batch[0].feedback = revision;
      const names = batch.map((a) => c.departments.find((d) => d.id === a.deptId)?.name ?? "a former team");
      send({ type: "mission_start", missionId: id(), question: batch.length > 1 ? `${batch.length} orders in parallel: ${batch.map((a) => a.title).join(" · ")}` : batch[0].title });
      send({
        type: "route",
        reasoning: batch.length > 1 ? `${batch.length} orders are ready. I'll hand them to ${names.join(", ")} and they'll work in parallel.` : `Taking "${batch[0].title}" to ${names[0]}.`,
        steps: batch.map((a) => ({ deptId: a.deptId, why: a.deliverableType })),
      });
    }
    await runPipeline(c, batch, later, io, "CEO");
  } catch (err) {
    console.error(err);
    failWorking(batch, err);
    send({ type: "error", message: err instanceof Error ? err.message : String(err) });
    send({ type: "walk", to: "ceo" });
  } finally {
    busy = false;
    send({ type: "mission_end" });
    res.end();
  }
});

function failWorking(batch: Action[], err: unknown) {
  for (const a of batch) {
    if (a.status === "working") {
      a.status = "failed";
      a.error = err instanceof Error ? err.message : String(err);
    }
  }
  save();
  changed();
}

/** The work itself: hand over, produce in parallel, quality review (with one rework), sign-off, tools, report.
 *  Shared by CEO orders (streamed to the client) and standing orders (headless). */
async function runPipeline(c: Company, batch: Action[], later: Action[], io: IO, actor: string) {
  const { st, send, tick, say } = io;
  const relay: Speaker = { kind: "relay" };
  const ceo: Speaker = { kind: "ceo" };
  const policy = policyOf(c);
  const report: string[] = [];
  const fail = (a: Action, msg: string) => {
    a.status = "failed";
    a.error = msg;
    save();
    send({ type: "action", action: a });
    finishScheduled(a);
  };

  // Phase 1: hand over every order; each team starts producing right away (in parallel).
  interface Job {
    a: Action;
    dept: Department;
    assignee: string;
    isRevision: boolean;
    upstream: Upstream[];
    usage: OnUsage;
    workUsage: OnUsage;
    result: Promise<{ text?: string; err?: unknown }>;
  }
  const jobs: Job[] = [];
  for (const a of batch) {
    if (st.closed) break;
    const dept = c.departments.find((d) => d.id === a.deptId);
    if (!dept) {
      fail(a, "Department no longer exists");
      report.push(`⚠️ **${a.title}**: that department no longer exists.`);
      continue;
    }
    try {
      const isRevision = !!(a.feedback && a.deliverable);
      a.status = "working";
      a.error = undefined;
      a.toolCalls = (a.toolCalls ?? []).filter((t) => t.status === "done");
      send({ type: "action", action: a });
      save();

      const head: Speaker = { kind: "head", deptId: dept.id };
      send({ type: "walk", to: dept.id });
      const first = dept.head.name.split(" ")[0];
      const upstream: Upstream[] = (a.dependsOn ?? [])
        .map((depId) => c.actions.find((x) => x.id === depId))
        .filter((x): x is Action => !!x && !!x.deliverable)
        .map((x) => ({
          title: x.title,
          deliverableType: x.deliverableType,
          deptName: c.departments.find((d) => d.id === x.deptId)?.name ?? "another team",
          deliverable: x.deliverable!,
          toolResults: (x.toolCalls ?? []).filter((t) => t.status === "done").map((t) => `${describe(t)} → ${t.result}`),
        }));
      const builds = upstream.length ? ` It builds on ${upstream.map((u) => `**${u.title}**`).join(" and ")}, which I'm bringing along.` : "";
      await say(relay, head, instant(isRevision
        ? `${first}, the CEO reviewed "${a.title}" and wants a revision: "${a.feedback}". Can your team rework it?`
        : a.scheduleId
          ? `${first}, it's time for your standing order: **${a.title}**.`
          : `${first}, the CEO approved an order for you: **${a.title}**. ${a.brief}${builds}`));

      const blocked = budgetBlock(c, dept);
      if (blocked) {
        await say(head, relay, instant(capLine(blocked)));
        fail(a, `Budget: ${blocked}`);
        report.push(`⛔ **${a.title}**: ${blocked}. Raise the budget, then Retry.`);
        continue;
      }
      const usage = meter(dept, a, tick);
      const ko = await engine.kickoff(c, dept, a, usage);
      a.assignee = ko.assignee;
      await say(head, relay, instant(ko.reply));
      // AI employees hired through a backfill work (and are billed) at their own seniority.
      const member = memberOf(dept, ko.assignee);
      const workUsage = member?.seniority ? meter(dept, a, tick, memberHarness(dept, member)) : usage;

      send({ type: "work_start", actionId: a.id, deptId: dept.id, assignee: ko.assignee, title: a.title });
      const staff: Speaker = { kind: "staff", deptId: dept.id, name: ko.assignee };
      const result = say(staff, head, (d) => engine.produce(c, dept, a, ko.assignee, upstream, d, workUsage), {
        deliverable: { actionId: a.id, title: a.title, type: a.deliverableType },
      }).then(
        (text) => (send({ type: "work_end", actionId: a.id }), { text }),
        (err) => (send({ type: "work_end", actionId: a.id }), { err }),
      );
      jobs.push({ a, dept, assignee: ko.assignee, isRevision, upstream, usage, workUsage, result });
    } catch (err) {
      console.error(err);
      fail(a, err instanceof Error ? err.message : String(err));
      report.push(`⚠️ **${a.title}** failed: ${a.error}`);
    }
  }

  // Phase 2: collect each deliverable as it's ready: quality review, sign-off, tools, done.
  for (const job of jobs) {
    const { a, dept, assignee, isRevision, upstream, usage, workUsage } = job;
    const r = await job.result;
    if (r.err !== undefined || r.text === undefined) {
      console.error(r.err);
      fail(a, r.err instanceof Error ? r.err.message : String(r.err));
      report.push(`⚠️ **${a.title}** failed: ${a.error}`);
      continue;
    }
    try {
      let deliverable = r.text;
      const h = harnessOf(dept);
      const head: Speaker = { kind: "head", deptId: dept.id };
      const staff: Speaker = { kind: "staff", deptId: dept.id, name: assignee };
      const first = dept.head.name.split(" ")[0];
      if (jobs.length > 1) send({ type: "walk", to: dept.id });

      // Proof of done: the head (or the assignee's AI companion, as a peer review) checks the work against the brief, and sends it back once if it falls short.
      let qa: QaResult | undefined;
      const doer = memberOf(dept, assignee);
      const peer = doer ? companionOf(dept, doer) : undefined;
      const reviewer = peer && peer.kind !== "human" ? peer.name : headIsHuman(dept) ? `${dept.name} AI desk` : dept.head.name;
      if (policy.qaReview) {
        let rv = await engine.review(c, dept, a, deliverable, usage);
        let reworks = 0;
        if (!rv.pass && !budgetBlock(c, dept)) {
          await say(head, staff, instant(`${assignee.split(" ")[0]}, not yet. ${rv.fix}`));
          const keep = { feedback: a.feedback, deliverable: a.deliverable };
          a.feedback = `${reviewer}'s ${peer && reviewer === peer.name ? "peer" : "quality"} review: ${rv.fix}`;
          a.deliverable = deliverable;
          send({ type: "work_start", actionId: a.id, deptId: dept.id, assignee, title: `Rework: ${a.title}` });
          try {
            deliverable = await say(staff, head, (d) => engine.produce(c, dept, a, assignee, upstream, d, workUsage), {
              deliverable: { actionId: a.id, title: `${a.title} (rework)`, type: a.deliverableType },
            });
          } finally {
            send({ type: "work_end", actionId: a.id });
            a.feedback = keep.feedback;
            a.deliverable = keep.deliverable;
          }
          reworks = 1;
          rv = await engine.review(c, dept, a, deliverable, usage);
        }
        qa = { pass: rv.pass, checks: rv.checks, reworks, reviewer };
        audit({
          actor: dept.name,
          kind: "qa",
          text: `${reviewer} ${rv.pass ? "passed" : "flagged"} "${a.title}" (${rv.checks.filter((x) => x.met).length}/${rv.checks.length} checks${reworks ? ", after 1 rework" : ""}).`,
          deptId: dept.id,
          actionId: a.id,
        });
      }

      const signoff = await say(head, relay, (d) => engine.signoff(c, dept, a, assignee, deliverable, d, usage));
      a.deliverable = deliverable;
      a.signoff = signoff;
      const member = memberOf(dept, assignee);
      a.model = memberHarness(dept, member).model;
      a.qa = qa;
      // Cross-department sign-off: every head on the standing order approves before the CEO sees it.
      if (a.approvals?.length) {
        deliverable = await approvalChain(c, a, dept, assignee, upstream, deliverable, workUsage, io);
        a.deliverable = deliverable;
      }
      const held = (a.approvals ?? []).filter((x) => x.status !== "approved");
      if (member?.onboarding) {
        // Onboarding checklist: the first-week plan, then the first real task.
        const i = /first-week plan/i.test(a.deliverableType) ? 2 : a.scheduleId ? -1 : 3;
        if (i >= 0 && member.onboarding[i] && !member.onboarding[i].done) {
          member.onboarding[i].done = true;
          audit({ actor: dept.name, kind: "people", text: `${member.name} onboarding: ${member.onboarding[i].item.toLowerCase()} ("${a.title}").`, deptId: dept.id, actionId: a.id });
        }
      }

      let calls = [] as NonNullable<Action["toolCalls"]>;
      if (engine.mode === "demo" || Object.values(h.tools).some(Boolean)) {
        try {
          calls = (await engine.planTools(c, dept, a, deliverable, usage)).map((q) => gate(q, h, policy));
        } catch (err) {
          console.error("planTools failed", err);
        }
      }
      for (let i = 0; i < calls.length; i++) {
        if (calls[i].status === "approved") {
          const why = calls[i].reason ?? "";
          calls[i] = await execute(calls[i], dept); // allowlisted / policy-approved calls run right away
          audit({ actor: "Policy", kind: "auto_approve", text: `${describe(calls[i])} for ${dept.name}: ${why} → ${calls[i].status}.`, deptId: dept.id, actionId: a.id });
        } else if (calls[i].status === "blocked") {
          audit({ actor: "Policy", kind: "blocked", text: `Blocked ${describe(calls[i])} for ${dept.name}: ${calls[i].reason}`, deptId: dept.id, actionId: a.id });
        }
      }
      const auto = calls.filter((t) => t.status === "done");
      if (auto.length) {
        await say(head, relay, instant(`I also ran ${auto.map((t) => t.title.charAt(0).toLowerCase() + t.title.slice(1)).join(" and ")} (pre-approved by policy, sandbox) and attached the result.`));
      }
      // Emails go out from the agent who did the work, when they have an address.
      if (member?.email) for (const t of calls) if (t.kind === "email") t.input.from = member.email;
      a.toolCalls = [...(a.toolCalls ?? []), ...calls];
      const pending = calls.filter((t) => t.status === "needs_approval");
      const blockedCalls = calls.filter((t) => t.status === "blocked");

      a.status = pending.length || held.length ? "review" : "done";
      a.doneAt = new Date().toISOString();
      if (isRevision) a.revisions += 1;
      a.feedback = undefined;
      if (!isRevision) c.stats.actionsDone += 1;
      dept.memory.push({ question: `[Delivered] ${a.title}`, answer: `${assignee} produced the ${a.deliverableType}. ${signoff}`.slice(0, 600), at: a.doneAt });
      dept.memory = dept.memory.slice(-12);
      save();
      send({ type: "action", action: a });
      audit({ actor, kind: "run", text: `${dept.name} delivered "${a.title}" (${fmtUsd(a.costUsd ?? 0)} on ${a.model}).`, deptId: dept.id, actionId: a.id });
      if (pending.length) {
        notify({ kind: "approval", title: `✋ ${dept.name} needs your OK`, body: pending.map(describe).join("\n"), deptId: dept.id, actionId: a.id });
      }
      finishScheduled(a);
      if (!isRevision) {
        const h = await autoHandoff(c, dept, a, assignee).catch((e) => (console.error(e), undefined));
        if (h) report.push(`📤 ${assignee} handed the next step to **${h.to}** (human), written for ${toolLabel(memberOf(dept, h.to)?.human)}.`);
      }

      const kind = a.deliverableType.toLowerCase();
      const cost = a.costUsd ? ` Cost: ${fmtUsd(a.costUsd)} on ${a.model}.` : "";
      const qaNote = qa ? (qa.pass ? ` ✔ Passed ${first}'s review${qa.reworks ? " after one rework" : ""}.` : ` ⚠️ Didn't fully pass ${first}'s review: check the flagged items.`) : ` ${first} signed off.`;
      report.push(`📄 Delivered: **${a.title}**, ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} by ${assignee}${member?.profile ? " (AI hire)" : ""} (${dept.name}).${qaNote}${cost}`);
      if (a.approvals?.length) report.push(held.length
        ? `⏸️ Held before it reaches you: ${held.map((x) => (x.status === "pending" ? `waiting for ${x.head}` : `${x.head} asked for changes (${x.note})`)).join("; ")}.`
        : `✔ Approved by ${a.approvals.map((x) => x.head).join(" and ")} before it came to you.`);
      if (pending.length) report.push(`✋ Needs your OK before anything happens: ${pending.map(describe).join("; ")}. Approve or reject it on the Actions board.`);
      if (blockedCalls.length) report.push(`⛔ Blocked by guardrails: ${blockedCalls.map((t) => `${describe(t)} (${t.reason})`).join("; ")}`);
    } catch (err) {
      console.error(err);
      fail(a, err instanceof Error ? err.message : String(err));
      report.push(`⚠️ **${a.title}** failed: ${a.error}`);
    }
  }

  send({ type: "walk", to: "ceo" });
  if (later.length) report.push(`⏳ Next in the queue: ${later.map((q) => `**${q.title}**`).join(", ")}.`);
  if (jobs.length > 1) report.unshift(`${jobs.length} teams worked in parallel.`);
  if (report.length) await say(relay, ceo, instant(report.join("\n\n")));
  changed();
}

/** The heads listed on a standing order review the deliverable in turn (Zippy walks it to each office).
 *  AI heads review it against the brief and can send it back once; human heads approve it on the Actions board. */
async function approvalChain(c: Company, a: Action, home: Department, assignee: string, upstream: Upstream[], deliverable: string, workUsage: OnUsage, io: IO): Promise<string> {
  const { say, send, tick } = io;
  const relay: Speaker = { kind: "relay" };
  const staff: Speaker = { kind: "staff", deptId: home.id, name: assignee };
  const who = assignee.split(" ")[0];
  for (const ap of a.approvals ?? []) {
    const d = c.departments.find((x) => x.id === ap.deptId);
    ap.at = new Date().toISOString();
    if (!d) {
      ap.status = "approved";
      ap.note = "Department no longer exists; skipped.";
      continue;
    }
    ap.head = d.head.name;
    if (headIsHuman(d)) {
      ap.status = "pending";
      ap.note = undefined;
      notify({ kind: "approval", title: `✋ ${d.head.name} needs to approve "${a.title}"`, body: `${assignee}'s report waits for ${d.head.name.split(" ")[0]} before it goes to the CEO.`, deptId: d.id, actionId: a.id });
      continue;
    }
    if (d.id === home.id) {
      ap.status = "approved";
      ap.note = a.signoff;
      continue;
    }
    const head: Speaker = { kind: "head", deptId: d.id };
    const first = d.head.name.split(" ")[0];
    send({ type: "walk", to: d.id });
    await say(relay, head, instant(`${first}, ${who}'s **${a.title}** needs your approval before I take it to the CEO.`));
    const usage = meter(d, a, tick);
    let rv = await engine.review(c, d, a, deliverable, usage);
    if (!rv.pass && !budgetBlock(c, home)) {
      await say(head, staff, instant(`${who}, not yet. ${rv.fix}`));
      const keep = { feedback: a.feedback, deliverable: a.deliverable };
      a.feedback = `${d.head.name} (${d.name}) reviewed it before approving: ${rv.fix}`;
      a.deliverable = deliverable;
      send({ type: "work_start", actionId: a.id, deptId: home.id, assignee, title: `Rework for ${first}: ${a.title}` });
      try {
        deliverable = await say(staff, head, (dd) => engine.produce(c, home, a, assignee, upstream, dd, workUsage), {
          deliverable: { actionId: a.id, title: `${a.title} (rework for ${first})`, type: a.deliverableType },
        });
      } finally {
        send({ type: "work_end", actionId: a.id });
        a.feedback = keep.feedback;
        a.deliverable = keep.deliverable;
      }
      rv = await engine.review(c, d, a, deliverable, usage);
    }
    if (rv.pass) {
      ap.status = "approved";
      ap.note = await say(head, relay, (dd) => engine.signoff(c, d, a, assignee, deliverable, dd, usage));
    } else {
      ap.status = "changes";
      ap.note = rv.fix;
      await say(head, relay, instant(`I can't approve this yet: ${rv.fix} Hold it until ${who} fixes it.`));
    }
    ap.at = new Date().toISOString();
    audit({ actor: d.name, kind: "qa", text: `${d.head.name} ${ap.status === "approved" ? "approved" : "held back"} "${a.title}" by ${assignee}.`, deptId: d.id, actionId: a.id });
  }
  save();
  return deliverable;
}

/** A standing order's action finished (or failed): update the schedule and put the report in the CEO's inbox. */
function finishScheduled(a: Action) {
  if (!a.scheduleId) return;
  const c = getCompany();
  const s = c.schedules.find((x) => x.id === a.scheduleId);
  const dept = c.departments.find((d) => d.id === a.deptId);
  if (s) {
    s.lastStatus = a.status === "failed" ? "failed" : a.status === "review" ? "review" : "done";
    s.lastActionId = a.id;
  }
  const held = (a.approvals ?? []).filter((x) => x.status !== "approved");
  if (a.status === "failed") {
    notify({ kind: "failure", title: `⚠️ ${a.title} didn't run`, body: a.error, deptId: a.deptId, actionId: a.id });
  } else if (held.length) {
    // Not for the CEO yet: it reaches the inbox once every head has approved it.
    const asked = held.filter((x) => x.status === "changes");
    if (asked.length) notify({ kind: "escalation", title: `⏸️ ${a.title} is held`, body: asked.map((x) => `${x.head}: ${x.note}`).join("\n"), deptId: a.deptId, actionId: a.id });
  } else if (a.approvals?.length) {
    notify({ kind: "report", title: `${dept?.emoji ?? "📄"} ${a.title} · ✔ approved by ${a.approvals.map((x) => x.head.split(" ")[0]).join(" & ")}`, body: firstLines(a.deliverable ?? "", 3), deptId: a.deptId, actionId: a.id });
  } else {
    const flag = a.qa && !a.qa.pass ? " · ⚠️ review flags" : "";
    notify({ kind: "report", title: `${dept?.emoji ?? "📄"} ${a.title}${flag}`, body: firstLines(a.deliverable ?? "", 3), deptId: a.deptId, actionId: a.id });
  }
  save();
}

function firstLines(md: string, n: number) {
  return md
    .split("\n")
    .map((l) => l.replace(/[#*_>|`]/g, "").trim())
    .filter((l) => l && !/^-{3,}$/.test(l))
    .slice(1, n + 1)
    .join(" · ")
    .slice(0, 280);
}

// ---------------- standing orders (schedules) ----------------

const CADENCE_IDS: Cadence[] = ["daily", "weekdays", "weekly", "monthly"];

/** An owner who works for several teams gets every one of those heads as approvers by default. */
function defaultApprovers(c: Company, deptId: string, assignee?: string): string[] | undefined {
  const p = assignee ? c.departments.find((d) => d.id === deptId)?.team.find((t) => t.name === assignee) : undefined;
  return p?.supports?.length ? [deptId, ...p.supports] : undefined;
}

function sanitizeSchedule(raw: Record<string, unknown>, base?: Schedule): Omit<Schedule, "id" | "createdAt" | "nextRunAt" | "runs"> | string {
  const c = getCompany();
  const deptId = String(raw.deptId ?? base?.deptId ?? "");
  if (!c.departments.some((d) => d.id === deptId)) return "Pick a department.";
  const title = String(raw.title ?? base?.title ?? "").trim().slice(0, 120);
  if (!title) return "Give the standing order a title.";
  const brief = String(raw.brief ?? base?.brief ?? "").trim().slice(0, 1500);
  if (!brief) return "Describe what the report should cover.";
  const cadence = (CADENCE_IDS.includes(raw.cadence as Cadence) ? raw.cadence : base?.cadence ?? "daily") as Cadence;
  const time = /^\d{1,2}:\d{2}$/.test(String(raw.time ?? "")) ? String(raw.time) : base?.time ?? "08:00";
  const dow = Number(raw.dayOfWeek ?? base?.dayOfWeek ?? 1);
  const dom = Number(raw.dayOfMonth ?? base?.dayOfMonth ?? 1);
  return {
    deptId,
    title,
    brief,
    deliverableType: String(raw.deliverableType ?? base?.deliverableType ?? "Report").trim().slice(0, 40) || "Report",
    cadence,
    time,
    dayOfWeek: Number.isInteger(dow) && dow >= 0 && dow <= 6 ? dow : 1,
    dayOfMonth: Number.isInteger(dom) && dom >= 1 && dom <= 28 ? dom : 1,
    enabled: raw.enabled === undefined ? base?.enabled ?? true : !!raw.enabled,
    lastRunAt: base?.lastRunAt,
    lastActionId: base?.lastActionId,
    lastStatus: base?.lastStatus,
    assignee: raw.assignee === undefined ? base?.assignee : String(raw.assignee).trim().slice(0, 80) || undefined,
    approvers: Array.isArray(raw.approvers)
      ? [...new Set(raw.approvers.map(String).filter((id) => c.departments.some((d) => d.id === id)))]
      : base?.approvers ?? defaultApprovers(c, deptId, raw.assignee === undefined ? base?.assignee : String(raw.assignee)),
    basedOn: raw.basedOn === undefined ? base?.basedOn : c.actions.some((x) => x.id === raw.basedOn && x.deliverable) ? String(raw.basedOn) : undefined,
  };
}

app.post("/api/schedules", (req, res) => {
  const c = getCompany();
  if (c.schedules.length >= 40) return res.status(400).json({ error: "40 standing orders max." });
  const s = sanitizeSchedule(req.body ?? {});
  if (typeof s === "string") return res.status(400).json({ error: s });
  const full: Schedule = { ...s, id: id(), createdAt: new Date().toISOString(), nextRunAt: nextRun(s).toISOString(), runs: 0 };
  c.schedules.push(full);
  const dept = c.departments.find((d) => d.id === full.deptId);
  audit({ actor: "CEO", kind: "schedule", text: `New standing order for ${dept?.name}: "${full.title}" (${describeCadence(full)}).`, deptId: full.deptId });
  save();
  changed();
  res.json(full);
});

app.put("/api/schedules/:id", (req, res) => {
  const c = getCompany();
  const cur = c.schedules.find((x) => x.id === req.params.id);
  if (!cur) return res.status(404).json({ error: "Standing order not found" });
  const s = sanitizeSchedule(req.body ?? {}, cur);
  if (typeof s === "string") return res.status(400).json({ error: s });
  const wasEnabled = cur.enabled;
  Object.assign(cur, s, { nextRunAt: nextRun(s).toISOString() });
  const dept = c.departments.find((d) => d.id === cur.deptId);
  audit({ actor: "CEO", kind: "schedule", text: wasEnabled !== cur.enabled ? `${cur.enabled ? "Resumed" : "Paused"} "${cur.title}" (${dept?.name}).` : `Edited "${cur.title}" (${dept?.name}): ${describeCadence(cur)}.`, deptId: cur.deptId });
  save();
  changed();
  res.json(cur);
});

app.delete("/api/schedules/:id", (req, res) => {
  const c = getCompany();
  const cur = c.schedules.find((x) => x.id === req.params.id);
  if (!cur) return res.status(404).json({ error: "Standing order not found" });
  c.schedules = c.schedules.filter((x) => x.id !== cur.id);
  audit({ actor: "CEO", kind: "schedule", text: `Cancelled standing order "${cur.title}".`, deptId: cur.deptId });
  save();
  changed();
  res.json({ ok: true });
});

/** File the standing order's next action now. The client runs it (so the courier visibly delivers it). */
app.post("/api/schedules/:id/file", (req, res) => {
  const c = getCompany();
  const s = c.schedules.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: "Standing order not found" });
  if (c.actions.some((a) => a.scheduleId === s.id && (a.status === "queued" || a.status === "working"))) {
    return res.status(409).json({ error: "This standing order is already queued or running." });
  }
  const a = fileScheduled(s);
  audit({ actor: "CEO", kind: "schedule", text: `Ran "${s.title}" now (outside its schedule).`, deptId: s.deptId, actionId: a.id });
  res.json(a);
});

function fileScheduled(s: Schedule): Action {
  const a = newAction({ deptId: s.deptId, title: s.title, brief: s.brief, deliverableType: s.deliverableType }, "queued", `Standing order · ${describeCadence(s)}`);
  a.scheduleId = s.id;
  if (s.assignee) a.assignTo = s.assignee;
  if (s.basedOn && getCompany().actions.some((x) => x.id === s.basedOn && x.deliverable)) a.dependsOn = [s.basedOn];
  if (s.approvers?.length) a.approvals = s.approvers.map((deptId) => ({ deptId, head: getCompany().departments.find((d) => d.id === deptId)?.head.name ?? "Head", status: "pending" as const }));
  s.lastRunAt = new Date().toISOString();
  s.runs += 1;
  save();
  return a;
}

/** Every 20 seconds: run standing orders that are due. One at a time, when the courier is free.
 *  If the server was off, a missed run happens once on start-up (no backlog storm). */
async function schedulerTick() {
  flushHeld();
  const c = getCompany();
  const now = new Date();
  const due = c.schedules.filter((s) => s.enabled && new Date(s.nextRunAt) <= now);
  if (!due.length || busy) return;
  const s = due[0];
  s.nextRunAt = nextRun(s, now).toISOString();
  const dept = c.departments.find((d) => d.id === s.deptId);
  if (!dept) {
    s.enabled = false;
    save();
    return;
  }
  const blocked = budgetBlock(c, dept);
  if (blocked) {
    s.lastStatus = "skipped";
    s.lastRunAt = now.toISOString();
    notify({ kind: "failure", title: `⏭️ Skipped "${s.title}"`, body: `Not run: ${blocked}.`, deptId: dept.id });
    audit({ actor: "Scheduler", kind: "budget", text: `Skipped "${s.title}" (${dept.name}): ${blocked}.`, deptId: dept.id });
    save();
    changed();
    return;
  }
  const a = fileScheduled(s);
  busy = true;
  busyWith = `delivering a standing order (${s.title})`;
  broadcast({ type: "bg", running: true, title: s.title, deptId: dept.id });
  changed();
  try {
    await runPipeline(c, [a], [], headless(), "Scheduler");
  } catch (err) {
    console.error("scheduled run failed", err);
    failWorking([a], err);
    finishScheduled(a);
  } finally {
    busy = false;
    busyWith = "";
    broadcast({ type: "bg", running: false });
    changed();
  }
}
setInterval(() => void schedulerTick(), 20000);
setTimeout(() => void schedulerTick(), 3000);

// ---------------- people: seats, HR backfills, direct messages ----------------

function findPerson(deptId: string, name: string) {
  const c = getCompany();
  const d = c.departments.find((x) => x.id === deptId);
  return { c, d, p: d ? memberOf(d, decodeURIComponent(name)) : undefined };
}

const everyone = (c: Company) => c.departments.flatMap((d) => [d.head.name, ...d.team.map((t) => t.name)]).map((n) => n.toLowerCase());

/** Add a seat: a real (human) colleague, or an AI team member. */
app.post("/api/departments/:id/people", (req, res) => {
  const c = getCompany();
  const d = c.departments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: "Department not found" });
  const name = String(req.body?.name ?? "").trim().slice(0, 60);
  const role = String(req.body?.role ?? "").trim().slice(0, 60);
  if (!name || !role) return res.status(400).json({ error: "Name and role are required." });
  if (d.team.length >= MAX_SEATS) return res.status(400).json({ error: `A department has ${MAX_SEATS} seats max in this POC.` });
  if (everyone(c).includes(name.toLowerCase())) return res.status(400).json({ error: `${name} already works here.` });
  const p: Person = { name, role, kind: req.body?.kind === "human" ? "human" : "ai", status: "active", reportsTo: String(req.body?.reportsTo ?? "").trim().slice(0, 60) || undefined, hiredAt: new Date().toISOString() };
  const bad = applyAgentFields(c, p, req.body ?? {});
  if (bad) return res.status(400).json({ error: bad });
  d.team.push(p);
  if (typeof req.body?.companion === "string" && req.body.companion.trim()) {
    const bad = setCompanion(d, p, req.body.companion.trim());
    if (bad) {
      d.team.pop();
      return res.status(400).json({ error: bad });
    }
  }
  audit({ actor: "CEO", kind: "people", text: `Added ${name} (${role}, ${p.kind === "human" ? "human" : "AI"}${p.email ? `, ${p.email}` : ""}) to ${d.name}.`, deptId: d.id });
  save();
  changed();
  res.json(d);
});

/** Email, avatar, specialty and seniority of an agent. Returns an error message, or "" when fine. */
function applyAgentFields(c: Company, p: Person, body: Record<string, unknown>): string {
  const email = cleanEmail(body.email);
  if (email === null) return "That email address doesn't look right.";
  if (email && c.departments.some((x) => x.team.some((t) => t !== p && t.email === email))) return `${email} is already used by someone else.`;
  const avatar = cleanAvatar(body.avatar);
  if (avatar === null) return "The avatar must be a PNG/JPEG/WebP image under ~90 KB, or an emoji.";
  if (email !== undefined) p.email = email || undefined;
  if (avatar !== undefined) p.avatar = avatar || undefined;
  if (typeof body.focus === "string") p.focus = body.focus.trim().slice(0, 1500) || undefined;
  const human = cleanHuman(body.human, p.human);
  if (human) p.human = human;
  if (typeof body.seniority === "string" && SENIORITY.some((s) => s.level === body.seniority)) p.seniority = body.seniority as Seniority;
  if (body.seniority === "") p.seniority = undefined;
  const wp = cleanWorkplace(body.workplace, workplaceOf(c, p));
  if (wp === null) return "Working hours need at least one day and an end time after the start time.";
  if (wp) p.workplace = wp;
  if (typeof body.mode === "string" && TRUST.some((t) => t.mode === body.mode) && body.mode !== modeOf(p)) {
    audit({ actor: "CEO", kind: "people", text: `Moved ${p.name} from ${modeOf(p)} to ${body.mode} mode.` });
    p.mode = body.mode as Person["mode"];
  }
  return "";
}

/** Change a seat: mark the person as left (vacant), human/AI, reporting line, onboarding checklist. */
app.patch("/api/departments/:id/people/:name", (req, res) => {
  const { d, p } = findPerson(req.params.id, req.params.name);
  if (!d || !p) return res.status(404).json({ error: "Person not found" });
  const body = req.body ?? {};
  if (body.status === "vacant" && !isVacant(p)) {
    p.status = "vacant";
    p.vacatedAt = new Date().toISOString();
    p.chat = undefined;
    unpair(d, p.name);
    audit({ actor: "CEO", kind: "people", text: `${p.name} (${p.role}) left ${d.name}. Seat is open.`, deptId: d.id });
    notify({ kind: "alert", title: `🪑 ${d.name} is down one: ${p.role}`, body: `${p.name} left. People & HR can backfill the seat with an AI employee after a short interview.`, deptId: d.id });
  }
  if (body.kind === "human" || body.kind === "ai") p.kind = body.kind;
  if (typeof body.reportsTo === "string") {
    const to = body.reportsTo.trim();
    if (to && to !== "CEO" && (to === p.name || !personIn(d, to))) return res.status(400).json({ error: `${p.name} can only report to the head, a teammate or the CEO.` });
    if (to && to !== "CEO" && personIn(d, to)?.reportsTo === p.name) return res.status(400).json({ error: `${to} already reports to ${p.name}; that would be a loop.` });
    p.reportsTo = to && to !== d.head.name ? to : undefined;
  }
  if (typeof body.companion === "string") {
    const bad = setCompanion(d, p, body.companion.trim());
    if (bad) return res.status(400).json({ error: bad });
  }
  if (typeof body.role === "string" && body.role.trim()) p.role = body.role.trim().slice(0, 60);
  if (Array.isArray(body.supports)) {
    const all = getCompany().departments;
    const ids: string[] = [...new Set((body.supports as unknown[]).map(String))].filter((id) => id !== d.id && all.some((x) => x.id === id));
    const before = p.supports ?? [];
    p.supports = ids.length ? ids : undefined;
    syncApprovers(d, p, before);
    audit({ actor: "CEO", kind: "people", text: `${p.name} ${p.supports ? `also supports ${p.supports.map((id) => all.find((x) => x.id === id)?.name).join(", ")}` : "works for " + d.name + " only"}.`, deptId: d.id });
  }
  const bad = applyAgentFields(getCompany(), p, body);
  if (bad) return res.status(400).json({ error: bad });
  if ("companion" in body || "reportsTo" in body) audit({ actor: "CEO", kind: "people", text: `Wired ${p.name}: reports to ${managerOf(d, p)}${p.companion ? `, companion ${p.companion}` : ", no companion"}.`, deptId: d.id });
  if (["email", "avatar", "focus", "seniority", "role", "workplace", "human"].some((k) => k in body)) audit({ actor: "CEO", kind: "people", text: `Updated ${p.name}'s profile (${["role", "email", "avatar", "focus", "seniority", "workplace", "human"].filter((k) => k in body).map((k) => (k === "human" ? "responsibilities, skills & AI tool" : k)).join(", ")}).`, deptId: d.id });
  if (Number.isInteger(body.onboardingIndex) && p.onboarding?.[body.onboardingIndex]) {
    const item = p.onboarding[body.onboardingIndex];
    item.done = !item.done;
    audit({ actor: "CEO", kind: "people", text: `${p.name} onboarding: "${item.item}" ${item.done ? "done" : "reopened"}.`, deptId: d.id });
  }
  save();
  changed();
  res.json(d);
});

app.delete("/api/departments/:id/people/:name", (req, res) => {
  const { c, d, p } = findPerson(req.params.id, req.params.name);
  if (!d || !p) return res.status(404).json({ error: "Person not found" });
  d.team = d.team.filter((x) => x !== p);
  unpair(d, p.name);
  for (const t of d.team) if (t.reportsTo === p.name) t.reportsTo = undefined;
  for (const s of c.schedules) if (s.deptId === d.id && s.assignee === p.name) s.assignee = undefined;
  audit({ actor: "CEO", kind: "people", text: `Removed the ${p.role} seat (${p.name}) from ${d.name}.`, deptId: d.id });
  save();
  changed();
  res.json(d);
});

function hrOf(c: Company): Department | undefined {
  return c.departments.find((d) => d.recruiter);
}

/** One HR interview turn: ask the engine, record the line, charge HR. */
async function interviewTurn(c: Company, b: Backfill) {
  const hr = hrOf(c);
  const d = c.departments.find((x) => x.id === b.deptId);
  if (!hr || !d) throw new Error("People & HR or the department no longer exists.");
  const blocked = budgetBlock(c, hr);
  if (blocked) throw new Error(`HR can't continue: ${blocked}.`);
  const before = hr.spentUsd ?? 0;
  const t = await engine.interview(c, hr, d, b, meter(hr, undefined, () => {}));
  b.costUsd = (b.costUsd ?? 0) + Math.max(0, (hr.spentUsd ?? 0) - before);
  b.transcript.push({ from: "hr", text: t.say, at: new Date().toISOString(), topic: t.topic });
  b.covered = t.covered;
  b.ready = t.ready && MUST_COVER.every((x) => t.covered.includes(x));
}

/** Open a backfill for a vacant seat (or a brand-new seat): HR asks its first question. */
app.post("/api/backfills", async (req, res) => {
  const c = getCompany();
  const d = c.departments.find((x) => x.id === req.body?.deptId);
  if (!d) return res.status(404).json({ error: "Department not found" });
  const hr = hrOf(c);
  if (!hr) return res.status(400).json({ error: "There's no People & HR department to run the backfill." });
  const seat = String(req.body?.seat ?? "").trim();
  const p = seat ? memberOf(d, seat) : undefined;
  if (seat && !p) return res.status(404).json({ error: "Seat not found" });
  if (p && !isVacant(p)) return res.status(400).json({ error: `${p.name} is still here. Mark them as left first.` });
  if (!p && d.team.length >= 4) return res.status(400).json({ error: "A department has 4 seats max in this POC." });
  const open = c.backfills.find((b) => b.deptId === d.id && b.seat === (p?.name ?? "") && (b.status === "interviewing" || b.status === "drafted"));
  if (open && p) return res.json(open);
  const role = p?.role ?? (String(req.body?.role ?? "").trim().slice(0, 60) || "Team member");
  const interviewer = hr.team.find((t) => !isVacant(t) && /talent|recruit|people/i.test(t.role))?.name ?? hr.head.name;
  const b: Backfill = { id: id(), deptId: d.id, seat: p?.name ?? "", role, status: "interviewing", interviewer, transcript: [], covered: [], ready: false, createdAt: new Date().toISOString() };
  try {
    await interviewTurn(c, b);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
  c.backfills.push(b);
  c.backfills = c.backfills.slice(-30);
  audit({ actor: "People & HR", kind: "people", text: `${interviewer} opened a backfill for ${p ? `${p.name}'s seat` : `a new ${role} seat`} in ${d.name}.`, deptId: d.id });
  save();
  changed();
  res.json(b);
});

app.post("/api/backfills/:id/answer", async (req, res) => {
  const c = getCompany();
  const b = c.backfills.find((x) => x.id === req.params.id);
  if (!b || b.status !== "interviewing") return res.status(404).json({ error: "No interview in progress." });
  const text = String(req.body?.text ?? "").trim().slice(0, 6000);
  if (!text) return res.status(400).json({ error: "Type an answer (or 'skip')." });
  b.transcript.push({ from: "ceo", text, at: new Date().toISOString() });
  try {
    await interviewTurn(c, b);
  } catch (err) {
    b.transcript.pop();
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
  save();
  res.json(b);
});

/** HR writes the role profile from the interview. */
app.post("/api/backfills/:id/draft", async (req, res) => {
  const c = getCompany();
  const b = c.backfills.find((x) => x.id === req.params.id);
  if (!b || (b.status !== "interviewing" && b.status !== "drafted")) return res.status(404).json({ error: "No interview to draft from." });
  const hr = hrOf(c);
  const d = c.departments.find((x) => x.id === b.deptId);
  if (!hr || !d) return res.status(400).json({ error: "People & HR or the department no longer exists." });
  if (!b.transcript.some((l) => l.from === "ceo")) return res.status(400).json({ error: "Answer at least one question first." });
  const blocked = budgetBlock(c, hr);
  if (blocked) return res.status(400).json({ error: `HR can't continue: ${blocked}.` });
  try {
    const before = hr.spentUsd ?? 0;
    const out = await engine.draftProfile(c, hr, d, b, meter(hr, undefined, () => {}));
    b.costUsd = (b.costUsd ?? 0) + Math.max(0, (hr.spentUsd ?? 0) - before);
    b.profile = sanitizeProfile(out.profile, emptyProfile(b.role, d.head.name));
    let name = out.name.trim().slice(0, 60) || "Alex Rivera";
    if (everyone(c).includes(name.toLowerCase())) name = `${name.split(" ")[0]} ${["Rivera", "Haddad", "Okoro", "Lund"][c.backfills.length % 4]}`;
    b.suggestedName = name;
    b.status = "drafted";
    audit({ actor: "People & HR", kind: "people", text: `${b.interviewer} drafted the ${b.profile.title} role profile for ${d.name} (${b.profile.duties.length} recurring duties).`, deptId: d.id });
    save();
    res.json(b);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.put("/api/backfills/:id/profile", (req, res) => {
  const c = getCompany();
  const b = c.backfills.find((x) => x.id === req.params.id);
  if (!b?.profile || b.status !== "drafted") return res.status(404).json({ error: "No drafted profile." });
  b.profile = sanitizeProfile(req.body?.profile, b.profile);
  if (typeof req.body?.name === "string" && req.body.name.trim()) b.suggestedName = req.body.name.trim().slice(0, 60);
  save();
  res.json(b);
});

/** The AI employee takes the seat: profile, reporting line, seniority, standing orders, first-week plan. */
app.post("/api/backfills/:id/onboard", (req, res) => {
  const c = getCompany();
  const b = c.backfills.find((x) => x.id === req.params.id);
  if (!b?.profile || b.status !== "drafted") return res.status(404).json({ error: "Draft the role profile first." });
  const d = c.departments.find((x) => x.id === b.deptId);
  if (!d) return res.status(404).json({ error: "Department not found" });
  if (req.body?.profile) b.profile = sanitizeProfile(req.body.profile, b.profile);
  const name = String(req.body?.name ?? b.suggestedName ?? "").trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: "Name the new hire." });
  if (everyone(c).filter((n) => n !== b.seat.toLowerCase()).includes(name.toLowerCase())) return res.status(400).json({ error: `${name} already works here. Pick another name.` });
  const level = (SENIORITY.find((s) => s.level === req.body?.seniority)?.level ?? "mid") as Seniority;
  const pr = b.profile;
  const old = b.seat ? memberOf(d, b.seat) : undefined;
  if (b.seat && (!old || !isVacant(old))) return res.status(400).json({ error: "That seat is no longer vacant." });
  if (!old && d.team.length >= 4) return res.status(400).json({ error: "A department has 4 seats max in this POC." });
  const now = new Date().toISOString();
  const hire: Person = {
    name,
    role: pr.title,
    kind: "ai",
    status: "active",
    reportsTo: pr.reportsTo,
    profile: pr,
    seniority: level,
    hiredAt: now,
    replaced: old?.name,
    onboarding: ONBOARDING.map((item, i) => ({ item, done: i === 0 })),
    chat: [],
  };
  if (old) d.team[d.team.indexOf(old)] = hire;
  else d.team.push(hire);

  // Recurring duties become standing orders owned by the new hire.
  const pick: number[] = Array.isArray(req.body?.duties) ? req.body.duties.filter((i: unknown) => Number.isInteger(i)) : pr.duties.map((_, i) => i);
  let made = 0;
  for (const i of pick) {
    const du = pr.duties[i];
    if (!du || c.schedules.length >= 40) continue;
    const s = sanitizeSchedule({ ...du, deptId: d.id, title: `${du.title} (${name.split(" ")[0]})`, assignee: name });
    if (typeof s === "string") continue;
    c.schedules.push({ ...s, id: id(), createdAt: now, nextRunAt: nextRun(s).toISOString(), runs: 0 });
    made++;
  }
  if (made || !pr.duties.length) hire.onboarding![1].done = true;
  for (const s of c.schedules) if (s.deptId === d.id && old && s.assignee === old.name) s.assignee = name;

  // Proof they understood the job: a first-week plan, reviewed by the head before it reaches the CEO.
  const mgr = managerOf(d, hire);
  const a = newAction(
    {
      deptId: d.id,
      title: `First-week plan: ${name}`,
      brief: `${name} just took over the ${pr.title} seat${old ? ` from ${old.name}` : ""}. Write a first-week plan that proves you understood the role: your purpose, what you own, your recurring work with timing, the handover items you are picking up with next steps, what you decide alone vs escalate to ${mgr}, and how ${mgr} will judge your work.`,
      deliverableType: "First-week plan",
    },
    "queued",
    `Onboarding · ${name}`,
  );
  a.assignTo = name;

  b.status = "onboarded";
  b.hiredName = name;
  const hr = hrOf(c);
  hr?.memory.push({ question: `[Backfill] ${pr.title} in ${d.name}`, answer: `Interviewed the CEO and onboarded ${name} (${seniorityOf(level).label}, AI)${old ? ` to replace ${old.name}` : ""}. Reports to ${mgr}.`, at: now });
  if (hr) hr.memory = hr.memory.slice(-12);
  audit({ actor: "CEO", kind: "hire", text: `Hired ${name} (${seniorityOf(level).label} ${pr.title}, AI) into ${d.name}${old ? `, replacing ${old.name}` : ""}. Reports to ${mgr}. ${made} standing order${made === 1 ? "" : "s"} created.`, deptId: d.id, actionId: a.id });
  notify({ kind: "hire", title: `🎉 ${name} joined ${d.name}`, body: `${pr.title}, reporting to ${mgr}. First-week plan is on its way.`, deptId: d.id, actionId: a.id });
  save();
  changed();
  res.json({ dept: d, backfill: b, actionId: a.id });
});

app.post("/api/backfills/:id/cancel", (req, res) => {
  const c = getCompany();
  const b = c.backfills.find((x) => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: "Backfill not found" });
  if (b.status !== "onboarded") b.status = "cancelled";
  save();
  changed();
  res.json(b);
});

/** The CEO messages a team member directly. Requests become orders for them; out-of-scope asks go to their manager. */
app.post("/api/departments/:id/people/:name/chat", async (req, res) => {
  const { c, d, p } = findPerson(req.params.id, req.params.name);
  if (!d || !p) return res.status(404).json({ error: "Person not found" });
  if (isVacant(p)) return res.status(400).json({ error: "That seat is empty." });
  if (isHuman(p)) return res.status(400).json({ error: `${p.name} is a human colleague; message them in your usual tools.` });
  const message = String(req.body?.message ?? "").trim().slice(0, 2000);
  if (!message) return res.status(400).json({ error: "Type a message." });
  const blocked = budgetBlock(c, d);
  if (blocked) return res.status(400).json({ error: `${p.name} can't reply: ${blocked}.` });
  try {
    const history = p.chat ?? [];
    const out = await engine.chat(c, d, p, history, message, meter(d, undefined, () => {}, memberHarness(d, p)));
    const now = new Date().toISOString();
    const mine = { from: "ceo" as const, text: message, at: now };
    const theirs: NonNullable<Person["chat"]>[number] = { from: "them", text: out.reply, at: now };
    let action: Action | undefined;
    if (out.task) {
      action = newAction({ deptId: d.id, title: out.task.title, brief: out.task.brief, deliverableType: out.task.deliverableType }, "queued", `Direct message to ${p.name}`);
      action.assignTo = p.name;
      theirs.actionId = action.id;
      audit({ actor: "CEO", kind: "run", text: `Asked ${p.name} (${d.name}) directly: "${action.title}".`, deptId: d.id, actionId: action.id });
    }
    if (out.escalate) {
      theirs.escalated = true;
      const mgr = managerOf(d, p);
      notify({ kind: "escalation", title: `🙋 ${p.name} escalated to ${mgr}`, body: out.escalate, deptId: d.id });
      audit({ actor: d.name, kind: "people", text: `${p.name} escalated to ${mgr}: ${out.escalate}`, deptId: d.id });
      void escalateToHuman(c, d, p, out.escalate, `The CEO wrote to ${p.name}: "${message}"`);
    }
    p.chat = [...history, mine, theirs].slice(-30);
    save();
    if (action) changed();
    res.json({ dept: d, action });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ---------------- outside conversations: an AI agent handles a contact like a human agent would ----------------

function findThread(id: string) {
  const c = getCompany();
  const t = (c.threads ?? []).find((x) => x.id === id);
  const d = t && c.departments.find((x) => x.id === t.deptId);
  const p = t && d?.team.find((x) => x.name === t.agent);
  return { c, t, d, p };
}

const minsSince = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));

/** Mark an agent message as gone out, and record the first-response time. */
function markSent(t: Thread, m: ThreadMsg) {
  m.status = "sent";
  m.at = new Date().toISOString();
  if (t.firstResponseMins === undefined) {
    const firstIn = t.messages.find((x) => x.from === "contact");
    if (firstIn) t.firstResponseMins = minsSince(firstIn.at);
  }
  if (t.status !== "escalated") t.status = "waiting";
}

/** The agent reads the thread and answers; the trust ladder decides whether it goes out or waits. */
async function agentTurn(c: Company, d: Department, p: Person, t: Thread) {
  const out = await engine.reply(c, d, p, t, meter(d, undefined, () => {}, memberHarness(d, p)));
  const lastIn = [...t.messages].reverse().find((m) => m.from === "contact")?.text ?? "";
  const qa = scoreReply(c, p, t, out.reply, !!out.escalate);
  const m: ThreadMsg = { from: "agent", text: out.reply, at: new Date().toISOString(), qa, status: "draft", learned: out.learned };
  const mode = modeOf(p);
  const sensitive = isSensitive(lastIn);
  if (out.escalate) {
    m.escalated = out.escalate;
    t.status = "escalated";
    const mgr = managerOf(d, p);
    notify({ kind: "escalation", title: `🙋 ${p.name} escalated a conversation to ${mgr}`, body: `${out.escalate} (thread: "${t.subject}")`, deptId: d.id });
    audit({ actor: d.name, kind: "people", text: `${p.name} escalated "${t.subject}" (${t.contact.name}) to ${mgr}: ${out.escalate}`, deptId: d.id });
    void escalateToHuman(c, d, p, out.escalate, `Conversation "${t.subject}" with ${t.contact.name}${t.contact.org ? ` (${t.contact.org})` : ""}:\n${t.messages.slice(-6).map((x) => `${x.from === "contact" ? t.contact.name : p.name}: ${x.text}`).join("\n\n")}`);
  }
  const send = mode === "autonomous" ? !out.escalate : mode === "assisted" ? !out.escalate && !sensitive && qa.score >= 80 : false;
  if (!send) m.why = mode === "shadow" ? "Shadow mode: every reply waits for a supervisor." : out.escalate ? "Escalated: a supervisor checks the holding reply." : sensitive ? "Sensitive topic: a supervisor checks it." : `QA ${qa.score} is under 80.`;
  t.messages.push(m);
  if (send) {
    if (availability(workplaceOf(c, p)).online) markSent(t, m);
    else {
      m.status = "held";
      m.why = `Outside working hours: goes out at the start of ${p.name.split(" ")[0]}'s next shift.`;
    }
  }
  if (!send) notify({ kind: "approval", title: `✉️ ${p.name} drafted a reply to ${t.contact.name}`, body: `"${t.subject}" · QA ${qa.score} · ${m.why}`, deptId: d.id });
}

/** Held replies go out when the agent's shift starts (called by the scheduler). */
function flushHeld() {
  const c = getCompany();
  let n = 0;
  for (const t of c.threads ?? []) {
    const d = c.departments.find((x) => x.id === t.deptId);
    const p = d?.team.find((x) => x.name === t.agent);
    if (!p || !availability(workplaceOf(c, p)).online) continue;
    for (const m of t.messages) if (m.status === "held") (markSent(t, m), n++);
  }
  if (n) (save(), changed());
}

/** A contact writes in (simulated): new thread, handled by one agent. */
// ---------------- handoffs: AI teammates hand work to human colleagues, in the format their AI tool needs ----------------

async function makeHandoff(c: Company, d: Department, from: string, to: Person, task: string, context: string, source: Handoff["source"], actionId?: string): Promise<Handoff> {
  const fp = memberOf(d, from);
  const packet = await engine.handoff(c, d, from, to, task, context, meter(d, undefined, () => {}, memberHarness(d, fp)));
  const h: Handoff = { id: id(), deptId: d.id, to: to.name, from, createdAt: new Date().toISOString(), status: "open", packet, source, actionId };
  c.handoffs = [...(c.handoffs ?? []), h].slice(-200);
  audit({ actor: d.name, kind: "people", text: `${from} handed "${packet.title}" to ${to.name} (human, ${toolLabel(to.human)}).`, deptId: d.id, actionId });
  notify({ kind: "report", title: `📤 ${from} handed work to ${to.name}`, body: `"${packet.title}" · formatted for ${toolLabel(to.human)}`, deptId: d.id });
  save();
  changed();
  return h;
}

/** After a delivery: if the work touches a human's responsibilities, the AI teammate hands them the next step. */
async function autoHandoff(c: Company, d: Department, a: Action, assignee: string): Promise<Handoff | undefined> {
  // Who the next step goes to: the assignee's human companion, else the human whose responsibilities it touches, else a human head signs it off.
  const member = memberOf(d, assignee);
  const buddy = member ? companionOf(d, member) : undefined;
  const to = buddy?.kind === "human" ? buddy : matchHuman(d, `${a.title} ${a.brief}`) ?? (headIsHuman(d) ? headAsPerson(d) : undefined);
  if (!to || budgetBlock(c, d)) return undefined;
  if ((c.handoffs ?? []).some((h) => h.actionId === a.id)) return undefined;
  const why = to === buddy ? `Your part in "${a.title}" (you are ${assignee.split(" ")[0]}'s companion)` : isHead(d, to.name) ? `Review and sign off "${a.title}"` : `Your part in "${a.title}"`;
  return makeHandoff(
    c, d, assignee, to,
    why,
    `The brief was: ${a.brief}\n\n${a.deliverableType} delivered by ${assignee}:\n${(a.deliverable ?? "").slice(0, 4000)}`,
    "auto", a.id,
  );
}

/** Pair two people (mutual). "" unpairs. The head can be several people's companion. */
function setCompanion(d: Department, p: Person, name: string): string {
  if (!name) {
    unpair(d, p.name);
    return "";
  }
  const other = personIn(d, name);
  if (!other || other.name === p.name) return "Pick a teammate or the head as companion.";
  if (other.status === "vacant") return `${other.name}'s seat is vacant.`;
  unpair(d, p.name);
  p.companion = other.name;
  const mate = d.team.find((t) => t.name === other.name);
  if (mate) {
    if (mate.companion) unpair(d, mate.name);
    mate.companion = p.name;
  }
  return "";
}

function unpair(d: Department, name: string) {
  const me = d.team.find((t) => t.name === name);
  if (me) me.companion = undefined;
  for (const t of d.team) if (t.companion === name) t.companion = undefined;
}

/** An escalation whose manager is a human becomes a handoff to them (the AI keeps working; the human decides). */
async function escalateToHuman(c: Company, d: Department, p: Person, what: string, context: string) {
  const mgr = personIn(d, managerOf(d, p));
  if (!mgr || mgr.kind !== "human") return;
  try {
    await makeHandoff(c, d, p.name, mgr, `Decide: ${what}`.slice(0, 300), context, "auto");
  } catch (e) {
    console.error(e);
  }
}

/** Edit the department head: AI or human, title, email, avatar, personality (AI) or profile (human). */
app.patch("/api/departments/:id/head", (req, res) => {
  const c = getCompany();
  const d = c.departments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: "Department not found" });
  const b = req.body ?? {};
  const email = cleanEmail(b.email);
  if (email === null) return res.status(400).json({ error: "That email address doesn't look right." });
  const avatar = cleanAvatar(b.avatar);
  if (avatar === null) return res.status(400).json({ error: "The avatar must be a PNG/JPEG/WebP image under ~90 KB, or an emoji." });
  const was = d.head.kind ?? "ai";
  if (b.kind === "human" || b.kind === "ai") d.head.kind = b.kind === "human" ? "human" : undefined;
  if (typeof b.title === "string" && b.title.trim()) d.head.title = b.title.trim().slice(0, 60);
  if (typeof b.personality === "string" && b.personality.trim()) d.head.personality = b.personality.trim().slice(0, 1500);
  if (email !== undefined) d.head.email = email || undefined;
  if (avatar !== undefined) d.head.avatar = avatar || undefined;
  const human = cleanHuman(b.human, d.head.human);
  if (human) d.head.human = human;
  const now = d.head.kind ?? "ai";
  if (was === "human" && now === "ai") {
    const waiting = c.actions.filter((a) => a.approvals?.some((x) => x.deptId === d.id && x.status === "pending"));
    void (async () => {
      for (const a of waiting) await aiApprove(a, d.id).catch((e) => console.error("AI approval failed", e));
    })();
  }
  if (was !== now) for (const a of c.actions) for (const x of a.approvals ?? []) if (x.deptId === d.id && x.status === "pending") x.head = d.head.name;
  audit({ actor: "CEO", kind: "people", text: was !== now ? `${d.head.name} (${d.name} head) is now ${now === "human" ? "a human: the AI desk speaks for them and sends them sign-offs and escalations" : "an AI agent"}.` : `Updated ${d.head.name}'s profile (${d.name} head).`, deptId: d.id });
  save();
  changed();
  res.json(d);
});

app.post("/api/handoffs", async (req, res) => {
  const c = getCompany();
  const d = c.departments.find((x) => x.id === req.body?.deptId);
  const to = d ? personIn(d, req.body?.to) : undefined;
  if (!d || !to) return res.status(404).json({ error: "Person not found" });
  if (!isHuman(to) || isVacant(to)) return res.status(400).json({ error: "Handoffs go to human colleagues." });
  const task = String(req.body?.task ?? "").trim().slice(0, 2000);
  if (!task) return res.status(400).json({ error: "Say what needs handing over." });
  const from = assignable(d).find((t) => t.name === req.body?.from)?.name ?? d.head.name;
  const blocked = budgetBlock(c, d);
  if (blocked) return res.status(400).json({ error: `${from} can't prepare it: ${blocked}.` });
  try {
    const recent = d.memory.length ? `Recent work in ${d.name}:\n` + d.memory.slice(-4).map((m) => `- ${m.question.replace(/^\[(Delivered|Human)\]\s*/, "")}: ${m.answer}`).join("\n") : "";
    res.json(await makeHandoff(c, d, from, to, task, String(req.body?.context ?? "").slice(0, 4000) || recent, "manual"));
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

/** The human closes a handoff (optionally saying what came back); the team remembers the result. */
app.post("/api/handoffs/:id/status", (req, res) => {
  const c = getCompany();
  const h = (c.handoffs ?? []).find((x) => x.id === req.params.id);
  if (!h) return res.status(404).json({ error: "Handoff not found" });
  const d = c.departments.find((x) => x.id === h.deptId);
  if (req.body?.status === "done") {
    h.status = "done";
    h.doneAt = new Date().toISOString();
    h.result = String(req.body?.result ?? "").trim().slice(0, 2000) || undefined;
    if (d) {
      d.memory.push({ question: `[Human] ${h.to}: ${h.packet.title}`, answer: h.result ? `Result: ${h.result}`.slice(0, 600) : "Done.", at: h.doneAt });
      d.memory = d.memory.slice(-12);
    }
    audit({ actor: h.to, kind: "people", text: `${h.to} finished "${h.packet.title}"${h.result ? `: ${h.result.slice(0, 120)}` : "."}`, deptId: h.deptId });
  } else if (req.body?.status === "open") {
    h.status = "open";
    h.doneAt = undefined;
  } else if (req.body?.status === "delete") {
    c.handoffs = (c.handoffs ?? []).filter((x) => x !== h);
  }
  save();
  changed();
  res.json(h);
});

app.post("/api/threads", async (req, res) => {
  const c = getCompany();
  const b = req.body ?? {};
  const d = c.departments.find((x) => x.id === b.deptId);
  const p = d?.team.find((x) => x.name === b.agent);
  if (!d || !p) return res.status(404).json({ error: "Agent not found" });
  if (isVacant(p) || isHuman(p)) return res.status(400).json({ error: "Pick an AI agent." });
  const name = String(b.contact?.name ?? "").trim().slice(0, 60);
  const email = cleanEmail(b.contact?.email);
  const text = String(b.text ?? "").trim().slice(0, 4000);
  if (!name || !text) return res.status(400).json({ error: "The contact's name and message are required." });
  if (email === null) return res.status(400).json({ error: "That contact email doesn't look right." });
  const blocked = budgetBlock(c, d);
  if (blocked) return res.status(400).json({ error: `${p.name} can't reply: ${blocked}.` });
  const now = new Date().toISOString();
  const t: Thread = {
    id: crypto.randomUUID().slice(0, 8),
    deptId: d.id,
    agent: p.name,
    contact: { name, email: email || `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`, org: String(b.contact?.org ?? "").trim().slice(0, 60) || undefined },
    channel: b.channel === "chat" ? "chat" : "email",
    subject: String(b.subject ?? "").trim().slice(0, 120) || text.split(/[.?!\n]/)[0].slice(0, 80),
    status: "open",
    messages: [{ from: "contact", text, at: now }],
    createdAt: now,
    slaMins: workplaceOf(c, p).slaMins,
  };
  c.threads = [t, ...(c.threads ?? [])].slice(0, 200);
  try {
    await agentTurn(c, d, p, t);
    save();
    changed();
    res.json(t);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** The contact writes again in the same thread. */
app.post("/api/threads/:id/inbound", async (req, res) => {
  const { c, t, d, p } = findThread(req.params.id);
  if (!t || !d || !p) return res.status(404).json({ error: "Conversation not found" });
  const text = String(req.body?.text ?? "").trim().slice(0, 4000);
  if (!text) return res.status(400).json({ error: "Type the contact's message." });
  const blocked = budgetBlock(c, d);
  if (blocked) return res.status(400).json({ error: `${p.name} can't reply: ${blocked}.` });
  for (const m of t.messages) if (m.status === "draft") (m.status = "discarded"); // superseded
  t.messages.push({ from: "contact", text, at: new Date().toISOString() });
  if (t.status === "resolved") t.status = "open";
  try {
    await agentTurn(c, d, p, t);
    save();
    changed();
    res.json(t);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** Supervisor approves the latest draft (optionally edited). Edits become corrections the agent learns from. */
app.post("/api/threads/:id/send", (req, res) => {
  const { c, t, d, p } = findThread(req.params.id);
  if (!t || !d || !p) return res.status(404).json({ error: "Conversation not found" });
  const m = [...t.messages].reverse().find((x) => x.from === "agent" && (x.status === "draft" || x.status === "held"));
  if (!m) return res.status(400).json({ error: "Nothing waiting to send." });
  const text = typeof req.body?.text === "string" ? req.body.text.trim().slice(0, 6000) : m.text;
  if (!text) return res.status(400).json({ error: "The reply is empty." });
  // Hard guardrail: an AI agent never tells a contact it's a person, whoever wrote the text.
  if (scoreReply(c, p, t, text, !!m.escalated).checks.some((x) => x.name === "Honest when asked if human" && !x.pass)) {
    return res.status(400).json({ error: `${t.contact.name.split(" ")[0]} asked if they're talking to a person. ${p.name.split(" ")[0]}'s reply must say it's an AI assistant.` });
  }
  if (m.status === "draft") {
    m.reviewed = true;
    if (text !== m.text.trim()) {
      m.edited = true;
      p.corrections = [...(p.corrections ?? []), { at: new Date().toISOString(), before: m.text, after: text }].slice(-20);
      m.text = text;
      m.qa = scoreReply(c, p, t, text, !!m.escalated);
    }
  }
  markSent(t, m);
  m.why = undefined;
  audit({ actor: "CEO", kind: "people", text: `Sent ${p.name}'s reply to ${t.contact.name} ("${t.subject}")${m.edited ? " after editing it" : ""}.`, deptId: d.id });
  save();
  changed();
  res.json(t);
});

app.post("/api/threads/:id/discard", (req, res) => {
  const { t, d, p } = findThread(req.params.id);
  if (!t || !d || !p) return res.status(404).json({ error: "Conversation not found" });
  const m = [...t.messages].reverse().find((x) => x.from === "agent" && (x.status === "draft" || x.status === "held"));
  if (!m) return res.status(400).json({ error: "Nothing waiting." });
  m.status = "discarded";
  m.reviewed = true;
  audit({ actor: "CEO", kind: "people", text: `Discarded ${p.name}'s draft to ${t.contact.name} ("${t.subject}").`, deptId: d.id });
  save();
  changed();
  res.json(t);
});

app.post("/api/threads/:id/status", (req, res) => {
  const { t } = findThread(req.params.id);
  if (!t) return res.status(404).json({ error: "Conversation not found" });
  const s = req.body?.status;
  if (s !== "resolved" && s !== "open") return res.status(400).json({ error: "status must be resolved or open" });
  t.status = s;
  save();
  changed();
  res.json(t);
});

// ---------------- policy, inbox, audit ----------------

app.put("/api/policy", (req, res) => {
  const c = getCompany();
  const r = (req.body ?? {}) as Partial<Policy>;
  const num = (v: unknown, def: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const before = policyOf(c);
  const next: Policy = {
    monthlyBudgetUsd: num(r.monthlyBudgetUsd, before.monthlyBudgetUsd, 0, 1_000_000),
    alertAtPct: Math.round(num(r.alertAtPct, before.alertAtPct, 10, 100)),
    autoApprovePurchaseUsd: num(r.autoApprovePurchaseUsd, before.autoApprovePurchaseUsd, 0, 100_000),
    internalEmailDomains: Array.isArray(r.internalEmailDomains)
      ? r.internalEmailDomains.map((x) => String(x).trim().toLowerCase().replace(/^@/, "")).filter((x) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(x)).slice(0, 10)
      : before.internalEmailDomains,
    qaReview: r.qaReview === undefined ? before.qaReview : !!r.qaReview,
  };
  const diffs: string[] = [];
  if (before.monthlyBudgetUsd !== next.monthlyBudgetUsd) diffs.push(`company budget ${fmtUsd(before.monthlyBudgetUsd)} → ${fmtUsd(next.monthlyBudgetUsd)}/month`);
  if (before.alertAtPct !== next.alertAtPct) diffs.push(`alert at ${next.alertAtPct}%`);
  if (before.autoApprovePurchaseUsd !== next.autoApprovePurchaseUsd) diffs.push(`auto-approve purchases up to ${fmtUsd(next.autoApprovePurchaseUsd)}`);
  if (before.internalEmailDomains.join() !== next.internalEmailDomains.join()) diffs.push(`internal email domains: ${next.internalEmailDomains.join(", ") || "none"}`);
  if (before.qaReview !== next.qaReview) diffs.push(`quality review ${next.qaReview ? "on" : "off"}`);
  c.policy = next;
  // A raised budget re-arms the alerts.
  if (next.monthlyBudgetUsd > before.monthlyBudgetUsd && c.alerts) {
    delete c.alerts["company:100"];
    delete c.alerts["company:alert"];
  }
  if (diffs.length) audit({ actor: "CEO", kind: "policy", text: `Policy: ${diffs.join("; ")}.` });
  save();
  changed();
  res.json(next);
});

app.post("/api/inbox/read", (req, res) => {
  const c = getCompany();
  const ids: string[] | undefined = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : undefined;
  for (const item of c.inbox) if (!ids || ids.includes(item.id)) item.read = true;
  save();
  res.json(c.inbox);
});

// Serve the built client in production (`npm run build && npm start`).
const dist = path.resolve("dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => {
  console.log(`${getBrand().productName} api on http://localhost:${port}  [${engine.mode} · ${engine.model}]`);
});


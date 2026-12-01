import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import type { Action, ActionStatus, AskRequest, Cadence, Company, Department, Hire, MissionEvent, Policy, QaResult, RunRequest, Schedule, Seniority, ServerInfo, Speaker, ToolCall } from "../shared/types";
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
function meter(dept: Department, action: Action | undefined, tick: OnUsage): OnUsage {
  return (u) => {
    tick(u);
    addTokens(u);
    const cost = costUsd(harnessOf(dept), u);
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
  if (a.status === "review" && !a.toolCalls.some((t) => t.status === "needs_approval")) a.status = "done";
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

app.post("/api/actions/clear", (_req, res) => {
  const c = getCompany();
  c.actions = c.actions.filter((a) => a.status !== "dismissed" && a.status !== "done" && a.status !== "failed");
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

      send({ type: "work_start", actionId: a.id, deptId: dept.id, assignee: ko.assignee, title: a.title });
      const staff: Speaker = { kind: "staff", deptId: dept.id, name: ko.assignee };
      const result = say(staff, head, (d) => engine.produce(c, dept, a, ko.assignee, upstream, d, usage), {
        deliverable: { actionId: a.id, title: a.title, type: a.deliverableType },
      }).then(
        (text) => (send({ type: "work_end", actionId: a.id }), { text }),
        (err) => (send({ type: "work_end", actionId: a.id }), { err }),
      );
      jobs.push({ a, dept, assignee: ko.assignee, isRevision, upstream, usage, result });
    } catch (err) {
      console.error(err);
      fail(a, err instanceof Error ? err.message : String(err));
      report.push(`⚠️ **${a.title}** failed: ${a.error}`);
    }
  }

  // Phase 2: collect each deliverable as it's ready: quality review, sign-off, tools, done.
  for (const job of jobs) {
    const { a, dept, assignee, isRevision, upstream, usage } = job;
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

      // Proof of done: the head checks the work against the brief, and sends it back once if it falls short.
      let qa: QaResult | undefined;
      if (policy.qaReview) {
        let rv = await engine.review(c, dept, a, deliverable, usage);
        let reworks = 0;
        if (!rv.pass && !budgetBlock(c, dept)) {
          await say(head, staff, instant(`${assignee.split(" ")[0]}, not yet. ${rv.fix}`));
          const keep = { feedback: a.feedback, deliverable: a.deliverable };
          a.feedback = `${dept.head.name}'s quality review: ${rv.fix}`;
          a.deliverable = deliverable;
          send({ type: "work_start", actionId: a.id, deptId: dept.id, assignee, title: `Rework: ${a.title}` });
          try {
            deliverable = await say(staff, head, (d) => engine.produce(c, dept, a, assignee, upstream, d, usage), {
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
        qa = { pass: rv.pass, checks: rv.checks, reworks, reviewer: dept.head.name };
        audit({
          actor: dept.name,
          kind: "qa",
          text: `${dept.head.name} ${rv.pass ? "passed" : "flagged"} "${a.title}" (${rv.checks.filter((x) => x.met).length}/${rv.checks.length} checks${reworks ? ", after 1 rework" : ""}).`,
          deptId: dept.id,
          actionId: a.id,
        });
      }

      const signoff = await say(head, relay, (d) => engine.signoff(c, dept, a, assignee, deliverable, d, usage));
      a.deliverable = deliverable;
      a.signoff = signoff;
      a.model = h.model;
      a.qa = qa;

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
      a.toolCalls = [...(a.toolCalls ?? []), ...calls];
      const pending = calls.filter((t) => t.status === "needs_approval");
      const blockedCalls = calls.filter((t) => t.status === "blocked");

      a.status = pending.length ? "review" : "done";
      a.doneAt = new Date().toISOString();
      if (isRevision) a.revisions += 1;
      a.feedback = undefined;
      if (!isRevision) c.stats.actionsDone += 1;
      dept.memory.push({ question: `[Delivered] ${a.title}`, answer: `${assignee} produced the ${a.deliverableType}. ${signoff}`.slice(0, 600), at: a.doneAt });
      dept.memory = dept.memory.slice(-12);
      save();
      send({ type: "action", action: a });
      audit({ actor, kind: "run", text: `${dept.name} delivered "${a.title}" (${fmtUsd(a.costUsd ?? 0)} on ${h.model}).`, deptId: dept.id, actionId: a.id });
      if (pending.length) {
        notify({ kind: "approval", title: `✋ ${dept.name} needs your OK`, body: pending.map(describe).join("\n"), deptId: dept.id, actionId: a.id });
      }
      finishScheduled(a);

      const kind = a.deliverableType.toLowerCase();
      const cost = a.costUsd ? ` Cost: ${fmtUsd(a.costUsd)} on ${h.model}.` : "";
      const qaNote = qa ? (qa.pass ? ` ✔ Passed ${first}'s review${qa.reworks ? " after one rework" : ""}.` : ` ⚠️ Didn't fully pass ${first}'s review: check the flagged items.`) : ` ${first} signed off.`;
      report.push(`📄 Delivered: **${a.title}**, ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} by ${assignee} (${dept.name}).${qaNote}${cost}`);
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
  if (a.status === "failed") {
    notify({ kind: "failure", title: `⚠️ ${a.title} didn't run`, body: a.error, deptId: a.deptId, actionId: a.id });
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
  s.lastRunAt = new Date().toISOString();
  s.runs += 1;
  save();
  return a;
}

/** Every 20 seconds: run standing orders that are due. One at a time, when the courier is free.
 *  If the server was off, a missed run happens once on start-up (no backlog storm). */
async function schedulerTick() {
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


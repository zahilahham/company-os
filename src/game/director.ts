// The director turns the server's event stream into a watchable scene.
// Network events arrive as fast as the agents produce them; the director plays
// them back in order, waiting for walks to finish and for speech to be "typed"
// out, so you can actually follow the conversation on screen.

import type { MissionEvent } from "../../shared/types";
import type { Seniority } from "../../shared/types";
import { nextBatch } from "../../shared/queue";
import { api } from "./api";
import { pathBetween, type Pt } from "./layout";
import { getState, setState, speakerKey, toast, updateMission, upsertAction, upsertHire, type ChatItem, type MissionKind } from "./store";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise<number>((r) => requestAnimationFrame(r));

// ---------- typewriter ----------
const waiters = new Map<string, () => void>();
let ticking = false;

function allItems(): ChatItem[] {
  return getState().missions.flatMap((m) => m.items);
}

function startTicker() {
  if (ticking) return;
  ticking = true;
  let last = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const speed = getState().speed;
    let pending = false;
    setState((s) => ({
      missions: s.missions.map((m) => {
        if (!m.items.some((it) => it.shown < it.full.length)) return m;
        return {
          ...m,
          items: m.items.map((it) => {
            const backlog = it.full.length - it.shown;
            if (backlog <= 0) return it;
            pending = true;
            const cps = (48 + backlog * 1.6) * speed; // speeds up when it falls behind
            return { ...it, shown: Math.min(it.full.length, it.shown + Math.max(1, cps * dt)) };
          }),
        };
      }),
    }));
    for (const it of allItems()) {
      if (it.ended && it.shown >= it.full.length) {
        waiters.get(it.msgId)?.();
        waiters.delete(it.msgId);
      }
    }
    if (pending || waiters.size) requestAnimationFrame(tick);
    else ticking = false;
  };
  requestAnimationFrame(tick);
}

function revealed(msgId: string): Promise<void> {
  return new Promise((resolve) => {
    waiters.set(msgId, resolve);
    startTicker();
  });
}

// ---------- walking ----------
async function walkTo(target: string) {
  const { campus, relay } = getState();
  const toRoom = campus.rooms.find((r) => r.key === target);
  if (!toRoom) return;
  const fromRoom = campus.rooms.find((r) => r.key === relay.room);
  const pts: Pt[] = pathBetween(campus, relay, fromRoom, toRoom);
  setState({ bubbles: [], activeRoom: null, relay: { ...relay, walking: true, thought: undefined } });

  let pos: Pt = { x: relay.x, y: relay.y };
  let last = await frame();
  for (const p of pts) {
    for (;;) {
      const now = await frame();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const dx = p.x - pos.x;
      const dy = p.y - pos.y;
      const dist = Math.hypot(dx, dy);
      const step = 250 * getState().speed * dt;
      if (dist <= step) {
        pos = { ...p };
        break;
      }
      pos = { x: pos.x + (dx / dist) * step, y: pos.y + (dy / dist) * step };
      const r = getState().relay;
      setState({ relay: { ...r, ...pos, facing: Math.abs(dx) > 1 ? (dx > 0 ? 1 : -1) : r.facing } });
    }
  }
  const r = getState().relay;
  setState({ relay: { ...r, ...pos, walking: false, room: target, facing: -1 }, activeRoom: target });
  await sleep(250 / getState().speed);
}

// ---------- event playback ----------
const workStartedAt = new Map<string, number>();
async function play(missionId: string, ev: MissionEvent) {
  switch (ev.type) {
    case "mission_start":
      break;
    case "route": {
      updateMission(missionId, (m) => ({ ...m, reasoning: ev.reasoning, steps: ev.steps }));
      setState((s) => ({ relay: { ...s.relay, thought: ev.reasoning }, ceoBubble: undefined, bubbles: [] }));
      await sleep(1600 / getState().speed);
      setState((s) => ({ relay: { ...s.relay, thought: undefined } }));
      break;
    }
    case "walk":
      await walkTo(ev.to);
      break;
    case "msg_start": {
      const item: ChatItem = {
        msgId: ev.msgId, speaker: ev.speaker, to: ev.to, full: "", shown: 0, ended: false, final: !!ev.final, deliverable: ev.deliverable,
      };
      updateMission(missionId, (m) => ({ ...m, items: [...m.items, item] }));
      // Deliverables are too long for a speech bubble; the desk shows a "working" indicator instead.
      if (!ev.deliverable) {
        // Only the current speaker gets a bubble, so bubbles never stack on top of each other.
        setState((s) => ({ bubbles: [{ key: speakerKey(ev.speaker), msgId: ev.msgId }], ceoBubble: undefined, relay: { ...s.relay, thought: undefined } }));
      }
      break;
    }
    case "msg_delta":
      updateMission(missionId, (m) => ({ ...m, items: m.items.map((it) => (it.msgId === ev.msgId ? { ...it, full: it.full + ev.text } : it)) }));
      startTicker();
      break;
    case "msg_end": {
      updateMission(missionId, (m) => ({ ...m, items: m.items.map((it) => (it.msgId === ev.msgId ? { ...it, ended: true } : it)) }));
      const it = allItems().find((i) => i.msgId === ev.msgId);
      // Deliverables are written in parallel at the desks; don't hold up the rest of the scene for them.
      if (it?.deliverable) break;
      await revealed(ev.msgId);
      await sleep(Math.min(2200, 500 + (it?.full.length ?? 0) * 6) / getState().speed); // reading pause
      break;
    }
    case "usage":
      setState((s) => ({
        session: { inputTokens: s.session.inputTokens + ev.inputTokens, outputTokens: s.session.outputTokens + ev.outputTokens },
      }));
      break;
    case "error":
      updateMission(missionId, (m) => ({ ...m, error: ev.message }));
      toast(ev.message);
      break;
    case "action":
      upsertAction(ev.action);
      if (ev.action.status === "proposed") {
        updateMission(missionId, (m) => (m.actionIds.includes(ev.action.id) ? m : { ...m, actionIds: [...m.actionIds, ev.action.id] }));
      }
      if (ev.action.status === "done" && !getState().busy) toast(`📄 ${ev.action.title} is done.`);
      break;
    case "work_start":
      workStartedAt.set(ev.actionId, performance.now());
      setState((s) => ({
        working: [...s.working.filter((w) => w.actionId !== ev.actionId), { deptId: ev.deptId, assignee: ev.assignee, title: ev.title, actionId: ev.actionId }],
        carrying: undefined,
        bubbles: [],
      }));
      break;
    case "work_end": {
      // Keep the desk lit long enough to notice, without blocking the other teams' playback.
      const id = ev.actionId;
      const wait = Math.max(300, 2600 - (performance.now() - (workStartedAt.get(id) ?? 0))) / getState().speed;
      setTimeout(() => {
        workStartedAt.delete(id);
        setState((s) => ({ working: s.working.filter((w) => w.actionId !== id), carrying: "📄" }));
      }, wait);
      break;
    }
    case "hire":
      upsertHire(ev.hire);
      updateMission(missionId, (m) => ({ ...m, hireId: ev.hire.id }));
      break;
    case "mission_end":
      break;
  }
}

/** Live-stream deltas into the transcript immediately, even while Relay is still walking. */
function isImmediate(ev: MissionEvent) {
  return ev.type === "usage";
}

async function runStream(kind: MissionKind, label: string, events: () => AsyncGenerator<MissionEvent>) {
  const s = getState();
  if (s.busy) return;
  const missionId = crypto.randomUUID();
  setState({
    busy: true,
    ceoBubble: kind === "ask" ? label : kind === "order" ? `⚡ ${label}` : kind === "hire" ? `🧑‍💼 ${label}` : undefined,
    carrying: kind === "ask" ? undefined : "📋",
    missions: [...s.missions, { id: missionId, kind, question: label, actionIds: [], items: [], done: false }],
  });

  // Producer: read the network stream into a queue.
  const queue: MissionEvent[] = [];
  let finished = false;
  const signal: { wake: (() => void) | null } = { wake: null };
  (async () => {
    try {
      for await (const ev of events()) {
        if (isImmediate(ev)) void play(missionId, ev);
        else queue.push(ev);
        signal.wake?.();
      }
    } catch (err) {
      queue.push({ type: "error", message: err instanceof Error ? err.message : String(err) });
      queue.push({ type: "walk", to: "ceo" });
    } finally {
      finished = true;
      signal.wake?.();
    }
  })();

  // Consumer: play events strictly in order (walks and speech wait for each other).
  for (;;) {
    const next = queue.shift();
    if (next) {
      await play(missionId, next);
      continue;
    }
    if (finished) break;
    await new Promise<void>((r) => (signal.wake = r));
    signal.wake = null;
  }

  updateMission(missionId, (m) => ({ ...m, done: true }));
  setState({ busy: false, working: [], carrying: undefined });
  // Let the final bubble linger, then tidy up.
  setTimeout(() => {
    if (!getState().busy) setState({ bubbles: [], activeRoom: null, ceoBubble: undefined });
  }, 9000);
  try {
    setState({ company: await api.company() });
  } catch {
    /* keep local copy */
  }
  scheduleNext();
}

export function runMission(question: string) {
  return runStream("ask", question, () => api.ask(question, getState().depth));
}

export function runOrder(order: string) {
  return runStream("order", order, () => api.run({ order }));
}

/** Ask HR to recruit a new team from a description or a job description. */
export function runHire(brief: string) {
  const label = brief.length > 90 ? brief.slice(0, 87).trimEnd() + "…" : brief;
  return runStream("hire", label, () => api.hire(brief));
}

/** Hire a candidate from a shortlist: the department opens (with a short construction animation). */
export async function acceptCandidate(hireId: string, seniority: Seniority) {
  const s = getState();
  const hire = s.company?.hires.find((h) => h.id === hireId);
  const cand = hire?.candidates.find((c) => c.seniority === seniority);
  if (!hire || !cand) return;
  setState((x) => ({ pending: [...x.pending, hire.role.name] }));
  try {
    const dept = await api.acceptHire(hireId, seniority);
    await sleep(1400);
    setState((x) => ({ pending: x.pending.filter((p) => p !== hire.role.name) }));
    setState({ company: await api.company() });
    toast(`${dept.emoji} ${dept.name} is open! ${cand.name} joins as ${cand.title}.`);
  } catch (e) {
    setState((x) => ({ pending: x.pending.filter((p) => p !== hire.role.name) }));
    toast(e instanceof Error ? e.message : "Couldn't complete the hire");
  }
}

export async function passOnShortlist(hireId: string) {
  try {
    upsertHire(await api.closeHire(hireId));
  } catch (e) {
    toast(e instanceof Error ? e.message : "Failed");
  }
}

/** Run several ready actions at once: one courier trip, the departments work in parallel. */
export function runBatch(actionIds: string[]) {
  const all = getState().company?.actions ?? [];
  const titles = actionIds.map((id) => all.find((a) => a.id === id)?.title).filter(Boolean);
  const label = titles.length > 1 ? `${titles.length} orders in parallel: ${titles.join(" · ")}` : titles[0] ?? "Order";
  return runStream("action", label, () => api.run({ actionIds }));
}

export function runAction(actionId: string, feedback?: string) {
  const a = getState().company?.actions.find((x) => x.id === actionId);
  if (!a) return;
  return runStream("action", feedback ? `Revise: ${a.title}` : a.title, () => api.run({ actionId, feedback }));
}

// ---------- action queue ----------
let nextTimer: ReturnType<typeof setTimeout> | undefined;

/** When the courier is free, pick up the next approved action whose dependencies are all done. */
export function scheduleNext(delay = 1200) {
  clearTimeout(nextTimer);
  nextTimer = setTimeout(() => {
    const s = getState();
    if (s.busy) return;
    // Everything that's ready goes out together, so independent departments work in parallel.
    const batch = s.company ? nextBatch(s.company.actions) : [];
    if (batch.length) void runBatch(batch.map((a) => a.id));
  }, delay);
}

/** Approve or reject one email / purchase / API call. Finishing the last one completes the action and unblocks dependents. */
export async function decideTool(actionId: string, callId: string, approve: boolean) {
  try {
    const a = await api.decideTool(actionId, callId, approve);
    upsertAction(a);
    const call = a.toolCalls?.find((t) => t.id === callId);
    if (call?.status === "done") toast(`✅ ${call.result ?? "Done."}`);
    else if (call?.status === "blocked") toast(`⛔ ${call.reason ?? "Blocked by guardrails."}`);
    else if (call?.status === "failed") toast(`⚠️ ${call.result ?? "Failed."}`);
    setState({ company: await api.company() });
    scheduleNext(400);
  } catch (e) {
    toast(e instanceof Error ? e.message : "Couldn't update it");
  }
}

export async function patchActionLinks(id: string, patch: { dependsOn?: string[]; move?: "up" | "down" }) {
  try {
    await api.patchAction(id, patch);
    setState({ company: await api.company() });
    scheduleNext(getState().busy ? 1200 : 400);
  } catch (e) {
    toast(e instanceof Error ? e.message : "Couldn't update the action");
  }
}

export async function setActionStatus(id: string, status: "queued" | "dismissed" | "proposed") {
  try {
    upsertAction(await api.patchAction(id, { status }));
    if (status === "queued") scheduleNext(getState().busy ? 1200 : 300);
  } catch (e) {
    toast(e instanceof Error ? e.message : "Couldn't update the action");
  }
}

export async function approveAll(ids: string[]) {
  for (const id of ids) {
    try {
      upsertAction(await api.patchAction(id, { status: "queued" }));
    } catch {
      /* skip */
    }
  }
  scheduleNext(300);
}

/** Send a finished action back for a revision with the CEO's notes. */
export async function reviseAction(id: string, feedback: string) {
  const s = getState();
  if (s.busy) {
    // Queue it: store the notes now, run when Relay is back.
    try {
      await api.patchAction(id, { feedback });
      upsertAction(await api.patchAction(id, { status: "queued" }));
      toast(`Revision queued. ${s.brand.courierName} will take it over after the current mission.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't queue the revision");
    }
    return;
  }
  await runAction(id, feedback);
}

// Dependency rules for the action queue — shared by server and client.
import type { Action } from "./types";

export interface DepState {
  /** All dependencies are done (or were cleared from the board after finishing). */
  ready: boolean;
  /** Dependencies still on their way (proposed, queued, working, awaiting review). */
  waiting: Action[];
  /** Dependencies that failed or were dismissed: this action can't start until you fix or unlink them. */
  broken: Action[];
}

export function depState(a: Action, all: Action[]): DepState {
  const deps = (a.dependsOn ?? []).map((id) => all.find((x) => x.id === id)).filter((x): x is Action => !!x);
  const broken = deps.filter((d) => d.status === "failed" || d.status === "dismissed");
  const waiting = deps.filter((d) => d.status !== "done" && !broken.includes(d));
  return { ready: !waiting.length && !broken.length, waiting, broken };
}

/** Would making `id` depend on `deps` create a loop? */
export function wouldCycle(id: string, deps: string[], all: Action[]): boolean {
  const seen = new Set<string>();
  const stack = [...deps];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === id) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    stack.push(...(all.find((x) => x.id === cur)?.dependsOn ?? []));
  }
  return false;
}

/** The next queued action whose dependencies are all done, in board order. */
export function nextRunnable(all: Action[]): Action | undefined {
  return all.find((a) => a.status === "queued" && depState(a, all).ready);
}

/** How many departments work at the same time. */
export const MAX_PARALLEL = 4;

/** Everything that can start now: ready queued actions, at most one per department (each team works on one order at a time). */
export function nextBatch(all: Action[], max = MAX_PARALLEL): Action[] {
  const out: Action[] = [];
  const busyDepts = new Set(all.filter((a) => a.status === "working").map((a) => a.deptId));
  for (const a of all) {
    if (out.length >= max) break;
    if (a.status !== "queued" || busyDepts.has(a.deptId) || !depState(a, all).ready) continue;
    busyDepts.add(a.deptId);
    out.push(a);
  }
  return out;
}

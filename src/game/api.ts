import type { Action, Backfill, Brand, Company, Department, Depth, Harness, Hire, InboxItem, MissionEvent, Policy, RoleProfile, RunRequest, Schedule, Seniority, ServerInfo, Thread, TrustMode, Workplace, Handoff, HumanProfile } from "../../shared/types";

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  return body as T;
}

function send<T>(method: string, url: string, body?: unknown): Promise<T> {
  return fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => json<T>(r));
}

export const api = {
  info: () => fetch("/api/info").then((r) => json<ServerInfo>(r)),
  brand: () => fetch("/api/brand").then((r) => json<Brand>(r)),
  updateBrand: (b: Partial<Brand>) =>
    fetch("/api/brand", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => json<Brand>(r)),
  resetBrand: () => fetch("/api/brand/reset", { method: "POST" }).then((r) => json<Brand>(r)),
  company: () => fetch("/api/company").then((r) => json<Company>(r)),
  updateCompany: (name: string, description: string) =>
    fetch("/api/company", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description }),
    }).then((r) => json<Company>(r)),
  reset: () => fetch("/api/company/reset", { method: "POST" }).then((r) => json<Company>(r)),
  createDept: (name: string, brief: string) =>
    fetch("/api/departments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, brief }),
    }).then((r) => json<Department>(r)),
  deleteDept: (id: string) => fetch(`/api/departments/${id}`, { method: "DELETE" }).then((r) => json(r)),

  saveHarness: (deptId: string, h: Harness) =>
    fetch(`/api/departments/${deptId}/harness`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(h) }).then((r) => json<Department>(r)),
  resetSpend: (deptId: string) => fetch(`/api/departments/${deptId}/spend/reset`, { method: "POST" }).then((r) => json<Department>(r)),
  decideTool: (actionId: string, callId: string, approve: boolean) =>
    fetch(`/api/actions/${actionId}/tools/${callId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approve }) }).then((r) => json<Action>(r)),

  patchAction: (id: string, patch: { status?: "queued" | "dismissed" | "proposed"; feedback?: string; dependsOn?: string[]; move?: "up" | "down" }) =>
    fetch(`/api/actions/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).then((r) => json<Action>(r)),
  clearActions: () => fetch("/api/actions/clear", { method: "POST" }).then((r) => json<Action[]>(r)),

  /** Ask HR to recruit: yields mission events, ending with a shortlist. */
  hire: (brief: string) => sse("/api/hire", { brief }),
  acceptHire: (id: string, seniority: Seniority) =>
    fetch(`/api/hires/${id}/accept`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seniority }) }).then((r) => json<Department>(r)),
  closeHire: (id: string) => fetch(`/api/hires/${id}/close`, { method: "POST" }).then((r) => json<Hire>(r)),

  // ---- company operations ----
  createSchedule: (s: Partial<Schedule>) => send<Schedule>("POST", "/api/schedules", s),
  updateSchedule: (id: string, s: Partial<Schedule>) => send<Schedule>("PUT", `/api/schedules/${id}`, s),
  deleteSchedule: (id: string) => send<{ ok: boolean }>("DELETE", `/api/schedules/${id}`),
  /** File the standing order's action now; the caller runs it. */
  fileSchedule: (id: string) => send<Action>("POST", `/api/schedules/${id}/file`),
  savePolicy: (p: Partial<Policy>) => send<Policy>("PUT", "/api/policy", p),
  readInbox: (ids?: string[]) => send<InboxItem[]>("POST", "/api/inbox/read", { ids }),
  setSeniority: (deptId: string, seniority: Seniority) => send<Department>("PUT", `/api/departments/${deptId}/seniority`, { seniority }),

  // ---- people ----
  addPerson: (deptId: string, p: { name: string; role: string; kind: "human" | "ai"; reportsTo?: string; email?: string; avatar?: string; focus?: string; seniority?: string; workplace?: Workplace; human?: HumanProfile; companion?: string }) => send<Department>("POST", `/api/departments/${deptId}/people`, p),
  patchPerson: (deptId: string, name: string, patch: { status?: "vacant"; kind?: "human" | "ai"; reportsTo?: string; role?: string; onboardingIndex?: number; email?: string; avatar?: string; focus?: string; seniority?: string; mode?: TrustMode; workplace?: Workplace; human?: HumanProfile; companion?: string; supports?: string[] }) =>
    send<Department>("PATCH", `/api/departments/${deptId}/people/${encodeURIComponent(name)}`, patch),
  approveAction: (id: string, deptId: string, approve: boolean, note?: string) => send<Action>("POST", `/api/actions/${id}/approvals/${deptId}`, { approve, note }),
  aiApprove: (id: string, deptId: string) => send<Action>("POST", `/api/actions/${id}/approvals/${deptId}/ai`),
  removePerson: (deptId: string, name: string) => send<Department>("DELETE", `/api/departments/${deptId}/people/${encodeURIComponent(name)}`),
  patchHead: (deptId: string, b: { kind?: "ai" | "human"; title?: string; personality?: string; email?: string; avatar?: string; human?: HumanProfile }) => send<Department>("PATCH", `/api/departments/${deptId}/head`, b),
  newHandoff: (b: { deptId: string; to: string; from: string; task: string; context?: string }) => send<Handoff>("POST", "/api/handoffs", b),
  handoffStatus: (id: string, status: "done" | "open" | "delete", result?: string) => send<Handoff>("POST", `/api/handoffs/${id}/status`, { status, result }),
  newThread: (b: { deptId: string; agent: string; channel: "email" | "chat"; subject: string; text: string; contact: { name: string; email: string; org?: string } }) => send<Thread>("POST", "/api/threads", b),
  threadInbound: (id: string, text: string) => send<Thread>("POST", `/api/threads/${id}/inbound`, { text }),
  sendThread: (id: string, text?: string) => send<Thread>("POST", `/api/threads/${id}/send`, text === undefined ? {} : { text }),
  discardThread: (id: string) => send<Thread>("POST", `/api/threads/${id}/discard`),
  threadStatus: (id: string, status: "resolved" | "open") => send<Thread>("POST", `/api/threads/${id}/status`, { status }),
  chat: (deptId: string, name: string, message: string) => send<{ dept: Department; action?: Action }>("POST", `/api/departments/${deptId}/people/${encodeURIComponent(name)}/chat`, { message }),
  startBackfill: (deptId: string, seat: string, role?: string) => send<Backfill>("POST", "/api/backfills", { deptId, seat, role }),
  answerBackfill: (id: string, text: string) => send<Backfill>("POST", `/api/backfills/${id}/answer`, { text }),
  draftBackfill: (id: string) => send<Backfill>("POST", `/api/backfills/${id}/draft`),
  saveBackfill: (id: string, profile: RoleProfile, name: string) => send<Backfill>("PUT", `/api/backfills/${id}/profile`, { profile, name }),
  onboard: (id: string, body: { name: string; seniority: Seniority; duties: number[]; profile: RoleProfile }) =>
    send<{ dept: Department; backfill: Backfill; actionId: string }>("POST", `/api/backfills/${id}/onboard`, body),
  cancelBackfill: (id: string) => send<Backfill>("POST", `/api/backfills/${id}/cancel`),

  /** POST a question and yield server-sent mission events as they arrive. */
  ask: (question: string, depth: Depth) => sse("/api/ask", { question, depth }),
  /** Run an approved action / revision, or file and run a direct order. */
  run: (body: RunRequest) => sse("/api/run", body),
};

async function* sse(url: string, body: unknown): AsyncGenerator<MissionEvent> {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      await json(res);
      return;
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (line) yield JSON.parse(line.slice(6)) as MissionEvent;
      }
    }
}

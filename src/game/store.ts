import { useRef, useSyncExternalStore } from "react";
import type { Action, Brand, Company, Depth, Hire, RouteStep, ServerInfo, Speaker } from "../../shared/types";
import { buildCampus, type Campus, type Pt } from "./layout";

export interface ChatItem {
  msgId: string;
  speaker: Speaker;
  to: Speaker;
  full: string; // everything received so far
  shown: number; // characters revealed by the typewriter
  ended: boolean; // server finished sending
  final: boolean;
  deliverable?: { actionId: string; title: string; type: string };
}

export type MissionKind = "ask" | "order" | "action" | "hire";
export type OfficeTab = "inbox" | "people" | "schedules" | "finance" | "policy" | "audit";

/** A team member producing a deliverable at their desk. Several can work at once. */
export interface Working {
  deptId: string;
  assignee: string;
  title: string;
  actionId: string;
}

export interface Mission {
  id: string;
  kind: MissionKind;
  question: string;
  /** Actions proposed during this mission (shown under the report). */
  actionIds: string[];
  /** Shortlist HR produced during this mission. */
  hireId?: string;
  reasoning?: string;
  steps?: RouteStep[];
  items: ChatItem[];
  done: boolean;
  error?: string;
}

export interface State {
  company: Company | null;
  brand: Brand;
  info: ServerInfo | null;
  campus: Campus;
  pending: string[]; // department names under construction
  relay: Pt & { facing: 1 | -1; walking: boolean; room: string; thought?: string };
  bubbles: { key: string; msgId: string }[]; // at most one: the current speaker
  ceoBubble?: string;
  activeRoom: string | null;
  missions: Mission[];
  busy: boolean;
  speed: 1 | 2 | 3;
  depth: Depth;
  selected: string | null; // inspected department id
  modal: null | "newDept" | "onboarding" | "branding" | "deliverable" | "harness" | "office" | "backfill" | "person" | "agent" | "wiring";
  /** Department shown on the wiring board. */
  wiringFor: string | null;
  /** Draw reporting lines and pairs on the office floor. */
  showWires: boolean;
  /** Agent being added (no name) or edited. */
  agentEdit: { deptId: string; name?: string } | null;
  /** Right-click menu on a department or desk. */
  ctxMenu: { deptId: string; person?: string; x: number; y: number } | null;
  /** A wire being dragged from a desk on the floor. */
  wireDrag: { deptId: string; name: string } | null;
  /** Backfill shown in the HR interview modal. */
  backfillId: string | null;
  /** Team member shown in the person card. */
  person: { deptId: string; name: string } | null;
  /** Tab the person card opens on. */
  personTab?: "overview" | "comms" | "handoffs";
  /** Open tab of the CEO office. */
  officeTab: OfficeTab;
  /** Department to pre-select when adding a standing order. */
  scheduleFor: string | null;
  /** A standing order running in the background (server-side), if any. */
  bg: { title: string; deptId?: string } | null;
  /** Department whose agent harness is being edited. */
  harnessFor: string | null;
  /** Action shown in the deliverable viewer. */
  viewing: string | null;
  tab: "log" | "actions";
  /** Command bar mode: ask a question, or give an order. */
  mode: "ask" | "order";
  /** Team members currently producing deliverables (departments work in parallel). */
  working: Working[];
  /** What Relay is carrying (shown as a badge). */
  carrying?: string;
  toast?: string;
  draft: string; // command bar text
  session: { inputTokens: number; outputTokens: number };
}

const initialCampus = buildCampus([], 0);
const ceo = initialCampus.rooms[0];

let state: State = {
  company: null,
  brand: {
    productName: "CompanyOS", tagline: "", logoUrl: "", logoMark: "▣", primaryColor: "#22d3ee", accentColor: "#ffd84a",
    courierName: "Zippy", courierTitle: "Chief of Staff bot", ceoTitle: "CEO", showPoweredBy: false,
  },
  info: null,
  campus: initialCampus,
  pending: [],
  relay: { ...ceo.spot, facing: -1, walking: false, room: "ceo" },
  bubbles: [],
  activeRoom: null,
  missions: [],
  busy: false,
  speed: 1,
  depth: "thorough",
  selected: null,
  modal: null,
  officeTab: "inbox",
  scheduleFor: null,
  backfillId: null,
  person: null,
  agentEdit: null,
  wiringFor: null,
  showWires: typeof localStorage === "undefined" || localStorage.getItem("showWires") !== "0",
  ctxMenu: null,
  wireDrag: null,
  bg: null,
  viewing: null,
  harnessFor: null,
  tab: "log",
  mode: "ask",
  working: [],
  draft: "",
  session: { inputTokens: 0, outputTokens: 0 },
};

const listeners = new Set<() => void>();

export function getState(): State {
  return state;
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  if ("company" in p || "pending" in p) {
    state.campus = buildCampus(state.company?.departments ?? [], state.pending.length);
    // Keep Relay glued to its room if the layout shifted while idle.
    if (!state.relay.walking) {
      const room = state.campus.rooms.find((r) => r.key === state.relay.room) ?? state.campus.rooms[0];
      state.relay = { ...state.relay, ...room.spot, room: room.key };
    }
  }
  listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => (listeners.add(cb), () => void listeners.delete(cb));

// Selectors may build new objects (arrays, Sets…). Cache the result per state
// snapshot so React sees a stable value until the store actually changes.
export function useStore<T>(sel: (s: State) => T): T {
  const cache = useRef<{ state: State; sel: (s: State) => T; value: T } | null>(null);
  return useSyncExternalStore(subscribe, () => {
    const c = cache.current;
    if (!c || c.state !== state || c.sel !== sel) cache.current = { state, sel, value: sel(state) };
    return cache.current!.value;
  });
}

export function speakerKey(s: Speaker): string {
  if (s.kind === "head") return s.deptId;
  if (s.kind === "staff") return `staff:${s.deptId}`;
  return s.kind;
}

/** Insert or replace an action in the local company copy. */
export function upsertHire(h: Hire) {
  setState((s) => {
    if (!s.company) return {};
    const hires = s.company.hires.some((x) => x.id === h.id) ? s.company.hires.map((x) => (x.id === h.id ? h : x)) : [...s.company.hires, h];
    return { company: { ...s.company, hires } };
  });
}

export function upsertAction(a: Action) {
  setState((s) => {
    if (!s.company) return {};
    const exists = s.company.actions.some((x) => x.id === a.id);
    const actions = exists ? s.company.actions.map((x) => (x.id === a.id ? a : x)) : [...s.company.actions, a];
    return { company: { ...s.company, actions } }; // stats refresh from the server when the stream ends
  });
}

export function updateMission(id: string, fn: (m: Mission) => Mission) {
  setState((s) => ({ missions: s.missions.map((m) => (m.id === id ? fn(m) : m)) }));
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  setState({ toast: msg });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setState({ toast: undefined }), 4500);
}

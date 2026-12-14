import type { HandoffPacket } from "../shared/types";
import type { Action, Backfill, Candidate, ChatLine, Company, Department, Hire, InterviewTopic, Person, RoleProfile, RouteStep, Thread } from "../shared/types";
import type { ToolRequest } from "./tools";

/** What Claude (or the demo engine) produces when a department is founded. */
export interface Charter {
  name: string;
  emoji: string;
  mission: string;
  head: { name: string; title: string; personality: string };
  team: { name: string; role: string }[];
  responsibilities: string[];
}

export interface RoutePlan {
  reasoning: string;
  steps: (RouteStep & { ask: string })[];
  /** Used when no department fits: Relay answers the CEO itself. */
  directReply: string;
}

/** One line of a Relay <-> department-head conversation. */
export interface Line {
  from: "relay" | "head";
  text: string;
}

export interface Finding {
  dept: Department;
  lines: Line[];
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/** An action item Relay proposes after a report. */
export interface ProposedAction {
  deptId: string;
  title: string;
  brief: string;
  deliverableType: string;
  /** Indexes of earlier items in the same list that must be done first. */
  dependsOn?: number[];
}

/** A direct order from the CEO, turned into one or more (possibly dependent) actions. */
export type OrderPlan = { reasoning: string; steps: ProposedAction[] } | { reply: string };

/** Output of a finished action that a dependent action builds on. */
export interface Upstream {
  title: string;
  deliverableType: string;
  deptName: string;
  deliverable: string;
  toolResults: string[];
}

export interface Kickoff {
  /** What the head says when Relay hands over the order. */
  reply: string;
  /** Team member (exact name) who will do the work. */
  assignee: string;
}

/** HR's answer to a hiring request: the role, and one candidate per seniority level. */
export interface Shortlist {
  role: Hire["role"];
  summary: string;
  candidates: Candidate[];
}

export interface Review {
  pass: boolean;
  checks: { criterion: string; met: boolean; note: string }[];
  /** If it fails: concrete instructions for the rework. */
  fix: string;
}

/** HR's next move in an intake interview. */
export interface InterviewTurn {
  /** What HR says next: one question (with a short reaction to the last answer), or a wrap-up. */
  say: string;
  /** Every topic that is now sufficiently covered. */
  covered: InterviewTopic[];
  /** HR has enough to write the role profile. */
  ready: boolean;
  /** Topic the question is about, if the engine tracks it. */
  topic?: InterviewTopic;
}

export interface DraftedProfile {
  profile: RoleProfile;
  /** Name for the AI employee taking the seat. */
  name: string;
}

/** An employee's answer to a direct message from the CEO. */
export interface AgentReply {
  reply: string;
  /** One sentence for the manager, when the request is outside the agent's authority. */
  escalate?: string;
  /** Supervisor corrections applied (demo engine shows them explicitly). */
  learned?: string[];
}

export interface ChatReply {
  reply: string;
  /** The message asks for a piece of work: file it as an order for this person. */
  task?: { title: string; brief: string; deliverableType: string };
  /** Outside their authority: what they hand to their manager. */
  escalate?: string;
}

export type OnDelta = (text: string) => void;
export type OnUsage = (u: Usage) => void;

export interface Engine {
  readonly mode: "live" | "demo";
  readonly model: string;
  charter(company: Company, name: string, brief: string, onUsage: OnUsage): Promise<Charter>;
  /** HR turns a description or job description into a role and a shortlist (junior → principal). Runs on HR's harness. */
  recruit(company: Company, hr: Department, brief: string, onUsage: OnUsage): Promise<Shortlist>;
  route(company: Company, question: string, onUsage: OnUsage): Promise<RoutePlan>;
  /** Department head speaks the next line, streamed. */
  headReply(
    company: Company,
    dept: Department,
    question: string,
    lines: Line[],
    earlier: Finding[],
    onDelta: OnDelta,
    onUsage: OnUsage,
  ): Promise<string>;
  /** Relay decides whether one follow-up question is worth asking. */
  followUp(company: Company, dept: Department, question: string, lines: Line[], onUsage: OnUsage): Promise<string | null>;
  /** Relay reports back to the CEO, streamed. */
  report(company: Company, question: string, findings: Finding[], onDelta: OnDelta, onUsage: OnUsage): Promise<string>;

  // ---- actions ----
  /** After a report: concrete work items the CEO could approve (0-4). */
  proposeActions(company: Company, question: string, findings: Finding[], report: string, onUsage: OnUsage): Promise<ProposedAction[]>;
  /** Turn a direct CEO order into an action for the best-fit department. */
  planOrder(company: Company, order: string, onUsage: OnUsage): Promise<OrderPlan>;
  // Department-level calls (headReply, kickoff, produce, signoff, planTools) run on the department's harness.
  /** Head receives the order and assigns it to a team member. */
  kickoff(company: Company, dept: Department, action: Action, onUsage: OnUsage): Promise<Kickoff>;
  /** The assigned team member produces the deliverable, streamed. `upstream` = outputs of the actions it depends on. */
  produce(company: Company, dept: Department, action: Action, assignee: string, upstream: Upstream[], onDelta: OnDelta, onUsage: OnUsage): Promise<string>;
  /** After producing: which tool calls (email / purchase / API) the work needs. Guardrails are applied afterwards. */
  planTools(company: Company, dept: Department, action: Action, deliverable: string, onUsage: OnUsage): Promise<ToolRequest[]>;
  /** Head checks the deliverable against the brief (proof of done). `fix` = what to change if it fails. */
  review(company: Company, dept: Department, action: Action, deliverable: string, onUsage: OnUsage): Promise<Review>;
  /** Head reviews the deliverable and signs off (1-2 sentences), streamed. */
  signoff(company: Company, dept: Department, action: Action, assignee: string, deliverable: string, onDelta: OnDelta, onUsage: OnUsage): Promise<string>;

  // ---- people: backfills ----
  /** HR interviews the CEO/manager about a missing person, one question at a time. Runs on HR's harness. */
  interview(company: Company, hr: Department, dept: Department, b: Backfill, onUsage: OnUsage): Promise<InterviewTurn>;
  /** HR turns the interview into a role profile and names the AI employee. */
  draftProfile(company: Company, hr: Department, dept: Department, b: Backfill, onUsage: OnUsage): Promise<DraftedProfile>;
  /** A team member answers a direct message from the CEO, in role. Runs on the member's harness. */
  chat(company: Company, dept: Department, person: Person, history: ChatLine[], message: string, onUsage: OnUsage): Promise<ChatReply>;
  /** Reply to an outside contact in a thread, as this agent, within their workplace rules. */
  reply(company: Company, dept: Department, person: Person, thread: Thread, onUsage: OnUsage): Promise<AgentReply>;
  /** An AI teammate (from) hands a piece of work to a human colleague: what is needed, background, steps, definition of done. */
  handoff(company: Company, dept: Department, from: string, to: Person, task: string, context: string, onUsage: OnUsage): Promise<HandoffPacket>;
}

import type { Action, Candidate, Company, Department, Hire, RouteStep } from "../shared/types";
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
}

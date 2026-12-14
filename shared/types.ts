// Types shared by the server (agents) and the client (game view).

export interface Person {
  name: string;
  role: string;
  /** Who fills the seat. Missing = "ai" (generated team members are AI agents). Humans are never assigned AI work. */
  kind?: "human" | "ai";
  /** vacant = the person left and the seat waits for a backfill. Missing = active. */
  status?: "active" | "vacant";
  /** Who this person reports to: a name in the company, or "CEO". Missing = the department head. */
  reportsTo?: string;
  /** What the seat actually does, learned in the HR intake interview (backfilled AI employees). */
  profile?: RoleProfile;
  /** AI employees hired through a backfill run on their own seniority (model). */
  seniority?: Seniority;
  hiredAt?: string;
  /** Who held the seat before (backfills). */
  replaced?: string;
  vacatedAt?: string;
  /** First-week checklist for a new AI employee. */
  onboarding?: { item: string; done: boolean }[];
  /** Direct messages between the CEO and this person (last 30). */
  chat?: ChatLine[];
  /** Work email. Emails this agent drafts are sent from it (sandbox). */
  email?: string;
  /** Avatar: an image data URL (resized to 96px in the browser) or an emoji. */
  avatar?: string;
  /** What this specialized agent is for: their expertise and how they work. Goes into their prompt. */
  focus?: string;
  /** How they communicate: hours, SLA, languages, tone, signature, playbook, AI disclosure. */
  workplace?: Workplace;
  /** Trust ladder for outbound replies. Missing = shadow. */
  mode?: TrustMode;
  /** Supervisor edits to their drafts (last 20); fed back into their prompt. */
  corrections?: { at: string; before: string; after: string }[];
  /** Human team members: what they own, what they are good at, and the AI tool they work with. */
  human?: HumanProfile;
  /** Their pair: a teammate or the head (AI or human). An AI companion peer-reviews their work; a human companion gets the next step after each delivery. */
  companion?: string;
  /** Other departments (ids) this person also works for, e.g. a strategy tracker shared by HR and Marketing. Their heads review this person's reports too. */
  supports?: string[];
}

/** The AI assistant a human colleague works with. AI teammates write handoffs as ready-to-paste prompts for it. */
export type AiTool = "none" | "chatgpt" | "claude" | "copilot" | "gemini" | "github-copilot" | "cursor" | "other";

export interface HumanProfile {
  /** What they own, one item per entry. */
  responsibilities: string[];
  /** What they are good at. */
  skills: string[];
  /** e.g. "Sun-Thu 09:00-18:00 Dubai". */
  hours?: string;
  aiTool: AiTool;
  /** The tool name when aiTool is "other". */
  aiToolName?: string;
  /** How they like work handed over: format, language, level of detail. */
  prefers?: string;
}

/** What an AI teammate hands to a human: the content. The prompt for their tool is rendered from it (shared/handoff.ts). */
export interface HandoffPacket {
  title: string;
  /** Two or three sentences for the human: what is needed and why. */
  summary: string;
  /** Background the human (and their AI tool) needs: facts, numbers, earlier work. */
  context: string;
  steps: string[];
  /** How the human knows it is done. */
  acceptance: string[];
  /** When it is needed, in words. */
  due?: string;
}

export interface Handoff {
  id: string;
  deptId: string;
  /** The human it is for. */
  to: string;
  /** The AI teammate (or head) handing it over. */
  from: string;
  createdAt: string;
  status: "open" | "done";
  packet: HandoffPacket;
  /** The delivered action it follows from (automatic handoffs). */
  actionId?: string;
  source: "auto" | "manual";
  /** What the human reported back when closing it. The team remembers it. */
  result?: string;
  doneAt?: string;
}

export type TrustMode = "shadow" | "assisted" | "autonomous";

export interface Workplace {
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  start: string;
  end: string;
  timezone: string;
  /** First-response target during working hours. */
  slaMins: number;
  languages: string[];
  tone: string;
  signature: string;
  /** The client's SOPs, FAQs and canned answers. */
  playbook: string;
  /** Add an "AI assistant" line to the signature. */
  disclose: boolean;
}

export interface ReplyQa {
  score: number;
  checks: { name: string; pass: boolean; note: string }[];
}

export interface ThreadMsg {
  from: "contact" | "agent" | "supervisor";
  text: string;
  at: string;
  /** agent messages: draft = waiting for a supervisor; held = approved but outside working hours; sent; discarded. */
  status?: "draft" | "held" | "sent" | "discarded";
  /** A supervisor approved, edited or discarded it. */
  reviewed?: boolean;
  edited?: boolean;
  qa?: ReplyQa;
  /** What was escalated to the manager. */
  escalated?: string;
  /** Why it waits (e.g. "Sensitive: refund"). */
  why?: string;
  /** Supervisor corrections the agent applied in this reply. */
  learned?: string[];
}

/** A conversation with an outside contact (a client's customer, a vendor…), handled by one agent. */
export interface Thread {
  id: string;
  deptId: string;
  agent: string;
  contact: { name: string; email: string; org?: string };
  channel: "email" | "chat";
  subject: string;
  status: "open" | "waiting" | "escalated" | "resolved";
  messages: ThreadMsg[];
  createdAt: string;
  slaMins: number;
  /** Minutes from the first inbound message to the first reply that went out. */
  firstResponseMins?: number;
}

export interface ChatLine {
  from: "ceo" | "them";
  text: string;
  at: string;
  /** An action filed from this message. */
  actionId?: string;
  escalated?: boolean;
}

/** One recurring duty of a role; becomes a standing order when the AI employee starts. */
export interface Duty {
  title: string;
  cadence: Cadence;
  time: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  deliverableType: string;
  brief: string;
}

/** Everything a new hire needs to do the job: learned from the manager in the HR intake interview. */
export interface RoleProfile {
  title: string;
  /** Why the seat exists, in 1-3 sentences. */
  summary: string;
  reportsTo: string;
  responsibilities: string[];
  duties: Duty[];
  /** What they produce, and for whom. */
  deliverables: string[];
  /** Systems and tools the role uses. */
  tools: string[];
  /** People and teams they work with. */
  stakeholders: string[];
  /** How the manager judges good work. */
  kpis: string[];
  /** Decisions they may take alone. */
  decides: string[];
  /** What they must hand to their manager. */
  escalates: string[];
  /** In-flight work, gotchas, context from the previous person. */
  handover: string[];
}

export type InterviewTopic = "role" | "reporting" | "duties" | "deliverables" | "tools" | "stakeholders" | "kpis" | "authority" | "handover";

/** HR backfilling a missing person: intake interview with the CEO/manager, a role profile, then an AI hire. */
export interface Backfill {
  id: string;
  deptId: string;
  /** Name of the person who left (empty = a brand-new seat). */
  seat: string;
  /** The seat's role title as it was. */
  role: string;
  status: "interviewing" | "drafted" | "onboarded" | "cancelled";
  /** HR person running the interview. */
  interviewer: string;
  /** topic = what HR's question was about (demo engine bookkeeping). */
  transcript: { from: "hr" | "ceo"; text: string; at: string; topic?: InterviewTopic }[];
  covered: InterviewTopic[];
  /** HR thinks it has enough to write the profile. */
  ready: boolean;
  profile?: RoleProfile;
  /** Suggested name for the AI employee. */
  suggestedName?: string;
  hiredName?: string;
  createdAt: string;
  costUsd?: number;
}

export interface DepartmentHead {
  name: string;
  title: string;
  personality: string;
  /** Missing = "ai". A human head decides; the department's AI desk speaks for them and sends them sign-offs and escalations as handoffs. */
  kind?: "ai" | "human";
  email?: string;
  avatar?: string;
  /** Human heads: responsibilities, skills and the AI tool they use (handoffs are written for it). */
  human?: HumanProfile;
}

export interface MemoryEntry {
  question: string;
  answer: string;
  at: string;
}

export interface Department {
  id: string;
  name: string;
  emoji: string;
  color: string;
  mission: string;
  head: DepartmentHead;
  team: Person[];
  responsibilities: string[];
  createdAt: string;
  memory: MemoryEntry[];
  /** How this department's agents run. Missing = DEFAULT_HARNESS. */
  harness?: Harness;
  /** AI spend this month (spentMonth), in USD (from token usage). Rolls over to 0 each month. */
  spentUsd?: number;
  /** Sandbox purchases this month, in USD. */
  purchasedUsd?: number;
  /** "YYYY-MM" the spend counters belong to. */
  spentMonth?: string;
  /** Month in which the 80% budget alert already went out ("YYYY-MM"). */
  alertedMonth?: string;
  /** The People & HR department recruits every other department. It can't be dissolved. */
  recruiter?: boolean;
  /** Seniority the head was hired at (sets the default model). */
  seniority?: Seniority;
}

export type Seniority = "junior" | "mid" | "senior" | "principal";

/** One candidate on an HR shortlist. Seniority decides the model the department runs on. */
export interface Candidate {
  seniority: Seniority;
  name: string;
  title: string;
  personality: string;
  /** Why this candidate, in HR's words (1-2 sentences). */
  pitch: string;
  team: Person[];
}

/** A hiring request handled by HR: the role, and a shortlist for the CEO to pick from. */
export interface Hire {
  id: string;
  /** What the CEO asked for: a description or a full job description. */
  brief: string;
  status: "open" | "hired" | "closed";
  createdAt: string;
  role: { name: string; emoji: string; mission: string; responsibilities: string[] };
  /** HR's short summary of the requisition. */
  summary: string;
  candidates: Candidate[];
  hiredDeptId?: string;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type ToolKind = "email" | "purchase" | "api";

/** The agent harness a department runs on: model, limits, tools and guardrails. */
export interface Harness {
  model: string;
  effort: Effort;
  /** Max output tokens per deliverable. */
  maxTokens: number;
  /** Extra standing instructions added to the department's prompts. */
  instructions: string;
  tools: Record<ToolKind, boolean>;
  /** Stop the department's AI work once its spend reaches this (USD). 0 = no cap. */
  costCapUsd: number;
  /** Largest single purchase the department may request (USD). */
  purchaseLimitUsd: number;
  /** API hosts the department may call without asking. Other hosts need CEO approval. */
  apiAllowlist: string[];
  /** $/million tokens, only used for custom model ids. */
  priceIn?: number;
  priceOut?: number;
}

export type ToolStatus = "needs_approval" | "approved" | "rejected" | "done" | "failed" | "blocked";

/** A side effect a department wants to perform after producing its deliverable. Executed in a sandbox. */
export interface ToolCall {
  id: string;
  kind: ToolKind;
  title: string;
  /** email: to, subject, body · purchase: vendor, item, amountUsd · api: method, url, purpose */
  input: Record<string, string | number>;
  status: ToolStatus;
  /** Why it is blocked, or what happened. */
  reason?: string;
  result?: string;
  at?: string;
}

/** review = deliverable is ready, but tool calls wait for the CEO's approval. */
export type ActionStatus = "proposed" | "queued" | "working" | "review" | "done" | "dismissed" | "failed";

/** A piece of work the CEO wants done. A department produces a deliverable for it. */
export interface Action {
  id: string;
  title: string;
  deptId: string;
  /** What exactly to produce, and any constraints. */
  brief: string;
  /** Kind of work product, e.g. "Email draft", "Budget model", "One-page plan". */
  deliverableType: string;
  status: ActionStatus;
  /** The question whose report proposed this action, if any. */
  origin?: string;
  createdAt: string;
  doneAt?: string;
  assignee?: string;
  deliverable?: string;
  signoff?: string;
  /** CEO's revision notes for the next run. */
  feedback?: string;
  revisions: number;
  /** Actions that must be done before this one starts; their output is passed in. */
  dependsOn?: string[];
  toolCalls?: ToolCall[];
  /** Estimated AI cost of producing this action (USD). */
  costUsd?: number;
  /** Model that produced the deliverable. */
  model?: string;
  /** Why the action failed. */
  error?: string;
  /** Standing order that created this action, if any. */
  scheduleId?: string;
  /** The head's quality review against the brief (proof of done). */
  qa?: QaResult;
  /** Team member this order is addressed to (the head still hands it over). */
  assignTo?: string;
  /** Heads who must approve this deliverable before it reaches the CEO (from the standing order). */
  approvals?: Approval[];
}

/** One department head's approval of a deliverable before it goes to the CEO. */
export interface Approval {
  deptId: string;
  head: string;
  status: "pending" | "approved" | "changes";
  /** What the head said (approval note, or what must change). */
  note?: string;
  at?: string;
}

/** One acceptance check the head ran on a deliverable. */
export interface QaCheck {
  criterion: string;
  met: boolean;
  note: string;
}

export interface QaResult {
  pass: boolean;
  checks: QaCheck[];
  /** How many times the head sent it back to the team before accepting (0 = right first time). */
  reworks: number;
  /** Who reviewed. */
  reviewer: string;
}

export type Cadence = "daily" | "weekdays" | "weekly" | "monthly";

/** A standing order: a department produces this deliverable on a schedule, without being asked. */
export interface Schedule {
  id: string;
  deptId: string;
  title: string;
  brief: string;
  deliverableType: string;
  cadence: Cadence;
  /** Local time "HH:MM". */
  time: string;
  /** weekly: 0 = Sunday … 6 = Saturday. */
  dayOfWeek?: number;
  /** monthly: 1-28. */
  dayOfMonth?: number;
  enabled: boolean;
  createdAt: string;
  nextRunAt: string;
  lastRunAt?: string;
  lastActionId?: string;
  lastStatus?: "done" | "review" | "failed" | "skipped";
  runs: number;
  /** Team member who owns this duty (e.g. a backfilled AI employee). Missing = the head picks. */
  assignee?: string;
  /** Departments (ids) whose heads must approve each run before it reaches the CEO. */
  approvers?: string[];
  /** A finished deliverable (action id) every run tracks against, e.g. the strategy plan. Passed in as input. */
  basedOn?: string;
}

/** Company-wide rules the CEO sets once instead of approving every single thing. */
export interface Policy {
  /** Company-wide monthly AI budget (USD). 0 = no company cap (department budgets still apply). */
  monthlyBudgetUsd: number;
  /** Alert the CEO when a budget passes this share (percent). */
  alertAtPct: number;
  /** Purchases at or under this amount run without asking (USD). 0 = always ask. */
  autoApprovePurchaseUsd: number;
  /** Emails to these domains are internal and go out without asking, e.g. ["mycompany.com"]. */
  internalEmailDomains: string[];
  /** Have the department head check every deliverable against the brief and send it back once if it falls short. */
  qaReview: boolean;
}

export type InboxKind = "report" | "approval" | "alert" | "failure" | "hire" | "escalation";

/** Something for the CEO: a scheduled report, an approval request, a budget alert… */
export interface InboxItem {
  id: string;
  at: string;
  kind: InboxKind;
  title: string;
  body?: string;
  deptId?: string;
  actionId?: string;
  read: boolean;
}

/** Append-only record of who did what. */
export interface AuditEntry {
  id: string;
  at: string;
  /** "CEO", "Scheduler", "Policy", or a department name. */
  actor: string;
  kind: "hire" | "dissolve" | "harness" | "seniority" | "policy" | "schedule" | "approve" | "reject" | "auto_approve" | "blocked" | "budget" | "run" | "qa" | "company" | "people";
  text: string;
  deptId?: string;
  actionId?: string;
}

export interface Company {
  name: string;
  description: string;
  departments: Department[];
  actions: Action[];
  hires: Hire[];
  stats: { missions: number; actionsDone: number; inputTokens: number; outputTokens: number };
  schedules: Schedule[];
  policy: Policy;
  inbox: InboxItem[];
  audit: AuditEntry[];
  /** AI spend ledger: day "YYYY-MM-DD" → department id ("_relay" = the courier/chief of staff) → USD. */
  spend: Record<string, Record<string, number>>;
  /** Budget alerts already sent: key → "YYYY-MM". */
  alerts?: Record<string, string>;
  /** HR backfills: intake interviews and AI hires replacing people who left. */
  backfills: Backfill[];
  /** Conversations with outside contacts handled by AI agents. */
  threads?: Thread[];
  handoffs?: Handoff[];
}

/** Live notifications pushed to every open client (GET /api/events). */
export type LiveEvent =
  | { type: "changed" }
  | { type: "inbox"; item: InboxItem }
  | { type: "bg"; running: boolean; title?: string; deptId?: string }
  | { type: "work_start"; actionId: string; deptId: string; assignee: string; title: string }
  | { type: "work_end"; actionId: string };

export type Depth = "quick" | "thorough";

export interface AskRequest {
  question: string;
  depth: Depth;
}

/** Run existing actions (several = in parallel, optionally one with revision notes), or file and run a direct order. */
export interface RunRequest {
  actionIds?: string[];
  actionId?: string;
  feedback?: string;
  order?: string;
}

/** Who is speaking in a conversation bubble. */
export type Speaker =
  | { kind: "ceo" }
  | { kind: "relay" }
  | { kind: "head"; deptId: string }
  | { kind: "staff"; deptId: string; name: string };

export interface RouteStep {
  deptId: string;
  why: string;
}

/** Server-sent events streamed during a mission (one question). */
export type MissionEvent =
  | { type: "mission_start"; missionId: string; question: string }
  | { type: "route"; reasoning: string; steps: RouteStep[] }
  | { type: "walk"; to: string /* deptId or "ceo" */ }
  | { type: "msg_start"; msgId: string; speaker: Speaker; to: Speaker; final?: boolean; deliverable?: { actionId: string; title: string; type: string } }
  | { type: "msg_delta"; msgId: string; text: string }
  | { type: "msg_end"; msgId: string }
  | { type: "usage"; inputTokens: number; outputTokens: number }
  /** An action was created or changed (proposed, started, finished…). */
  | { type: "action"; action: Action }
  /** A team member sits down to produce a deliverable / gets up again. */
  | { type: "work_start"; actionId: string; deptId: string; assignee: string; title: string }
  | { type: "work_end"; actionId: string }
  /** HR finished a shortlist for the CEO. */
  | { type: "hire"; hire: Hire }
  | { type: "error"; message: string }
  | { type: "mission_end" };

export interface ServerInfo {
  mode: "live" | "demo";
  model: string;
}

/** White-label branding. Defaults live in /brand.json; edits made in the app go to data/brand.json. */
export interface Brand {
  productName: string;
  tagline: string;
  /** Image URL or data: URL. Empty = use logoMark. */
  logoUrl: string;
  /** Short text/emoji mark used when there is no logo image. */
  logoMark: string;
  primaryColor: string;
  accentColor: string;
  courierName: string;
  courierTitle: string;
  ceoTitle: string;
  showPoweredBy: boolean;
}

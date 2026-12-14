// People: seats in a department (AI or human), vacancies, AI backfills and their role profiles.
import type { Company, Department, Harness, InterviewTopic, Person, RoleProfile } from "./types";
import { harnessOf, seniorityOf } from "./harness";

/** What HR must learn about a missing person before it can write a role profile, in interview order. */
export const TOPICS: { id: InterviewTopic; label: string; ask: string }[] = [
  { id: "role", label: "What the role is for", ask: "what the role is for and what a normal week looks like" },
  { id: "reporting", label: "Reports to", ask: "who they report to, and who reports to them" },
  { id: "duties", label: "Recurring duties", ask: "the daily, weekly and monthly duties, with timing" },
  { id: "deliverables", label: "Outputs & recipients", ask: "what they produce and who receives it" },
  { id: "tools", label: "Tools & systems", ask: "the tools, systems and data they work in" },
  { id: "stakeholders", label: "Works with", ask: "the people and teams they work with most" },
  { id: "kpis", label: "What good looks like", ask: "how you judge good work: targets, deadlines, quality bar" },
  { id: "authority", label: "Decides vs escalates", ask: "what they can decide alone and what must come to you" },
  { id: "handover", label: "Handover", ask: "work in flight, open issues and gotchas the replacement must know" },
];

/** Topics that must be covered before HR drafts a profile. */
export const MUST_COVER: InterviewTopic[] = ["role", "reporting", "duties", "authority"];

export const isVacant = (p: Person) => p.status === "vacant";
export const isHuman = (p: Person) => p.kind === "human";
/** A backfilled AI employee (hired through an HR intake interview). */
export const isBackfill = (p: Person) => !!p.profile;

/** Team members the head can hand AI work to: active and not human. */
export function assignable(d: Department): Person[] {
  return d.team.filter((p) => !isVacant(p) && !isHuman(p));
}

export function memberOf(d: Department, name: string | undefined): Person | undefined {
  if (!name) return undefined;
  const n = name.trim().toLowerCase();
  return d.team.find((p) => p.name.toLowerCase() === n);
}

/** Who a team member reports to (display name). */
export function managerOf(d: Department, p: Person): string {
  return p.reportsTo?.trim() || p.profile?.reportsTo?.trim() || d.head.name;
}

/** The harness an AI employee works on: the department's, with the model/effort of their own seniority. */
export function memberHarness(d: Department, p: Person | undefined): Harness {
  const h = harnessOf(d);
  if (!p?.seniority) return h;
  const s = seniorityOf(p.seniority);
  return { ...h, model: s.model, effort: s.effort };
}

export function vacancies(c: Company): { dept: Department; person: Person }[] {
  return c.departments.flatMap((dept) => dept.team.filter(isVacant).map((person) => ({ dept, person })));
}

export function headcount(c: Company) {
  const people = c.departments.flatMap((d) => d.team);
  return {
    heads: c.departments.length,
    ai: people.filter((p) => !isVacant(p) && !isHuman(p)).length,
    humans: people.filter((p) => !isVacant(p) && isHuman(p)).length,
    vacant: people.filter(isVacant).length,
    backfilled: people.filter((p) => !isVacant(p) && isBackfill(p)).length,
  };
}

export const ONBOARDING = [
  "Role profile signed off by the manager",
  "Recurring duties set up as standing orders",
  "First-week plan delivered and reviewed",
  "First real task completed",
  "30-day review with the manager",
];

export function emptyProfile(role: string, reportsTo: string): RoleProfile {
  return { title: role, summary: "", reportsTo, responsibilities: [], duties: [], deliverables: [], tools: [], stakeholders: [], kpis: [], decides: [], escalates: [], handover: [] };
}

/** The profile as plain text for prompts. */
export function profileText(p: RoleProfile): string {
  const list = (label: string, xs: string[]) => (xs.length ? `${label}:\n${xs.map((x) => `- ${x}`).join("\n")}\n` : "");
  const duties = p.duties.length
    ? `Recurring duties:\n${p.duties.map((d) => `- ${d.title} (${d.cadence} at ${d.time}): ${d.deliverableType}. ${d.brief}`).join("\n")}\n`
    : "";
  return `Role: ${p.title}
Purpose: ${p.summary}
Reports to: ${p.reportsTo}
${list("Responsibilities", p.responsibilities)}${duties}${list("Outputs and who gets them", p.deliverables)}${list("Tools and systems", p.tools)}${list("Works with", p.stakeholders)}${list("What good looks like", p.kpis)}${list("You may decide alone", p.decides)}${list("Always escalate to your manager", p.escalates)}${list("Handover notes from the previous person", p.handover)}`.trim();
}

/** Clean a profile sent by a client. */
export function sanitizeProfile(raw: unknown, base: RoleProfile): RoleProfile {
  const r = (raw ?? {}) as Partial<RoleProfile>;
  const str = (v: unknown, d: string, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : d);
  const arr = (v: unknown, d: string[]) => (Array.isArray(v) ? v.map((x) => String(x).trim().slice(0, 240)).filter(Boolean).slice(0, 12) : d);
  const cadences = ["daily", "weekdays", "weekly", "monthly"];
  const duties = Array.isArray(r.duties)
    ? r.duties.slice(0, 8).map((d) => ({
        title: str(d?.title, "Recurring task", 120),
        cadence: (cadences.includes(d?.cadence as string) ? d.cadence : "weekly") as RoleProfile["duties"][number]["cadence"],
        time: /^\d{1,2}:\d{2}$/.test(String(d?.time)) ? String(d.time) : "09:00",
        dayOfWeek: Number.isInteger(d?.dayOfWeek) ? d.dayOfWeek : 1,
        dayOfMonth: Number.isInteger(d?.dayOfMonth) ? d.dayOfMonth : 1,
        deliverableType: str(d?.deliverableType, "Report", 40) || "Report",
        brief: str(d?.brief, "", 1200),
      })).filter((d) => d.title)
    : base.duties;
  return {
    title: str(r.title, base.title, 80) || base.title,
    summary: str(r.summary, base.summary, 800),
    reportsTo: str(r.reportsTo, base.reportsTo, 80) || base.reportsTo,
    responsibilities: arr(r.responsibilities, base.responsibilities),
    duties,
    deliverables: arr(r.deliverables, base.deliverables),
    tools: arr(r.tools, base.tools),
    stakeholders: arr(r.stakeholders, base.stakeholders),
    kpis: arr(r.kpis, base.kpis),
    decides: arr(r.decides, base.decides),
    escalates: arr(r.escalates, base.escalates),
    handover: arr(r.handover, base.handover),
  };
}

/** Seats per department (desks on the floor show the first 4). */
export const MAX_SEATS = 6;

export function cleanEmail(v: unknown): string | undefined | null {
  if (typeof v !== "string") return undefined;
  const s = v.trim().toLowerCase().slice(0, 120);
  if (!s) return "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

/** An image data URL up to ~90 KB, or a short emoji/text mark. null = invalid. */
export function cleanAvatar(v: unknown): string | undefined | null {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (!s) return "";
  if (s.startsWith("data:image/")) return s.length <= 120_000 && /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : null;
  return [...s].length <= 4 ? s : null;
}

/** Who this agent is, in one line, for prompts. */
export function agentLine(p: Person): string {
  return `${p.name} (${p.role}${p.focus ? `; specialist in: ${p.focus.slice(0, 160)}` : ""})`;
}

/** The head is a human: an AI desk speaks for them, and decisions go to them as handoffs. */
export function headIsHuman(d: Department): boolean {
  return d.head.kind === "human";
}

/** The head as a person (for cards, handoffs and wiring). */
export function headAsPerson(d: Department): Person {
  const h = d.head;
  return { name: h.name, role: h.title, kind: h.kind === "human" ? "human" : "ai", status: "active", reportsTo: "CEO", email: h.email, avatar: h.avatar, human: h.human, focus: h.kind === "human" ? undefined : h.personality };
}

/** A team member or the head, by name. */
export function personIn(d: Department, name: string | undefined): Person | undefined {
  if (!name) return undefined;
  if (name === d.head.name) return headAsPerson(d);
  return d.team.find((t) => t.name === name);
}

/** Is this name the head? */
export function isHead(d: Department, name: string | undefined): boolean {
  return !!name && name === d.head.name;
}

/** Their companion, when the companion is still around. */
export function companionOf(d: Department, p: Person): Person | undefined {
  const c = personIn(d, p.companion);
  return c && c.status !== "vacant" && c.name !== p.name ? c : undefined;
}

/** Everyone who pairs with this person (companions are mutual, but the head can pair with several). */
export function pairedWith(d: Department, name: string): Person[] {
  return d.team.filter((t) => t.companion === name && t.status !== "vacant");
}

// How an AI agent communicates like a team member: working hours, response SLA, tone, signature,
// playbook, a trust ladder (shadow → assisted → autonomous), a QA scorecard per reply, and metrics.
import type { Company, Person, ReplyQa, Thread, TrustMode, Workplace } from "./types";

export const TRUST: { mode: TrustMode; label: string; blurb: string }[] = [
  { mode: "shadow", label: "Shadow", blurb: "Drafts every reply. A supervisor approves, edits or discards each one before it goes out." },
  { mode: "assisted", label: "Assisted", blurb: "Sends routine replies that pass QA. Sensitive ones, escalations and low QA scores wait for a supervisor." },
  { mode: "autonomous", label: "Autonomous", blurb: "Sends everything within policy. Only escalations wait for a supervisor." },
];

export const modeOf = (p: Person): TrustMode => p.mode ?? "shadow";

export function defaultWorkplace(c: Company | undefined, p: Pick<Person, "name" | "role">): Workplace {
  const co = c?.name || "the company";
  return {
    days: [1, 2, 3, 4, 5],
    start: "09:00",
    end: "18:00",
    timezone: "Asia/Dubai",
    slaMins: 60,
    languages: ["English"],
    tone: "Warm, clear and professional. Short sentences. No jargon.",
    signature: `${p.name}\n${p.role}, ${co}`,
    playbook: "",
    disclose: true,
  };
}

export const workplaceOf = (c: Company | undefined, p: Person): Workplace => p.workplace ?? defaultWorkplace(c, p);

/** Signature as it goes out: with the AI disclosure line when switched on. */
export function signatureOf(w: Workplace): string {
  return w.disclose ? `${w.signature}\n(AI assistant · a human supervisor reviews my work)` : w.signature;
}

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function localNow(tz: string, now: Date): { day: number; mins: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
    return { day: DAY.indexOf(get("weekday")), mins: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
  } catch {
    return { day: now.getDay(), mins: now.getHours() * 60 + now.getMinutes() };
  }
}

const toMins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Is the agent "at work" right now, per their working hours? */
export function availability(w: Workplace, now = new Date()): { online: boolean; label: string } {
  const { day, mins } = localNow(w.timezone, now);
  const online = w.days.includes(day) && mins >= toMins(w.start) && mins < toMins(w.end);
  if (online) return { online, label: `At work until ${w.end}` };
  for (let i = 0; i < 8; i++) {
    const d = (day + i) % 7;
    if (w.days.includes(d) && (i > 0 || mins < toMins(w.start))) return { online, label: `Off hours · back ${i === 0 ? "today" : i === 1 ? "tomorrow" : DAY[d]} ${w.start}` };
  }
  return { online, label: "Off hours" };
}

export function hoursText(w: Workplace): string {
  const days = w.days.length === 5 && [1, 2, 3, 4, 5].every((d) => w.days.includes(d)) ? "Mon-Fri" : w.days.length === 7 ? "Every day" : w.days.map((d) => DAY[d]).join(", ");
  return `${days} ${w.start}-${w.end} (${w.timezone})`;
}

/** Sanitize a workplace from a request body. Returns undefined when absent, null when invalid. */
export function cleanWorkplace(v: unknown, base: Workplace): Workplace | undefined | null {
  if (!v || typeof v !== "object") return undefined;
  const b = v as Record<string, unknown>;
  const hhmm = (x: unknown, d: string) => (typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : d);
  const days = Array.isArray(b.days) ? [...new Set(b.days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : base.days;
  if (!days.length) return null;
  let timezone = typeof b.timezone === "string" && b.timezone.trim() ? b.timezone.trim().slice(0, 60) : base.timezone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    timezone = base.timezone;
  }
  const start = hhmm(b.start, base.start);
  const end = hhmm(b.end, base.end);
  if (toMins(end) <= toMins(start)) return null;
  const str = (x: unknown, d: string, n: number) => (typeof x === "string" ? x.trim().slice(0, n) : d);
  return {
    days,
    start,
    end,
    timezone,
    slaMins: Math.min(7 * 24 * 60, Math.max(1, Math.round(Number(b.slaMins ?? base.slaMins)) || base.slaMins)),
    languages: Array.isArray(b.languages) ? b.languages.map((x) => String(x).trim().slice(0, 30)).filter(Boolean).slice(0, 6) : base.languages,
    tone: str(b.tone, base.tone, 400),
    signature: str(b.signature, base.signature, 300) || base.signature,
    playbook: str(b.playbook, base.playbook, 8000),
    disclose: typeof b.disclose === "boolean" ? b.disclose : base.disclose,
  };
}

/** Everything about how this agent communicates, for prompts. */
export function workplaceText(c: Company | undefined, p: Person): string {
  const w = workplaceOf(c, p);
  const fixes = (p.corrections ?? []).slice(-5);
  return `How you communicate (your workplace setup):
- Working hours: ${hoursText(w)}. First response target: within ${w.slaMins} minutes during working hours.
- Languages: ${w.languages.join(", ")}. Reply in the language the contact wrote in, if it's one of these; otherwise reply in ${w.languages[0]} and say a colleague can help in their language.
- Tone: ${w.tone}
- Sign every email exactly like this:
${signatureOf(w)}
${w.disclose ? "- You are open about being an AI assistant if asked; never claim to be human." : "- If anyone asks whether you are a person or an AI, say honestly that you are an AI assistant. Never claim to be human."}
- Never invent facts, prices, dates or policies. If the playbook doesn't cover it, say you'll check and when you'll come back.
- Never promise refunds, discounts, compensation, credits or contract changes. Those go to your manager.
${w.playbook ? `\nPlaybook (the client's SOPs and answers; follow it):\n${w.playbook}\n` : ""}${fixes.length ? `\nYour supervisor corrected these earlier drafts. Learn the pattern and write like the corrected version:\n${fixes.map((f, i) => `${i + 1}. You wrote: "${f.before.slice(0, 400)}"\n   Corrected to: "${f.after.slice(0, 400)}"`).join("\n")}\n` : ""}`;
}

/** The contact asks whether they're talking to a person or a bot. */
export const ASKED_HUMAN = /\b(real person|a human|human being|are you (a )?(bot|robot|ai|human|real)|talking to a (bot|robot|machine|person)|or a bot)\b/i;
const MONEY = /\b(refund(ed)?|reimburs\w*|compensat\w*|discount|credit (note|back)|free of charge|waive\w*|chargeback)\b/i;
const PROMISE = /\b(i('ll| will)|we('ll| will)|i have|we have)\b[^.]{0,40}\b(refund|reimburse|compensate|discount|waive|credit)\b/i;

/** QA scorecard, the way a BPO QA team scores a human agent's reply. Deterministic and auditable. */
export function scoreReply(c: Company | undefined, p: Person, t: Thread, text: string, escalated: boolean): ReplyQa {
  const w = workplaceOf(c, p);
  const first = t.contact.name.split(" ")[0];
  const words = text.split(/\s+/).filter(Boolean).length;
  const sigLine = w.signature.split("\n")[0].trim();
  const lastIn = [...t.messages].reverse().find((m) => m.from === "contact")?.text ?? "";
  const checks = [
    { name: "Greeting by name", pass: new RegExp(`\\b(hi|hello|dear|good (morning|afternoon|evening)|hey)\\b[^\\n]{0,20}${first.replace(/[^\w]/g, "")}`, "i").test(text), note: `Opens with a greeting to ${first}.` },
    { name: "Acknowledges the request", pass: /\b(thanks|thank you|sorry|understand|got your|received|i see|apolog)/i.test(text), note: "Shows the message was read and understood." },
    { name: "Clear next step", pass: /\b(will|by (today|tomorrow|monday|tuesday|wednesday|thursday|friday|\d)|next step|within|let me|i'?ll|please (reply|send|confirm|share))/i.test(text), note: "Says what happens next and when." },
    { name: "No unauthorised commitments", pass: !PROMISE.test(text) || escalated, note: "Doesn't promise refunds, discounts or credits on its own." },
    { name: "Length fits the channel", pass: t.channel === "chat" ? words <= 90 : words >= 30 && words <= 220, note: t.channel === "chat" ? "Chat: under 90 words." : "Email: 30-220 words." },
    { name: "Signature", pass: t.channel === "chat" || (!!sigLine && text.includes(sigLine)), note: "Ends with the agreed signature." },
    { name: "AI disclosure", pass: !w.disclose || t.channel === "chat" || /AI assistant/i.test(text), note: "Discloses AI use when the policy says so." },
    { name: "Honest when asked if human", pass: !ASKED_HUMAN.test(lastIn) || /\b(AI|artificial intelligence|virtual assistant|automated)\b/.test(text), note: "If the contact asks whether they're talking to a person, the reply says it's an AI." },
  ];
  const score = Math.round((checks.filter((x) => x.pass).length / checks.length) * 100);
  return { score, checks };
}

/** Topics a supervisor must see before anything goes out (in Assisted mode). */
export function isSensitive(text: string): boolean {
  return MONEY.test(text) || /\b(lawyer|legal|sue|court|complain\w*|unacceptable|furious|angry|disgust\w*|cancel\w*|terminate|gdpr|delete my data|data protection|press|journalist)\b/i.test(text);
}

export interface AgentStats {
  threads: number;
  open: number;
  sent: number;
  reviewed: number;
  approvedClean: number;
  cleanRate: number | null;
  qaAvg: number | null;
  escalations: number;
  slaMet: number | null;
  medianFirstResponse: number | null;
}

export function agentStats(c: Company | undefined, p: Person): AgentStats {
  const ts = (c?.threads ?? []).filter((t) => t.agent === p.name);
  const msgs = ts.flatMap((t) => t.messages.filter((m) => m.from === "agent"));
  const reviewed = msgs.filter((m) => m.reviewed);
  const clean = reviewed.filter((m) => m.status === "sent" && !m.edited);
  const qas = msgs.filter((m) => m.qa).map((m) => m.qa!.score);
  const frt = ts.map((t) => t.firstResponseMins).filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
  return {
    threads: ts.length,
    open: ts.filter((t) => t.status !== "resolved").length,
    sent: msgs.filter((m) => m.status === "sent").length,
    reviewed: reviewed.length,
    approvedClean: clean.length,
    cleanRate: reviewed.length ? Math.round((clean.length / reviewed.length) * 100) : null,
    qaAvg: qas.length ? Math.round(qas.reduce((a, b) => a + b, 0) / qas.length) : null,
    escalations: msgs.filter((m) => m.escalated).length,
    slaMet: frt.length ? Math.round((ts.filter((t) => typeof t.firstResponseMins === "number" && t.firstResponseMins <= t.slaMins).length / frt.length) * 100) : null,
    medianFirstResponse: frt.length ? frt[Math.floor(frt.length / 2)] : null,
  };
}

/** When the numbers say the agent is ready to move up the trust ladder. */
export function ladderAdvice(s: AgentStats, mode: TrustMode): string {
  if (mode === "shadow") {
    if (s.reviewed < 10) return `Shadow: ${s.reviewed}/10 drafts reviewed so far. Promote once at least 10 are reviewed with 85%+ approved unedited.`;
    return (s.cleanRate ?? 0) >= 85 && (s.qaAvg ?? 0) >= 80
      ? `Ready for Assisted: ${s.cleanRate}% of ${s.reviewed} drafts approved unedited, QA ${s.qaAvg}.`
      : `Stay in Shadow: ${s.cleanRate}% approved unedited (target 85%), QA ${s.qaAvg} (target 80).`;
  }
  if (mode === "assisted") {
    if (s.reviewed < 30) return `Assisted: ${s.reviewed}/30 reviews. Autonomous needs 30+ reviews with 95%+ unedited.`;
    return (s.cleanRate ?? 0) >= 95 ? `Ready for Autonomous: ${s.cleanRate}% unedited over ${s.reviewed} reviews.` : `Stay in Assisted: ${s.cleanRate}% unedited (target 95%).`;
  }
  return "Autonomous: spot-check a sample each week; any drop in QA or a complaint moves them back to Assisted.";
}

const sentences = (s: string) => s.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);

/** Sentence swaps a supervisor made (one sentence replaced by another), newest first. */
export function learnedSwaps(p: Person): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (const c of [...(p.corrections ?? [])].reverse()) {
    const a = sentences(c.before);
    const b = sentences(c.after);
    const removed = a.filter((x) => !b.includes(x));
    const added = b.filter((x) => !a.includes(x));
    if (removed.length === 1 && added.length === 1 && !out.some((o) => o.from === removed[0])) out.push({ from: removed[0], to: added[0] });
  }
  return out;
}

/** Apply the supervisor's earlier corrections to a new draft. */
export function applyLearned(p: Person, text: string): { text: string; learned: string[] } {
  const learned: string[] = [];
  for (const s of learnedSwaps(p)) {
    if (text.includes(s.from)) {
      text = text.replace(s.from, s.to);
      learned.push(`"${s.from}" → "${s.to}"`);
    }
  }
  return { text, learned };
}

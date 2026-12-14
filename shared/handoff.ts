// Human team members and handoffs: what an AI teammate sends a human, written for the AI tool that human uses.
import type { AiTool, Department, Handoff, HumanProfile, Person } from "./types";

export interface ToolInfo {
  id: AiTool;
  label: string;
  emoji: string;
  /** What kind of prompt suits it. */
  style: string;
  /** Opens the tool with the prompt filled in, when the tool supports it. */
  openUrl?: (prompt: string) => string;
}

export const AI_TOOLS: ToolInfo[] = [
  { id: "chatgpt", label: "ChatGPT", emoji: "🟢", style: "Markdown sections: role, context, task, done when, output format", openUrl: (q) => `https://chatgpt.com/?q=${encodeURIComponent(q)}` },
  { id: "claude", label: "Claude", emoji: "🟠", style: "XML-tagged context, task, constraints and output format", openUrl: (q) => `https://claude.ai/new?q=${encodeURIComponent(q)}` },
  { id: "copilot", label: "Microsoft 365 Copilot", emoji: "🔷", style: "Goal, context, sources, expectations (Microsoft's prompt pattern); points at their Outlook/Teams/files" },
  { id: "gemini", label: "Gemini", emoji: "✨", style: "Persona, task, context, format (Google's prompt pattern)" },
  { id: "github-copilot", label: "GitHub Copilot", emoji: "🐙", style: "A coding task: goal, context, acceptance criteria, constraints" },
  { id: "cursor", label: "Cursor", emoji: "⌨️", style: "A coding task: goal, context, acceptance criteria, constraints" },
  { id: "other", label: "Other AI tool", emoji: "🧩", style: "A clear generic prompt" },
  { id: "none", label: "No AI tool", emoji: "📝", style: "A plain brief and checklist, no prompt" },
];

export function toolOf(h: HumanProfile | undefined): ToolInfo {
  return AI_TOOLS.find((t) => t.id === h?.aiTool) ?? AI_TOOLS[AI_TOOLS.length - 1];
}

export function toolLabel(h: HumanProfile | undefined): string {
  return h?.aiTool === "other" && h.aiToolName ? h.aiToolName : toolOf(h).label;
}

const list = (v: unknown, max: number): string[] | undefined => {
  if (Array.isArray(v)) return v.map((x) => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, max);
  if (typeof v === "string") return v.split(/\n|;|,(?![^(]*\))/).map((x) => x.replace(/^[-•*\d.\s]+/, "").trim().slice(0, 200)).filter(Boolean).slice(0, max);
  return undefined;
};

/** Validate a human profile from a request body. undefined = not given. */
export function cleanHuman(v: unknown, base?: HumanProfile): HumanProfile | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  const str = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) || undefined : undefined);
  const tool = AI_TOOLS.some((t) => t.id === r.aiTool) ? (r.aiTool as AiTool) : base?.aiTool ?? "none";
  return {
    responsibilities: list(r.responsibilities, 12) ?? base?.responsibilities ?? [],
    skills: list(r.skills, 16) ?? base?.skills ?? [],
    hours: "hours" in r ? str(r.hours, 80) : base?.hours,
    aiTool: tool,
    aiToolName: tool === "other" ? str(r.aiToolName, 40) ?? base?.aiToolName : undefined,
    prefers: "prefers" in r ? str(r.prefers, 400) : base?.prefers,
  };
}

/** A human colleague, in one line, for AI prompts. */
export function humanLine(p: Person): string {
  const h = p.human;
  if (!h) return `${p.name} (${p.role}, human colleague)`;
  return `${p.name} (${p.role}, human colleague${h.responsibilities.length ? `; owns: ${h.responsibilities.slice(0, 5).join(", ")}` : ""}${h.skills.length ? `; skills: ${h.skills.slice(0, 6).join(", ")}` : ""}; works with ${toolLabel(h)})`;
}

const STOP = new Set("the a an and or of to for in on with by from our your their this that is are be as at it its we you they them make get do new all any per into about next before after until when will can has have been than then also only just over under out off via each every some such need needs".split(" "));
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ions|ion|ing|ed|es|e|s)$/, "")));

/** How well a piece of work fits a human's responsibilities and skills (0 = not at all). */
export function fitScore(p: Person, text: string): number {
  if (!p.human) return 0;
  const w = words(text);
  let score = 0;
  for (const r of p.human.responsibilities) for (const x of words(r)) if (w.has(x)) score += 2;
  for (const s of p.human.skills) for (const x of words(s)) if (w.has(x)) score += 1;
  for (const x of words(p.role)) if (w.has(x)) score += 1;
  return score;
}

/** The human whose responsibilities this work touches, if any (used to hand the next step over automatically). */
export function matchHuman(d: Department, text: string, min = 3): Person | undefined {
  const scored = d.team
    .filter((p) => p.kind === "human" && p.status !== "vacant" && p.human)
    .map((p) => ({ p, s: fitScore(p, text) }))
    .sort((a, b) => b.s - a.s);
  return scored[0] && scored[0].s >= min ? scored[0].p : undefined;
}

const bullets = (xs: string[], mark = "-") => xs.map((x, i) => (mark === "1." ? `${i + 1}. ${x}` : `${mark} ${x}`)).join("\n");

/** The note the human reads first, from their AI teammate. */
export function coverNote(h: Handoff, to: Person): string {
  const first = to.name.split(" ")[0];
  const tool = toolLabel(to.human);
  const how = to.human?.aiTool && to.human.aiTool !== "none" ? `The prompt below is written for ${tool}: paste it in as is.` : "Everything you need is below.";
  return `Hi ${first}, ${h.packet.summary}${h.packet.due ? ` Needed: ${h.packet.due}.` : ""} ${how}\n\n${h.from}`;
}

/** The ready-to-use text for the human's AI tool (or a plain brief when they don't use one). */
export function renderPrompt(h: Handoff, to: Person, company: string): string {
  const p = h.packet;
  const hp = to.human;
  const me = `${to.name}, ${to.role} at ${company || "our company"}`;
  const fmt = hp?.prefers || "Clear and concise. Use headings and bullet points; put numbers in a table.";
  const ctx = p.context.trim() || "(No extra background.)";
  const due = p.due ? `\nDeadline: ${p.due}.` : "";
  switch (hp?.aiTool ?? "none") {
    case "claude":
      return `I'm ${me}. My AI teammate ${h.from} handed me this task. Help me get it done.

<context>
${ctx}
</context>

<task>
${p.title}${due}
${bullets(p.steps, "1.")}
</task>

<done_when>
${bullets(p.acceptance)}
</done_when>

<constraints>
- Use only the facts in <context>. If something is missing, list it under "Open questions" instead of guessing.
- Don't make commitments on my behalf (money, dates, contracts).
</constraints>

<output_format>
${fmt}
</output_format>

Before you start, ask me up to 3 questions if anything is unclear.`;
    case "copilot":
      return `Goal: ${p.title}. ${p.summary}${due}

Context: I'm ${me}. ${ctx}

Source: use the facts above. Also check my recent Outlook emails, Teams chats and files about "${p.title}" and tell me which ones you used.

Expectations:
${bullets(p.steps, "1.")}
It is done when:
${bullets(p.acceptance)}
Format: ${fmt} Flag anything you couldn't confirm.`;
    case "gemini":
      return `Persona: you are an expert assistant helping ${me}.

Task: ${p.title}.${due}
${bullets(p.steps, "1.")}

Context:
${ctx}

Format: ${fmt}
It is done when:
${bullets(p.acceptance)}
If information is missing, list it as open questions instead of assuming.`;
    case "github-copilot":
    case "cursor":
      return `## Task
${p.title}${due}

${p.summary}

## Context
${ctx}

## Steps
${bullets(p.steps, "1.")}

## Acceptance criteria
${bullets(p.acceptance, "- [ ]")}

## Constraints
- Keep the change focused: don't touch unrelated files.
- Add or update tests for what you change and run them.
- If a requirement is ambiguous, stop and ask before writing code.`;
    case "none":
      return `${p.title}${due}

What's needed:
${bullets(p.steps, "1.")}

Done when:
${bullets(p.acceptance)}

Background:
${ctx}`;
    default:
      // ChatGPT and any other assistant: plain Markdown sections.
      return `# Role
You are my assistant. I'm ${me}; my AI teammate ${h.from} handed me this task.

# Context
${ctx}

# Task
${p.title}${due}
${bullets(p.steps, "1.")}

# Done when
${bullets(p.acceptance)}

# Output format
${fmt}

# Rules
- Use only the facts above; list anything missing as open questions.
- Ask me up to 3 clarifying questions first if needed.`;
  }
}

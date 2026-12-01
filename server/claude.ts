import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Action, Company, Department, Effort } from "../shared/types";
import { harnessOf } from "../shared/harness";
import { getBrand } from "./brand";
import type { Charter, Engine, Finding, Kickoff, Line, OnDelta, OnUsage, OrderPlan, ProposedAction, Review, RoutePlan, Shortlist, Upstream } from "./engine";
import type { ToolRequest } from "./tools";

/** The courier bot's display name (white-label configurable). */
const courier = () => getBrand().courierName;

const MODEL = process.env.COMPANY_OS_MODEL ?? "claude-opus-5-5";

// Server-side refusal fallback: if a request is declined by a safety classifier,
// the API re-runs it on a fallback model inside the same call.
const FALLBACK: { betas: Anthropic.Beta.AnthropicBeta[]; fallbacks: "default" } = {
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
};
// Haiku has no server-side fallback; custom model ids may not either.
const fallbackFor = (model: string) => (model.startsWith("claude-") && !model.includes("haiku") ? FALLBACK : {});

/** Per-call overrides from a department's agent harness. */
interface RunOpts {
  model?: string;
  maxTokens?: number;
}
const optsOf = (d: Department): RunOpts => {
  const h = harnessOf(d);
  return { model: h.model, maxTokens: h.maxTokens };
};
const standing = (d: Department) => {
  const i = harnessOf(d).instructions.trim();
  return i ? `\n\nThe CEO's standing instructions for your department (always follow them):\n${i}` : "";
};

const CharterSchema = z.object({
  name: z.string().describe("Department name, 1-3 words, Title Case"),
  emoji: z.string().describe("Exactly one emoji that represents the department"),
  mission: z.string().describe("One-sentence mission statement"),
  head: z.object({
    name: z.string().describe("Head's first and last name (diverse, realistic)"),
    title: z.string().describe("Job title, e.g. 'VP of Finance'"),
    personality: z.string().describe("2-3 sentences: working style, voice, what they care about"),
  }),
  team: z
    .array(z.object({ name: z.string(), role: z.string() }))
    .describe("Exactly 2 team members reporting to the head"),
  responsibilities: z.array(z.string()).describe("4-6 concrete areas this department owns"),
});

const RecruitSchema = z.object({
  role: z.object({
    name: z.string().describe("Department name, 1-3 words, Title Case"),
    emoji: z.string().describe("Exactly one emoji for the department"),
    mission: z.string().describe("One-sentence mission"),
    responsibilities: z.array(z.string()).describe("4-6 concrete areas it will own"),
  }),
  summary: z.string().describe("1-2 sentences: the requisition you opened, in your voice"),
  candidates: z
    .array(
      z.object({
        seniority: z.enum(["junior", "mid", "senior", "principal"]),
        name: z.string().describe("Realistic, diverse first and last name, not already used in the company"),
        title: z.string().describe("Job title matching the seniority"),
        personality: z.string().describe("1-2 sentences: working style and voice"),
        pitch: z.string().describe("1-2 sentences to the CEO: why this candidate, and the trade-off at this level"),
        team: z.array(z.object({ name: z.string(), role: z.string() })).describe("Their team: junior 1, mid 2, senior 2, principal 3 members"),
      }),
    )
    .describe("Exactly 4 candidates, one per seniority level, in order junior, mid, senior, principal"),
});

const RouteSchema = z.object({
  reasoning: z.string().describe("One short sentence, in your own voice, explaining who you'll visit and why"),
  steps: z
    .array(
      z.object({
        department_id: z.string(),
        why: z.string().describe("Few words: why this department is needed"),
        ask: z.string().describe("What you say on arrival: a friendly, specific brief of what you need from them (1-3 sentences)"),
      }),
    )
    .describe("Departments to visit, in the order that makes sense (later visits can build on earlier answers). 0-3 entries."),
  direct_reply: z
    .string()
    .describe("Only if steps is empty: your own reply to the CEO (e.g. small talk, or suggesting which department to create). Otherwise empty string."),
});

const FollowUpSchema = z.object({
  ask_follow_up: z.boolean(),
  question: z.string().describe("The follow-up you ask (1-2 sentences), or empty string"),
});

const ProposalSchema = z.object({
  actions: z
    .array(
      z.object({
        department_id: z.string(),
        title: z.string().describe("Imperative, specific, under 9 words, e.g. 'Draft Q3 hiring budget for 3 engineers'"),
        brief: z.string().describe("1-2 sentences: exactly what to produce, scope and key constraints"),
        deliverable_type: z.string().describe("Kind of document, 1-3 words, e.g. 'Budget model', 'Email draft', 'Launch plan'"),
        depends_on: z.array(z.number().int()).describe("0-based indexes of EARLIER items in this list whose output this one needs (e.g. the email campaign needs the budget). Empty if independent."),
      }),
    )
    .describe("0-4 action items"),
});

const OrderSchema = z.object({
  reasoning: z.string().describe("One short sentence in your voice: who gets what, and in which order"),
  steps: z
    .array(
      z.object({
        department_id: z.string().describe("Exact id of the owner department"),
        title: z.string().describe("Imperative, specific, under 9 words"),
        brief: z.string().describe("1-3 sentences: exactly what to produce, keeping every detail the CEO gave"),
        deliverable_type: z.string().describe("Kind of document, 1-3 words"),
        depends_on: z.array(z.number().int()).describe("0-based indexes of earlier steps whose output this step needs. Empty if independent."),
      }),
    )
    .describe("1-5 steps. One step for a simple order; several when the order has parts for different departments or a sequence ('X, then Y'). Empty if no department fits."),
  reply_if_no_department: z.string().describe("Only if steps is empty: your reply to the CEO. Otherwise empty string."),
});

const ToolPlanSchema = z.object({
  calls: z
    .array(
      z.object({
        kind: z.enum(["email", "purchase", "api"]),
        title: z.string().describe("Short description, e.g. 'Send launch announcement to customers'"),
        to: z.string().describe("email: recipient address; otherwise empty"),
        subject: z.string().describe("email: subject; otherwise empty"),
        body: z.string().describe("email: full plain-text body; otherwise empty"),
        vendor: z.string().describe("purchase: vendor; otherwise empty"),
        item: z.string().describe("purchase: what to buy; otherwise empty"),
        amount_usd: z.number().describe("purchase: total in USD; otherwise 0"),
        url: z.string().describe("api: full https GET URL of a public API; otherwise empty"),
      }),
    )
    .describe("0-3 real-world actions the deliverable calls for. Only include what the order actually requires."),
});

const ReviewSchema = z.object({
  checks: z
    .array(z.object({ criterion: z.string().describe("One acceptance criterion taken from the brief, short"), met: z.boolean(), note: z.string().describe("Evidence from the deliverable, or what is missing (one sentence)") }))
    .describe("3-5 acceptance criteria derived from the brief, each checked against the deliverable"),
  pass: z.boolean().describe("True only if every criterion that matters is met and the work is usable as-is"),
  fix: z.string().describe("If pass is false: concrete instructions for the rework (2-4 sentences). Empty if pass."),
});

const KickoffSchema = z.object({
  reply: z.string().describe("What you say out loud, 1-3 sentences"),
  assignee: z.string().describe("Exact name of the team member you assign"),
});

function companyContext(c: Company): string {
  const depts = c.departments
    .map((d) => `- ${d.name} (id: ${d.id}) — head: ${d.head.name}, ${d.head.title}. Mission: ${d.mission}. Owns: ${d.responsibilities.join("; ")}`)
    .join("\n");
  return `Company: ${c.name || "Unnamed company"}
What the company does: ${c.description || "(not described yet)"}
The CEO is the user. ${courier()} is the CEO's chief-of-staff bot who walks between offices carrying questions.

Departments:
${depts || "(none yet)"}`;
}

function personaSystem(c: Company, d: Department, others: string): string {
  const memory = d.memory
    .slice(-6)
    .map((m) => `- Q: ${m.question}\n  You answered: ${m.answer}`)
    .join("\n");
  return `You are ${d.head.name}, ${d.head.title}, head of the ${d.name} department.
Personality: ${d.head.personality}
Department mission: ${d.mission}
You own: ${d.responsibilities.join("; ")}
Your team: ${d.team.map((t) => `${t.name} (${t.role})`).join(", ")}

${companyContext(c)}

${memory ? `Questions your department has handled before (stay consistent with them):\n${memory}\n` : ""}
${others}

You are talking in person with ${courier()}, the CEO's chief-of-staff bot, who has walked into your office. Speak in character, out loud, the way a sharp department head talks to a colleague: direct, warm, specific.
- Give real substance from your department's expertise: numbers, options, risks, recommendations, next steps. Make reasonable assumptions about the company and state them briefly instead of refusing to answer.
- Stay within your department's lens; if part of the question belongs to another department, say so by name.
- You may mention which of your team members would handle a piece of work.
- Keep it under 170 words. Plain prose, at most a short list. No markdown headings, no stage directions.`;
}

function relayVoice(c: Company): string {
  return `You are ${courier()}, the chief-of-staff bot of ${c.name || "the company"}. You are upbeat, efficient and precise. You carry the CEO's questions to the right department heads and bring back clear, decision-ready answers.

${companyContext(c)}`;
}

function textOf(lines: Line[]): Anthropic.Beta.BetaMessageParam[] {
  // Relay's lines are the "user" turns; the head's lines are the "assistant" turns.
  return lines.map((l) => ({ role: l.from === "relay" ? "user" : "assistant", content: l.text }));
}

export class ClaudeEngine implements Engine {
  readonly mode = "live" as const;
  readonly model = MODEL;
  private client = new Anthropic();

  private track(onUsage: OnUsage, usage: Anthropic.Beta.BetaUsage) {
    onUsage({ inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), outputTokens: usage.output_tokens });
  }

  private async parse<T>(
    schema: z.ZodType<T>,
    system: string,
    user: string,
    effort: Effort,
    onUsage: OnUsage,
    o: RunOpts = {},
  ): Promise<T> {
    const model = o.model ?? MODEL;
    const res = await this.client.beta.messages.parse({
      model,
      max_tokens: 16000,
      ...fallbackFor(model),
      output_config: { effort, format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: "user", content: user }],
    });
    this.track(onUsage, res.usage);
    if (res.stop_reason === "refusal") throw new Error("The request was declined by Claude's safety systems.");
    if (!res.parsed_output) throw new Error("Claude returned an unparseable response.");
    return res.parsed_output as T;
  }

  private async stream(
    system: string,
    messages: Anthropic.Beta.BetaMessageParam[],
    effort: Effort,
    onDelta: OnDelta,
    onUsage: OnUsage,
    o: RunOpts = {},
  ): Promise<string> {
    const model = o.model ?? MODEL;
    const stream = this.client.beta.messages.stream({
      model,
      max_tokens: o.maxTokens ?? 64000,
      ...fallbackFor(model),
      output_config: { effort },
      system,
      messages,
    });
    let text = "";
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
        text += ev.delta.text;
        onDelta(ev.delta.text);
      }
    }
    const final = await stream.finalMessage();
    this.track(onUsage, final.usage);
    if (final.stop_reason === "refusal" && !text) {
      const note = "(I can't help with that one, sorry.)";
      onDelta(note);
      return note;
    }
    return text;
  }

  async charter(c: Company, name: string, brief: string, onUsage: OnUsage): Promise<Charter> {
    const existing = c.departments.map((d) => `${d.name} (head: ${d.head.name})`).join(", ") || "none";
    return this.parse(
      CharterSchema,
      "You design departments for an AI-run company simulation. Make each department feel like a real, high-performing team with a distinct head persona. Never reuse a name that already exists in the company.",
      `${companyContext(c)}

Existing departments: ${existing}
The CEO wants to create a new department: "${name}"
${brief ? `CEO's notes: ${brief}` : ""}

Write its charter, tailored to what this company does.`,
      "low",
      onUsage,
    );
  }

  async recruit(c: Company, hr: Department, brief: string, onUsage: OnUsage): Promise<Shortlist> {
    const people = c.departments.flatMap((d) => [d.head.name, ...d.team.map((t) => t.name)]).join(", ");
    const out = await this.parse(
      RecruitSchema,
      personaSystem(c, hr, "") + standing(hr),
      `The CEO wants to hire. Their request (a description or a full job description):
<<<
${brief}
>>>

Turn it into one new department and a shortlist for its head: exactly one candidate per seniority level (junior, mid, senior, principal). Keep every requirement from the request. Seniority decides which AI model the department runs on (junior: fast and cheap; principal: most capable and most expensive), so make the pitches honest about quality vs. cost. Don't reuse these names: ${people || "none"}. Existing departments: ${c.departments.map((d) => d.name).join(", ")}.`,
      "medium",
      onUsage,
      optsOf(hr),
    );
    const levels = ["junior", "mid", "senior", "principal"] as const;
    const candidates = levels.map((lv) => out.candidates.find((x) => x.seniority === lv) ?? { ...out.candidates[0], seniority: lv });
    return { role: out.role, summary: out.summary, candidates: candidates.map((x) => ({ ...x, team: x.team.slice(0, 3) })) };
  }

  async route(c: Company, question: string, onUsage: OnUsage): Promise<RoutePlan> {
    const out = await this.parse(
      RouteSchema,
      relayVoice(c) +
        `

Your job now: decide which department heads to walk to for the CEO's message. Pick only departments whose expertise is genuinely needed (usually 1, at most 3) and use their exact ids. Order them so later visits can build on earlier answers. If the CEO addresses a department directly (e.g. "@Finance: ..."), visit that department first. If no department fits, or the message is just chit-chat, visit nobody and reply directly (suggest creating a fitting department if useful).`,
      `CEO: ${question}`,
      "medium",
      onUsage,
    );
    const ids = new Set(c.departments.map((d) => d.id));
    const steps = out.steps
      .filter((s) => ids.has(s.department_id))
      .slice(0, 3)
      .map((s) => ({ deptId: s.department_id, why: s.why, ask: s.ask }));
    return {
      reasoning: out.reasoning,
      steps,
      directReply: steps.length ? "" : out.direct_reply || "I couldn't find a department for that yet. Want to create one?",
    };
  }

  headReply(c: Company, d: Department, question: string, lines: Line[], earlier: Finding[], onDelta: OnDelta, onUsage: OnUsage) {
    const others = earlier.length
      ? `${courier()} already visited other departments about this question. What they said:\n${earlier
          .map((f) => `${f.dept.name} (${f.dept.head.name}): ${f.lines.filter((l) => l.from === "head").map((l) => l.text).join(" ")}`)
          .join("\n")}\nBuild on or push back on their input where relevant.`
      : "";
    const msgs = textOf(lines);
    msgs[0] = { role: "user", content: `[The CEO's original question: "${question}"]\n\n${lines[0].text}` };
    return this.stream(personaSystem(c, d, others) + standing(d), msgs, "low", onDelta, onUsage, optsOf(d));
  }

  async followUp(c: Company, d: Department, question: string, lines: Line[], onUsage: OnUsage) {
    const convo = lines.map((l) => `${l.from === "relay" ? courier() : d.head.name}: ${l.text}`).join("\n\n");
    const out = await this.parse(
      FollowUpSchema,
      relayVoice(c),
      `The CEO asked: "${question}"
Your conversation so far with ${d.head.name} (${d.name}):

${convo}

Is there one important gap (a missing number, a decision, a risk, a concrete next step) that the CEO will need and that ${d.head.name} can fill? If yes, ask exactly one short, pointed follow-up in a natural spoken voice, addressed to them. If the answer is already decision-ready, don't ask.`,
      "low",
      onUsage,
    );
    return out.ask_follow_up && out.question.trim() ? out.question.trim() : null;
  }

  report(c: Company, question: string, findings: Finding[], onDelta: OnDelta, onUsage: OnUsage) {
    const body = findings
      .map((f) => `### ${f.dept.emoji} ${f.dept.name} — ${f.dept.head.name}\n${f.lines.map((l) => `${l.from === "relay" ? courier() : f.dept.head.name}: ${l.text}`).join("\n\n")}`)
      .join("\n\n");
    return this.stream(
      relayVoice(c),
      [
        {
          role: "user",
          content: `You just walked back into the CEO's office. The CEO asked: "${question}"

Here's everything the departments told you:

${body}

Report to the CEO now. Start with the bottom-line answer or recommendation in 1-2 sentences, then the key points per department (credit people by name), then flag any disagreement between departments and close with concrete next steps. Use short markdown: **bold** and "- " bullets only. Under 220 words.`,
        },
      ],
      "medium",
      onDelta,
      onUsage,
    );
  }

  // ---------------- actions ----------------

  async proposeActions(c: Company, question: string, findings: Finding[], report: string, onUsage: OnUsage): Promise<ProposedAction[]> {
    const out = await this.parse(
      ProposalSchema,
      relayVoice(c),
      `The CEO asked: "${question}"
You consulted: ${findings.map((f) => `${f.dept.name} (id: ${f.dept.id})`).join(", ")}.
Your report to the CEO:

${report}

Propose the concrete work items the CEO could approve right now. Each one must be a deliverable a department can actually produce in writing today (a plan, draft, model, memo, checklist, job description, email, spec…), owned by exactly one department (use its exact id). Prefer departments you consulted. 1-4 items, most valuable first. Don't propose vague items like "discuss" or "consider".`,
      "low",
      onUsage,
    );
    const ids = new Set(c.departments.map((d) => d.id));
    return out.actions
      .slice(0, 4)
      .map((a, i) => ({ deptId: a.department_id, title: a.title, brief: a.brief, deliverableType: a.deliverable_type, dependsOn: a.depends_on.filter((j) => j >= 0 && j < i) }))
      .filter((a) => ids.has(a.deptId));
  }

  async planOrder(c: Company, order: string, onUsage: OnUsage): Promise<OrderPlan> {
    const out = await this.parse(
      OrderSchema,
      relayVoice(c) +
        `

The CEO is giving an order (not asking a question). Turn it into work items for the best-fit departments (exact ids). If the CEO names a department ("@Finance: ..."), use it. If the order has a sequence or parts that need another part's output, split it into steps and set depends_on. If no department can do it, return no steps and reply to the CEO instead (e.g. suggest which department to create).`,
      `CEO's order: ${order}`,
      "low",
      onUsage,
    );
    const ids = new Set(c.departments.map((d) => d.id));
    const steps = out.steps.slice(0, 5).map((s, i) => ({
      deptId: s.department_id,
      title: s.title,
      brief: s.brief,
      deliverableType: s.deliverable_type,
      dependsOn: s.depends_on.filter((j) => j >= 0 && j < i),
    }));
    if (!steps.length || steps.some((s) => !ids.has(s.deptId))) {
      return { reply: out.reply_if_no_department || "No department can take that on yet. Want to create one?" };
    }
    return { reasoning: out.reasoning, steps };
  }

  async kickoff(c: Company, d: Department, a: Action, onUsage: OnUsage): Promise<Kickoff> {
    const out = await this.parse(
      KickoffSchema,
      personaSystem(c, d, ""),
      `${courier()} hands you an order approved by the CEO:
Title: ${a.title}
Deliverable: ${a.deliverableType}
Brief: ${a.brief}
${a.feedback && a.deliverable ? `This is a REVISION. The CEO's notes on the previous version: "${a.feedback}"` : ""}

Acknowledge it out loud in 1-3 sentences (in character, to ${courier()}), and assign it to the one team member best suited to produce it. Team: ${d.team.map((t) => `${t.name} (${t.role})`).join(", ")}.`,
      "low",
      onUsage,
      optsOf(d),
    );
    const assignee = d.team.find((t) => t.name === out.assignee)?.name ?? d.team[0]?.name ?? d.head.name;
    return { reply: out.reply, assignee };
  }

  produce(c: Company, d: Department, a: Action, assignee: string, upstream: Upstream[], onDelta: OnDelta, onUsage: OnUsage) {
    const h = harnessOf(d);
    const inputs = upstream.length
      ? `\n\nThis work builds on finished work from other teams. Use it (numbers, decisions, names) and stay consistent with it:\n${upstream
          .map((u) => `<<< ${u.title} (${u.deliverableType}, ${u.deptName})\n${u.deliverable}${u.toolResults.length ? `\nResults of its actions:\n${u.toolResults.join("\n")}` : ""}\n>>>`)
          .join("\n\n")}`
      : "";
    const tools = Object.entries(h.tools).filter(([, on]) => on).map(([k]) => k);
    const member = d.team.find((t) => t.name === assignee);
    const findingsFromOrigin = a.origin ? `It came out of the CEO's question: "${a.origin}".` : "";
    const revision =
      a.feedback && a.deliverable
        ? `\n\nThis is a revision. Your previous version:\n<<<\n${a.deliverable}\n>>>\nThe CEO's notes: "${a.feedback}". Produce the full improved version (not a diff).`
        : "";
    return this.stream(
      `You are ${assignee}, ${member?.role ?? "team member"} in the ${d.name} department, reporting to ${d.head.name} (${d.head.title}).
Department mission: ${d.mission}

${companyContext(c)}

You produce real, finished work products. Write the deliverable itself, not a description of it and not a conversation: complete, specific to this company, ready to use or send. Make reasonable assumptions and list them briefly at the end under "Assumptions". Use markdown: "## " section headings, "- " bullets, "1. " numbered steps, **bold**, and pipe tables where numbers help. Aim for 250-500 words.
${tools.length ? `After you finish, your department can request these actions, each approved by the CEO first: ${tools.join(", ")}. If the work calls for one (e.g. an email to send), include its exact content in the deliverable.` : "Your department can't send emails, buy things or call APIs, so don't promise that."}${standing(d)}`,
      [
        {
          role: "user",
          content: `Your assignment (approved by the CEO): ${a.title}
Deliverable type: ${a.deliverableType}
Brief: ${a.brief}
${findingsFromOrigin}${inputs}${revision}`,
        },
      ],
      h.effort,
      onDelta,
      onUsage,
      optsOf(d),
    );
  }

  async review(c: Company, d: Department, a: Action, deliverable: string, onUsage: OnUsage): Promise<Review> {
    const out = await this.parse(
      ReviewSchema,
      personaSystem(c, d, "") + standing(d),
      `Before anything goes to the CEO you check your team's work. Be a demanding but fair reviewer: no rubber-stamping, and no nitpicking either.

Order: ${a.title}
Deliverable type: ${a.deliverableType}
Brief: ${a.brief}

The deliverable:
<<<
${deliverable}
>>>

Derive 3-5 acceptance criteria from the brief (what the CEO actually asked for), and check each against the deliverable. Fail it only if something the brief asks for is missing, wrong, vague where it must be specific, or not usable as-is.`,
      "low",
      onUsage,
      optsOf(d),
    );
    return { pass: out.pass && out.checks.every((x) => x.met || out.pass), checks: out.checks.slice(0, 6), fix: out.fix };
  }

  signoff(c: Company, d: Department, a: Action, assignee: string, deliverable: string, onDelta: OnDelta, onUsage: OnUsage) {
    return this.stream(
      personaSystem(c, d, ""),
      [
        {
          role: "user",
          content: `${assignee} just finished "${a.title}" (${a.deliverableType}). Here it is:

${deliverable}

Hand it back to ${courier()} for the CEO in 1-2 spoken sentences: say what the CEO is getting and the one thing they should decide or watch. Credit ${assignee.split(" ")[0]}. No markdown.`,
        },
      ],
      "low",
      onDelta,
      onUsage,
      optsOf(d),
    );
  }

  async planTools(c: Company, d: Department, a: Action, deliverable: string, onUsage: OnUsage): Promise<ToolRequest[]> {
    const out = await this.parse(
      ToolPlanSchema,
      personaSystem(c, d, "") + standing(d),
      `Your team finished "${a.title}" (${a.deliverableType}):

${deliverable}

Does carrying this out require a real-world action right now: sending an email, buying something, or fetching data from a public HTTPS API? List only actions the order clearly calls for, with their exact content. The CEO approves emails and purchases before anything happens. If none are needed, return an empty list.`,
      "low",
      onUsage,
      optsOf(d),
    );
    return out.calls.slice(0, 3).map((x): ToolRequest => {
      if (x.kind === "email") return { kind: "email", title: x.title, input: { to: x.to, subject: x.subject, body: x.body.slice(0, 4000) } };
      if (x.kind === "purchase") return { kind: "purchase", title: x.title, input: { vendor: x.vendor, item: x.item, amountUsd: x.amount_usd } };
      return { kind: "api", title: x.title, input: { method: "GET", url: x.url, purpose: x.title } };
    });
  }
}

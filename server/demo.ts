// Demo engine: no API key needed. Scripted but context-aware, so the whole
// game loop (founding, routing, walking, conversations) can be tried offline.
import type { Action, Candidate, Company, Department, Effort, Person } from "../shared/types";
import { harnessOf } from "../shared/harness";
import { getBrand } from "./brand";
import type { Charter, Engine, Finding, Kickoff, Line, OnDelta, OnUsage, OrderPlan, ProposedAction, Review, RoutePlan, Shortlist, Upstream } from "./engine";
import type { ToolRequest } from "./tools";

interface Archetype {
  match: RegExp;
  emoji: string;
  head: [string, string];
  team: [string, string][];
  resp: string[];
  keywords: string[];
  lens: string;
}

const ARCHETYPES: Archetype[] = [
  { match: /eng|tech|dev|it\b|software|platform/i, emoji: "🛠️", head: ["Maya Okafor", "CTO"], team: [["Leo Brandt", "Staff Engineer"], ["Priya Nair", "DevOps Lead"]], resp: ["Product engineering", "Infrastructure & uptime", "Security", "Technical roadmap", "Code quality"], keywords: ["build", "app", "website", "bug", "server", "feature", "tech", "api", "code", "security", "data", "ai", "launch", "integrat", "system"], lens: "feasibility, effort and technical risk" },
  { match: /market|brand|growth|comm/i, emoji: "📣", head: ["Sofia Ruiz", "Head of Marketing"], team: [["Jonah Kim", "Content Lead"], ["Amara Diallo", "Performance Marketer"]], resp: ["Brand & positioning", "Campaigns", "Content & social", "Demand generation", "Market research"], keywords: ["marketing", "brand", "campaign", "social", "launch", "customer", "audience", "ads", "promot", "growth", "competitor", "market"], lens: "positioning, audience and channels" },
  { match: /financ|account|budget|cfo|money/i, emoji: "💰", head: ["Daniel Mercer", "CFO"], team: [["Hana Sato", "FP&A Analyst"], ["Omar Haddad", "Controller"]], resp: ["Budgeting & forecasting", "Cash flow", "Pricing models", "Fundraising", "Financial reporting"], keywords: ["cost", "budget", "price", "pricing", "revenue", "profit", "money", "invest", "fund", "cash", "afford", "roi", "spend", "salary", "hire"], lens: "cost, cash impact and ROI" },
  { match: /legal|compliance|law|risk/i, emoji: "⚖️", head: ["Rachel Stein", "General Counsel"], team: [["Marco Bellini", "Compliance Officer"], ["Yuki Tanaka", "Contracts Manager"]], resp: ["Contracts", "Regulatory compliance", "IP protection", "Privacy & data protection", "Risk management"], keywords: ["legal", "contract", "law", "complian", "gdpr", "privacy", "risk", "license", "regulat", "terms", "lawsuit", "trademark"], lens: "legal exposure and compliance" },
  { match: /hr|people|talent|human|recruit/i, emoji: "🧑‍🤝‍🧑", head: ["Grace Mensah", "Chief People Officer"], team: [["Tom Ellis", "Talent Partner"], ["Lina Farah", "People Ops"]], resp: ["Hiring", "Onboarding", "Culture & engagement", "Compensation", "Performance reviews"], keywords: ["hire", "hiring", "team", "employee", "culture", "salary", "people", "recruit", "staff", "morale", "remote", "train"], lens: "people, hiring and culture" },
  { match: /sales|business dev|bizdev|revenue/i, emoji: "🤝", head: ["Victor Alves", "VP of Sales"], team: [["Nia Brooks", "Account Executive"], ["Sam Cohen", "Sales Ops"]], resp: ["Pipeline & deals", "Key accounts", "Partnerships", "Sales forecasting", "Pricing negotiations"], keywords: ["sales", "sell", "deal", "client", "customer", "revenue", "partner", "pipeline", "lead", "contract", "price"], lens: "customers, pipeline and revenue" },
  { match: /product|design|ux/i, emoji: "🧭", head: ["Elena Petrova", "Head of Product"], team: [["Kofi Asante", "Product Designer"], ["Ines Moreau", "Product Analyst"]], resp: ["Roadmap & prioritization", "User research", "UX design", "Feature specs", "Product analytics"], keywords: ["feature", "product", "user", "roadmap", "design", "ux", "feedback", "launch", "priorit", "app"], lens: "user value and prioritization" },
  { match: /support|success|service|customer/i, emoji: "🎧", head: ["Aisha Rahman", "Head of Customer Success"], team: [["Ben Carter", "Support Lead"], ["Mei Lin", "Onboarding Specialist"]], resp: ["Customer support", "Onboarding", "Retention", "Feedback loops", "Help center"], keywords: ["customer", "support", "complain", "churn", "feedback", "ticket", "retention", "satisf", "refund"], lens: "customer experience and retention" },
  { match: /op|logistic|supply/i, emoji: "⚙️", head: ["Karim Nasser", "COO"], team: [["Julia Novak", "Ops Manager"], ["Diego Ramos", "Procurement Lead"]], resp: ["Processes & efficiency", "Vendors & procurement", "Logistics", "Facilities", "KPIs"], keywords: ["process", "vendor", "supplier", "logistic", "operation", "efficien", "deliver", "stock", "inventory", "office", "scale"], lens: "execution, process and capacity" },
];

ARCHETYPES.push(
  { match: /data|analytic|insight|\bbi\b/i, emoji: "📊", head: ["Ravi Menon", "Head of Data"], team: [["Sara Lindqvist", "Data Analyst"], ["Felix Wong", "Analytics Engineer"]], resp: ["Dashboards & KPIs", "Data quality", "Customer analytics", "Forecasting", "Experiment analysis"], keywords: ["data", "metric", "dashboard", "kpi", "analytics", "report", "insight"], lens: "evidence, metrics and measurement" },
  { match: /secur|infosec|cyber/i, emoji: "🛡️", head: ["Noor Al-Amin", "CISO"], team: [["Ethan Price", "Security Engineer"], ["Zara Okoye", "GRC Analyst"]], resp: ["Security posture", "Access control", "Incident response", "Vendor security reviews", "Security awareness"], keywords: ["security", "breach", "password", "access", "phishing", "vulnerab"], lens: "threats, exposure and controls" },
);

const GENERIC: Archetype = { match: /.*/, emoji: "🏢", head: ["Alex Morgan", "Department Director"], team: [["Chris Lee", "Senior Specialist"], ["Dana Fox", "Analyst"]], resp: ["Strategy", "Execution", "Reporting", "Cross-team coordination"], keywords: [], lens: "practical execution" };

function archetypeFor(name: string): Archetype {
  return ARCHETYPES.find((a) => a.match.test(name)) ?? GENERIC;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function typeOut(text: string, onDelta: OnDelta) {
  const parts = text.match(/\S+\s*/g) ?? [text];
  for (const p of parts) {
    onDelta(p);
    await sleep(18 + Math.random() * 30);
  }
  return text;
}


/** Pretend token usage, so cost tracking and caps behave like they would live. Higher effort = more thinking tokens. */
const THINK: Record<Effort, number> = { low: 0.4, medium: 1, high: 1.8, xhigh: 2.6, max: 3.5 };
function simUsage(d: Department, text: string, onUsage: OnUsage | undefined, input = 1400) {
  const h = harnessOf(d);
  const out = Math.ceil(text.length / 4);
  onUsage?.({ inputTokens: input + Math.round(Math.random() * 300), outputTokens: Math.round(out * (1 + THINK[h.effort])) });
}

function tagged(c: Company, text: string): Department | undefined {
  const t = text.trim().toLowerCase();
  return [...c.departments].sort((a, b) => b.name.length - a.name.length).find((d) => t.startsWith(`@${d.name.toLowerCase()}`));
}

function score(d: Department, q: string): number {
  const a = archetypeFor(d.name);
  const ql = q.toLowerCase();
  let s = 0;
  for (const k of a.keywords) if (ql.includes(k)) s += 2;
  for (const w of [d.name, ...d.responsibilities].join(" ").toLowerCase().split(/\W+/)) if (w.length > 4 && ql.includes(w)) s += 1;
  return s;
}

// ---------------- recruiting ----------------

/** Which department a free-text request or job description is about. */
const ROLES: [RegExp, string][] = [
  [/\b(engineer\w*|developer|software|devops|backend|frontend|full[- ]?stack|cto|tech)\b/gi, "Engineering"],
  [/\b(marketing|marketer|brand|growth|campaigns?|content|seo|social media)\b/gi, "Marketing"],
  [/\b(finance|financial|accounting|accountant|cfo|bookkeep\w*|controller|fp&a)\b/gi, "Finance"],
  [/\b(legal|lawyer|counsel|compliance|contracts?|paralegal)\b/gi, "Legal"],
  [/\b(sales|account executive|business development|bizdev|sdr|revenue)\b/gi, "Sales"],
  [/\b(product manager|product management|ux|ui designer|product designer)\b/gi, "Product"],
  [/\b(customer support|support|customer success|customer service|help ?desk)\b/gi, "Customer Success"],
  [/\b(operations|logistics|supply chain|procurement|coo|ops)\b/gi, "Operations"],
  [/\b(data|analytics|analyst|business intelligence|machine learning)\b/gi, "Data & Analytics"],
  [/\b(security|infosec|cyber\w*)\b/gi, "Security"],
];

function roleFromBrief(brief: string): string {
  const scored = ROLES.map(([re, name]) => ({ name, n: brief.match(re)?.length ?? 0 })).sort((a, b) => b.n - a.n);
  if (scored[0].n > 0) return scored[0].name;
  const short = brief.replace(/^(i need|we need|hire|get me|find me)\s+/i, "").replace(/^(an?|the)\s+/i, "").replace(/\s+(team|department|dept|people)\b.*$/i, "").trim();
  return short && short.length <= 28 ? short.replace(/\b\w/g, (m) => m.toUpperCase()) : "Special Projects";
}

const FIRST = ["Amira", "Lucas", "Mina", "Jonas", "Leila", "Mateo", "Hiro", "Selin", "Owen", "Yara", "Andre", "Nadia", "Kai", "Elif", "Samir", "Ivy", "Rafael", "Tara", "Bruno", "Maya", "Idris", "Clara", "Theo", "Rania"];
const LAST = ["Haddad", "Okafor", "Lindgren", "Sato", "Costa", "Kowalski", "Mensah", "Ibrahim", "Novak", "Reyes", "Chen", "Dubois", "Farouk", "Moreau", "Patel", "Varga", "Nakamura", "Ortiz", "Aziz", "Berg"];

function namePool(c: Company, seed: string) {
  const everyone = c.departments.flatMap((d) => [d.head.name, ...d.team.map((t) => t.name)]);
  const usedFirst = new Set(everyone.map((n) => n.split(" ")[0]));
  let i = [...seed].reduce((n, ch) => n + ch.charCodeAt(0), 0);
  return () => {
    // Prefer first names nobody in the company has yet, so people are easy to tell apart.
    for (let k = 0; k < 200; k++) {
      const first = FIRST[i % FIRST.length];
      const n = `${first} ${LAST[(i * 7 + 3) % LAST.length]}`;
      i++;
      if (!usedFirst.has(first) || k > 120) {
        usedFirst.add(first);
        return n;
      }
    }
    return `Alex ${LAST[i++ % LAST.length]}`;
  };
}

export class DemoEngine implements Engine {
  readonly mode = "demo" as const;
  readonly model = "demo (no API key)";

  async charter(c: Company, name: string, brief: string): Promise<Charter> {
    await sleep(900);
    const a = archetypeFor(name);
    const clean = name.trim().replace(/\b\w/g, (m) => m.toUpperCase());
    return {
      name: clean,
      emoji: a.emoji,
      mission: `Make ${c.name || "the company"} win through excellent ${a.resp[0].toLowerCase()} and ${a.resp[1].toLowerCase()}${brief ? ` — ${brief}` : ""}.`,
      head: { name: a.head[0], title: a.head[1], personality: `Pragmatic and data-driven; always thinks in terms of ${a.lens}.` },
      team: a.team.map(([n, r]) => ({ name: n, role: r })),
      responsibilities: a.resp,
    };
  }

  async recruit(c: Company, hr: Department, brief: string, onUsage: OnUsage): Promise<Shortlist> {
    await sleep(2200);
    const name = roleFromBrief(brief);
    const a = archetypeFor(name);
    const next = namePool(c, name + brief.length);
    const co = c.name || "the company";
    const isJD = brief.length > 160 || /\n/.test(brief);
    const team = (n: number, roles: string[]): Person[] =>
      Array.from({ length: n }, (_, i) => ({ name: next(), role: roles[i] ?? a.team[i % a.team.length][1] }));
    const roles = a.team.map(([, r]) => r);
    const lens = a.lens;
    const short = name.replace(/ & .*/, "");
    const candidates: Candidate[] = [
      { seniority: "junior", name: next(), title: `${short} Associate`, personality: "Eager, quick and literal. Does exactly what the brief says, fast.", pitch: `The budget pick: quick, cheap and reliable on routine ${short.toLowerCase()} work, but needs clear, specific briefs.`, team: team(1, [`Junior ${roles[0]}`]) },
      { seniority: "mid", name: next(), title: `${short} Manager`, personality: "Practical and organized. Balances speed with care and asks good clarifying questions.", pitch: `A dependable all-rounder. Handles most day-to-day ${short.toLowerCase()} decisions well at a moderate cost.`, team: team(2, roles) },
      { seniority: "senior", name: a === GENERIC ? next() : a.head[0], title: a === GENERIC ? `Head of ${name}` : a.head[1], personality: `Pragmatic and data-driven; always thinks in terms of ${lens}.`, pitch: `My recommendation for ${co}: strong judgment on ${lens}, and it shows in the quality of the work.`, team: team(2, roles) },
      { seniority: "principal", name: next(), title: `Chief ${short} Officer`, personality: "Strategic, rigorous and calm under pressure. Sees second-order effects others miss.", pitch: `World-class. Worth it if ${short.toLowerCase()} is make-or-break for ${co}; the most expensive option by far.`, team: team(3, [...roles, `${short} Strategist`]) },
    ];
    if (a !== GENERIC && c.departments.some((d) => d.head.name === a.head[0])) candidates[2].name = next();
    const text = JSON.stringify(candidates);
    simUsage(hr, text, onUsage, 1500 + Math.ceil(brief.length / 4));
    return {
      role: {
        name,
        emoji: a.emoji,
        mission: `Make ${co} win through excellent ${a.resp[0].toLowerCase()} and ${a.resp[1].toLowerCase()}.`,
        responsibilities: a.resp,
      },
      summary: isJD
        ? `Requisition opened from your job description for a ${name} lead. Must-haves pulled from the JD; shortlist spans junior to principal.`
        : `Requisition: a ${name} team for ${co}. Shortlist spans junior to principal so you can pick quality vs. cost.`,
      candidates,
    };
  }

  async route(c: Company, question: string): Promise<RoutePlan> {
    await sleep(600);
    const tag = tagged(c, question);
    const ranked = c.departments.map((d) => ({ d, s: score(d, question) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 2);
    if (tag) ranked.splice(0, ranked.length, { d: tag, s: 99 });
    if (!ranked.length && c.departments.length) ranked.push({ d: c.departments[0], s: 0 });
    if (!ranked.length) {
      return { reasoning: "No departments yet!", steps: [], directReply: "We don't have any departments yet, boss. Build one from the vacant lot and I'll start running errands." };
    }
    return {
      reasoning: `On it — I'll check with ${ranked.map((r) => r.d.name).join(" and ")}.`,
      steps: ranked.map(({ d }) => ({
        deptId: d.id,
        why: archetypeFor(d.name).lens,
        ask: `Hi ${d.head.name.split(" ")[0]}! The CEO is asking: "${question}". What's your take from the ${d.name} side?`,
      })),
      directReply: "",
    };
  }

  async headReply(c: Company, d: Department, question: string, lines: Line[], earlier: Finding[], onDelta: OnDelta, onUsage: OnUsage) {
    await sleep(500);
    const a = archetypeFor(d.name);
    const followUp = lines.length > 1;
    const ref = earlier.length ? ` I heard ${earlier[earlier.length - 1].dept.head.name.split(" ")[0]} from ${earlier[earlier.length - 1].dept.name} already weighed in — I'll build on that.` : "";
    const text = followUp
      ? `Good question. Concretely: ${d.team[0].name} can own the first step this week, and I'd want a check-in in two weeks with one clear metric tied to ${a.resp[0].toLowerCase()}. If that metric doesn't move, we stop and rethink.`
      : `Thanks ${getBrand().courierName}.${ref} Looking at this through ${a.lens}: my recommendation is to start small and validate fast. First, ${a.resp[0].toLowerCase()} — we need to be sure this actually fits ${c.name || "our"} priorities. Second, watch ${a.resp[1].toLowerCase()}; that's where the risk is. I'd have ${d.team[1].name} put together a one-page plan by Friday. (Demo mode — add an ANTHROPIC_API_KEY for real answers.)`;
    simUsage(d, text, onUsage, 900);
    return typeOut(text, onDelta);
  }

  async followUp(c: Company, d: Department, question: string, lines: Line[]) {
    await sleep(300);
    return lines.length < 3 ? `Got it. What's the very first concrete step, and who owns it?` : null;
  }

  async report(c: Company, question: string, findings: Finding[], onDelta: OnDelta) {
    await sleep(400);
    const text = `**Bottom line:** start small, validate fast, then scale.\n\n${findings
      .map((f) => `- **${f.dept.emoji} ${f.dept.name}** (${f.dept.head.name}): focus on ${archetypeFor(f.dept.name).lens}; ${f.dept.team[1].name} drafts a one-page plan by Friday.`)
      .join("\n")}\n\n**Next step:** I've put action items on your board below. Approve them and I'll get the teams working.\n\n_Demo mode: set ANTHROPIC_API_KEY to bring your departments to life._`;
    return typeOut(text, onDelta);
  }

  // ---------------- actions ----------------

  async proposeActions(c: Company, question: string, findings: Finding[]): Promise<ProposedAction[]> {
    await sleep(300);
    const topic = shortTopic(question);
    const out: ProposedAction[] = findings.slice(0, 3).map(({ dept }) => {
      const [type, verb] = deliverableFor(dept.name);
      return { deptId: dept.id, title: `${verb} ${type.toLowerCase()}: ${topic}`, brief: `${type} covering ${archetypeFor(dept.name).lens} for "${question}". One page, ready to act on.`, deliverableType: type };
    });
    // The last item builds on the first one (e.g. the campaign needs the budget).
    if (out.length >= 2) out[out.length - 1].dependsOn = [0];
    return out;
  }

  async planOrder(c: Company, order: string): Promise<OrderPlan> {
    await sleep(500);
    if (!c.departments.length) return { reply: "We don't have any departments yet, boss. Build one first and I'll hand it the work." };
    // "A, then B" -> B waits for A.  "A; B" or one per line -> independent, run in parallel.
    const tokens = order.split(/(\s*[,.]?\s*\bthen\b\s*|\s*(?:→|->)\s*|\s*;\s*|\s*\n+\s*)/i);
    const parts: { text: string; afterPrev: boolean }[] = [];
    let link = false;
    for (const t of tokens) {
      if (/^\s*[,.]?\s*then\s*$|→|->/i.test(t)) link = true;
      else if (/^\s*;\s*$|^\s*\n+\s*$/.test(t)) link = false;
      else if (t.trim()) {
        parts.push({ text: t.trim(), afterPrev: link && parts.length > 0 });
        link = false;
      }
    }
    let prev: Department | undefined;
    const steps: ProposedAction[] = parts.slice(0, 5).map(({ text: part, afterPrev }, i) => {
      // Outbound emails belong with the customer-facing teams.
      const emailish = /e-?mail|outreach|announce|newsletter/i.test(part);
      const fit = (d: Department) => score(d, part) + (emailish && /market|sales|customer|success|comm|growth/i.test(d.name) ? 4 : 0);
      const best = tagged(c, part) ?? c.departments.map((d) => ({ d, s: fit(d) })).sort((a, b) => b.s - a.s).find((x) => x.s > 0)?.d ?? prev ?? c.departments[0];
      prev = best;
      const text = part.replace(/^@[^:]+:\s*/, "");
      const [type] = deliverableFor(best.name);
      const deliverableType = /e-?mail|outreach|announce|newsletter/i.test(text) ? "Email draft" : type;
      return {
        deptId: best.id,
        title: shortTopic(text.charAt(0).toUpperCase() + text.slice(1), 60),
        brief: `Exactly as the CEO asked: "${text}". Keep it practical and specific to ${c.name || "us"}.`,
        deliverableType,
        dependsOn: afterPrev ? [i - 1] : [],
      };
    });
    const depts = steps.map((st) => c.departments.find((d) => d.id === st.deptId)!);
    const reasoning =
      steps.length === 1
        ? `This one's for ${depts[0].name} — I'll hand it to ${depts[0].head.name.split(" ")[0]}.`
        : steps.every((st) => !st.dependsOn?.length)
          ? `${steps.length} independent orders for ${depts.map((d) => d.name).join(", ")}. I'll deliver them all and the teams work in parallel.`
          : `${steps.length} steps: ${steps.map((st, i) => (st.dependsOn?.length ? "→ " : i ? "+ " : "") + depts[i].name).join(" ")}. Linked steps wait for the one before and build on its output; the rest run in parallel.`;
    return { reasoning, steps };
  }

  async kickoff(c: Company, d: Department, a: Action, onUsage?: OnUsage): Promise<Kickoff> {
    await sleep(500);
    const who = d.team[a.revisions % Math.max(1, d.team.length)] ?? { name: d.head.name, role: d.head.title };
    const rev = a.feedback && a.deliverable ? " Revision notes received — we'll fix it." : "";
    const reply = `On it.${rev} ${who.name.split(" ")[0]}, this one's yours — ${a.deliverableType.toLowerCase()} for "${a.title}". Keep it tight and practical.`;
    simUsage(d, reply, onUsage, 800);
    return { reply, assignee: who.name };
  }

  async produce(c: Company, d: Department, a: Action, assignee: string, upstream: Upstream[], onDelta: OnDelta, onUsage: OnUsage) {
    await sleep(400);
    const h = harnessOf(d);
    const built = upstream.length
      ? `\n\n## Built on\n${upstream
          .map((u) => `- **${u.title}** (${u.deptName}, ${u.deliverableType.toLowerCase()})${u.toolResults.length ? `: ${u.toolResults.map((r) => r.split("\n")[0]).join("; ")}` : ""}`)
          .join("\n")}`
      : "";
    const fx = upstream.some((u) => u.toolResults.some((r) => r.includes("AED"))) ? " Figures use the sandbox exchange rate (1 USD = 3.67 AED)." : "";
    const ask = a.brief.replace(/^Exactly as the CEO asked: "?/, "").replace(/"\. Keep it practical.*$/, "");
    const email =
      a.deliverableType === "Email draft"
        ? `\n\n## Email\n**Subject:** ${a.title}\n\nHi there,\n\n${upstream.length ? `We just finalized our ${upstream[0].deliverableType.toLowerCase()}, and we` : "We"}'d love to share what's next at ${c.name || "our company"}: ${ask}.\n\nBest,\n${assignee}`
        : "";
    const lens = archetypeFor(d.name).lens;
    const co = c.name || "the company";
    const rev = a.feedback && a.deliverable ? `\n\n> Revised per notes: "${a.feedback}"` : "";
    if (a.scheduleId || /report|digest|summary|update|review|close/i.test(a.deliverableType)) {
      const text = demoReport(c, d, a, assignee, rev);
      simUsage(d, text, onUsage, 2200);
      return typeOut(text, onDelta);
    }
    const text = `**${a.deliverableType}** · ${d.name} · prepared by ${assignee} · _${h.model}, ${h.effort} effort (simulated)_${rev}${built}

## Goal
${a.brief}

## Recommendation
Run a two-week pilot before committing fully. It keeps risk low for ${co} and gives us real data on ${lens}.${fx}${email}

## Plan
1. **Week 1:** confirm scope and success metric with the CEO; ${d.team[0]?.name ?? "the team"} owns setup.
2. **Week 2:** run the pilot and track results daily.
3. **Day 15:** go / no-go review with ${d.head.name}.

| Item | Owner | Budget | Due |
|---|---|---|---|
| Scope & metric | ${d.head.name} | — | Day 2 |
| Pilot execution | ${assignee} | $2,500 | Day 12 |
| Review & decision | CEO | — | Day 15 |

## Risks
- Scope creep: keep the pilot to one segment.
- Missing data: set up tracking before day 1.

## Assumptions
- Budget and timing are placeholders (demo mode). Add an ANTHROPIC_API_KEY for real, tailored deliverables.`;
    simUsage(d, text, onUsage, 1800 + upstream.reduce((n, u) => n + Math.ceil(u.deliverable.length / 4), 0));
    return typeOut(text, onDelta);
  }

  async review(c: Company, d: Department, a: Action, deliverable: string, onUsage: OnUsage): Promise<Review> {
    await sleep(300);
    const revised = deliverable.includes("> Revised per notes");
    // Demo: about a third of first drafts get sent back once, so the rework loop is visible.
    const fail = !revised && Math.random() < 0.35;
    const checks = [
      { criterion: "Covers everything the brief asks for", met: true, note: "All sections of the brief are addressed." },
      { criterion: "Specific numbers, owners and dates", met: !fail, note: fail ? "Owners and dates are missing for two items." : "Each item has an owner and a date." },
      { criterion: "Clear decision or next step for the CEO", met: true, note: "Ends with a decision the CEO can make." },
    ];
    simUsage(d, JSON.stringify(checks), onUsage, 900 + Math.ceil(deliverable.length / 4));
    return { pass: !fail, checks, fix: fail ? "Add an owner and a due date to every item, and quantify the impact where you can." : "" };
  }

  async signoff(c: Company, d: Department, a: Action, assignee: string, deliverable: string, onDelta: OnDelta, onUsage: OnUsage) {
    await sleep(300);
    const text = `Reviewed and approved. ${assignee.split(" ")[0]} did a solid job — the CEO just needs to confirm the pilot budget.`;
    simUsage(d, text, onUsage, 600 + Math.ceil(deliverable.length / 4));
    return typeOut(text, onDelta);
  }

  async planTools(c: Company, d: Department, a: Action, deliverable: string, onUsage: OnUsage): Promise<ToolRequest[]> {
    await sleep(300);
    const ask = `${a.title} ${a.brief.replace(/^Exactly as the CEO asked: /, "")}`;
    const text = `${ask} ${a.deliverableType}`;
    const out: ToolRequest[] = [];
    if (/\b(e-?mail|outreach|announce|invite|newsletter|send|reach out|follow[- ]?up)/i.test(text)) {
      const to = /customer|client|user/i.test(text) ? "customers@example.com" : /candidate|hire|recruit/i.test(text) ? "candidates@example.com" : /team|staff|employee|onboard/i.test(text) ? "team@example.com" : /investor/i.test(text) ? "investors@example.com" : "partners@example.com";
      const body = deliverable.match(/## Email\n[\s\S]*?\n\n([\s\S]*?)(?:\n## |$)/)?.[1]?.trim() ?? deliverable.match(/## Recommendation\n([^\n]+)/)?.[1] ?? a.brief;
      out.push({ kind: "email", title: `Send "${a.title}" to ${to}`, input: { to, subject: a.title, body: body.slice(0, 1200) } });
    }
    if (/\b(buy|purchase|license|subscription|subscribe|book|equipment|laptops?|software|tickets?)\b/i.test(text)) {
      const amount = Number((text.match(/\$\s?([\d,]+(?:\.\d+)?)/)?.[1] ?? "149").replace(/,/g, ""));
      const vendor = /laptop|equipment|hardware/i.test(text) ? "Sandbox Electronics" : /software|license|subscri/i.test(text) ? "Sandbox SaaS Store" : /book|ticket|travel/i.test(text) ? "Sandbox Travel" : "Sandbox Supplies Co.";
      out.push({ kind: "purchase", title: `Buy: ${shortTopic(a.title, 50)}`, input: { vendor, item: shortTopic(a.title, 60), amountUsd: amount } });
    }
    if (/\b(rates?|exchange|currency|fx|budget|forecast|pricing|market data|api|fetch|look ?up|weather)\b/i.test(ask)) {
      const url = /weather/i.test(text)
        ? "https://api.open-meteo.com/v1/forecast?latitude=25.2&longitude=55.3&current_weather=true"
        : /\b(api|fetch|look ?up|market data)\b/i.test(text) && !/rate|currency|fx|budget/i.test(text)
          ? `https://api.example.com/search?q=${encodeURIComponent(shortTopic(a.title, 30))}`
          : "https://api.frankfurter.app/latest?from=USD";
      out.push({ kind: "api", title: /frankfurter/.test(url) ? "Look up today's USD exchange rates" : `Fetch data for "${shortTopic(a.title, 40)}"`, input: { method: "GET", url, purpose: a.title } });
    }
    simUsage(d, JSON.stringify(out), onUsage, 700);
    return out;
  }
}

/** A recurring report with plausible (clearly simulated) numbers. */
function demoReport(c: Company, d: Department, a: Action, assignee: string, rev: string): string {
  const h = harnessOf(d);
  const r = (lo: number, hi: number) => Math.round(lo + Math.random() * (hi - lo));
  const date = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const head = `**${a.title}** · ${d.name} · ${date} · prepared by ${assignee} · _${h.model} (simulated)_${rev}`;
  const tail = `\n\n## Assumptions\n- Demo mode: numbers are simulated. Connect real data sources and an ANTHROPIC_API_KEY for live reports.`;
  if (/incident|security|uptime/i.test(a.title + a.brief)) {
    const sev = r(0, 3);
    const status = sev >= 2 ? "AMBER" : "GREEN";
    return `${head}

## Status: ${status === "GREEN" ? "🟢 GREEN" : "🟠 AMBER"}
${sev ? `${sev} incident${sev > 1 ? "s" : ""} in the last 24h, ${sev >= 2 ? "one still being monitored" : "resolved"}.` : "No incidents in the last 24h."} Uptime ${(99.9 + Math.random() * 0.09).toFixed(2)}%.

## Incidents
| # | Severity | What happened | Impact | Status | Owner |
|---|---|---|---|---|---|
${sev ? Array.from({ length: sev }, (_, i) => `| ${i + 1} | ${i === 0 && sev >= 2 ? "SEV-2" : "SEV-3"} | ${["Elevated 5xx on API after deploy", "Slow DB queries during peak", "Background job queue backlog"][i]} | ${r(2, 40)} min, ${r(1, 9)}% of requests | ${i === 0 && sev >= 2 ? "Monitoring" : "Resolved"} | ${d.team[i % d.team.length]?.name ?? d.head.name} |`).join("\n") : "| — | — | Nothing to report | — | — | — |"}

## Security
- Failed logins: **${r(3, 60)}** (${r(0, 2)} accounts temporarily locked)
- New dependency advisories: **${r(0, 4)}** (${r(0, 1)} high) · patch PRs opened
- Access changes: ${r(0, 3)} granted, ${r(0, 2)} revoked · all approved

## Trends (vs 7-day average)
- Error rate ${(Math.random() * 0.4).toFixed(2)}% (${Math.random() < 0.5 ? "▲" : "▼"} ${r(1, 20)}%)
- p95 latency ${r(180, 420)} ms

## Needs your decision
- ${sev >= 2 ? "Approve a 2-hour maintenance window this weekend to fix the root cause." : "None today."}${tail}`;
  }
  if (/marketing|campaign|growth/i.test(a.title + a.brief)) {
    const leads = r(80, 260);
    const spend = r(800, 3000);
    return `${head}

## Summary
${leads} leads at **$${(spend / leads).toFixed(2)}** per lead (${Math.random() < 0.5 ? "▲" : "▼"} ${r(2, 18)}% week on week).

| Channel | Spend | Leads | CPL | Conv. |
|---|---|---|---|---|
| Search ads | $${Math.round(spend * 0.5)} | ${Math.round(leads * 0.45)} | $${((spend * 0.5) / (leads * 0.45)).toFixed(2)} | ${r(2, 6)}% |
| Social | $${Math.round(spend * 0.35)} | ${Math.round(leads * 0.3)} | $${((spend * 0.35) / (leads * 0.3)).toFixed(2)} | ${r(1, 4)}% |
| Email & organic | $${Math.round(spend * 0.15)} | ${Math.round(leads * 0.25)} | $${((spend * 0.15) / (leads * 0.25)).toFixed(2)} | ${r(3, 9)}% |

## What worked / what didn't
- ✅ Customer-story posts outperformed product posts 2:1.
- ❌ Broad-match search terms burned budget; tightened.

## Next week
1. Shift 15% of social budget to search (owner: ${d.team[0]?.name ?? assignee}).
2. Launch one A/B test on the landing page headline.${tail}`;
  }
  return `${head}

## Headline
On track overall; one item needs attention this ${a.scheduleId ? "period" : "week"}.

## Key numbers
| Metric | This period | Previous | Change |
|---|---|---|---|
| Output delivered | ${r(4, 14)} | ${r(4, 14)} | ${Math.random() < 0.5 ? "▲" : "▼"} ${r(1, 25)}% |
| Spend (USD) | $${r(200, 5000)} | $${r(200, 5000)} | ${Math.random() < 0.5 ? "▲" : "▼"} ${r(1, 15)}% |
| Open issues | ${r(0, 6)} | ${r(0, 6)} | — |

## Highlights
- ${d.team[0]?.name ?? assignee} closed the top-priority item ahead of schedule.
- Backlog reduced by ${r(5, 30)}%.

## Risks & asks
- ${d.head.name} recommends reviewing the ${d.responsibilities[0]?.toLowerCase() ?? "main"} budget next month.${tail}`;
}

function shortTopic(text: string, max = 42): string {
  const t = text.replace(/^@[^:]+:\s*/, "").replace(/[?.!]+$/, "").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

function deliverableFor(deptName: string): [string, string] {
  const map: [RegExp, string, string][] = [
    [/eng|tech|dev|software|platform/i, "Technical scoping doc", "Write"],
    [/market|brand|growth|comm/i, "Campaign brief", "Draft"],
    [/financ|account|budget/i, "Budget model", "Build"],
    [/legal|compliance|law|risk/i, "Risk memo", "Write"],
    [/hr|people|talent|human|recruit/i, "Hiring plan", "Draft"],
    [/sales|business dev|bizdev/i, "Outreach sequence", "Draft"],
    [/product|design|ux/i, "One-page spec", "Write"],
    [/support|success|service|customer/i, "Customer FAQ", "Draft"],
    [/op|logistic|supply/i, "Rollout checklist", "Build"],
  ];
  const hit = map.find(([re]) => re.test(deptName));
  return hit ? [hit[1], hit[2]] : ["Action plan", "Draft"];
}

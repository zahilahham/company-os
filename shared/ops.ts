// Company operations: schedules, budgets and policy — shared by server and client.
import type { Cadence, Company, Department, Policy, Schedule } from "./types";
import { harnessOf, perOrderUsd } from "./harness";

export const DEFAULT_POLICY: Policy = {
  monthlyBudgetUsd: 50,
  alertAtPct: 80,
  autoApprovePurchaseUsd: 0,
  internalEmailDomains: [],
  qaReview: true,
};

export function policyOf(c: Pick<Company, "policy"> | null | undefined): Policy {
  return { ...DEFAULT_POLICY, ...(c?.policy ?? {}) };
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Local "YYYY-MM-DD". */
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local "YYYY-MM". */
export const monthKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

/** Department AI spend in the current month (counters roll over when the month changes). */
export function deptMonthSpend(d: Department, now = new Date()): number {
  return d.spentMonth === monthKey(now) ? d.spentUsd ?? 0 : 0;
}

/** Company AI spend for a month, from the daily ledger. */
export function companyMonthSpend(c: Company, month = monthKey()): number {
  let n = 0;
  for (const [day, byDept] of Object.entries(c.spend ?? {})) {
    if (day.startsWith(month)) for (const v of Object.values(byDept)) n += v;
  }
  return n;
}

/** Spend per department for a month. */
export function monthByDept(c: Company, month = monthKey()): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [day, byDept] of Object.entries(c.spend ?? {})) {
    if (!day.startsWith(month)) continue;
    for (const [id, v] of Object.entries(byDept)) out[id] = (out[id] ?? 0) + v;
  }
  return out;
}

/** Daily totals for the last `days` days (oldest first). */
export function dailySeries(c: Company, days = 30, now = new Date()): { day: string; usd: number }[] {
  const out: { day: string; usd: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const k = dayKey(d);
    out.push({ day: k, usd: Object.values(c.spend?.[k] ?? {}).reduce((a, b) => a + b, 0) });
  }
  return out;
}

/** Straight-line forecast of this month's spend from the run rate so far, plus scheduled work still to come. */
export function monthForecast(c: Company, now = new Date()): number {
  const spent = companyMonthSpend(c, monthKey(now));
  const day = now.getDate();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const adHoc = (spent / Math.max(1, day)) * daysInMonth;
  return Math.max(spent, adHoc);
}

export function overDeptBudget(d: Department): boolean {
  const cap = harnessOf(d).costCapUsd;
  return cap > 0 && deptMonthSpend(d) >= cap;
}

export function overCompanyBudget(c: Company): boolean {
  const cap = policyOf(c).monthlyBudgetUsd;
  return cap > 0 && companyMonthSpend(c) >= cap;
}

// ---------------- schedules ----------------

export const CADENCES: { id: Cadence; label: string; perMonth: number }[] = [
  { id: "daily", label: "Every day", perMonth: 30 },
  { id: "weekdays", label: "Weekdays (Mon-Fri)", perMonth: 22 },
  { id: "weekly", label: "Every week", perMonth: 4.3 },
  { id: "monthly", label: "Every month", perMonth: 1 },
];

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function parseTime(t: string): [number, number] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return [8, 0];
  return [Math.min(23, Number(m[1])), Math.min(59, Number(m[2]))];
}

/** Next time this schedule is due, strictly after `from` (local time). */
export function nextRun(s: Pick<Schedule, "cadence" | "time" | "dayOfWeek" | "dayOfMonth">, from = new Date()): Date {
  const [h, m] = parseTime(s.time);
  for (let i = 0; i < 400; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, h, m, 0, 0);
    if (d <= from) continue;
    const dow = d.getDay();
    if (s.cadence === "daily") return d;
    if (s.cadence === "weekdays" && dow >= 1 && dow <= 5) return d;
    if (s.cadence === "weekly" && dow === (s.dayOfWeek ?? 1)) return d;
    if (s.cadence === "monthly" && d.getDate() === (s.dayOfMonth ?? 1)) return d;
  }
  return new Date(from.getTime() + 86400000);
}

export function describeCadence(s: Pick<Schedule, "cadence" | "time" | "dayOfWeek" | "dayOfMonth">): string {
  if (s.cadence === "daily") return `Daily at ${s.time}`;
  if (s.cadence === "weekdays") return `Weekdays at ${s.time}`;
  if (s.cadence === "weekly") return `${DAYS[s.dayOfWeek ?? 1]}s at ${s.time}`;
  const n = s.dayOfMonth ?? 1;
  const sfx = n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th";
  return `Monthly on the ${n}${sfx} at ${s.time}`;
}

/** Projected monthly AI cost of a standing order on its department's harness. */
export function scheduleMonthlyUsd(s: Schedule, d: Department | undefined, qa = true): number {
  if (!d || !s.enabled) return 0;
  const runs = CADENCES.find((c) => c.id === s.cadence)?.perMonth ?? 1;
  return runs * perOrderUsd(harnessOf(d)) * (qa ? 1.25 : 1);
}

/** Ready-made standing orders. `match` finds the department by name. */
export const SCHEDULE_TEMPLATES: {
  key: string;
  label: string;
  match: RegExp;
  hire: string;
  title: string;
  brief: string;
  deliverableType: string;
  cadence: Cadence;
  time: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
}[] = [
  {
    key: "incidents",
    label: "🛡️ Daily incident & security report",
    match: /(engineer|tech|it\b|platform|devops|security|infra)/i,
    hire: "Engineering team that runs our platforms, incidents and security",
    title: "Daily incident & security report",
    brief: "Report on the last 24 hours: incidents and outages (severity, impact, status, owner), error-rate and latency trends, security events (failed logins, vulnerabilities, dependency advisories, access changes), what was fixed, and what needs the CEO's decision. Lead with a one-line status: GREEN / AMBER / RED.",
    deliverableType: "Incident report",
    cadence: "daily",
    time: "08:00",
  },
  {
    key: "marketing",
    label: "📣 Weekly marketing performance",
    match: /(market|growth|brand|content|social)/i,
    hire: "Marketing team for growth, content and campaigns",
    title: "Weekly marketing performance report",
    brief: "Last week's marketing results: traffic, leads, conversion, spend and cost per lead by channel, top and worst content, experiments run and what we learned, and next week's plan with the budget it needs.",
    deliverableType: "Performance report",
    cadence: "weekly",
    time: "09:00",
    dayOfWeek: 1,
  },
  {
    key: "sales",
    label: "💼 Weekly sales pipeline",
    match: /(sales|revenue|business dev|partnership|account)/i,
    hire: "Sales team that owns pipeline and closing",
    title: "Weekly sales pipeline review",
    brief: "Pipeline by stage with value and probability, deals won and lost (and why), forecast for the month vs target, deals at risk, and the top 3 actions for this week.",
    deliverableType: "Pipeline review",
    cadence: "weekly",
    time: "09:30",
    dayOfWeek: 1,
  },
  {
    key: "finance",
    label: "💰 Monthly finance close",
    match: /(financ|account|treasury|cfo)/i,
    hire: "Finance team for budgeting, cash and reporting",
    title: "Monthly finance close summary",
    brief: "Month-end summary: revenue, costs by department (including AI spend), cash position and runway, budget vs actual with variances explained, and the 3 decisions the CEO should make.",
    deliverableType: "Finance summary",
    cadence: "monthly",
    time: "10:00",
    dayOfMonth: 1,
  },
  {
    key: "people",
    label: "🧑‍🤝‍🧑 Weekly people & hiring update",
    match: /(people|hr\b|talent|recruit)/i,
    hire: "",
    title: "Weekly people & hiring update",
    brief: "Open roles and where each stands, teams that are overloaded or idle (based on their workload this week), budget per head vs output, and recommendations: hire, promote, re-level or dissolve.",
    deliverableType: "People update",
    cadence: "weekly",
    time: "16:00",
    dayOfWeek: 5,
  },
  {
    key: "support",
    label: "🎧 Daily customer support digest",
    match: /(support|customer|success|service|guest)/i,
    hire: "Customer support team",
    title: "Daily customer support digest",
    brief: "Yesterday's tickets: volume, top issues, response and resolution times, unhappy customers who need attention, and product problems engineering should know about.",
    deliverableType: "Support digest",
    cadence: "weekdays",
    time: "08:30",
  },
];

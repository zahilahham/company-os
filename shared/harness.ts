// Agent harness defaults, model catalog and cost math — shared by server and client.
import type { Department, Effort, Harness, Seniority } from "./types";

export interface ModelInfo {
  id: string;
  label: string;
  /** USD per million input / output tokens. */
  priceIn: number;
  priceOut: number;
  note: string;
}

/** Current Claude models (prices per million tokens, standard API pricing). */
export const MODELS: ModelInfo[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", priceIn: 4, priceOut: 20, note: "Default. Strong all-rounder for real work." },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", priceIn: 2, priceOut: 10, note: "Balanced quality and cost." },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", priceIn: 0.1, priceOut: 0.5, note: "Fast and cheap (prompts up to 100K tokens)." },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", priceIn: 8, priceOut: 40, note: "Most capable, for the hardest work." },
];

export const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

export const DEFAULT_HARNESS: Harness = {
  model: "claude-opus-5-5",
  effort: "medium",
  maxTokens: 16000,
  instructions: "",
  tools: { email: true, purchase: false, api: true },
  costCapUsd: 5,
  purchaseLimitUsd: 200,
  apiAllowlist: ["api.frankfurter.app"],
};

/** Hiring ladder: the seniority you hire at decides the model, effort and default budget. */
export const SENIORITY: { level: Seniority; label: string; model: string; effort: Effort; costCapUsd: number; blurb: string }[] = [
  { level: "junior", label: "Junior", model: "claude-haiku-5-5", effort: "low", costCapUsd: 2, blurb: "Fast and cheap. Great for routine, well-defined work." },
  { level: "mid", label: "Mid-level", model: "claude-sonnet-5-5", effort: "medium", costCapUsd: 5, blurb: "Solid all-rounder at a moderate cost." },
  { level: "senior", label: "Senior", model: "claude-opus-5-5", effort: "medium", costCapUsd: 10, blurb: "Strong judgment for real decisions and complex work." },
  { level: "principal", label: "Principal", model: "claude-fable-5-2", effort: "high", costCapUsd: 25, blurb: "The best there is, for the hardest, highest-stakes work." },
];

export function seniorityOf(level: Seniority | undefined) {
  return SENIORITY.find((s) => s.level === level) ?? SENIORITY[2];
}

/** Harness a new department gets when hired at a given seniority. */
export function harnessForSeniority(level: Seniority): Harness {
  const s = seniorityOf(level);
  return { ...DEFAULT_HARNESS, model: s.model, effort: s.effort, costCapUsd: s.costCapUsd };
}

// Thinking-token multiplier by effort, for rough estimates.
const THINK: Record<Effort, number> = { low: 0.4, medium: 1, high: 1.8, xhigh: 2.6, max: 3.5 };

/** Rough cost of one order (kickoff + deliverable + sign-off + tool planning). */
export function perOrderUsd(h: Harness): number {
  return costUsd(h, { inputTokens: 5500, outputTokens: Math.round(1000 * (1 + THINK[h.effort])) });
}

export function harnessOf(d: Pick<Department, "harness"> | undefined): Harness {
  const h = d?.harness;
  return h ? { ...DEFAULT_HARNESS, ...h, tools: { ...DEFAULT_HARNESS.tools, ...h.tools } } : DEFAULT_HARNESS;
}

export function modelInfo(id: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === id);
}

export function priceOf(h: Harness): { priceIn: number; priceOut: number; known: boolean } {
  const m = modelInfo(h.model);
  if (m) return { priceIn: m.priceIn, priceOut: m.priceOut, known: true };
  // Custom model id: use the prices the CEO entered, else estimate at Opus 5.5 rates.
  return { priceIn: h.priceIn ?? 4, priceOut: h.priceOut ?? 20, known: h.priceIn != null && h.priceOut != null };
}

export function costUsd(h: Harness, u: { inputTokens: number; outputTokens: number }): number {
  const p = priceOf(h);
  return (u.inputTokens * p.priceIn + u.outputTokens * p.priceOut) / 1_000_000;
}

/** Has the department used up its monthly AI budget? */
export function overCap(d: Department): boolean {
  const cap = harnessOf(d).costCapUsd;
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const spent = d.spentMonth === month ? d.spentUsd ?? 0 : 0;
  return cap > 0 && spent >= cap;
}

export function fmtUsd(n: number): string {
  if (n === 0) return "$0";
  if (n < 0.01) return "<$0.01";
  return "$" + (n < 100 ? n.toFixed(2) : Math.round(n).toLocaleString());
}

/** Clean up a harness coming from the client. */
export function sanitizeHarness(raw: unknown): Harness {
  const r = (raw ?? {}) as Partial<Harness>;
  const num = (v: unknown, def: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const model = String(r.model ?? DEFAULT_HARNESS.model).trim().slice(0, 80) || DEFAULT_HARNESS.model;
  const h: Harness = {
    model,
    effort: EFFORTS.includes(r.effort as Effort) ? (r.effort as Effort) : DEFAULT_HARNESS.effort,
    maxTokens: Math.round(num(r.maxTokens, DEFAULT_HARNESS.maxTokens, 1000, 128000)),
    instructions: String(r.instructions ?? "").slice(0, 1500),
    tools: {
      email: !!r.tools?.email,
      purchase: !!r.tools?.purchase,
      api: !!r.tools?.api,
    },
    costCapUsd: num(r.costCapUsd, DEFAULT_HARNESS.costCapUsd, 0, 100000),
    purchaseLimitUsd: num(r.purchaseLimitUsd, DEFAULT_HARNESS.purchaseLimitUsd, 0, 1000000),
    apiAllowlist: (Array.isArray(r.apiAllowlist) ? r.apiAllowlist : [])
      .map((x) => String(x).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
      .filter((x) => /^[a-z0-9.-]+$/.test(x))
      .slice(0, 20),
  };
  if (!modelInfo(model)) {
    if (r.priceIn != null) h.priceIn = num(r.priceIn, 4, 0, 1000);
    if (r.priceOut != null) h.priceOut = num(r.priceOut, 20, 0, 1000);
  }
  return h;
}

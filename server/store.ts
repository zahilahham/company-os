import fs from "node:fs";
import path from "node:path";
import type { Company, Department } from "../shared/types";
import { harnessForSeniority } from "../shared/harness";
import { DEFAULT_POLICY, monthKey } from "../shared/ops";

const DATA_DIR = path.resolve("data");
const FILE = path.join(DATA_DIR, "company.json");

const EMPTY: Company = {
  name: "",
  description: "",
  departments: [],
  actions: [],
  hires: [],
  stats: { missions: 0, actionsDone: 0, inputTokens: 0, outputTokens: 0 },
  schedules: [],
  policy: { ...DEFAULT_POLICY },
  inbox: [],
  audit: [],
  spend: {},
  backfills: [],
};

/** Every company starts with People & HR: the department that recruits all the others. */
export function seedHR(): Department {
  return {
    id: "people-hr",
    name: "People & HR",
    emoji: "🧑‍🤝‍🧑",
    color: "#f59e0b",
    mission: "Build the company by hiring the right teams at the right seniority, and keep them working well together.",
    head: {
      name: "Grace Mensah",
      title: "Chief People Officer",
      personality: "Warm, sharp and decisive. Turns a vague need into a crisp role, and always gives the CEO real options with honest trade-offs.",
    },
    team: [
      { name: "Tom Ellis", role: "Talent Partner" },
      { name: "Lina Farah", role: "People Ops" },
    ],
    responsibilities: ["Recruiting new departments", "Job descriptions", "Seniority & compensation", "Onboarding", "Culture & engagement"],
    createdAt: new Date().toISOString(),
    memory: [],
    recruiter: true,
    seniority: "senior",
    harness: harnessForSeniority("senior"),
  };
}

function fresh(): Company {
  return { ...structuredClone(EMPTY), departments: [seedHR()] };
}

let company: Company = ensureRecruiter(load());

/** Older saves have no recruiter: promote an existing People/HR department, or open one. */
function ensureRecruiter(c: Company): Company {
  if (c.departments.some((d) => d.recruiter)) return c;
  const hr = c.departments.find((d) => /(hr|people|talent|recruit)/i.test(d.name));
  if (hr) hr.recruiter = true;
  else c.departments.unshift(seedHR());
  return c;
}

function load(): Company {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8")) as Partial<Company>;
    const c: Company = {
      ...EMPTY,
      ...raw,
      actions: raw.actions ?? [],
      hires: raw.hires ?? [],
      stats: { ...EMPTY.stats, ...raw.stats },
      schedules: raw.schedules ?? [],
      policy: { ...DEFAULT_POLICY, ...raw.policy },
      inbox: raw.inbox ?? [],
      audit: raw.audit ?? [],
      spend: raw.spend ?? {},
      backfills: raw.backfills ?? [],
    };
    // Older saves tracked lifetime spend: treat it as this month's.
    const m = monthKey();
    for (const d of c.departments) if (!d.spentMonth) d.spentMonth = m;
    return c;
  } catch {
    return fresh();
  }
}

let saveTimer: NodeJS.Timeout | null = null;

/** Debounced atomic write so rapid updates (usage ticks) don't thrash the disk. */
export function save(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeNow(), 150);
}

/** Write the file. On Windows the rename can fail (EPERM/EBUSY) while another process briefly holds
 *  company.json open (antivirus, sync tools, an editor): retry, then fall back to a direct write.
 *  A failed save must never take the server down. */
function writeNow(attempt = 0): void {
  const data = JSON.stringify(company, null, 2);
  const tmp = FILE + ".tmp";
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, FILE);
  } catch (err) {
    if (attempt < 4) {
      setTimeout(() => writeNow(attempt + 1), 100 * (attempt + 1));
      return;
    }
    try {
      fs.writeFileSync(FILE, data);
      fs.rmSync(tmp, { force: true });
    } catch {
      console.error("Couldn't save company.json; will retry on the next change.", err);
    }
  }
}

export function getCompany(): Company {
  return company;
}

export function resetCompany(): void {
  company = fresh();
  save();
}

/** Distinct, readable accent colors handed out to departments in order. */
export const PALETTE = [
  "#4f9dff", "#ff6b9a", "#36d39a", "#ffb547", "#a78bfa",
  "#22d3ee", "#f97362", "#c3e44a", "#f472d0", "#7dd3fc",
];

export function nextColor(): string {
  const used = new Set(company.departments.map((d) => d.color));
  return PALETTE.find((c) => !used.has(c)) ?? PALETTE[company.departments.length % PALETTE.length];
}

import fs from "node:fs";
import path from "node:path";
import type { Brand } from "../shared/types";

// Deployment defaults (commit one brand.json per white-label customer) ...
const DEFAULTS_FILE = path.resolve("brand.json");
// ... overridden by edits made from the in-app Branding panel.
const OVERRIDES_FILE = path.resolve("data", "brand.json");

const BUILT_IN: Brand = {
  productName: "CompanyOS",
  tagline: "Your AI company, one department at a time",
  logoUrl: "",
  logoMark: "▣",
  primaryColor: "#22d3ee",
  accentColor: "#ffd84a",
  courierName: "Zippy",
  courierTitle: "Chief of Staff bot",
  ceoTitle: "CEO",
  showPoweredBy: false,
};

const HEX = /^#[0-9a-f]{6}$/i;

function readJson(file: string): Partial<Brand> {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

/** Keep only known keys with valid values. */
function clean(input: Partial<Record<keyof Brand, unknown>>): Partial<Brand> {
  const out: Partial<Brand> = {};
  const str = (k: keyof Brand, max: number) => {
    const v = input[k];
    if (typeof v === "string") (out as Record<string, unknown>)[k] = v.trim().slice(0, max);
  };
  str("productName", 40);
  str("tagline", 120);
  str("logoMark", 4);
  str("courierName", 24);
  str("courierTitle", 40);
  str("ceoTitle", 24);
  if (typeof input.logoUrl === "string" && input.logoUrl.length <= 300_000 && /^(https?:|data:image\/|$)/.test(input.logoUrl)) out.logoUrl = input.logoUrl;
  if (typeof input.primaryColor === "string" && HEX.test(input.primaryColor)) out.primaryColor = input.primaryColor;
  if (typeof input.accentColor === "string" && HEX.test(input.accentColor)) out.accentColor = input.accentColor;
  if (typeof input.showPoweredBy === "boolean") out.showPoweredBy = input.showPoweredBy;
  for (const k of ["productName", "courierName", "ceoTitle", "logoMark"] as const) if (out[k] === "") delete out[k];
  return out;
}

export function defaultBrand(): Brand {
  return { ...BUILT_IN, ...clean(readJson(DEFAULTS_FILE)) };
}

let brand: Brand = { ...defaultBrand(), ...clean(readJson(OVERRIDES_FILE)) };

export function getBrand(): Brand {
  return brand;
}

export function updateBrand(patch: unknown): Brand {
  const overrides = { ...clean(readJson(OVERRIDES_FILE)), ...clean((patch ?? {}) as Record<string, unknown>) };
  fs.mkdirSync(path.dirname(OVERRIDES_FILE), { recursive: true });
  fs.writeFileSync(OVERRIDES_FILE, JSON.stringify(overrides, null, 2));
  brand = { ...defaultBrand(), ...overrides };
  return brand;
}

export function resetBrand(): Brand {
  fs.rmSync(OVERRIDES_FILE, { force: true });
  brand = defaultBrand();
  return brand;
}

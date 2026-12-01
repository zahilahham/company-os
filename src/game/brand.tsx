import type { Brand } from "../../shared/types";

/** Black or white, whichever reads better on `hex`. */
function onColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22 ? "#04121a" : "#ffffff";
}

function faviconFor(b: Brand): string {
  if (b.logoUrl) return b.logoUrl;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0a0e1a"/><text x="32" y="44" font-size="34" text-anchor="middle" fill="${b.primaryColor}" font-family="monospace">${b.logoMark.replace(/[<&>"]/g, "")}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Push brand into the page: CSS theme tokens, document title, favicon. */
export function applyBrand(b: Brand) {
  const root = document.documentElement.style;
  root.setProperty("--primary", b.primaryColor);
  root.setProperty("--accent", b.accentColor);
  root.setProperty("--on-primary", onColor(b.primaryColor));
  root.setProperty("--on-accent", onColor(b.accentColor));
  document.title = b.productName;
  let link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.href = faviconFor(b);
}

export function BrandMark({ brand, size = 30 }: { brand: Brand; size?: number }) {
  return brand.logoUrl ? (
    <img className="brand-logo" src={brand.logoUrl} alt={brand.productName} style={{ height: size, maxWidth: size * 4 }} />
  ) : (
    <span className="logo" style={{ fontSize: size * 0.9 }}>{brand.logoMark}</span>
  );
}

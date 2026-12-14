import { useEffect, useState } from "react";
import type { Brand } from "../../shared/types";
import { BrandMark } from "../game/brand";
import { DeliverableViewer } from "./Actions";
import { HarnessEditor } from "./Harness";
import { HireModal } from "./Hiring";
import { Office } from "./Office";
import { BackfillModal, PersonModal } from "./People";
import { AgentModal } from "./Agents";
import { WiringModal } from "./Wiring";
import { api } from "../game/api";
import { getState, setState, toast, useStore } from "../game/store";

function Shell({ title, children, onClose }: { title: string; children: React.ReactNode; onClose?: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal">
        <div className="modal-title pixel">{title}</div>
        {children}
      </div>
    </div>
  );
}

function Onboarding() {
  const company = useStore((s) => s.company);
  const brand = useStore((s) => s.brand);
  const [name, setName] = useState(company?.name || brand.productName);
  const [desc, setDesc] = useState(company?.description ?? "");
  const [confirmReset, setConfirmReset] = useState(false);
  const first = !company?.name;
  const close = first ? undefined : () => setState({ modal: null });
  const save = async () => {
    if (!name.trim()) return;
    const c = await api.updateCompany(name, desc);
    setState({ company: c, modal: null });
  };
  return (
    <Shell title={`${brand.logoMark} ${first ? "FOUND YOUR COMPANY" : "COMPANY SETTINGS"}`} onClose={close}>
      {first && <p className="muted">Every agent you hire will know this context, so be specific about what you do.</p>}
      <label>Company name</label>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Nimbus Coffee Co." autoFocus />
      <label>What does the company do?</label>
      <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={4}
        placeholder="e.g. Specialty coffee roaster with 3 cafés in Beirut, launching online subscriptions. ~25 employees, profitable, wants to expand to Dubai." />
      <div className="modal-actions">
        {!first && (confirmReset ? (
          <button className="btn danger" onClick={async () => {
            const c = await api.reset();
            setState({ company: c, missions: [], modal: "onboarding" });
            setConfirmReset(false);
          }}>Really wipe everything?</button>
        ) : (
          <button className="btn ghost" disabled={getState().busy} onClick={() => setConfirmReset(true)}>Reset company…</button>
        ))}
        <span style={{ flex: 1 }} />
        {close && <button className="btn ghost" onClick={close}>Cancel</button>}
        <button className="btn primary" disabled={!name.trim()} onClick={save}>{first ? "Open for business ▸" : "Save"}</button>
      </div>
    </Shell>
  );
}

export function Modals() {
  const modal = useStore((s) => s.modal);
  if (modal === "newDept") return <HireModal />;
  if (modal === "onboarding") return <Onboarding />;
  if (modal === "branding") return <Branding />;
  if (modal === "deliverable") return <DeliverableViewer />;
  if (modal === "harness") return <HarnessEditor />;
  if (modal === "office") return <Office />;
  if (modal === "backfill") return <BackfillModal />;
  if (modal === "person") return <PersonModal />;
  if (modal === "agent") return <AgentModal />;
  if (modal === "wiring") return <WiringModal />;
  return null;
}

const BRAND_FIELDS: { key: keyof Brand; label: string; placeholder?: string }[] = [
  { key: "productName", label: "Product name", placeholder: "CompanyOS" },
  { key: "tagline", label: "Tagline" },
  { key: "logoMark", label: "Text/emoji mark (no logo)", placeholder: "▣" },
  { key: "courierName", label: "Courier bot name", placeholder: "Zippy" },
  { key: "courierTitle", label: "Courier bot title" },
  { key: "ceoTitle", label: "Your title", placeholder: "CEO" },
];

function Branding() {
  const current = useStore((s) => s.brand);
  const busy = useStore((s) => s.busy);
  const [saved] = useState<Brand>(current); // to restore if cancelled
  const [b, setB] = useState<Brand>(current);
  const close = () => setState({ brand: saved, modal: null }); // discard live preview
  const set = <K extends keyof Brand>(k: K, v: Brand[K]) => {
    const next = { ...b, [k]: v };
    setB(next);
    setState({ brand: next }); // live preview across the whole UI
  };
  const upload = (file?: File) => {
    if (!file) return;
    if (file.size > 200_000) return toast("Logo must be under 200 KB (SVG or PNG recommended).");
    const r = new FileReader();
    r.onload = () => set("logoUrl", String(r.result));
    r.readAsDataURL(file);
  };
  const save = async () => {
    try {
      const out = await api.updateBrand(b);
      setState({ brand: out, modal: null });
      toast("Branding saved.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save branding");
    }
  };
  const restore = async () => {
    const d = await api.resetBrand();
    setB(d);
    setState({ brand: d });
  };

  return (
    <Shell title="🎨 BRANDING · WHITE LABEL" onClose={close}>
      <div className="brand-preview">
        <BrandMark brand={b} size={34} />
        <div>
          <div className="pixel" style={{ color: b.primaryColor }}>{(b.productName || "—").toUpperCase()}</div>
          <div className="muted">{b.tagline}</div>
        </div>
      </div>
      <div className="grid2">
        {BRAND_FIELDS.map((f) => (
          <div key={f.key}>
            <label>{f.label}</label>
            <input value={String(b[f.key] ?? "")} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value as never)} />
          </div>
        ))}
        <div>
          <label>Primary color</label>
          <div className="color-row">
            <input type="color" value={b.primaryColor} onChange={(e) => set("primaryColor", e.target.value)} />
            <code>{b.primaryColor}</code>
          </div>
        </div>
        <div>
          <label>Accent color</label>
          <div className="color-row">
            <input type="color" value={b.accentColor} onChange={(e) => set("accentColor", e.target.value)} />
            <code>{b.accentColor}</code>
          </div>
        </div>
      </div>
      <label>Logo image</label>
      <div className="color-row">
        <input type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" onChange={(e) => upload(e.target.files?.[0])} />
        {b.logoUrl && <button className="btn ghost" onClick={() => set("logoUrl", "")}>Remove</button>}
      </div>
      <label className="check">
        <input type="checkbox" checked={b.showPoweredBy} onChange={(e) => set("showPoweredBy", e.target.checked)} />
        Show “Powered by CompanyOS” when renamed
      </label>
      <p className="muted small-note">
        Deployment defaults live in <code>brand.json</code> at the project root. Changes saved here override them for this install.
      </p>
      <div className="modal-actions">
        <button className="btn ghost" onClick={restore} disabled={busy}>Restore defaults</button>
        <span style={{ flex: 1 }} />
        <button className="btn ghost" onClick={close}>Cancel</button>
        <button className="btn primary" onClick={save} disabled={!b.productName.trim()}>Save branding</button>
      </div>
    </Shell>
  );
}

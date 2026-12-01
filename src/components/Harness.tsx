// Per-department agent harness: model, effort, limits, tools and guardrails.
import { useEffect, useState } from "react";
import type { Department, Harness, ToolKind } from "../../shared/types";
import { EFFORTS, MODELS, fmtUsd, harnessOf, modelInfo, perOrderUsd, priceOf, seniorityOf } from "../../shared/harness";
import { deptMonthSpend } from "../../shared/ops";
import { api } from "../game/api";
import { setState, toast, useStore } from "../game/store";

const TOOLS: { kind: ToolKind; icon: string; name: string; desc: string }[] = [
  { kind: "email", icon: "📧", name: "Email", desc: "Drafts and sends emails. You approve every send." },
  { kind: "purchase", icon: "🛒", name: "Purchases", desc: "Requests purchases up to the limit below. You approve every one." },
  { kind: "api", icon: "🔌", name: "HTTP APIs", desc: "Fetches data from public HTTPS APIs. Allowlisted hosts run automatically; others ask you first." },
];


export function HarnessSummary({ d }: { d: Department }) {
  const h = harnessOf(d);
  const spent = deptMonthSpend(d);
  const pct = h.costCapUsd > 0 ? Math.min(100, (spent / h.costCapUsd) * 100) : 0;
  const tools = TOOLS.filter((t) => h.tools[t.kind]);
  return (
    <div className="harness-sum">
      <div className="hs-row">
        {d.seniority && <span className={`sen ${d.seniority}`}>{seniorityOf(d.seniority).label}</span>}
        <span className="hs-model">{modelInfo(h.model)?.label ?? h.model}</span>
        <span className="muted">· {h.effort} effort</span>
      </div>
      <div className="hs-row">
        {tools.length ? tools.map((t) => <span key={t.kind} className="chip" title={t.desc}>{t.icon} {t.name}</span>) : <span className="muted">No tools</span>}
      </div>
      <div className="hs-budget" title={h.costCapUsd > 0 ? `${fmtUsd(spent)} of ${fmtUsd(h.costCapUsd)} monthly AI budget` : "No monthly budget"}>
        <div className="hs-bar"><span className={pct >= 100 ? "over" : pct > 80 ? "high" : ""} style={{ width: `${h.costCapUsd > 0 ? pct : 0}%` }} /></div>
        <span className="muted small">
          🪙 {fmtUsd(spent)} {h.costCapUsd > 0 ? `of ${fmtUsd(h.costCapUsd)} this month` : "this month · no budget"}
          {(d.purchasedUsd ?? 0) > 0 ? ` · 🛒 ${fmtUsd(d.purchasedUsd!)} bought` : ""}
        </span>
      </div>
      <button className="btn small" onClick={() => setState({ modal: "harness", harnessFor: d.id, selected: null })}>⚙ Configure agent</button>
    </div>
  );
}

export function HarnessEditor() {
  const d = useStore((s) => s.company?.departments.find((x) => x.id === s.harnessFor));
  const mode = useStore((s) => s.info?.mode);
  const [h, setH] = useState<Harness>(() => harnessOf(d));
  const [custom, setCustom] = useState(() => !modelInfo(harnessOf(d).model));
  const [allow, setAllow] = useState(() => harnessOf(d).apiAllowlist.join(", "));
  const [saving, setSaving] = useState(false);
  const close = () => setState({ modal: null, harnessFor: null });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  if (!d) return null;

  const set = <K extends keyof Harness>(k: K, v: Harness[K]) => setH((x) => ({ ...x, [k]: v }));
  const price = priceOf(h);
  const spent = deptMonthSpend(d);

  const save = async () => {
    setSaving(true);
    try {
      const allowlist = allow.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
      await api.saveHarness(d.id, { ...h, apiAllowlist: allowlist });
      setState({ company: await api.company(), modal: null, harnessFor: null });
      toast(`${d.emoji} ${d.name} now runs on ${modelInfo(h.model)?.label ?? h.model}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save");
    }
    setSaving(false);
  };
  const resetSpend = async () => {
    try {
      await api.resetSpend(d.id);
      setState({ company: await api.company() });
      toast("Spend reset to $0.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed");
    }
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal harness-modal" style={{ ["--c" as string]: d.color }}>
        <div className="modal-title pixel">⚙ AGENT HARNESS · {d.name.toUpperCase()}</div>
        <p className="muted small-note">
          How {d.head.name.split(" ")[0]}'s team runs: which model, how hard it thinks, what it may do in the real world, and how much it may spend.
        </p>

        <h4>Model</h4>
        <div className="model-grid">
          {MODELS.map((m) => (
            <button key={m.id} className={`model-opt ${!custom && h.model === m.id ? "on" : ""}`} onClick={() => (setCustom(false), set("model", m.id))}>
              <b>{m.label}</b>
              <code>{m.id}</code>
              <span className="muted">{m.note}</span>
              <span className="price">${m.priceIn} in · ${m.priceOut} out <span className="muted">/ M tokens</span></span>
            </button>
          ))}
          <button className={`model-opt ${custom ? "on" : ""}`} onClick={() => (setCustom(true), set("model", modelInfo(h.model) ? "" : h.model))}>
            <b>Custom model ID</b>
            <span className="muted">Any model ID your API key can use. Enter its prices so caps stay accurate.</span>
          </button>
        </div>
        {custom && (
          <div className="grid3">
            <div>
              <label>Model ID</label>
              <input value={h.model} placeholder="e.g. claude-opus-5" onChange={(e) => set("model", e.target.value.trim())} />
            </div>
            <div>
              <label>$ / M input tokens</label>
              <input type="number" min={0} step={0.1} value={h.priceIn ?? ""} placeholder="4" onChange={(e) => set("priceIn", e.target.value === "" ? undefined : Number(e.target.value))} />
            </div>
            <div>
              <label>$ / M output tokens</label>
              <input type="number" min={0} step={0.1} value={h.priceOut ?? ""} placeholder="20" onChange={(e) => set("priceOut", e.target.value === "" ? undefined : Number(e.target.value))} />
            </div>
          </div>
        )}

        <div className="grid2">
          <div>
            <label>Effort <span className="muted">(more thinking = better work, more tokens)</span></label>
            <div className="seg wide">
              {EFFORTS.map((e) => (
                <button key={e} className={h.effort === e ? "on" : ""} onClick={() => set("effort", e)}>{e}</button>
              ))}
            </div>
          </div>
          <div>
            <label>Max output tokens per deliverable</label>
            <input type="number" min={1000} max={128000} step={1000} value={h.maxTokens} onChange={(e) => set("maxTokens", Number(e.target.value))} />
          </div>
        </div>
        <div className="estimate">
          ≈ <b>{fmtUsd(perOrderUsd(h))}</b> per order at these settings
          <span className="muted"> (rough estimate{price.known ? "" : ", using Opus 5.5 prices until you enter this model's prices"})</span>
        </div>

        <h4>Tools</h4>
        <div className="tool-list">
          {TOOLS.map((t) => (
            <label key={t.kind} className={`tool-opt ${h.tools[t.kind] ? "on" : ""}`}>
              <input type="checkbox" checked={h.tools[t.kind]} onChange={(e) => set("tools", { ...h.tools, [t.kind]: e.target.checked })} />
              <span className="tool-icon">{t.icon}</span>
              <span>
                <b>{t.name}</b>
                <span className="muted"> {t.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="grid2">
          <div>
            <label>Purchase limit (per purchase, USD)</label>
            <input type="number" min={0} step={10} value={h.purchaseLimitUsd} disabled={!h.tools.purchase} onChange={(e) => set("purchaseLimitUsd", Number(e.target.value))} />
          </div>
          <div>
            <label>API allowlist <span className="muted">(hosts, comma-separated)</span></label>
            <input value={allow} disabled={!h.tools.api} placeholder="api.frankfurter.app, api.github.com" onChange={(e) => setAllow(e.target.value)} />
          </div>
        </div>

        <h4>Budget</h4>
        <div className="grid2">
          <div>
            <label>Monthly AI budget (USD, 0 = none)</label>
            <input type="number" min={0} step={0.5} value={h.costCapUsd} onChange={(e) => set("costCapUsd", Number(e.target.value))} />
          </div>
          <div>
            <label>Spent this month</label>
            <div className="spent-row">
              <b className={h.costCapUsd > 0 && spent >= h.costCapUsd ? "over-text" : ""}>{fmtUsd(spent)}</b>
              {h.costCapUsd > 0 && <span className="muted">of {fmtUsd(h.costCapUsd)}</span>}
              <button className="btn small ghost" onClick={resetSpend} disabled={!spent && !d.purchasedUsd}>Reset</button>
            </div>
          </div>
        </div>

        <h4>Standing instructions</h4>
        <textarea rows={3} value={h.instructions} maxLength={1500} placeholder="e.g. Always write in British English. Never commit budget above $10k without a CFO review." onChange={(e) => set("instructions", e.target.value)} />

        <p className="sandbox-note">
          🧪 <b>Sandbox{mode === "demo" ? " · demo mode" : ""}:</b> emails, purchases and API calls are simulated. Nothing is sent, charged or fetched.
          {mode === "demo" ? " Token usage and costs are simulated too, priced at the chosen model's rates." : ""}
        </p>

        <div className="modal-actions">
          <button className="btn ghost" onClick={() => (setH(harnessOf(undefined)), setCustom(false), setAllow(harnessOf(undefined).apiAllowlist.join(", ")))}>Defaults</button>
          <span style={{ flex: 1 }} />
          <button className="btn ghost" onClick={close}>Cancel</button>
          <button className="btn primary" disabled={saving || !h.model.trim()} onClick={save}>Save harness</button>
        </div>
      </div>
    </div>
  );
}

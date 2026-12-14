import { fmtUsd } from "../../shared/harness";
import { companyMonthSpend, policyOf } from "../../shared/ops";
import { openOffice } from "./Office";
import { openWiring } from "./Wiring";
import { BrandMark } from "../game/brand";
import { setState, useStore } from "../game/store";


export function Hud() {
  const company = useStore((s) => s.company);
  const brand = useStore((s) => s.brand);
  const info = useStore((s) => s.info);
  const speed = useStore((s) => s.speed);
  const depth = useStore((s) => s.depth);
  const stats = company?.stats;
  // Things waiting on the CEO: proposals to approve, and emails / purchases / API calls to sign off.
  const pending =
    (company?.actions.filter((a) => a.status === "proposed" || a.status === "review").length ?? 0) +
    (company?.hires.filter((h) => h.status === "open").length ?? 0);
  const spent = company ? companyMonthSpend(company) : 0;
  const budget = policyOf(company).monthlyBudgetUsd;
  const unread = company?.inbox?.filter((i) => !i.read).length ?? 0;
  const standing = company?.schedules?.filter((s) => s.enabled).length ?? 0;
  const pct = budget > 0 ? spent / budget : 0;

  return (
    <header className="hud">
      <div className="brand" onClick={() => setState({ modal: "onboarding" })} title="Company settings">
        <BrandMark brand={brand} />
        <div style={{ minWidth: 0 }}>
          <div className="pixel">{brand.productName.toUpperCase()}</div>
          <div className="tagline">
            {company?.name && company.name !== brand.productName ? <b>{company.name} · </b> : null}
            {company?.description || brand.tagline}
          </div>
        </div>
      </div>

      <div className="stats">
        <div className="stat"><span>🏢</span><b>{company?.departments.length ?? 0}</b><small>depts</small></div>
        <div className="stat"><span>👥</span><b>{(company?.departments.reduce((n, d) => n + d.team.length + 1, 0) ?? 0) + 1}</b><small>staff</small></div>
        <div className="stat clickable" onClick={() => setState({ tab: "actions" })} title="Open the Actions board">
          <span>✅</span><b>{stats?.actionsDone ?? 0}</b><small>delivered</small>
          {!!pending && <em className="badge">{pending}</em>}
        </div>
        <div
          className={`stat clickable ${pct >= 1 ? "over" : pct >= 0.8 ? "high" : ""}`}
          onClick={() => openOffice("finance")}
          title={`AI spend this month, priced per each team's model${info?.mode === "demo" ? " (simulated token usage in demo mode)" : ""}. ${stats?.inputTokens.toLocaleString()} in / ${stats?.outputTokens.toLocaleString()} out tokens overall. Click for Finance.`}
        >
          <span>🪙</span><b>{fmtUsd(spent)}</b><small>{budget > 0 ? `of ${fmtUsd(budget)}/mo` : "this month"}</small>
        </div>
        <div className="stat clickable" onClick={() => openOffice("schedules")} title="Standing orders: recurring work your teams do without being asked">
          <span>🗓️</span><b>{standing}</b><small>standing</small>
        </div>
        <button className="stat clickable wiring-btn" onClick={() => openWiring()} title="Wiring: who reports to whom and who works in pairs. Drag to rewire.">
          <span>🔌</span><b>{company?.departments.reduce((n, d) => n + d.team.filter((t) => t.status !== "vacant" && ((t.reportsTo && t.reportsTo !== d.head.name) || t.companion)).length, 0) ?? 0}</b><small>wired</small>
        </button>
        <button className="stat clickable office-btn" onClick={() => openOffice("inbox")} title="CEO office: inbox, standing orders, finance, policies, audit log">
          <span>👑</span><small>Office</small>
          {unread > 0 && <em className="badge">{unread}</em>}
        </button>
      </div>

      <div className="controls">
        <div className="seg" title={`How hard ${brand.courierName} digs: Quick = one exchange per department; Thorough = ${brand.courierName} may ask a follow-up`}>
          {(["quick", "thorough"] as const).map((d) => (
            <button key={d} className={depth === d ? "on" : ""} onClick={() => setState({ depth: d })}>
              {d === "quick" ? "⚡ Quick" : "🔍 Thorough"}
            </button>
          ))}
        </div>
        <div className="seg" title="Animation speed">
          {([1, 2, 3] as const).map((s) => (
            <button key={s} className={speed === s ? "on" : ""} onClick={() => setState({ speed: s })}>
              {s}×
            </button>
          ))}
        </div>
        <button className="icon-btn" title="Branding / white-label" onClick={() => setState({ modal: "branding" })}>🎨</button>
        <span className={`mode ${info?.mode ?? ""}`} title={info?.model}>
          {info?.mode === "live" ? "● LIVE" : info?.mode === "demo" ? "◌ DEMO" : "…"}
        </span>
      </div>
    </header>
  );
}

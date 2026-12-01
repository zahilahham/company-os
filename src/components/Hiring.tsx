// Hiring goes through People & HR: describe a team (or paste a JD), get a shortlist, pick a seniority.
import { useEffect, useState } from "react";
import type { Hire } from "../../shared/types";
import { fmtUsd, harnessForSeniority, modelInfo, perOrderUsd, seniorityOf } from "../../shared/harness";
import { acceptCandidate, passOnShortlist, runHire } from "../game/director";
import { setState, useStore } from "../game/store";

const PRESETS: [string, string, string][] = [
  ["🛠️", "Engineering", "An Engineering team to build and run our product and website"],
  ["📣", "Marketing", "A Marketing team to grow our brand, run campaigns and write content"],
  ["💰", "Finance", "A Finance team for budgets, forecasting, pricing and cash flow"],
  ["🤝", "Sales", "A Sales team to build pipeline and close B2B deals"],
  ["🎧", "Customer Success", "A Customer Success team for support, onboarding and retention"],
  ["⚖️", "Legal", "A Legal team for contracts, compliance and privacy"],
  ["⚙️", "Operations", "An Operations team for vendors, logistics and processes"],
  ["📊", "Data", "A Data & Analytics team for dashboards, KPIs and forecasting"],
];

const JD_SAMPLE = `Job title: Head of Growth Marketing
Location: Remote (GCC time zones)

About the role
Own our growth engine end to end: paid acquisition, lifecycle email, SEO and partnerships.

Responsibilities
- Build and run a quarterly growth plan with clear CAC / LTV targets
- Launch campaigns across paid social, search and email
- Report weekly on funnel metrics to the CEO

Requirements
- 6+ years in B2C growth, ideally subscriptions
- Strong with numbers and experimentation
- Arabic and English`;

export function HireModal() {
  const hr = useStore((s) => s.company?.departments.find((d) => d.recruiter));
  const busy = useStore((s) => s.busy);
  const courier = useStore((s) => s.brand.courierName);
  const full = useStore((s) => (s.company?.departments.length ?? 0) >= 12);
  const [brief, setBrief] = useState("");
  const close = () => setState({ modal: null });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const submit = () => {
    if (!brief.trim() || busy) return;
    close();
    setState({ tab: "log" });
    void runHire(brief.trim());
  };
  const first = hr?.head.name.split(" ")[0] ?? "HR";

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal hire-modal">
        <div className="modal-title pixel">🧑‍💼 HIRE A TEAM</div>
        {!hr ? (
          <p className="muted">There's no People &amp; HR department to run hiring. Reset the company to get one back.</p>
        ) : (
          <>
            <p className="muted small-note">
              {courier} takes your request to {first} in {hr.name}. {first}'s team opens a requisition and comes back with a shortlist from
              junior to principal. <b>Seniority sets the model</b> the new department runs on, so you pick quality vs. cost.
            </p>
            <div className="presets">
              {PRESETS.map(([e, name, text]) => (
                <button key={name} className={brief === text ? "on" : ""} onClick={() => setBrief(text)}>
                  {e} {name}
                </button>
              ))}
            </div>
            <label>
              Describe the team you need, or paste a job description{" "}
              <button className="linkish" onClick={() => setBrief(JD_SAMPLE)}>(try a sample JD)</button>
            </label>
            <textarea rows={8} value={brief} onChange={(e) => setBrief(e.target.value)} autoFocus maxLength={4000}
              placeholder="e.g. Someone to own our marketing: brand, campaigns and content for the Dubai launch." />
            <div className="ladder">
              {(["junior", "mid", "senior", "principal"] as const).map((lv) => {
                const s = seniorityOf(lv);
                return (
                  <div key={lv} className={`rung ${lv}`}>
                    <span className={`sen ${lv}`}>{s.label}</span>
                    <span>{modelInfo(s.model)?.label}</span>
                    <span className="muted">≈ {fmtUsd(perOrderUsd(harnessForSeniority(lv)))}/order</span>
                  </div>
                );
              })}
            </div>
            <div className="modal-actions">
              {busy && <span className="muted small">{courier} is out on a mission. Try again when they're back.</span>}
              {full && <span className="muted small">Your campus is full (12 departments).</span>}
              <span style={{ flex: 1 }} />
              <button className="btn ghost" onClick={close}>Cancel</button>
              <button className="btn primary" disabled={!brief.trim() || busy || full} onClick={submit}>Send to {first} ▸</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function ShortlistCard({ hire }: { hire: Hire }) {
  const hiredDept = useStore((s) => s.company?.departments.find((d) => d.id === hire.hiredDeptId));
  const pending = useStore((s) => s.pending.includes(hire.role.name));
  const [picking, setPicking] = useState<string | null>(null);
  const open = hire.status === "open" && !pending;
  return (
    <div className={`shortlist ${hire.status}`}>
      <div className="sl-head">
        <span className="pixel small">📋 SHORTLIST</span>
        <b>{hire.role.emoji} {hire.role.name}</b>
        <span className={`sl-status ${hire.status}`}>
          {pending ? "Hiring…" : hire.status === "hired" ? `Hired ✓${hiredDept ? ` · ${hiredDept.head.name}` : ""}` : hire.status === "closed" ? "Closed" : "Pick one"}
        </span>
      </div>
      <div className="sl-summary">{hire.summary}</div>
      <div className="sl-grid">
        {hire.candidates.map((c) => {
          const s = seniorityOf(c.seniority);
          const h = harnessForSeniority(c.seniority);
          const chosen = hiredDept?.head.name === c.name;
          return (
            <div key={c.seniority} className={`cand ${c.seniority} ${chosen ? "chosen" : ""}`}>
              <div className="cand-top">
                <span className={`sen ${c.seniority}`}>{s.label}</span>
                <span className="cand-cost" title="Rough AI cost per order">≈ {fmtUsd(perOrderUsd(h))}/order</span>
              </div>
              <div className="cand-name">{c.name}</div>
              <div className="cand-title">{c.title}</div>
              <div className="cand-model">
                <b>{modelInfo(h.model)?.label ?? h.model}</b> · {h.effort} effort · cap {fmtUsd(h.costCapUsd)}
              </div>
              <div className="cand-pitch">“{c.pitch}”</div>
              <div className="cand-team">
                Team: {c.team.map((t) => `${t.name} (${t.role})`).join(", ")}
              </div>
              {open && (
                <button className="btn small primary" disabled={!!picking} onClick={() => (setPicking(c.seniority), void acceptCandidate(hire.id, c.seniority))}>
                  Hire {c.name.split(" ")[0]}
                </button>
              )}
              {chosen && <div className="cand-hired">✓ Hired</div>}
            </div>
          );
        })}
      </div>
      {open && (
        <div className="action-btns">
          <span className="muted small">You can change the model later in the department's agent harness.</span>
          <span style={{ flex: 1 }} />
          <button className="btn small ghost" onClick={() => passOnShortlist(hire.id)}>Pass on all</button>
        </div>
      )}
    </div>
  );
}

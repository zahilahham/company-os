import { useState } from "react";
import { api } from "../game/api";
import { Bot } from "../game/Bot";
import { getState, setState, toast, useStore } from "../game/store";
import { HarnessSummary } from "./Harness";
import { openOffice } from "./Office";
import { SENIORITY, modelInfo } from "../../shared/harness";
import { describeCadence } from "../../shared/ops";

export function Inspector() {
  const dept = useStore((s) => s.company?.departments.find((d) => d.id === s.selected));
  const busy = useStore((s) => s.busy);
  const work = useStore((s) => s.company?.actions.filter((a) => a.deptId === s.selected && a.status !== "dismissed"));
  const schedules = useStore((s) => s.company?.schedules?.filter((x) => x.deptId === s.selected));
  const [confirm, setConfirm] = useState(false);
  if (!dept) return null;

  const dissolve = async () => {
    try {
      await api.deleteDept(dept.id);
      const company = await api.company();
      setState({ company, selected: null });
      toast(`${dept.name} was dissolved.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed");
    }
    setConfirm(false);
  };

  return (
    <div className="inspector" style={{ ["--c" as string]: dept.color }}>
      <button className="x" onClick={() => setState({ selected: null })}>✕</button>
      <div className="insp-head">
        <div className="insp-emoji">{dept.emoji}</div>
        <div>
          <div className="pixel">{dept.name.toUpperCase()}</div>
          <div className="muted">{dept.mission}</div>
        </div>
      </div>

      <div className="insp-person">
        <Bot color={dept.color} variant="head" size={40} />
        <div>
          <b>{dept.head.name}</b>
          <div className="muted">{dept.head.title}</div>
          <p className="persona">{dept.head.personality}</p>
        </div>
      </div>

      <h4>Team</h4>
      <ul className="team">
        {dept.team.map((t) => (
          <li key={t.name}><b>{t.name}</b> <span className="muted">· {t.role}</span></li>
        ))}
      </ul>

      <h4>Owns</h4>
      <div className="chips">
        {dept.responsibilities.map((r) => <span key={r} className="chip">{r}</span>)}
      </div>

      <h4>Memory <span className="muted">({dept.memory.length})</span></h4>
      {dept.memory.length ? (
        <ul className="memory">
          {dept.memory.slice(-4).reverse().map((m, i) => (
            <li key={i} title={m.answer}>“{m.question}”</li>
          ))}
        </ul>
      ) : (
        <div className="muted">No missions yet.</div>
      )}

      <h4>Level</h4>
      <div className="seg sen-seg" title="Promote or re-level the head. Seniority sets the model, effort and minimum budget.">
        {SENIORITY.map((s) => (
          <button
            key={s.level}
            className={(dept.seniority ?? "senior") === s.level ? "on" : ""}
            title={`${s.label}: ${modelInfo(s.model)?.label ?? s.model}. ${s.blurb}`}
            onClick={async () => {
              if ((dept.seniority ?? "senior") === s.level) return;
              try {
                await api.setSeniority(dept.id, s.level);
                setState({ company: await api.company() });
                toast(`${dept.head.name} is now ${s.label} (${modelInfo(s.model)?.label}).`);
              } catch (e) {
                toast(e instanceof Error ? e.message : "Failed");
              }
            }}
          >
            {s.label.replace("-level", "")}
          </button>
        ))}
      </div>

      <h4>Agent harness</h4>
      <HarnessSummary d={dept} />

      <h4>Standing orders <span className="muted">({schedules?.length ?? 0})</span></h4>
      {schedules?.length ? (
        <ul className="work">
          {schedules.map((s) => (
            <li key={s.id} className={s.enabled ? "" : "dismissed"}>🗓️ {s.title} <span className="muted small">· {describeCadence(s)}{s.enabled ? "" : " (paused)"}</span></li>
          ))}
        </ul>
      ) : (
        <div className="muted">Nothing recurring yet.</div>
      )}
      <button className="btn small" onClick={() => openOffice("schedules", { scheduleFor: dept.id })}>＋ Add standing order</button>

      <h4>Work <span className="muted">({work?.length ?? 0})</span></h4>
      {work?.length ? (
        <ul className="work">
          {work.slice(-5).reverse().map((a) => (
            <li key={a.id} className={a.status}>
              {a.status === "done" || a.status === "review" ? (
                <button className="linkish" onClick={() => setState({ selected: null, modal: "deliverable", viewing: a.id })}>{a.status === "review" ? "✋" : "📄"} {a.title}</button>
              ) : (
                <span>{a.status === "working" ? "⚙️" : a.status === "queued" ? "⏳" : a.status === "failed" ? "⚠️" : "📝"} {a.title}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted">No work assigned yet.</div>
      )}

      <div className="insp-actions">
        <button
          className="btn"
          disabled={busy}
          onClick={() => {
            setState({ selected: null, mode: "ask", draft: `@${dept.name}: ` });
            document.querySelector<HTMLInputElement>(".command input")?.focus();
          }}
        >
          📨 Ask {dept.head.name.split(" ")[0]}
        </button>
        <button
          className="btn"
          disabled={busy}
          onClick={() => {
            setState({ selected: null, mode: "order", draft: `@${dept.name}: ` });
            document.querySelector<HTMLInputElement>(".command input")?.focus();
          }}
        >
          ⚡ Give order
        </button>
        {dept.recruiter && (
          <button className="btn primary" disabled={busy} onClick={() => setState({ selected: null, modal: "newDept" })}>
            🧑‍💼 Hire a team
          </button>
        )}
        {dept.recruiter ? null : confirm ? (
          <>
            <button className="btn danger" onClick={dissolve} disabled={getState().busy}>Yes, dissolve</button>
            <button className="btn ghost" onClick={() => setConfirm(false)}>Cancel</button>
          </>
        ) : (
          <button className="btn ghost" onClick={() => setConfirm(true)} disabled={busy}>Dissolve…</button>
        )}
      </div>
    </div>
  );
}

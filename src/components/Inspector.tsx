import { useState } from "react";
import { api } from "../game/api";
import { Bot } from "../game/Bot";
import { getState, setState, toast, useStore } from "../game/store";
import { HarnessSummary } from "./Harness";
import { openOffice } from "./Office";
import { SENIORITY, modelInfo } from "../../shared/harness";
import { describeCadence } from "../../shared/ops";
import { TeamList } from "./People";
import { Avatar, openAgentEditor } from "./Agents";
import { HumanProfileView } from "./Handoffs";
import { openWiring } from "./Wiring";
import { headAsPerson } from "../../shared/people";

export function Inspector() {
  const dept = useStore((s) => s.company?.departments.find((d) => d.id === s.selected));
  const busy = useStore((s) => s.busy);
  const work = useStore((s) => s.company?.actions.filter((a) => a.deptId === s.selected && a.status !== "dismissed"));
  const schedules = useStore((s) => s.company?.schedules?.filter((x) => x.deptId === s.selected));
  const [confirm, setConfirm] = useState(false);
  const openHead = useStore((st) => (st.company?.handoffs ?? []).filter((h) => h.deptId === st.selected && h.status === "open" && h.to === st.company?.departments.find((x) => x.id === st.selected)?.head.name).length);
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
        {dept.head.avatar || dept.head.kind === "human" ? <Avatar p={headAsPerson(dept)} color={dept.color} size={40} /> : <Bot color={dept.color} variant="head" size={40} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <b>{dept.head.name}</b> <button className="linkish small" onClick={() => openAgentEditor(dept.id, dept.head.name)} title="AI or human, title, email, avatar">✏️ Edit head</button> <button className="linkish small" onClick={() => openWiring(dept.id)} title="Who reports to whom, who works in pairs">🔌 Wiring</button>
          <div className="muted">{dept.head.title}</div>
          <div className="head-badges">
            <span className={`pbadge ${dept.head.kind === "human" ? "human" : "ai"}`}>{dept.head.kind === "human" ? "👤 Human head" : "🤖 AI head"}</span>
            {dept.head.kind === "human" && <button className="linkish small" onClick={() => setState({ modal: "person", person: { deptId: dept.id, name: dept.head.name }, personTab: "handoffs", selected: null })}>📤 Handoffs{openHead ? ` (${openHead})` : ""}</button>}
          </div>
          {dept.head.kind === "human" ? (
            <div className="small"><HumanProfileView p={headAsPerson(dept)} /><p className="muted small">An AI desk speaks for {dept.head.name.split(" ")[0]} on the floor. Sign-offs and escalations reach them as handoffs.</p></div>
          ) : (
            <p className="persona">{dept.head.personality}</p>
          )}
        </div>
      </div>

      <h4>Team</h4>
      <TeamList dept={dept} />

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

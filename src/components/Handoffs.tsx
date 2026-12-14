// Human team members: their profile (responsibilities, skills, AI tool) and the handoffs AI teammates send them.
import { useState } from "react";
import type { Department, Handoff, HumanProfile, Person } from "../../shared/types";
import { AI_TOOLS, coverNote, renderPrompt, toolLabel, toolOf } from "../../shared/handoff";
import { assignable } from "../../shared/people";
import { api } from "../game/api";
import { setState, toast, useStore } from "../game/store";

export const emptyHuman = (): HumanProfile => ({ responsibilities: [], skills: [], aiTool: "chatgpt" });

/** Form section for a human colleague, inside the add/edit team member modal. */
export function HumanEditor({ value, onChange, name, part }: { value: HumanProfile; onChange: (h: HumanProfile) => void; name: string; part: "role" | "tool" }) {
  const first = name.trim().split(" ")[0] || "they";
  const [resp, setResp] = useState(value.responsibilities.join("\n"));
  const [skills, setSkills] = useState(value.skills.join(", "));
  const set = (patch: Partial<HumanProfile>) => onChange({ ...value, ...patch });
  if (part === "role")
    return (
      <div className="human-editor">
        <label><span className="lbl">What {first} owns <span className="muted small">· one per line</span></span>
          <textarea rows={4} value={resp} maxLength={2000} placeholder={"Approves refunds over AED 500\nOwns corporate accounts\nSigns off the monthly payroll"}
            onChange={(e) => { setResp(e.target.value); set({ responsibilities: e.target.value.split("\n").map((x) => x.replace(/^[-•*\s]+/, "").trim()).filter(Boolean) }); }} />
          <small className="muted">When an AI teammate's work touches one of these, they hand {first} the next step.</small>
        </label>
        <div className="form-row">
          <label><span className="lbl">Skills <span className="muted small">· comma separated</span></span>
            <input value={skills} maxLength={600} placeholder="negotiation, Excel, Arabic"
              onChange={(e) => { setSkills(e.target.value); set({ skills: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }); }} />
          </label>
          <label>Working hours
            <input value={value.hours ?? ""} maxLength={80} placeholder="Sun-Thu 09:00-18:00 Dubai" onChange={(e) => set({ hours: e.target.value })} />
          </label>
        </div>
      </div>
    );
  return (
    <div className="human-editor">
      <div className="plabel">The AI tool {first} works with</div>
      <div className="tool-grid">
        {AI_TOOLS.map((t) => (
          <button key={t.id} className={value.aiTool === t.id ? "on" : ""} onClick={() => set({ aiTool: t.id })} title={t.style}>
            <span>{t.emoji}</span> {t.label}
          </button>
        ))}
      </div>
      {value.aiTool === "other" && (
        <label>Tool name<input value={value.aiToolName ?? ""} maxLength={40} placeholder="e.g. Perplexity, Notion AI" onChange={(e) => set({ aiToolName: e.target.value })} /></label>
      )}
      <small className="muted">AI teammates write every handoff as {value.aiTool === "none" ? "a plain brief and checklist" : <>a ready-to-paste prompt for <b>{toolLabel(value)}</b> ({toolOf(value).style.toLowerCase()})</>}.</small>
      <label><span className="lbl">How {first} likes work handed over <span className="muted small">· optional</span></span>
        <textarea rows={2} value={value.prefers ?? ""} maxLength={400} placeholder="Short bullet points, numbers in a table, Arabic is fine" onChange={(e) => set({ prefers: e.target.value })} />
      </label>
    </div>
  );
}

/** Read-only profile on a human's card. */
export function HumanProfileView({ p }: { p: Person }) {
  const h = p.human;
  if (!h) return <p className="muted small">A human colleague. Add their responsibilities, skills and AI tool (✏️ Edit) so AI teammates know what to hand them and how.</p>;
  return (
    <>
      {h.responsibilities.length > 0 && (<><div className="plabel">Owns</div><ul className="plist">{h.responsibilities.map((x) => <li key={x}>{x}</li>)}</ul></>)}
      {h.skills.length > 0 && (<><div className="plabel">Skills</div><div className="chips">{h.skills.map((x) => <span key={x} className="chip">{x}</span>)}</div></>)}
      <div className="plabel">Works with</div>
      <div className="small">{toolOf(h).emoji} <b>{toolLabel(h)}</b>{h.hours && <span className="muted"> · {h.hours}</span>}</div>
      {h.prefers && <div className="muted small">Prefers: {h.prefers}</div>}
    </>
  );
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`📋 Copied ${what}.`);
  } catch {
    toast("Couldn't copy. Select the text and copy it by hand.");
  }
}

function HandoffCard({ h, p, open, onToggle }: { h: Handoff; p: Person; open: boolean; onToggle: () => void }) {
  const company = useStore((s) => s.company);
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const tool = toolOf(p.human);
  const prompt = renderPrompt(h, p, company?.name ?? "");
  const note = coverNote(h, p);
  const action = h.actionId ? company?.actions.find((a) => a.id === h.actionId) : undefined;
  const status = async (s: "done" | "open" | "delete") => {
    setBusy(true);
    try {
      await api.handoffStatus(h.id, s, s === "done" ? result : undefined);
      setState({ company: await api.company() });
      if (s === "done") toast(result.trim() ? `Done. ${h.from.split(" ")[0]} and the team will remember the result.` : "Marked done.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't update");
    }
    setBusy(false);
  };
  const mail = p.email ? `mailto:${p.email}?subject=${encodeURIComponent(h.packet.title)}&body=${encodeURIComponent(`${note}\n\n---\n\n${prompt}`)}` : undefined;
  return (
    <li className={`handoff ${h.status}`}>
      <button className="handoff-head" onClick={onToggle}>
        <span>{h.status === "done" ? "✅" : "📤"}</span>
        <b>{h.packet.title}</b>
        <span className="muted small">from {h.from.split(" ")[0]} · {new Date(h.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}{h.source === "auto" ? " · after a delivery" : ""}</span>
        <span className="muted">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="handoff-body">
          <div className="handoff-note">{note}</div>
          {action && <button className="linkish small" onClick={() => setState({ modal: "deliverable", viewing: action.id, person: null })}>📄 Based on: {action.title}</button>}
          <div className="handoff-tool">
            <span>{tool.emoji} {p.human?.aiTool === "none" ? "Brief" : `Prompt for ${toolLabel(p.human)}`}</span>
            <span style={{ flex: 1 }} />
            <button className="btn small primary" onClick={() => copy(prompt, p.human?.aiTool === "none" ? "the brief" : `the ${toolLabel(p.human)} prompt`)}>📋 Copy</button>
            {tool.openUrl && prompt.length < 6000 && <a className="btn small" href={tool.openUrl(prompt)} target="_blank" rel="noreferrer">Open in {tool.label} ↗</a>}
            {mail && <a className="btn small" href={mail}>✉ Email it</a>}
          </div>
          <pre className="handoff-prompt">{prompt}</pre>
          {h.status === "open" ? (
            <div className="handoff-done">
              <textarea rows={2} value={result} placeholder={`What came back? (optional) ${h.from.split(" ")[0]} and the team remember it for the follow-up.`} onChange={(e) => setResult(e.target.value)} />
              <button className="btn small primary" disabled={busy} onClick={() => status("done")}>✔ Mark done</button>
            </div>
          ) : (
            <div className="handoff-done">
              <span className="muted small">{h.result ? <>Result: {h.result}</> : "Done."}</span>
              <span style={{ flex: 1 }} />
              <button className="btn small ghost" disabled={busy} onClick={() => status("open")}>Reopen</button>
              <button className="btn small ghost" disabled={busy} onClick={() => status("delete")}>Delete</button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** A human's card → Handoffs: ask an AI teammate to hand something over, and everything handed over so far. */
export function HumanHandoffs({ dept, p }: { dept: Department; p: Person }) {
  const all = useStore((s) => s.company?.handoffs ?? []);
  const mine = all.filter((h) => h.deptId === dept.id && h.to === p.name).reverse();
  const ais = assignable(dept);
  const [from, setFrom] = useState(ais[0]?.name ?? dept.head.name);
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(mine.find((h) => h.status === "open")?.id ?? null);
  const first = p.name.split(" ")[0];
  const create = async () => {
    if (!task.trim() || busy) return;
    setBusy(true);
    try {
      const h = await api.newHandoff({ deptId: dept.id, to: p.name, from, task: task.trim() });
      setState({ company: await api.company() });
      setTask("");
      setOpenId(h.id);
      toast(`${from.split(" ")[0]} prepared it for ${first}, in ${toolLabel(p.human)} format.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't prepare the handoff");
    }
    setBusy(false);
  };
  return (
    <div className="handoffs">
      <div className="handoff-new">
        <div className="plabel">Hand something to {first}</div>
        <div className="row">
          <select value={from} onChange={(e) => setFrom(e.target.value)} title="Who prepares it">
            {ais.map((a) => <option key={a.name} value={a.name}>🤖 {a.name} ({a.role})</option>)}
            <option value={dept.head.name}>👔 {dept.head.name} (head)</option>
          </select>
        </div>
        <textarea rows={2} value={task} maxLength={2000} placeholder={`e.g. Call the 3 corporate clients whose contracts renew in January and confirm their volumes`}
          onChange={(e) => setTask(e.target.value)} onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && void create()} />
        <div className="row">
          <small className="muted">{from.split(" ")[0]} writes the background, steps and definition of done, formatted for {toolLabel(p.human)}.</small>
          <span style={{ flex: 1 }} />
          <button className="btn small primary" disabled={!task.trim() || busy} onClick={create}>{busy ? "Preparing…" : "📤 Prepare handoff"}</button>
        </div>
      </div>
      {mine.length ? (
        <ul className="handoff-list">
          {mine.map((h) => <HandoffCard key={h.id} h={h} p={p} open={openId === h.id} onToggle={() => setOpenId(openId === h.id ? null : h.id)} />)}
        </ul>
      ) : (
        <p className="muted small">Nothing handed over yet. When an AI teammate delivers work that touches {first}'s responsibilities, they hand over the next step here automatically.</p>
      )}
    </div>
  );
}

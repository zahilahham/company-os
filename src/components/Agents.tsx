// Specialized agents: right-click a department to add one (name, specialty, email, avatar, seniority), or edit an existing one.
import { useEffect, useRef, useState } from "react";
import type { Person, Seniority } from "../../shared/types";
import { modelInfo, SENIORITY } from "../../shared/harness";
import { headAsPerson, isVacant, MAX_SEATS } from "../../shared/people";
import { WorkplaceEditor } from "./Comms";
import { openWiring } from "./Wiring";
import { emptyHuman, HumanEditor } from "./Handoffs";
import type { HumanProfile } from "../../shared/types";
import type { Workplace } from "../../shared/types";
import { api } from "../game/api";
import { Bot } from "../game/Bot";
import { getState, setState, toast, useStore } from "../game/store";

const EMOJI = ["🧑‍💼", "👩‍💻", "🧑‍🔬", "👨‍🎨", "🧑‍⚖️", "📊", "🛎️", "🧾", "📣", "🔧", "🧠", "🦊"];

/** A person's face: their uploaded image, their emoji, or the default robot. */
export function Avatar({ p, color, size = 26 }: { p: Pick<Person, "avatar" | "kind">; color: string; size?: number }) {
  if (p.avatar?.startsWith("data:image/")) return <img className="avatar-img" src={p.avatar} alt="" width={size} height={size} style={{ borderColor: color }} />;
  if (p.avatar) return <span className="avatar-emoji" style={{ fontSize: size * 0.72, width: size, height: size, borderColor: color }}>{p.avatar}</span>;
  return <Bot color={p.kind === "human" ? "#c9b48a" : color} variant="staff" size={size} facing={1} />;
}

export function openAgentEditor(deptId: string, name?: string) {
  setState({ modal: "agent", agentEdit: { deptId, name }, ctxMenu: null, selected: null });
}

/** Square-crop and shrink an uploaded picture so it stays small in company.json. */
function toAvatar(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("Pick an image file (PNG, JPEG or WebP)."));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const S = 96;
      const cv = document.createElement("canvas");
      cv.width = cv.height = S;
      const side = Math.min(img.width, img.height);
      cv.getContext("2d")!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, S, S);
      URL.revokeObjectURL(url);
      const webp = cv.toDataURL("image/webp", 0.85);
      resolve(webp.startsWith("data:image/webp") ? webp : cv.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => reject(new Error("Couldn't read that image."));
    img.src = url;
  });
}

export function AgentModal() {
  const ref = useStore((s) => s.agentEdit);
  const dept = useStore((s) => s.company?.departments.find((d) => d.id === s.agentEdit?.deptId));
  const editingHead = !!dept && !!ref?.name && ref.name === dept.head.name;
  const existing = dept ? (editingHead ? headAsPerson(dept) : dept.team.find((t) => t.name === ref?.name)) : undefined;
  const [f, setF] = useState({
    name: existing?.name ?? "",
    role: existing?.role ?? "",
    email: existing?.email ?? "",
    avatar: existing?.avatar ?? "",
    focus: existing?.focus ?? "",
    kind: (existing?.kind ?? "ai") as "ai" | "human",
    seniority: (existing?.seniority ?? "") as Seniority | "",
    reportsTo: existing?.reportsTo ?? "",
    companion: existing?.companion ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [wp, setWp] = useState<Workplace | undefined>(existing?.workplace);
  const [step, setStep] = useState(0);
  const [human, setHuman] = useState<HumanProfile>(existing?.human ?? emptyHuman());
  const file = useRef<HTMLInputElement>(null);
  const close = () => setState({ modal: null, agentEdit: null });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  if (!dept) return null;

  const domain = f.email.split("@")[1];
  const suggestEmail = () => {
    if (f.email || !f.name.trim()) return;
    const other = dept.team.find((t) => t.email)?.email?.split("@")[1];
    const co = (getState().company?.name || "company").toLowerCase().replace(/[^a-z0-9]+/g, "") || "company";
    setF((x) => ({ ...x, email: `${x.name.trim().toLowerCase().split(/\s+/).join(".").replace(/[^a-z0-9.]/g, "")}@${other ?? `${co}.com`}` }));
  };
  const pick = async (fl: File | undefined) => {
    if (!fl) return;
    try {
      const avatar = await toAvatar(fl);
      setF((x) => ({ ...x, avatar }));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't use that image");
    }
  };
  const save = async () => {
    setSaving(true);
    try {
      if (editingHead) {
        await api.patchHead(dept.id, { kind: f.kind, title: f.role.trim(), email: f.email.trim(), avatar: f.avatar, ...(f.kind === "ai" ? { personality: f.focus.trim() } : { human }) });
        setState({ company: await api.company(), modal: null, agentEdit: null });
        toast(f.kind === "human" ? `${f.name.split(" ")[0]} now leads ${dept.name} as a human. The AI desk speaks for them and sends them sign-offs and escalations.` : `Saved ${f.name}.`);
        setSaving(false);
        return;
      }
      const body = { role: f.role.trim(), email: f.email.trim(), avatar: f.avatar, focus: f.focus.trim(), seniority: f.kind === "ai" ? f.seniority : "", reportsTo: f.reportsTo, companion: f.companion, ...(wp && f.kind === "ai" ? { workplace: wp } : {}), ...(f.kind === "human" ? { human } : {}) };
      if (existing) await api.patchPerson(dept.id, existing.name, f.kind !== existing.kind ? { ...body, kind: f.kind } : body);
      else await api.addPerson(dept.id, { name: f.name.trim(), kind: f.kind, ...body });
      setState({ company: await api.company(), modal: null, agentEdit: null });
      toast(existing ? `Saved ${f.name}.` : `${f.name.split(" ")[0]} joined ${dept.name}${f.kind === "ai" ? ". Orders in their specialty go to them." : `. AI teammates will hand them work as ${human.aiTool === "none" ? "plain briefs" : "prompts for their AI tool"}.`}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save");
    }
    setSaving(false);
  };
  const full = !existing && dept.team.length >= MAX_SEATS;
  const ok = f.name.trim() && f.role.trim() && !full && !saving;
  type Step = "who" | "specialty" | "persona" | "role" | "team" | "workplace" | "tool";
  const ids: Step[] = editingHead ? (f.kind === "ai" ? ["who", "persona"] : ["who", "role", "tool"]) : f.kind === "ai" ? ["who", "specialty", "team", "workplace"] : ["who", "role", "team", "tool"];
  const LABEL: Record<Step, string> = { who: "Who", specialty: "Specialty", persona: "Persona", role: "Role", team: "Team", workplace: "Workplace", tool: "AI tool" };
  const steps = ids.map((x) => LABEL[x]);
  const cur = ids[Math.min(step, ids.length - 1)];
  const mates = dept.team.filter((t) => t.name !== existing?.name && !isVacant(t));
  const comp = f.companion === dept.head.name ? headAsPerson(dept) : mates.find((t) => t.name === f.companion);
  const first = f.name.trim().split(" ")[0] || "them";
  const last = step === steps.length - 1;

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal agent-modal" style={{ ["--c" as string]: dept.color }}>
        <div className="office-head">
          <div className="pixel">{editingHead ? `HEAD OF ${dept.name.toUpperCase()}` : existing ? `EDIT ${existing.name.toUpperCase()}` : `ADD TO ${dept.name.toUpperCase()}`}</div>
          <button className="x" onClick={close}>✕</button>
        </div>
        {full && <div className="note warn">{dept.name} has {MAX_SEATS} seats, all taken. Remove someone first.</div>}

        <div className="stepper">
          {steps.map((label, i) => (
            <button key={label} className={`${i === step ? "on" : ""} ${i < step ? "done" : ""}`} onClick={() => setStep(i)} disabled={i > 0 && !f.name.trim()}>
              <span>{i < step ? "✓" : i + 1}</span> {label}
            </button>
          ))}
        </div>

        <div className="agent-fields step-body">
          {cur === "who" && (
            <>
              <div className="seg kind-seg">
                {(["ai", "human"] as const).map((k) => (
                  <button key={k} className={f.kind === k ? "on" : ""} onClick={() => setF({ ...f, kind: k })}>{k === "ai" ? "🤖 AI agent" : "👤 Human"}</button>
                ))}
              </div>
              <div className="avatar-row">
                <div className="avatar-preview"><Avatar p={{ avatar: f.avatar, kind: f.kind }} color={dept.color} size={44} /></div>
                <div className="avatar-tools">
                  <div className="emoji-row">
                    {EMOJI.map((em) => (
                      <button key={em} className={f.avatar === em ? "on" : ""} onClick={() => setF({ ...f, avatar: em })} title="Use this">{em}</button>
                    ))}
                  </div>
                  <div className="avatar-actions">
                    <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
                    <button className="linkish small" onClick={() => file.current?.click()}>⬆ Upload photo</button>
                    {f.avatar && <button className="linkish small" onClick={() => setF({ ...f, avatar: "" })}>Reset</button>}
                  </div>
                </div>
              </div>
              <div className="form-row">
                <label>Name
                  <input value={f.name} disabled={!!existing} placeholder="e.g. Maya Haddad" onChange={(e) => setF({ ...f, name: e.target.value })} onBlur={suggestEmail} autoFocus={!existing} />
                </label>
                <label>{f.kind === "ai" ? "Specialty / role" : "Job title"}
                  <input value={f.role} placeholder={f.kind === "ai" ? "e.g. Payroll Specialist" : "e.g. HR Manager"} maxLength={60} onChange={(e) => setF({ ...f, role: e.target.value })} />
                </label>
              </div>
              <label>Email
                <input type="email" value={f.email} placeholder="maya@yourcompany.com" onChange={(e) => setF({ ...f, email: e.target.value })} />
                <small className="muted">{f.kind === "ai" ? `Emails this agent drafts go out from this address${domain ? ` (@${domain})` : ""}. Sandbox: nothing is really sent.` : "Handoffs from AI teammates can be emailed here."}</small>
              </label>
            </>
          )}

          {cur === "persona" && (
            <label>How {first} leads
              <textarea rows={5} value={f.focus} maxLength={1500} placeholder="e.g. Calm and exacting. Pushes for numbers, protects the team's time, says no to vague asks." onChange={(e) => setF({ ...f, focus: e.target.value })} />
              <small className="muted">The head's personality: it shapes how they answer, assign and review. Their seniority (model) is set in the department panel.</small>
            </label>
          )}
          {cur === "team" && (
            <>
              <label>Reports to
                <select value={f.reportsTo || dept.head.name} onChange={(e) => setF({ ...f, reportsTo: e.target.value === dept.head.name ? "" : e.target.value })}>
                  <option value={dept.head.name}>{dept.head.kind === "human" ? "👤" : "🤖"} {dept.head.name} · head of {dept.name}</option>
                  {mates.map((t) => <option key={t.name} value={t.name}>{t.kind === "human" ? "👤" : "🤖"} {t.name} · {t.role}</option>)}
                  <option value="CEO">👑 The CEO (you)</option>
                </select>
                <small className="muted">Escalations go here. {(() => { const m = f.reportsTo ? mates.find((t) => t.name === f.reportsTo) : headAsPerson(dept); return m?.kind === "human" ? `${m.name.split(" ")[0]} is human, so escalations reach them as handoffs.` : ""; })()}</small>
              </label>
              <div className="plabel">Companion <span className="muted small">· works in a pair with {first}</span></div>
              <div className="pair-grid">
                <button className={!f.companion ? "on" : ""} onClick={() => setF({ ...f, companion: "" })}><span className="pair-none">—</span><b>None</b></button>
                {[headAsPerson(dept), ...mates].map((t) => (
                  <button key={t.name} className={f.companion === t.name ? "on" : ""} onClick={() => setF({ ...f, companion: t.name })} title={t.role}>
                    <Avatar p={t} color={dept.color} size={22} />
                    <b>{t.name.split(" ")[0]}</b>
                    <span className="muted small">{t.kind === "human" ? "👤" : "🤖"} {t.name === dept.head.name ? "head" : t.role}</span>
                  </button>
                ))}
              </div>
              <small className="muted pair-note">
                {!comp ? "Optional. Pair an AI with a human (or another AI) so work flows between them automatically."
                  : comp.kind === "human" ? (f.kind === "ai" ? `👤 ${comp.name.split(" ")[0]} gets ${first}'s next step after every delivery, written for their AI tool.` : `👤 Two humans: they show as a pair on the floor and in the org chart.`)
                  : f.kind === "ai" ? `🤖 ${comp.name.split(" ")[0]} peer-reviews ${first}'s work against the brief before it's signed off.` : `🤖 ${comp.name.split(" ")[0]} hands ${first} the parts of their work that need a person.`}
              </small>
            </>
          )}
          {cur === "specialty" && (
            <>
              <label>What {first} specializes in
                <textarea rows={4} value={f.focus} maxLength={1500} placeholder="e.g. Monthly payroll inputs for 3 hotels, end-of-service calculations under UAE labour law, WPS files." onChange={(e) => setF({ ...f, focus: e.target.value })} />
                <small className="muted">The head routes orders in this area to them, and it shapes how they work.</small>
              </label>
              <div className="plabel">Seniority (model)</div>
              <div className="seg wrap">
                <button className={f.seniority === "" ? "on" : ""} onClick={() => setF({ ...f, seniority: "" })}>Department default</button>
                {SENIORITY.map((s) => (
                  <button key={s.level} className={f.seniority === s.level ? "on" : ""} onClick={() => setF({ ...f, seniority: s.level })} title={s.blurb}>
                    {s.label} · {modelInfo(s.model)?.label.replace(/^Claude /, "")}
                  </button>
                ))}
              </div>
            </>
          )}
          {cur === "workplace" && (
            <>
              <small className="muted">Optional: hours, response time, tone, signature and playbook for talking to outside contacts.</small>
              <WorkplaceEditor value={wp} onChange={setWp} name={f.name} role={f.role} />
            </>
          )}
          {cur === "role" && <HumanEditor key="role" part="role" value={human} onChange={setHuman} name={f.name} />}
          {cur === "tool" && <HumanEditor key="tool" part="tool" value={human} onChange={setHuman} name={f.name} />}
        </div>

        <div className="modal-actions">
          {step > 0 ? <button className="btn ghost" onClick={() => setStep(step - 1)}>← Back</button> : <button className="btn ghost" onClick={close}>Cancel</button>}
          <span style={{ flex: 1 }} />
          {(existing || last) && <button className={`btn ${last ? "primary" : ""}`} disabled={!ok} onClick={save}>{saving ? "Saving…" : existing ? "Save" : f.kind === "ai" ? "Add agent" : "Add person"}</button>}
          {!last && <button className="btn primary" disabled={!f.name.trim() || !f.role.trim()} onClick={() => setStep(Math.min(step + 1, ids.length - 1))}>Next: {steps[step + 1]} →</button>}
        </div>
      </div>
    </div>
  );
}

/** Right-click menu on a department (and on a desk). */
export function DeptMenu() {
  const m = useStore((s) => s.ctxMenu);
  const dept = useStore((s) => s.company?.departments.find((d) => d.id === s.ctxMenu?.deptId));
  const busy = useStore((s) => s.busy);
  useEffect(() => {
    if (!m) return;
    const close = () => setState({ ctxMenu: null });
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", k);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", k);
      window.removeEventListener("resize", close);
    };
  }, [m]);
  if (!m || !dept) return null;
  const person = m.person ? (m.person === dept.head.name ? headAsPerson(dept) : dept.team.find((t) => t.name === m.person)) : undefined;
  const onHead = !!person && person.name === dept.head.name;
  const x = Math.min(m.x, window.innerWidth - 230);
  const y = Math.min(m.y, window.innerHeight - 260);
  const item = (label: string, run: () => void, disabled = false) => (
    <button disabled={disabled} onMouseDown={(e) => e.stopPropagation()} onClick={() => { setState({ ctxMenu: null }); run(); }}>{label}</button>
  );
  const full = dept.team.length >= MAX_SEATS;
  return (
    <div className="ctx-menu" style={{ left: x, top: y, ["--c" as string]: dept.color }} onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <div className="ctx-title">{dept.emoji} {dept.name}</div>
      {person && person.status !== "vacant" && (
        <>
          {item(`✏️ Edit ${person.name.split(" ")[0]} (${person.kind === "human" ? "skills, AI tool…" : "email, avatar…"})`, () => openAgentEditor(dept.id, person.name))}
          {item(`🪪 Open ${person.name.split(" ")[0]}'s card`, () => setState({ modal: "person", person: { deptId: dept.id, name: person.name }, personTab: "overview" }))}
          {person.kind !== "human" && !onHead && item(`📨 ${person.name.split(" ")[0]}'s conversations`, () => setState({ modal: "person", person: { deptId: dept.id, name: person.name }, personTab: "comms" }))}
          {person.kind === "human" && item(`📤 Hand work to ${person.name.split(" ")[0]}`, () => setState({ modal: "person", person: { deptId: dept.id, name: person.name }, personTab: "handoffs" }))}
          <hr />
        </>
      )}
      {!onHead && item(`👔 Head: ${dept.head.name.split(" ")[0]} (${dept.head.kind === "human" ? "human" : "AI"}) · edit`, () => openAgentEditor(dept.id, dept.head.name))}
      {item(full ? `＋ Add team member (${MAX_SEATS} seats full)` : "＋ Add team member (AI or human)", () => openAgentEditor(dept.id), full)}
      {item("⚡ Give order", () => {
        setState({ mode: "order", draft: `@${dept.name}: ` });
        document.querySelector<HTMLInputElement>(".command input")?.focus();
      }, busy)}
      {item("🔌 Wire the team (reports to, pairs)", () => openWiring(dept.id))}
      {item("⚙ Configure department", () => setState({ modal: "harness", harnessFor: dept.id }))}
      {item("📋 Open panel", () => setState({ selected: dept.id }))}
    </div>
  );
}

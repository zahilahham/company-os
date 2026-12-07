// Specialized agents: right-click a department to add one (name, specialty, email, avatar, seniority), or edit an existing one.
import { useEffect, useRef, useState } from "react";
import type { Person, Seniority } from "../../shared/types";
import { modelInfo, SENIORITY } from "../../shared/harness";
import { MAX_SEATS } from "../../shared/people";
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
  const existing = dept?.team.find((t) => t.name === ref?.name);
  const [f, setF] = useState({
    name: existing?.name ?? "",
    role: existing?.role ?? "",
    email: existing?.email ?? "",
    avatar: existing?.avatar ?? "",
    focus: existing?.focus ?? "",
    kind: (existing?.kind ?? "ai") as "ai" | "human",
    seniority: (existing?.seniority ?? "") as Seniority | "",
  });
  const [saving, setSaving] = useState(false);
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
      const body = { role: f.role.trim(), email: f.email.trim(), avatar: f.avatar, focus: f.focus.trim(), seniority: f.kind === "ai" ? f.seniority : "" };
      if (existing) await api.patchPerson(dept.id, existing.name, f.kind !== existing.kind ? { ...body, kind: f.kind } : body);
      else await api.addPerson(dept.id, { name: f.name.trim(), kind: f.kind, ...body });
      setState({ company: await api.company(), modal: null, agentEdit: null });
      toast(existing ? `Saved ${f.name}.` : `${f.name.split(" ")[0]} joined ${dept.name}${f.kind === "ai" ? ". Orders in their specialty go to them." : "."}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save");
    }
    setSaving(false);
  };
  const full = !existing && dept.team.length >= MAX_SEATS;
  const ok = f.name.trim() && f.role.trim() && !full && !saving;

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal agent-modal" style={{ ["--c" as string]: dept.color }}>
        <div className="office-head">
          <div className="pixel">{existing ? `EDIT ${existing.name.toUpperCase()}` : `ADD AN AGENT TO ${dept.name.toUpperCase()}`}</div>
          <button className="x" onClick={close}>✕</button>
        </div>
        {full && <div className="note warn">{dept.name} has {MAX_SEATS} seats, all taken. Remove someone first.</div>}

        <div className="agent-form">
          <div className="avatar-pick">
            <div className="avatar-preview"><Avatar p={{ avatar: f.avatar, kind: f.kind }} color={dept.color} size={72} /></div>
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
            <button className="btn small" onClick={() => file.current?.click()}>⬆ Upload photo</button>
            <div className="emoji-row">
              {EMOJI.map((em) => (
                <button key={em} className={f.avatar === em ? "on" : ""} onClick={() => setF({ ...f, avatar: em })} title="Use this">{em}</button>
              ))}
            </div>
            {f.avatar && <button className="linkish small" onClick={() => setF({ ...f, avatar: "" })}>Use the default robot</button>}
          </div>

          <div className="agent-fields">
            <label>Name
              <input value={f.name} disabled={!!existing} placeholder="e.g. Maya Haddad" onChange={(e) => setF({ ...f, name: e.target.value })} onBlur={suggestEmail} autoFocus={!existing} />
            </label>
            <label>Specialty / role
              <input value={f.role} placeholder="e.g. Payroll Specialist" maxLength={60} onChange={(e) => setF({ ...f, role: e.target.value })} />
            </label>
            <label>Email
              <input type="email" value={f.email} placeholder="maya@yourcompany.com" onChange={(e) => setF({ ...f, email: e.target.value })} />
              <small className="muted">{f.kind === "ai" ? `Emails this agent drafts go out from this address${domain ? ` (@${domain})` : ""}. Sandbox: nothing is really sent.` : "Shown on their card."}</small>
            </label>
            <div className="seg">
              {(["ai", "human"] as const).map((k) => (
                <button key={k} className={f.kind === k ? "on" : ""} onClick={() => setF({ ...f, kind: k })}>{k === "ai" ? "🤖 AI agent" : "👤 Human"}</button>
              ))}
            </div>
            {f.kind === "ai" && (
              <>
                <label>What they specialize in
                  <textarea rows={4} value={f.focus} maxLength={1500} placeholder="e.g. Monthly payroll inputs for 3 hotels, end-of-service calculations under UAE labour law, WPS files. Double-checks every number against the leave tracker." onChange={(e) => setF({ ...f, focus: e.target.value })} />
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
          </div>
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={close}>Cancel</button>
          <button className="btn primary" disabled={!ok} onClick={save}>{saving ? "Saving…" : existing ? "Save" : "Add agent"}</button>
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
  const person = m.person ? dept.team.find((t) => t.name === m.person) : undefined;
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
          {item(`✏️ Edit ${person.name.split(" ")[0]} (email, avatar…)`, () => openAgentEditor(dept.id, person.name))}
          {item(`🪪 Open ${person.name.split(" ")[0]}'s card`, () => setState({ modal: "person", person: { deptId: dept.id, name: person.name } }))}
          <hr />
        </>
      )}
      {item(full ? `＋ Add agent (${MAX_SEATS} seats full)` : "＋ Add agent", () => openAgentEditor(dept.id), full)}
      {item("⚡ Give order", () => {
        setState({ mode: "order", draft: `@${dept.name}: ` });
        document.querySelector<HTMLInputElement>(".command input")?.focus();
      }, busy)}
      {item("⚙ Configure department", () => setState({ modal: "harness", harnessFor: dept.id }))}
      {item("📋 Open panel", () => setState({ selected: dept.id }))}
    </div>
  );
}

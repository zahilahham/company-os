// People: seats (AI or human), vacancies, HR backfill interviews, AI employee cards with direct messages, and the org chart.
import { useEffect, useRef, useState } from "react";
import type { Backfill, Company, Department, Duty, Person, RoleProfile, Seniority } from "../../shared/types";
import { fmtUsd, harnessForSeniority, modelInfo, perOrderUsd, SENIORITY, seniorityOf } from "../../shared/harness";
import { CADENCES } from "../../shared/ops";
import { companionOf, headcount, isBackfill, isHuman, isVacant, managerOf, MUST_COVER, pairedWith, personIn, TOPICS } from "../../shared/people";
import { api } from "../game/api";
import { Bot } from "../game/Bot";
import { Avatar, openAgentEditor } from "./Agents";
import { AgentComms } from "./Comms";
import { HumanHandoffs, HumanProfileView } from "./Handoffs";
import { MAX_SEATS } from "../../shared/people";
import { runAction, scheduleNext } from "../game/director";
import { getState, setState, toast, useStore } from "../game/store";

async function reload() {
  try {
    setState({ company: await api.company() });
  } catch {
    /* ignore */
  }
}

const err = (e: unknown) => toast(e instanceof Error ? e.message : "Something went wrong");

/** Open (or continue) HR's backfill interview for a seat. */
export async function startBackfill(deptId: string, seat: string, role?: string) {
  const open = getState().company?.backfills?.find((b) => b.deptId === deptId && b.seat === seat && seat && (b.status === "interviewing" || b.status === "drafted"));
  if (open) return setState({ modal: "backfill", backfillId: open.id, selected: null });
  toast("People & HR is preparing the interview…");
  try {
    const b = await api.startBackfill(deptId, seat, role);
    await reload();
    setState({ modal: "backfill", backfillId: b.id, selected: null, toast: undefined });
  } catch (e) {
    err(e);
  }
}

export function openPerson(deptId: string, name: string) {
  setState({ modal: "person", person: { deptId, name }, selected: null, personTab: "overview" });
}

function Badge({ p }: { p: Person }) {
  if (isVacant(p)) return <span className="pbadge vacant">🪑 Vacant</span>;
  if (isHuman(p)) return <span className="pbadge human">👤 Human</span>;
  if (isBackfill(p)) return <span className="pbadge hire">🤖 AI hire</span>;
  return <span className="pbadge ai">🤖 AI</span>;
}

// ---------------- inspector: team list ----------------

export function TeamList({ dept }: { dept: Department }) {
  const backfills = useStore((s) => s.company?.backfills ?? []);
  return (
    <>
      <ul className="people-list">
        {dept.team.map((p) => {
          const open = backfills.find((b) => b.deptId === dept.id && b.seat === p.name && (b.status === "interviewing" || b.status === "drafted"));
          const mgr = managerOf(dept, p);
          return (
            <li key={p.name} className={isVacant(p) ? "vacant" : ""}>
              {!isVacant(p) && <span className="list-avatar"><Avatar p={p} color={dept.color} size={22} /></span>}
              <button className="linkish person-btn" disabled={isVacant(p)} onClick={() => openPerson(dept.id, p.name)} title={isVacant(p) ? "" : "Open card"}>
                <b>{isVacant(p) ? p.role : p.name}</b>
                <span className="muted small"> · {isVacant(p) ? `was ${p.name}` : p.role}{mgr !== dept.head.name ? ` · → ${mgr}` : ""}{p.companion && !isVacant(p) ? ` · 🔗 ${p.companion.split(" ")[0]}` : ""}</span>
              </button>
              <Badge p={p} />
              {isVacant(p) && (
                <button className="btn small primary" onClick={() => startBackfill(dept.id, p.name)}>{open ? "Continue backfill ▸" : "Backfill with AI ▸"}</button>
              )}
            </li>
          );
        })}
      </ul>
      {dept.team.length < MAX_SEATS && (
        <button className="btn small ghost" onClick={() => openAgentEditor(dept.id)} title="An AI agent or a human. Tip: right-click the department on the floor, or click the ＋ seat in the room">＋ Add team member</button>
      )}
    </>
  );
}

// ---------------- backfill: HR interview → role profile → onboard ----------------

export function BackfillModal() {
  const b = useStore((s) => s.company?.backfills?.find((x) => x.id === s.backfillId));
  const dept = useStore((s) => s.company?.departments.find((d) => d.id === b?.deptId));
  const hr = useStore((s) => s.company?.departments.find((d) => d.recruiter));
  const close = () => setState({ modal: null, backfillId: null });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  if (!b || !dept) return null;
  const step = b.status === "interviewing" ? 0 : b.status === "drafted" ? 1 : 2;
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal backfill-modal" style={{ ["--c" as string]: dept.color }}>
        <div className="office-head">
          <div className="modal-title pixel">🪑 BACKFILL · {b.role.toUpperCase()}</div>
          <button className="x" onClick={close}>✕</button>
        </div>
        <div className="bf-sub muted">
          {dept.emoji} {dept.name} · {b.seat ? <>replacing <b>{b.seat}</b></> : "new seat"} · interview by {b.interviewer} ({hr?.name ?? "People & HR"})
          {b.costUsd ? <> · HR cost so far {fmtUsd(b.costUsd)}</> : null}
        </div>
        <ol className="bf-steps">
          {["HR interview", "Role profile", "Onboarded"].map((t, i) => (
            <li key={t} className={i < step ? "done" : i === step ? "on" : ""}>{i < step ? "✓" : i + 1} {t}</li>
          ))}
        </ol>
        {b.status === "interviewing" && <Interview b={b} />}
        {b.status === "drafted" && b.profile && <ProfileReview b={b} dept={dept} profile={b.profile} />}
        {b.status === "onboarded" && (
          <div className="bf-body empty">
            <div className="big-emoji">🎉</div>
            <p><b>{b.hiredName}</b> took the seat. Their first-week plan is on the Actions board.</p>
            <button className="btn primary" onClick={() => b.hiredName && openPerson(dept.id, b.hiredName)}>Open {b.hiredName?.split(" ")[0]}'s card ▸</button>
          </div>
        )}
        {b.status === "cancelled" && <div className="bf-body empty"><p>This backfill was cancelled.</p></div>}
      </div>
    </div>
  );
}

function Interview({ b }: { b: Backfill }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [b.transcript.length, sending]);
  const covered = new Set(b.covered);
  const mustOk = MUST_COVER.every((t) => covered.has(t));
  const send = async (msg = text) => {
    if (!msg.trim() || sending) return;
    setSending(true);
    try {
      await api.answerBackfill(b.id, msg.trim());
      setText("");
      await reload();
    } catch (e) {
      err(e);
    }
    setSending(false);
  };
  const draft = async () => {
    setDrafting(true);
    try {
      await api.draftBackfill(b.id);
      await reload();
    } catch (e) {
      err(e);
    }
    setDrafting(false);
  };
  const cancel = async () => {
    await api.cancelBackfill(b.id).catch(err);
    await reload();
    setState({ modal: null, backfillId: null });
  };
  return (
    <div className="bf-body bf-grid">
      <div className="bf-chat-col">
        <div className="bf-chat" ref={log}>
          {b.transcript.map((l, i) => (
            <div key={i} className={`bf-line ${l.from}`}>
              <div className="bf-who">{l.from === "hr" ? b.interviewer : "You"}</div>
              <div className="bf-text">{l.text}</div>
            </div>
          ))}
          {sending && <div className="bf-line hr"><div className="bf-who">{b.interviewer}</div><div className="bf-text typing">…</div></div>}
        </div>
        <div className="bf-quick">
          <button className="chip linkish" disabled={sending} onClick={() => send("Skip")}>Skip this one</button>
          {mustOk && <button className="chip linkish" disabled={sending} onClick={() => send("That's all, please draft the profile")}>That's all</button>}
        </div>
        <div className="bf-input">
          <textarea
            rows={3}
            value={text}
            placeholder="Answer in your own words, or paste a job description / handover notes. Enter to send, Shift+Enter for a new line."
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            disabled={sending || drafting}
            autoFocus
          />
          <button className="btn primary" disabled={!text.trim() || sending || drafting} onClick={() => send()}>Send</button>
        </div>
      </div>
      <aside className="bf-cover">
        <div className="bf-cover-head"><b>What HR needs to know</b><span className="muted small">{covered.size}/{TOPICS.length}</span></div>
        <div className="meter"><span style={{ width: `${(covered.size / TOPICS.length) * 100}%` }} /></div>
        <ul>
          {TOPICS.map((t) => (
            <li key={t.id} className={covered.has(t.id) ? "ok" : ""}>
              <span>{covered.has(t.id) ? "✓" : "○"}</span> {t.label}{MUST_COVER.includes(t.id) && <em className="muted small"> · must</em>}
            </li>
          ))}
        </ul>
        <button className="btn primary wide" disabled={!mustOk || drafting || sending} onClick={draft}>
          {drafting ? "Writing the profile…" : "Draft role profile ▸"}
        </button>
        {!mustOk && <p className="muted small">Needs the role, reporting line, recurring duties and decision limits first.</p>}
        <button className="btn small ghost" onClick={cancel}>Cancel backfill</button>
      </aside>
    </div>
  );
}

const LISTS: { key: keyof RoleProfile; label: string }[] = [
  { key: "responsibilities", label: "Responsibilities" },
  { key: "deliverables", label: "Outputs & who gets them" },
  { key: "decides", label: "Decides alone" },
  { key: "escalates", label: `Always escalates` },
  { key: "kpis", label: "What good looks like" },
  { key: "tools", label: "Tools & systems" },
  { key: "stakeholders", label: "Works with" },
  { key: "handover", label: "Handover notes" },
];

function ProfileReview({ b, dept, profile }: { b: Backfill; dept: Department; profile: RoleProfile }) {
  const company = useStore((s) => s.company);
  const busy = useStore((s) => s.busy);
  const [p, setP] = useState<RoleProfile>(profile);
  const [name, setName] = useState(b.suggestedName ?? "");
  const [level, setLevel] = useState<Seniority>("mid");
  const [pick, setPick] = useState<boolean[]>(profile.duties.map(() => true));
  const [saving, setSaving] = useState(false);
  const managers = [...new Set(["CEO", dept.head.name, ...dept.team.filter((t) => !isVacant(t) && t.name !== b.seat).map((t) => t.name), ...(company?.departments.filter((d) => d.id !== dept.id).map((d) => d.head.name) ?? []), p.reportsTo])];
  const setList = (k: keyof RoleProfile, v: string) => setP({ ...p, [k]: v.split("\n").map((x) => x.replace(/^[-•]\s*/, "")) });
  const setDuty = (i: number, patch: Partial<Duty>) => setP({ ...p, duties: p.duties.map((d, j) => (j === i ? { ...d, ...patch } : d)) });
  const clean = (x: RoleProfile): RoleProfile => {
    const out = { ...x } as RoleProfile;
    for (const { key } of LISTS) (out[key] as unknown) = (x[key] as string[]).map((s) => s.trim()).filter(Boolean);
    return out;
  };
  const onboard = async () => {
    if (!name.trim()) return toast("Name the new hire.");
    setSaving(true);
    try {
      const out = await api.onboard(b.id, { name: name.trim(), seniority: level, duties: pick.map((on, i) => (on ? i : -1)).filter((i) => i >= 0), profile: clean(p) });
      await reload();
      setState({ modal: null, backfillId: null });
      toast(`🎉 ${name.trim()} joined ${dept.name}. Their first-week plan is next.`);
      if (!getState().busy) void runAction(out.actionId);
      else scheduleNext();
    } catch (e) {
      err(e);
    }
    setSaving(false);
  };
  const s = seniorityOf(level);
  return (
    <div className="bf-body">
      <p className="muted small">{b.interviewer} wrote this from your interview. Edit anything; the new hire works from exactly this.</p>
      <div className="grid2">
        <div>
          <label>New hire's name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label>Reports to</label>
          <select value={p.reportsTo} onChange={(e) => setP({ ...p, reportsTo: e.target.value })}>
            {managers.map((m) => <option key={m} value={m}>{m}{m === dept.head.name ? " (head)" : ""}</option>)}
          </select>
        </div>
        <div>
          <label>Title</label>
          <input value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} />
        </div>
        <div>
          <label>Seniority = model</label>
          <div className="seg wide">
            {SENIORITY.map((x) => (
              <button key={x.level} className={level === x.level ? "on" : ""} onClick={() => setLevel(x.level)} title={x.blurb}>{x.label.replace("-level", "")}</button>
            ))}
          </div>
          <div className="muted small">{modelInfo(s.model)?.label ?? s.model} · ~{fmtUsd(perOrderUsd(harnessForSeniority(level)))} per task</div>
        </div>
      </div>
      <label>Purpose of the role</label>
      <textarea rows={2} value={p.summary} onChange={(e) => setP({ ...p, summary: e.target.value })} />

      <label>Recurring duties → standing orders owned by {name.split(" ")[0] || "the hire"}</label>
      {p.duties.length ? (
        <div className="tbl-scroll">
        <table className="tbl duties">
          <thead><tr><th></th><th>Duty</th><th>When</th><th>Time</th><th>Output</th></tr></thead>
          <tbody>
            {p.duties.map((d, i) => (
              <tr key={i} className={pick[i] ? "" : "off"}>
                <td><input type="checkbox" checked={pick[i]} onChange={(e) => setPick(pick.map((v, j) => (j === i ? e.target.checked : v)))} /></td>
                <td><input value={d.title} onChange={(e) => setDuty(i, { title: e.target.value })} title={d.brief} /></td>
                <td>
                  <select value={d.cadence} onChange={(e) => setDuty(i, { cadence: e.target.value as Duty["cadence"] })}>
                    {CADENCES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </td>
                <td><input type="time" value={d.time} onChange={(e) => setDuty(i, { time: e.target.value })} /></td>
                <td className="small">{d.deliverableType}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <div className="muted small">No recurring duties came up in the interview.</div>
      )}

      <div className="grid2 lists">
        {LISTS.map(({ key, label }) => (
          <div key={key}>
            <label>{label}</label>
            <textarea rows={3} value={(p[key] as string[]).join("\n")} onChange={(e) => setList(key, e.target.value)} placeholder="One per line" />
          </div>
        ))}
      </div>

      <div className="modal-actions">
        <button className="btn ghost" onClick={async () => { await api.cancelBackfill(b.id).catch(err); await reload(); setState({ modal: null, backfillId: null }); }}>Cancel backfill</button>
        <span style={{ flex: 1 }} />
        <button className="btn ghost" disabled={saving} onClick={async () => { try { await api.saveBackfill(b.id, clean(p), name); await reload(); toast("Saved."); } catch (e) { err(e); } }}>Save draft</button>
        <button className="btn primary" disabled={saving || !name.trim()} onClick={onboard}>{busy ? "Onboard (plan queued)" : `Onboard ${name.split(" ")[0] || "hire"} ▸`}</button>
      </div>
    </div>
  );
}

// ---------------- person card + direct messages ----------------

export function PersonModal() {
  const ref = useStore((s) => s.person);
  const company = useStore((s) => s.company);
  const busy = useStore((s) => s.busy);
  const [msg, setMsg] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [tab, setTab] = useState<"overview" | "comms" | "handoffs">(() => getState().personTab ?? "overview");
  const log = useRef<HTMLDivElement>(null);
  const dept = company?.departments.find((d) => d.id === ref?.deptId);
  const p = dept ? personIn(dept, ref?.name) : undefined;
  const headCard = !!dept && !!p && p.name === dept.head.name;
  const close = () => setState({ modal: null, person: null });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [p?.chat?.length, sending]);
  if (!company || !dept || !p) return null;

  const mine = company.actions.filter((a) => a.deptId === dept.id && a.assignee === p.name && (a.status === "done" || a.status === "review"));
  const firstPass = mine.filter((a) => a.qa?.pass && !a.qa.reworks).length;
  const reviewed = mine.filter((a) => a.qa).length;
  const cost = mine.reduce((n, a) => n + (a.costUsd ?? 0), 0);
  const owned = company.schedules.filter((s) => s.deptId === dept.id && s.assignee === p.name);
  const queued = company.actions.filter((a) => a.deptId === dept.id && a.assignTo === p.name && a.status === "queued");
  const canChat = !isVacant(p) && !isHuman(p) && !headCard;
  const buddy = headCard ? undefined : companionOf(dept, p);
  const pairs = pairedWith(dept, p.name).filter((t) => t.name !== buddy?.name);
  const openHandoffs = (company.handoffs ?? []).filter((h) => h.deptId === dept.id && h.to === p.name && h.status === "open").length;
  const doneHandoffs = (company.handoffs ?? []).filter((h) => h.deptId === dept.id && h.to === p.name && h.status === "done" && h.doneAt);
  const avgH = doneHandoffs.length ? doneHandoffs.reduce((n, h) => n + (Date.parse(h.doneAt!) - Date.parse(h.createdAt)), 0) / doneHandoffs.length / 3_600_000 : 0;
  const turnaround = !doneHandoffs.length ? "—" : avgH < 1 ? `${Math.max(1, Math.round(avgH * 60))} min` : avgH < 48 ? `${Math.round(avgH)} h` : `${Math.round(avgH / 24)} d`;
  const mgr = managerOf(dept, p);
  const pr = p.profile;

  const send = async () => {
    if (!msg.trim() || sending) return;
    setSending(true);
    try {
      const out = await api.chat(dept.id, p.name, msg.trim());
      setMsg("");
      await reload();
      if (out.action) toast(`📋 Filed "${out.action.title}" for ${p.name.split(" ")[0]}.`);
    } catch (e) {
      err(e);
    }
    setSending(false);
  };
  const leave = async () => {
    try {
      await api.patchPerson(dept.id, p.name, { status: "vacant" });
      await reload();
      close();
      toast(`${p.name} left ${dept.name}. Backfill the seat from the department panel or the People tab.`);
      setState({ selected: dept.id });
    } catch (e) {
      err(e);
    }
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal person-modal" style={{ ["--c" as string]: dept.color }}>
        <div className="office-head">
          <div className="person-head">
            <Avatar p={p} color={dept.color} size={48} />
            <div>
              <div className="pixel">{p.name.toUpperCase()}</div>
              <div className="muted">{p.role} · {dept.emoji} {dept.name} · {headCard ? <>head, reports to <b>you</b></> : <>reports to <b>{mgr}</b></>}</div>
              {(buddy || pairs.length > 0) && (
                <div className="wiring">🔗 {buddy && <>Companion: <b>{buddy.kind === "human" ? "👤" : "🤖"} {buddy.name}</b></>}{buddy && pairs.length > 0 && " · "}{pairs.length > 0 && <>Paired with {pairs.map((t) => `${t.kind === "human" ? "👤" : "🤖"} ${t.name.split(" ")[0]}`).join(", ")}</>}</div>
              )}
              {!headCard && !isVacant(p) && company.departments.length > 1 && (
                <div className="supports">
                  <span className="muted small">Also works for:</span>
                  {company.departments.filter((x) => x.id !== dept.id).map((x) => {
                    const on = (p.supports ?? []).includes(x.id);
                    const toggle = async () => {
                      try {
                        await api.patchPerson(dept.id, p.name, { supports: on ? (p.supports ?? []).filter((id) => id !== x.id) : [...(p.supports ?? []), x.id] });
                        await reload();
                      } catch (e) {
                        err(e);
                      }
                    };
                    return (
                      <button key={x.id} className={`chip ${on ? "on" : ""}`} style={{ ["--c" as string]: x.color }} title={on ? `Stop supporting ${x.name}` : `Also support ${x.head.name} in ${x.name}`} onClick={toggle}>
                        {on ? "✓" : "+"} {x.emoji} {x.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {p.email && <div className="small"><a href={`mailto:${p.email}`}>✉ {p.email}</a></div>}
              <div className="person-tags">
                <Badge p={p} />
                {p.seniority && <span className="pbadge">{seniorityOf(p.seniority).label} · {modelInfo(seniorityOf(p.seniority).model)?.label}</span>}
                {p.replaced && <span className="pbadge">replaced {p.replaced}</span>}
                {p.hiredAt && <span className="pbadge">joined {new Date(p.hiredAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>}
              </div>
            </div>
          </div>
          <div className="person-head-actions">
            {!isVacant(p) && <button className="btn small" onClick={() => openAgentEditor(dept.id, p.name)}>✏️ Edit</button>}
            <button className="x" onClick={close}>✕</button>
          </div>
        </div>
        {p.focus && <div className="focus-note"><b>Specialty:</b> {p.focus}</div>}
        {canChat && (
          <div className="tabs person-tabs">
            <button className={tab === "overview" ? "on" : ""} onClick={() => setTab("overview")}>Overview</button>
            <button className={tab === "comms" ? "on" : ""} onClick={() => setTab("comms")}>
              📨 Conversations{(company.threads ?? []).some((t) => t.agent === p.name && t.messages.some((m) => m.status === "draft")) ? " •" : ""}
            </button>
          </div>
        )}
        {canChat && tab === "comms" && <AgentComms dept={dept} p={p} />}
        {isHuman(p) && !isVacant(p) && (
          <div className="tabs person-tabs">
            <button className={tab !== "handoffs" ? "on" : ""} onClick={() => setTab("overview")}>Overview</button>
            <button className={tab === "handoffs" ? "on" : ""} onClick={() => setTab("handoffs")}>
              📤 Handoffs{openHandoffs ? ` (${openHandoffs} open)` : ""}
            </button>
          </div>
        )}
        {isHuman(p) && !isVacant(p) && tab === "handoffs" && <HumanHandoffs dept={dept} p={p} />}

        <div className="person-grid" style={(canChat && tab === "comms") || (isHuman(p) && tab === "handoffs") ? { display: "none" } : undefined}>
          <div className="person-info">
            {isHuman(p) ? (
              <div className="kpis three">
                <div className="kpi"><small>Handoffs open</small><b>{openHandoffs}</b></div>
                <div className="kpi"><small>Done</small><b>{doneHandoffs.length}</b></div>
                <div className="kpi"><small>Avg turnaround</small><b>{turnaround}</b></div>
              </div>
            ) : (
            <div className="kpis three">
              <div className="kpi"><small>Delivered</small><b>{mine.length}</b></div>
              <div className="kpi"><small>Right first time</small><b>{reviewed ? `${Math.round((firstPass / reviewed) * 100)}%` : "—"}</b></div>
              <div className="kpi"><small>AI cost</small><b>{fmtUsd(cost)}</b></div>
            </div>
            )}

            {p.onboarding && (
              <>
                <h4>Onboarding</h4>
                <ul className="checklist">
                  {p.onboarding.map((o, i) => (
                    <li key={o.item} className={o.done ? "ok" : ""}>
                      <label className="check"><input type="checkbox" checked={o.done} onChange={async () => { await api.patchPerson(dept.id, p.name, { onboardingIndex: i }).catch(err); await reload(); }} /> {o.item}</label>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {pr ? (
              <>
                <h4>Role profile</h4>
                <p className="small">{pr.summary}</p>
                <ProfileList label="Owns" xs={pr.responsibilities} />
                {owned.length > 0 && (
                  <>
                    <div className="plabel">Standing orders</div>
                    <ul className="plist">{owned.map((s) => <li key={s.id}>🗓️ {s.title.replace(/ \([^)]+\)$/, "")} <span className="muted small">· {s.cadence} {s.time}{s.enabled ? "" : " (paused)"}</span></li>)}</ul>
                  </>
                )}
                <ProfileList label="Decides alone" xs={pr.decides} />
                <ProfileList label={`Escalates to ${mgr}`} xs={pr.escalates} />
                <ProfileList label="What good looks like" xs={pr.kpis} />
                <ProfileList label="Tools" xs={pr.tools} />
                <ProfileList label="Handover" xs={pr.handover} />
              </>
            ) : isHuman(p) ? (
              <HumanProfileView p={p} />
            ) : (
              <p className="muted small">{isHuman(p) ? "A human colleague. AI work is never assigned to them; they show in the org chart and can be backfilled if they leave." : "Generated with the department. Mark them as left and backfill the seat to give it a role profile learned from you."}</p>
            )}

            {mine.length > 0 && (
              <>
                <h4>Recent work</h4>
                <ul className="plist">
                  {mine.slice(-4).reverse().map((a) => (
                    <li key={a.id}><button className="linkish" onClick={() => setState({ modal: "deliverable", viewing: a.id, person: null })}>📄 {a.title}</button>{a.qa && <span className={`muted small ${a.qa.pass ? "" : "warn"}`}> · {a.qa.pass ? "✔" : "⚠"} QA</span>}</li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <div className="person-chat">
            <h4>{isHuman(p) ? "Working with AI teammates" : "Direct messages"}</h4>
            {canChat ? (
              <>
                <div className="bf-chat dm" ref={log}>
                  {!p.chat?.length && <div className="muted small">Ask {p.name.split(" ")[0]} anything about their work, or ask them to do something. Requests become orders for them; anything beyond their authority goes to {mgr}.</div>}
                  {p.chat?.map((l, i) => {
                    const a = l.actionId ? company.actions.find((x) => x.id === l.actionId) : undefined;
                    return (
                      <div key={i} className={`bf-line ${l.from === "ceo" ? "ceo" : "hr"}`}>
                        <div className="bf-who">{l.from === "ceo" ? "You" : p.name.split(" ")[0]}</div>
                        <div className="bf-text">
                          {l.text}
                          {l.escalated && <div className="dm-note">🙋 Escalated to {mgr}</div>}
                          {a && (
                            <div className="dm-note">
                              📋 {a.title} · {a.status}
                              {a.status === "queued" && <button className="btn small" disabled={busy} onClick={() => { close(); void runAction(a.id); }}>Run now</button>}
                              {(a.status === "done" || a.status === "review") && <button className="btn small" onClick={() => setState({ modal: "deliverable", viewing: a.id, person: null })}>Open</button>}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {sending && <div className="bf-line hr"><div className="bf-who">{p.name.split(" ")[0]}</div><div className="bf-text typing">…</div></div>}
                </div>
                <div className="bf-input">
                  <textarea rows={2} value={msg} placeholder={`Message ${p.name.split(" ")[0]}…`} onChange={(e) => setMsg(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} disabled={sending} />
                  <button className="btn primary" disabled={!msg.trim() || sending} onClick={send}>Send</button>
                </div>
                {queued.length > 0 && <div className="muted small">{queued.length} task{queued.length > 1 ? "s" : ""} queued for {p.name.split(" ")[0]}.</div>}
              </>
            ) : (
              isHuman(p) ? (
                <div className="muted small">
                  <p>{p.name.split(" ")[0]} is human: AI teammates don't message them here, they <b>hand work over</b> in the format {p.name.split(" ")[0]}'s AI tool understands.</p>
                  <button className="btn small primary" onClick={() => setTab("handoffs")}>📤 Hand work to {p.name.split(" ")[0]}</button>
                </div>
              ) : (
                <p className="muted small">Seat is empty.</p>
              )
            )}
          </div>
        </div>

        <div className="modal-actions person-actions" style={headCard ? { display: "none" } : undefined}>
          {!pr && !isVacant(p) && (
            <button className="btn small ghost" onClick={async () => { await api.patchPerson(dept.id, p.name, { kind: isHuman(p) ? "ai" : "human" }).catch(err); await reload(); }}>
              {isHuman(p) ? "Mark as AI" : "Mark as human"}
            </button>
          )}
          <span style={{ flex: 1 }} />
          {confirmLeave ? (
            <>
              <span className="muted small">{p.name.split(" ")[0]} leaves; the seat stays open for a backfill.</span>
              <button className="btn danger" onClick={leave}>Yes, they left</button>
              <button className="btn ghost" onClick={() => setConfirmLeave(false)}>Cancel</button>
            </>
          ) : (
            <button className="btn ghost" onClick={() => setConfirmLeave(true)}>🚪 Mark as left…</button>
          )}
        </div>
      </div>
    </div>
  );
}

function ProfileList({ label, xs }: { label: string; xs: string[] }) {
  if (!xs.length) return null;
  return (
    <>
      <div className="plabel">{label}</div>
      <ul className="plist">{xs.map((x) => <li key={x}>{x}</li>)}</ul>
    </>
  );
}

// ---------------- CEO office: People tab (org chart) ----------------

export function PeopleTab({ c }: { c: Company }) {
  const h = headcount(c);
  const open = (c.backfills ?? []).filter((b) => b.status === "interviewing" || b.status === "drafted");
  const escalations = [...c.inbox].reverse().filter((i) => i.kind === "escalation").slice(0, 4);
  return (
    <div>
      <div className="kpis five">
        <div className="kpi"><small>Department heads</small><b>{h.heads}</b></div>
        <div className="kpi"><small>AI team members</small><b>{h.ai}</b></div>
        <div className="kpi"><small>Humans</small><b>{h.humans}</b></div>
        <div className="kpi"><small>Backfilled by AI</small><b>{h.backfilled}</b></div>
        <div className={`kpi ${h.vacant ? "warn" : ""}`}><small>Open seats</small><b>{h.vacant}</b></div>
      </div>

      {open.length > 0 && (
        <>
          <h4>Backfills in progress</h4>
          <ul className="plist">
            {open.map((b) => {
              const d = c.departments.find((x) => x.id === b.deptId);
              return (
                <li key={b.id}>
                  {d?.emoji} <b>{b.role}</b> in {d?.name} {b.seat && <span className="muted">(was {b.seat})</span>} · {b.status === "drafted" ? "profile ready to review" : `interview ${b.covered.length}/${TOPICS.length}`}{" "}
                  <button className="btn small" onClick={() => setState({ modal: "backfill", backfillId: b.id })}>Continue ▸</button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {escalations.length > 0 && (
        <>
          <h4>Recent escalations</h4>
          <ul className="plist">{escalations.map((e) => <li key={e.id}>{e.title} <span className="muted small">· {e.body}</span></li>)}</ul>
        </>
      )}

      <h4>Org chart</h4>
      <div className="org">
        <div className="org-ceo">👑 You · CEO</div>
        <div className="org-depts">
          {c.departments.map((d) => (
            <div key={d.id} className="org-dept" style={{ ["--c" as string]: d.color }}>
              <div className="org-head" onClick={() => setState({ modal: null, selected: d.id })} title="Open department">
                <span>{d.emoji}</span>
                <div>
                  <b>{d.head.name}</b>
                  <div className="muted small">{d.head.title} · {d.name}</div>
                </div>
              </div>
              <OrgReports d={d} under={d.head.name} depth={0} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** People in a department who report to `under` (the head by default), nested by reporting line. */
function OrgReports({ d, under, depth }: { d: Department; under: string; depth: number }) {
  const names = new Set(d.team.map((t) => t.name));
  const reports = d.team.filter((p) => {
    const m = managerOf(d, p);
    if (m === under) return true;
    // People reporting outside the department (or to the CEO) still show under their department head.
    return under === d.head.name && m !== d.head.name && !names.has(m);
  });
  if (!reports.length || depth > 3) return null;
  return (
    <ul className="org-team">
      {reports.map((p) => {
        const m = managerOf(d, p);
        return (
          <li key={p.name}>
            <div className={`org-card ${isVacant(p) ? "vacant" : isHuman(p) ? "human" : isBackfill(p) ? "hire" : ""}`} onClick={() => (isVacant(p) ? startBackfill(d.id, p.name) : openPerson(d.id, p.name))}>
              <b>{isVacant(p) ? `🪑 ${p.role}` : p.name}</b>
              <span className="muted small">{isVacant(p) ? `vacant · was ${p.name} · click to backfill` : `${p.role}${m !== d.head.name && !names.has(m) ? ` · → ${m}` : ""}`}</span>
              {!isVacant(p) && <Badge p={p} />}
            </div>
            {!isVacant(p) && <OrgReports d={d} under={p.name} depth={depth + 1} />}
          </li>
        );
      })}
    </ul>
  );
}

// The CEO office: inbox, standing orders, finance, policies and the audit log.
import { useEffect, useMemo, useState } from "react";
import type { AuditEntry, Cadence, Company, Department, InboxItem, Policy, Schedule } from "../../shared/types";
import { fmtUsd, harnessOf, modelInfo, perOrderUsd, seniorityOf } from "../../shared/harness";
import {
  CADENCES, DAYS, SCHEDULE_TEMPLATES, companyMonthSpend, dailySeries, deptMonthSpend, describeCadence, monthByDept, monthForecast, monthKey, policyOf, scheduleMonthlyUsd,
} from "../../shared/ops";
import { api } from "../game/api";
import { runAction, scheduleNext } from "../game/director";
import { getState, setState, toast, upsertAction, useStore, type OfficeTab } from "../game/store";
import { PeopleTab } from "./People";

const TABS: { id: OfficeTab; label: string }[] = [
  { id: "inbox", label: "📥 Inbox" },
  { id: "people", label: "👥 People" },
  { id: "schedules", label: "🗓️ Standing orders" },
  { id: "finance", label: "💰 Finance" },
  { id: "policy", label: "📜 Policies" },
  { id: "audit", label: "🧾 Audit log" },
];

export function openOffice(tab: OfficeTab, extra: { scheduleFor?: string | null } = {}) {
  setState({ modal: "office", officeTab: tab, selected: null, scheduleFor: extra.scheduleFor ?? null });
}

async function reload() {
  try {
    setState({ company: await api.company() });
  } catch {
    /* ignore */
  }
}

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function until(iso: string) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  if (s <= 60) return "any moment";
  if (s < 3600) return `in ${Math.round(s / 60)} min`;
  if (s < 86400) return `in ${Math.round(s / 3600)} h`;
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function Office() {
  const tab = useStore((s) => s.officeTab);
  const company = useStore((s) => s.company);
  const unread = company?.inbox.filter((i) => !i.read).length ?? 0;
  const close = () => setState({ modal: null, scheduleFor: null });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  if (!company) return null;
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal office">
        <div className="office-head">
          <div className="modal-title pixel">👑 CEO OFFICE</div>
          <button className="x" onClick={close}>✕</button>
        </div>
        <div className="office-tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => setState({ officeTab: t.id })}>
              {t.label}
              {t.id === "inbox" && unread > 0 && <em className="badge">{unread}</em>}
            </button>
          ))}
        </div>
        <div className="office-body">
          {tab === "inbox" && <InboxTab c={company} />}
          {tab === "people" && <PeopleTab c={company} />}
          {tab === "schedules" && <SchedulesTab c={company} />}
          {tab === "finance" && <FinanceTab c={company} />}
          {tab === "policy" && <PolicyTab c={company} />}
          {tab === "audit" && <AuditTab c={company} />}
        </div>
      </div>
    </div>
  );
}

// ---------------- inbox ----------------

const KIND_LABEL: Record<InboxItem["kind"], string> = { report: "Report", approval: "Approval", alert: "Budget", failure: "Problem", hire: "Hiring", escalation: "Escalation" };

function InboxTab({ c }: { c: Company }) {
  const [filter, setFilter] = useState<"unread" | "all">("unread");
  const items = [...c.inbox].reverse().filter((i) => filter === "all" || !i.read);
  const pendingApprovals = c.actions.filter((a) => a.status === "review").length;
  const proposed = c.actions.filter((a) => a.status === "proposed").length;
  const openHires = c.hires.filter((h) => h.status === "open").length;

  const open = async (i: InboxItem) => {
    if (!i.read) {
      await api.readInbox([i.id]).catch(() => {});
      void reload();
    }
    const a = i.actionId ? c.actions.find((x) => x.id === i.actionId) : undefined;
    // Conversation drafts and escalations open the agent's card on their conversations.
    if ((i.kind === "approval" || i.kind === "escalation") && !i.actionId && /^(✉️|🙋) .+ (drafted a reply|escalated a conversation)/.test(i.title)) {
      const d = c.departments.find((x) => x.id === i.deptId);
      const p = d?.team.find((t) => i.title.includes(` ${t.name} `));
      if (d && p) return setState({ modal: "person", person: { deptId: d.id, name: p.name }, personTab: "comms" });
    }
    if (/^📤 .+ handed work to /.test(i.title)) {
      const d = c.departments.find((x) => x.id === i.deptId);
      const p = d ? [...d.team, { name: d.head.name }].find((t) => i.title.endsWith(` ${t.name}`)) : undefined;
      if (d && p) return setState({ modal: "person", person: { deptId: d.id, name: p.name }, personTab: "handoffs" });
    }
    if (i.kind === "approval") return setState({ modal: null, tab: "actions" });
    if (a?.deliverable) return setState({ modal: "deliverable", viewing: a.id });
    if (i.kind === "alert" && /^🪑/.test(i.title)) return setState({ officeTab: "people" });
    if (i.kind === "escalation") return setState({ officeTab: "people" });
    if (i.kind === "alert") return setState({ officeTab: "finance" });
    if (i.actionId && !a) toast("That item was cleared from the board.");
  };

  return (
    <div>
      {(pendingApprovals > 0 || proposed > 0 || openHires > 0) && (
        <div className="waiting">
          <b>Waiting on you:</b>
          {pendingApprovals > 0 && <button className="chip linkish" onClick={() => setState({ modal: null, tab: "actions" })}>✋ {pendingApprovals} approval{pendingApprovals > 1 ? "s" : ""}</button>}
          {proposed > 0 && <button className="chip linkish" onClick={() => setState({ modal: null, tab: "actions" })}>💡 {proposed} proposed action{proposed > 1 ? "s" : ""}</button>}
          {openHires > 0 && <button className="chip linkish" onClick={() => setState({ modal: null, tab: "log" })}>🧑‍💼 {openHires} shortlist{openHires > 1 ? "s" : ""}</button>}
        </div>
      )}
      <div className="row-between">
        <div className="seg">
          {(["unread", "all"] as const).map((f) => (
            <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{f === "unread" ? "Unread" : "All"}</button>
          ))}
        </div>
        <button className="btn small ghost" disabled={!c.inbox.some((i) => !i.read)} onClick={async () => { await api.readInbox(); void reload(); }}>Mark all read</button>
      </div>
      {items.length === 0 ? (
        <div className="empty">
          <div className="big-emoji">📭</div>
          <p>{filter === "unread" ? "You're all caught up." : "Nothing yet."} Scheduled reports, budget alerts and approval requests land here.</p>
          {!c.schedules.length && <button className="btn" onClick={() => setState({ officeTab: "schedules" })}>Set up your first standing order ▸</button>}
        </div>
      ) : (
        <ul className="inbox">
          {items.map((i) => {
            const d = c.departments.find((x) => x.id === i.deptId);
            return (
              <li key={i.id} className={`${i.kind} ${i.read ? "read" : ""}`} style={{ ["--c" as string]: d?.color ?? "#4a5680" }} onClick={() => open(i)}>
                <div className="inbox-top">
                  <span className={`kind ${i.kind}`}>{KIND_LABEL[i.kind]}</span>
                  <b>{i.title}</b>
                  <span className="muted small">{ago(i.at)}</span>
                </div>
                {i.body && <div className="muted small inbox-body">{i.body}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ---------------- standing orders ----------------

interface Draft {
  id?: string;
  deptId: string;
  title: string;
  brief: string;
  deliverableType: string;
  cadence: Cadence;
  time: string;
  dayOfWeek: number;
  dayOfMonth: number;
  assignee?: string;
  approvers?: string[];
  basedOn?: string;
}

const blank = (deptId = ""): Draft => ({ deptId, title: "", brief: "", deliverableType: "Report", cadence: "daily", time: "08:00", dayOfWeek: 1, dayOfMonth: 1 });

function SchedulesTab({ c }: { c: Company }) {
  const scheduleFor = useStore((s) => s.scheduleFor);
  const busy = useStore((s) => s.busy);
  const [draft, setDraft] = useState<Draft | null>(() => (scheduleFor ? blank(scheduleFor) : null));
  const [saving, setSaving] = useState(false);
  const qa = policyOf(c).qaReview;
  const total = c.schedules.reduce((n, s) => n + scheduleMonthlyUsd(s, c.departments.find((d) => d.id === s.deptId), qa), 0);

  const useTemplate = (key: string) => {
    const t = SCHEDULE_TEMPLATES.find((x) => x.key === key)!;
    const d = c.departments.find((x) => t.match.test(x.name)) ?? (scheduleFor ? c.departments.find((x) => x.id === scheduleFor) : undefined);
    if (!d && t.hire) {
      toast(`You don't have a team for this yet. Ask HR to hire: "${t.hire}".`);
      setState({ modal: "newDept" });
      return;
    }
    setDraft({ ...blank(d?.id ?? c.departments[0]?.id), title: t.title, brief: t.brief, deliverableType: t.deliverableType, cadence: t.cadence, time: t.time, dayOfWeek: t.dayOfWeek ?? 1, dayOfMonth: t.dayOfMonth ?? 1 });
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      if (draft.id) await api.updateSchedule(draft.id, draft);
      else await api.createSchedule({ ...draft, enabled: true });
      setDraft(null);
      await reload();
      toast(draft.id ? "Standing order updated." : "Standing order set. It will run on schedule.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save");
    }
    setSaving(false);
  };

  const runNow = async (s: Schedule) => {
    try {
      const a = await api.fileSchedule(s.id);
      upsertAction(a);
      setState({ modal: null, tab: "log" });
      if (getState().busy) {
        toast("Queued. It runs as soon as the courier is back.");
        scheduleNext(1200);
      } else void runAction(a.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't run it");
    }
  };

  const toggle = async (s: Schedule) => {
    await api.updateSchedule(s.id, { enabled: !s.enabled }).catch((e) => toast(e.message));
    void reload();
  };
  const remove = async (s: Schedule) => {
    await api.deleteSchedule(s.id).catch((e) => toast(e.message));
    void reload();
  };

  if (draft) {
    const d = c.departments.find((x) => x.id === draft.deptId);
    const projected = d ? scheduleMonthlyUsd({ ...draft, id: "", enabled: true, createdAt: "", nextRunAt: "", runs: 0 }, d, qa) : 0;
    const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...draft, [k]: v });
    return (
      <div className="sched-form">
        <div className="pixel small">{draft.id ? "EDIT STANDING ORDER" : "NEW STANDING ORDER"}</div>
        <div className="grid2">
          <div>
            <label>Department</label>
            <select value={draft.deptId} onChange={(e) => set("deptId", e.target.value)}>
              <option value="">Pick a team…</option>
              {c.departments.map((x) => <option key={x.id} value={x.id}>{x.emoji} {x.name}</option>)}
            </select>
          </div>
          <div>
            <label>Deliverable type</label>
            <input value={draft.deliverableType} onChange={(e) => set("deliverableType", e.target.value)} placeholder="Report" />
          </div>
        </div>
        <label>Title</label>
        <input value={draft.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Daily incident & security report" />
        <label>What it must cover <span className="muted">(the head checks every run against this)</span></label>
        <textarea rows={4} value={draft.brief} onChange={(e) => set("brief", e.target.value)} />
        <div className="grid3">
          <div>
            <label>How often</label>
            <select value={draft.cadence} onChange={(e) => set("cadence", e.target.value as Cadence)}>
              {CADENCES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </div>
          {draft.cadence === "weekly" && (
            <div>
              <label>Day</label>
              <select value={draft.dayOfWeek} onChange={(e) => set("dayOfWeek", Number(e.target.value))}>
                {DAYS.map((x, i) => <option key={x} value={i}>{x}</option>)}
              </select>
            </div>
          )}
          {draft.cadence === "monthly" && (
            <div>
              <label>Day of month</label>
              <input type="number" min={1} max={28} value={draft.dayOfMonth} onChange={(e) => set("dayOfMonth", Number(e.target.value))} />
            </div>
          )}
          <div>
            <label>Time</label>
            <input type="time" value={draft.time} onChange={(e) => set("time", e.target.value)} />
          </div>
        </div>
        <div className="grid2">
          <div>
            <label>Owner <span className="muted">(who does it)</span></label>
            <select value={draft.assignee ?? ""} onChange={(e) => {
              const who = d?.team.find((t) => t.name === e.target.value);
              // Someone who works for several teams: their heads approve by default.
              setDraft({ ...draft, assignee: e.target.value || undefined, approvers: who?.supports?.length && !(draft.approvers ?? []).length ? [draft.deptId, ...who.supports] : draft.approvers });
            }}>
              <option value="">The head picks</option>
              {d?.team.filter((t) => t.status !== "vacant" && t.kind !== "human").map((t) => <option key={t.name} value={t.name}>{t.name} · {t.role}</option>)}
            </select>
          </div>
          <div>
            <label>Tracks against <span className="muted">(a finished plan)</span></label>
            <select value={draft.basedOn ?? ""} onChange={(e) => set("basedOn", e.target.value || undefined)}>
              <option value="">Nothing</option>
              {c.actions.filter((x) => x.deliverable && !x.scheduleId).slice(-30).reverse().map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
            </select>
          </div>
        </div>
        <label>Approved by <span className="muted">(these heads sign off before it reaches you)</span></label>
        <div className="approver-picks">
          {c.departments.map((x) => {
            const on = (draft.approvers ?? []).includes(x.id);
            return (
              <button key={x.id} type="button" className={`chip ${on ? "on" : ""}`} onClick={() => set("approvers", on ? (draft.approvers ?? []).filter((id) => id !== x.id) : [...(draft.approvers ?? []), x.id])}>
                {on ? "✓" : "+"} {x.emoji} {x.head.name.split(" ")[0]} ({x.name})
              </button>
            );
          })}
        </div>
        {d && (
          <p className="muted small-note">
            {describeCadence(draft)} · runs on {modelInfo(harnessOf(d).model)?.label ?? harnessOf(d).model} · about <b>{fmtUsd(projected)}/month</b>
            {harnessOf(d).costCapUsd > 0 && projected > harnessOf(d).costCapUsd && <span className="over-text"> · more than {d.name}'s {fmtUsd(harnessOf(d).costCapUsd)} monthly budget</span>}
          </p>
        )}
        <div className="modal-actions">
          <button className="btn ghost" onClick={() => setDraft(null)}>Cancel</button>
          <button className="btn primary" disabled={saving || !draft.deptId || !draft.title.trim() || !draft.brief.trim()} onClick={save}>{draft.id ? "Save" : "Set standing order ▸"}</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <p className="muted">Standing orders run on their own: the team produces the work, the head checks it, and the result lands in your inbox. No asking required.</p>
      <div className="templates">
        {SCHEDULE_TEMPLATES.map((t) => {
          const has = c.departments.some((x) => t.match.test(x.name));
          return (
            <button key={t.key} className={`chip linkish ${has ? "" : "dim"}`} title={has ? "Use this template" : "You don't have this team yet: HR can hire it"} onClick={() => useTemplate(t.key)}>
              {t.label}{has ? "" : " · hire"}
            </button>
          );
        })}
        <button className="chip linkish" onClick={() => setDraft(blank(scheduleFor ?? c.departments[0]?.id))}>＋ Custom</button>
      </div>
      {c.schedules.length === 0 ? (
        <div className="empty"><div className="big-emoji">🗓️</div><p>No standing orders yet. Pick a template above.</p></div>
      ) : (
        <>
          <table className="tbl">
            <thead>
              <tr><th>Standing order</th><th>When</th><th>Next</th><th>Last</th><th className="num">≈ / month</th><th /></tr>
            </thead>
            <tbody>
              {c.schedules.map((s) => {
                const d = c.departments.find((x) => x.id === s.deptId);
                const last = s.lastActionId ? c.actions.find((a) => a.id === s.lastActionId) : undefined;
                return (
                  <tr key={s.id} className={s.enabled ? "" : "off"}>
                    <td>
                      <b>{s.title}</b>
                      <div className="muted small">{d ? `${d.emoji} ${d.name}` : "Former team"} · {s.runs} run{s.runs === 1 ? "" : "s"}</div>
                    </td>
                    <td className="small">{describeCadence(s)}</td>
                    <td className="small">{s.enabled ? until(s.nextRunAt) : <span className="muted">paused</span>}</td>
                    <td className="small">
                      {s.lastStatus ? (
                        last?.deliverable ? (
                          <button className="linkish" onClick={() => setState({ modal: "deliverable", viewing: last.id })}>{statusIcon(s.lastStatus)} {s.lastRunAt ? ago(s.lastRunAt) : ""}</button>
                        ) : (
                          <span title={last?.error}>{statusIcon(s.lastStatus)} {s.lastRunAt ? ago(s.lastRunAt) : ""}</span>
                        )
                      ) : <span className="muted">never</span>}
                    </td>
                    <td className="num small">{fmtUsd(scheduleMonthlyUsd(s, d, qa))}</td>
                    <td className="actions-cell">
                      <button className="btn small" disabled={!d || busy} title="Run it now (the courier delivers it)" onClick={() => runNow(s)}>▶</button>
                      <button className="btn small ghost" onClick={() => toggle(s)}>{s.enabled ? "Pause" : "Resume"}</button>
                      <button className="btn small ghost" onClick={() => setDraft({ id: s.id, deptId: s.deptId, title: s.title, brief: s.brief, deliverableType: s.deliverableType, cadence: s.cadence, time: s.time, dayOfWeek: s.dayOfWeek ?? 1, dayOfMonth: s.dayOfMonth ?? 1, assignee: s.assignee, approvers: s.approvers ?? [], basedOn: s.basedOn })}>Edit</button>
                      <button className="btn small ghost" title="Cancel this standing order" onClick={() => remove(s)}>✕</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted small-note">Projected cost of all standing orders: <b>{fmtUsd(total)}/month</b> (estimated from each team's model{qa ? ", including quality review" : ""}).</p>
        </>
      )}
    </div>
  );
}

const statusIcon = (s: NonNullable<Schedule["lastStatus"]>) => (s === "done" ? "✅" : s === "review" ? "✋" : s === "skipped" ? "⏭️" : "⚠️");

// ---------------- finance ----------------

function Meter({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="meter" title={max > 0 ? `${fmtUsd(value)} of ${fmtUsd(max)} (${Math.round(pct)}%)` : `${fmtUsd(value)} · no budget`}>
      <span className={pct >= 100 ? "over" : pct >= 80 ? "high" : ""} style={{ width: `${max > 0 ? pct : 0}%` }} />
    </div>
  );
}

function FinanceTab({ c }: { c: Company }) {
  const courier = useStore((s) => s.brand.courierName);
  const p = policyOf(c);
  const month = monthKey();
  const spent = companyMonthSpend(c, month);
  const forecast = monthForecast(c);
  const byDept = monthByDept(c, month);
  const series = useMemo(() => dailySeries(c, 30), [c]);
  const peak = Math.max(0.0001, ...series.map((x) => x.usd));
  const scheduled = c.schedules.reduce((n, s) => n + scheduleMonthlyUsd(s, c.departments.find((d) => d.id === s.deptId), p.qaReview), 0);
  const doneThisMonth = (d: Department) => c.actions.filter((a) => a.deptId === d.id && a.doneAt?.startsWith(month) && (a.status === "done" || a.status === "review"));
  const [hover, setHover] = useState<number | null>(null);

  return (
    <div>
      <div className="kpis">
        <div className="kpi">
          <small>AI spend this month</small>
          <b>{fmtUsd(spent)}</b>
          <Meter value={spent} max={p.monthlyBudgetUsd} />
          <small className="muted">{p.monthlyBudgetUsd > 0 ? `of ${fmtUsd(p.monthlyBudgetUsd)} company budget` : "no company budget set"}</small>
        </div>
        <div className="kpi">
          <small>Month-end forecast</small>
          <b className={p.monthlyBudgetUsd > 0 && forecast > p.monthlyBudgetUsd ? "over-text" : ""}>{fmtUsd(forecast)}</b>
          <small className="muted">at the current run rate</small>
        </div>
        <div className="kpi">
          <small>Standing orders</small>
          <b>{fmtUsd(scheduled)}</b>
          <small className="muted">projected per month</small>
        </div>
        <div className="kpi">
          <small>Delivered this month</small>
          <b>{c.actions.filter((a) => a.doneAt?.startsWith(month)).length}</b>
          <small className="muted">deliverables</small>
        </div>
      </div>

      <div className="pixel small section-title">DAILY AI SPEND · LAST 30 DAYS</div>
      <div className="daily" onMouseLeave={() => setHover(null)}>
        {series.map((x, i) => (
          <div key={x.day} className={`daily-col ${hover === i ? "on" : ""}`} onMouseEnter={() => setHover(i)}>
            <span style={{ height: `${x.usd > 0 ? Math.max(3, (x.usd / peak) * 100) : 0}%` }} />
          </div>
        ))}
        <div className="daily-tip">
          {hover != null
            ? `${new Date(series[hover].day + "T12:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}: ${fmtUsd(series[hover].usd)}`
            : `Peak day ${fmtUsd(peak === 0.0001 ? 0 : peak)}`}
        </div>
      </div>

      <div className="pixel small section-title">BY DEPARTMENT · {new Date().toLocaleDateString(undefined, { month: "long" }).toUpperCase()}</div>
      <table className="tbl">
        <thead>
          <tr><th>Team</th><th>Level · model</th><th className="num">Spent</th><th>Budget</th><th className="num">Delivered</th><th className="num">Per deliverable</th></tr>
        </thead>
        <tbody>
          {c.departments.map((d) => {
            const h = harnessOf(d);
            const sp = deptMonthSpend(d);
            const n = doneThisMonth(d).length;
            return (
              <tr key={d.id}>
                <td><span className="dot" style={{ background: d.color }} /> {d.emoji} {d.name}</td>
                <td className="small">{d.seniority ? seniorityOf(d.seniority).label : "—"} · {modelInfo(h.model)?.label.replace("Claude ", "") ?? h.model}</td>
                <td className="num">{fmtUsd(byDept[d.id] ?? sp)}</td>
                <td>
                  <Meter value={sp} max={h.costCapUsd} />
                  <small className="muted">{h.costCapUsd > 0 ? fmtUsd(h.costCapUsd) : "no budget"}</small>
                </td>
                <td className="num">{n}</td>
                <td className="num">{n ? fmtUsd(sp / n) : "—"}</td>
              </tr>
            );
          })}
          <tr>
            <td>📨 {courier} <span className="muted small">(routing & reports)</span></td>
            <td className="small muted">chief of staff</td>
            <td className="num">{fmtUsd(byDept["_relay"] ?? 0)}</td>
            <td colSpan={3} className="muted small">included in the company budget</td>
          </tr>
        </tbody>
      </table>
      <p className="muted small-note">
        Every token is priced at the model each team runs on. Department budgets reset on the 1st. A team that reaches its budget stops starting new work, and so does the whole company at the company budget.
        Typical order on a team's current setup: {c.departments.slice(0, 3).map((d) => `${d.name} ≈ ${fmtUsd(perOrderUsd(harnessOf(d)))}`).join(", ")}.
      </p>
    </div>
  );
}

// ---------------- policies ----------------

function PolicyTab({ c }: { c: Company }) {
  const [p, setP] = useState<Policy>(() => policyOf(c));
  const [domains, setDomains] = useState(() => policyOf(c).internalEmailDomains.join(", "));
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Policy>(k: K, v: Policy[K]) => setP((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setSaving(true);
    try {
      await api.savePolicy({ ...p, internalEmailDomains: domains.split(/[,\s]+/).filter(Boolean) });
      await reload();
      toast("Policies saved. Every change is in the audit log.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save");
    }
    setSaving(false);
  };
  return (
    <div>
      <p className="muted">Set the rules once instead of approving every little thing. Anything outside these rules still comes to you.</p>
      <h4>Budget</h4>
      <div className="grid2">
        <div>
          <label>Company AI budget per month (USD, 0 = none)</label>
          <input type="number" min={0} step={5} value={p.monthlyBudgetUsd} onChange={(e) => set("monthlyBudgetUsd", Number(e.target.value))} />
        </div>
        <div>
          <label>Alert me at (% of a budget)</label>
          <input type="number" min={10} max={100} step={5} value={p.alertAtPct} onChange={(e) => set("alertAtPct", Number(e.target.value))} />
        </div>
      </div>
      <h4>Approvals</h4>
      <div className="grid2">
        <div>
          <label>Auto-approve purchases up to (USD, 0 = always ask)</label>
          <input type="number" min={0} step={10} value={p.autoApprovePurchaseUsd} onChange={(e) => set("autoApprovePurchaseUsd", Number(e.target.value))} />
        </div>
        <div>
          <label>Internal email domains (sent without asking)</label>
          <input value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="mycompany.com" />
        </div>
      </div>
      <p className="muted small-note">Emails to anyone else, and purchases above the limit, always wait for your approval. Each team's own purchase limit and tool switches still apply.</p>
      <h4>Quality</h4>
      <label className="check">
        <input type="checkbox" checked={p.qaReview} onChange={(e) => set("qaReview", e.target.checked)} />
        Department heads check every deliverable against its brief, and send it back once if it falls short (proof of done)
      </label>
      <div className="modal-actions">
        <button className="btn primary" disabled={saving} onClick={save}>Save policies</button>
      </div>
    </div>
  );
}

// ---------------- audit log ----------------

const AUDIT_GROUPS: { id: string; label: string; kinds: AuditEntry["kind"][] }[] = [
  { id: "all", label: "All", kinds: [] },
  { id: "people", label: "People", kinds: ["hire", "dissolve", "seniority", "people"] },
  { id: "money", label: "Money", kinds: ["budget", "policy", "harness"] },
  { id: "approvals", label: "Approvals", kinds: ["approve", "reject", "auto_approve", "blocked"] },
  { id: "work", label: "Work", kinds: ["run", "qa", "schedule"] },
];

function AuditTab({ c }: { c: Company }) {
  const [g, setG] = useState("all");
  const group = AUDIT_GROUPS.find((x) => x.id === g)!;
  const rows = [...c.audit].reverse().filter((e) => !group.kinds.length || group.kinds.includes(e.kind));
  const exportCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const csv = ["time,actor,kind,department,text", ...[...c.audit].map((e) => [e.at, e.actor, e.kind, c.departments.find((d) => d.id === e.deptId)?.name ?? "", e.text].map((x) => esc(String(x))).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div>
      <div className="row-between">
        <div className="seg">
          {AUDIT_GROUPS.map((x) => <button key={x.id} className={g === x.id ? "on" : ""} onClick={() => setG(x.id)}>{x.label}</button>)}
        </div>
        <button className="btn small ghost" disabled={!c.audit.length} onClick={exportCsv}>⬇ Export CSV</button>
      </div>
      {rows.length === 0 ? (
        <div className="empty"><p>Nothing recorded yet. Hires, budget changes, approvals and every delivered piece of work are logged here.</p></div>
      ) : (
        <ul className="audit">
          {rows.slice(0, 200).map((e) => (
            <li key={e.id}>
              <span className="muted small when" title={new Date(e.at).toLocaleString()}>{ago(e.at)}</span>
              <span className={`actor ${e.actor === "CEO" ? "ceo" : e.actor === "Policy" || e.actor === "Scheduler" ? "sys" : ""}`}>{e.actor}</span>
              <span className="what">{e.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------- floor banner ----------------

export function BgBanner() {
  const bg = useStore((s) => s.bg);
  const dept = useStore((s) => s.company?.departments.find((d) => d.id === s.bg?.deptId));
  if (!bg) return null;
  return (
    <div className="bg-banner" style={{ ["--c" as string]: dept?.color ?? "var(--primary)" }} onClick={() => openOffice("schedules")}>
      <span className="spinner tiny" /> 🗓️ Standing order: <b>{bg.title}</b>{dept ? ` · ${dept.name} is on it` : ""}
    </div>
  );
}

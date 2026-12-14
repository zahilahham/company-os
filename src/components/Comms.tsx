// How an AI agent communicates: workplace setup (hours, SLA, tone, signature, playbook),
// the trust ladder, their conversations with outside contacts, and BPO-style QA metrics.
import { useEffect, useRef, useState } from "react";
import type { Department, Person, Thread, TrustMode, Workplace } from "../../shared/types";
import { agentStats, availability, defaultWorkplace, hoursText, ladderAdvice, modeOf, signatureOf, TRUST, workplaceOf } from "../../shared/comms";
import { api } from "../game/api";
import { setState, toast, useStore } from "../game/store";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const err = (e: unknown) => toast(e instanceof Error ? e.message : "Something went wrong");
const reload = async () => setState({ company: await api.company() });

// ---------------- workplace editor (inside the agent form) ----------------

export function WorkplaceEditor({ value, onChange, name, role }: { value: Workplace | undefined; onChange: (w: Workplace) => void; name: string; role: string }) {
  const company = useStore((s) => s.company ?? undefined);
  const w = value ?? defaultWorkplace(company, { name: name || "Agent", role: role || "Agent" });
  const set = (patch: Partial<Workplace>) => onChange({ ...w, ...patch });
  return (
    <div className="workplace">
      <div className="plabel">Working hours</div>
      <div className="wp-row">
        <div className="day-pick">
          {DAYS.map((d, i) => (
            <button key={d} className={w.days.includes(i) ? "on" : ""} onClick={() => set({ days: w.days.includes(i) ? w.days.filter((x) => x !== i) : [...w.days, i].sort() })}>{d}</button>
          ))}
        </div>
        <input type="time" value={w.start} onChange={(e) => set({ start: e.target.value })} aria-label="Start" />
        <span className="muted">to</span>
        <input type="time" value={w.end} onChange={(e) => set({ end: e.target.value })} aria-label="End" />
        <input className="tz" value={w.timezone} onChange={(e) => set({ timezone: e.target.value })} placeholder="Asia/Dubai" aria-label="Time zone" />
      </div>
      <div className="wp-grid">
        <label>First response within (minutes)
          <input type="number" min={1} value={w.slaMins} onChange={(e) => set({ slaMins: Number(e.target.value) || 1 })} />
        </label>
        <label>Languages
          <input value={w.languages.join(", ")} onChange={(e) => set({ languages: e.target.value.split(",").map((x) => x.trim()) })} placeholder="English, Arabic" />
        </label>
      </div>
      <label>Tone of voice
        <input value={w.tone} onChange={(e) => set({ tone: e.target.value })} />
      </label>
      <label>Email signature
        <textarea rows={2} value={w.signature} onChange={(e) => set({ signature: e.target.value })} />
      </label>
      <label className="check"><input type="checkbox" checked={w.disclose} onChange={(e) => set({ disclose: e.target.checked })} /> Say in the signature that this is an AI assistant (recommended; required in many places)</label>
      <label>Playbook: the client's SOPs, FAQs and approved answers
        <textarea rows={5} value={w.playbook} onChange={(e) => set({ playbook: e.target.value })} placeholder={"- Check-in is from 3pm and check-out until 12 noon.\n- Airport transfer from DXB costs AED 180 per car; book 24 hours ahead.\n- Refunds and compensation always go to the duty manager."} />
        <small className="muted">The agent answers from this and nothing else. Paste the same SOPs your human agents get.</small>
      </label>
    </div>
  );
}

// ---------------- person card: conversations ----------------

const SAMPLES = [
  { name: "James Carter", email: "james.carter@example.com", org: "", subject: "Airport pickup", text: "Hi, we land at DXB on Friday at 7pm. Can you arrange an airport transfer and how much does it cost?" },
  { name: "Mark Lee", email: "mark.lee@example.com", org: "", subject: "Dirty room", text: "This is unacceptable. The room was dirty when we arrived and nobody helped. I want a refund for the first night." },
  { name: "Priya Shah", email: "priya@acme-travel.com", org: "Acme Travel", subject: "Group booking invoice", text: "Hello, could you resend the invoice for our group booking last month? Our finance team needs it by Thursday." },
  { name: "Omar Haddad", email: "omar.h@example.com", org: "", subject: "Are you a real person?", text: "Quick question before I book: am I talking to a real person or a bot?" },
];

function QaBadge({ score }: { score: number }) {
  return <span className={`qa-badge ${score >= 85 ? "good" : score >= 70 ? "ok" : "bad"}`}>QA {score}</span>;
}

function ThreadView({ t, p, onBack }: { t: Thread; p: Person; onBack: () => void }) {
  const pending = [...t.messages].reverse().find((m) => m.from === "agent" && (m.status === "draft" || m.status === "held"));
  const [text, setText] = useState(pending?.text ?? "");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(pending?.text ?? ""), [pending?.text]);
  const msgs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    msgs.current?.scrollTo({ top: msgs.current.scrollHeight });
  }, [t.messages.length]);
  const approve = () => pending && run(() => api.sendThread(t.id, pending.status === "draft" ? text : undefined), text.trim() !== pending.text.trim() ? `Sent. ${p.name.split(" ")[0]} will learn from your edit.` : "Sent.");
  const run = async (f: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await f();
      await reload();
      if (ok) toast(ok);
    } catch (e) {
      err(e);
    }
    setBusy(false);
  };
  const first = p.name.split(" ")[0];
  return (
    <div className="thread">
      <div className="thread-head">
        <button className="linkish small" onClick={onBack}>← All conversations</button>
        <div>
          <b>{t.subject}</b> <span className="muted small">· {t.channel === "chat" ? "💬 chat" : "📧 email"} with {t.contact.name}{t.contact.org ? ` (${t.contact.org})` : ""} &lt;{t.contact.email}&gt;</span>
        </div>
        <span className={`tstatus ${t.status}`}>{t.status}</span>
      </div>
      <div className="thread-msgs" ref={msgs}>
        {t.messages.map((m, i) => (
          <div key={i} className={`tmsg ${m.from} ${m.status ?? ""}`}>
            <div className="tmsg-meta">
              {m.from === "contact" ? t.contact.name : first}
              {" · "}
              {new Date(m.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
              {m.from === "agent" && (
                <>
                  {" · "}<span className={`mstat ${m.status}`}>{m.status === "sent" ? (m.edited ? "sent after edit" : m.reviewed ? "approved & sent" : "sent by agent") : m.status}</span>
                  {m.qa && <> <QaBadge score={m.qa.score} /></>}
                  {m.escalated && <span className="pbadge esc">🙋 escalated</span>}
                </>
              )}
            </div>
            {m === pending && m.status === "draft" ? (
              <textarea className="draft-edit" rows={Math.min(14, text.split("\n").length + 2)} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && !busy && approve()} title="Edit freely. Ctrl+Enter sends." />
            ) : (
              <div className="tmsg-text">{m.text}</div>
            )}
            {m.from === "agent" && m.why && m.status !== "sent" && <div className="tmsg-why">⏸ {m.why}</div>}
            {m.escalated && <div className="tmsg-why">🙋 To manager: {m.escalated}</div>}
            {m.learned && <div className="tmsg-learned">🧠 Applied {m.learned.length} earlier correction{m.learned.length > 1 ? "s" : ""}: {m.learned.join("; ")}</div>}
            {m.qa && m.qa.checks.some((c) => !c.pass) && (
              <div className="tmsg-qa">QA misses: {m.qa.checks.filter((c) => !c.pass).map((c) => c.name).join(", ")}</div>
            )}
          </div>
        ))}
      </div>
      {pending && (
        <div className="thread-actions">
          <button className="btn primary" disabled={busy} onClick={approve} title="Ctrl+Enter">
            {pending.status === "held" ? "Send now (outside hours)" : text.trim() !== pending.text.trim() ? "Send edited reply" : "Approve & send"}
          </button>
          {pending.status === "draft" && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.discardThread(t.id), "Draft discarded.")}>Discard</button>}
        </div>
      )}
      <div className="thread-sim">
        <input value={reply} placeholder={`Reply as ${t.contact.name.split(" ")[0]} (simulates the contact writing back)…`} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === "Enter" && reply.trim() && !busy && run(() => api.threadInbound(t.id, reply.trim()).then(() => setReply("")))} />
        <button className="btn small" disabled={busy || !reply.trim()} onClick={() => run(() => api.threadInbound(t.id, reply.trim()).then(() => setReply("")))}>{busy ? "…" : "Send as contact"}</button>
        <button className="btn small ghost" disabled={busy} onClick={() => run(() => api.threadStatus(t.id, t.status === "resolved" ? "open" : "resolved"))}>{t.status === "resolved" ? "Reopen" : "✓ Resolve"}</button>
      </div>
    </div>
  );
}

export function AgentComms({ dept, p }: { dept: Department; p: Person }) {
  const company = useStore((s) => s.company);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<null | (typeof SAMPLES)[number] & { channel: "email" | "chat" }>(null);
  const [busy, setBusy] = useState(false);
  if (!company) return null;
  const w = workplaceOf(company, p);
  const av = availability(w);
  const mode = modeOf(p);
  const s = agentStats(company, p);
  const threads = (company.threads ?? []).filter((t) => t.agent === p.name && t.deptId === dept.id);
  const current = threads.find((t) => t.id === open);
  const first = p.name.split(" ")[0];

  const setMode = async (m: TrustMode) => {
    try {
      await api.patchPerson(dept.id, p.name, { mode: m });
      await reload();
      toast(`${first} is now in ${m} mode.`);
    } catch (e) {
      err(e);
    }
  };
  const submit = async () => {
    if (!form) return;
    setBusy(true);
    try {
      const t = await api.newThread({ deptId: dept.id, agent: p.name, channel: form.channel, subject: form.subject, text: form.text, contact: { name: form.name, email: form.email, org: form.org } });
      await reload();
      setForm(null);
      setOpen(t.id);
    } catch (e) {
      err(e);
    }
    setBusy(false);
  };

  if (current) return <ThreadView key={current.id} t={current} p={p} onBack={() => setOpen(null)} />;

  return (
    <div className="comms">
      <div className="comms-top">
        <div className="comms-card">
          <div className={`presence ${av.online ? "on" : ""}`}>{av.online ? "🟢" : "🌙"} {av.label}</div>
          <div className="small">🕘 {hoursText(w)}</div>
          <div className="small">⏱ First response within {w.slaMins} min · 🗣 {w.languages.join(", ")}</div>
          <div className="small">📧 {p.email ?? <span className="muted">no email set</span>} · 🎙 {w.tone}</div>
          <pre className="sig">{signatureOf(w)}</pre>
          <div className="small muted">📚 Playbook: {w.playbook ? `${w.playbook.split("\n").filter(Boolean).length} lines` : "empty, so the agent will say it needs to check"} · 🧠 {p.corrections?.length ?? 0} corrections learned</div>
        </div>
        <div className="comms-card">
          <div className="plabel">Trust ladder</div>
          <div className="seg ladder">
            {TRUST.map((t) => (
              <button key={t.mode} className={mode === t.mode ? "on" : ""} title={t.blurb} onClick={() => mode !== t.mode && setMode(t.mode)}>{t.label}</button>
            ))}
          </div>
          <div className="small">{TRUST.find((t) => t.mode === mode)!.blurb}</div>
          <div className="advice small">💡 {ladderAdvice(s, mode)}</div>
        </div>
      </div>

      <div className="kpis five">
        <div className="kpi"><small>Conversations</small><b>{s.threads}</b></div>
        <div className="kpi" title="Drafts a supervisor approved without changing a word"><small>Approved unedited</small><b>{s.cleanRate === null ? "—" : `${s.cleanRate}%`}</b></div>
        <div className="kpi" title="Average QA scorecard"><small>QA score</small><b>{s.qaAvg ?? "—"}</b></div>
        <div className="kpi" title="First reply within the SLA"><small>SLA met</small><b>{s.slaMet === null ? "—" : `${s.slaMet}%`}</b></div>
        <div className="kpi"><small>Escalations</small><b>{s.escalations}</b></div>
      </div>

      <div className="comms-list-head">
        <h4>Conversations</h4>
        {!form && <button className="btn small primary" onClick={() => setForm({ ...SAMPLES[0], channel: "email" })}>＋ Simulate an inbound message</button>}
      </div>

      {form && (
        <div className="sim-form">
          <div className="sim-samples">
            <span className="muted small">Try:</span>
            {SAMPLES.map((x) => (
              <button key={x.subject} className="chip" onClick={() => setForm({ ...x, channel: form.channel })}>{x.subject}</button>
            ))}
          </div>
          <div className="wp-grid three">
            <input value={form.name} placeholder="Contact name" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input value={form.email} placeholder="Contact email" onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <input value={form.org} placeholder="Company (optional)" onChange={(e) => setForm({ ...form, org: e.target.value })} />
          </div>
          <div className="wp-row">
            <div className="seg">
              {(["email", "chat"] as const).map((ch) => (
                <button key={ch} className={form.channel === ch ? "on" : ""} onClick={() => setForm({ ...form, channel: ch })}>{ch === "email" ? "📧 Email" : "💬 Chat"}</button>
              ))}
            </div>
            <input className="grow" value={form.subject} placeholder="Subject" onChange={(e) => setForm({ ...form, subject: e.target.value })} />
          </div>
          <textarea rows={3} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
          <div className="row-end">
            <button className="btn ghost small" onClick={() => setForm(null)}>Cancel</button>
            <button className="btn primary small" disabled={busy || !form.name.trim() || !form.text.trim()} onClick={submit}>{busy ? `${first} is replying…` : `Send to ${first}`}</button>
          </div>
        </div>
      )}

      {threads.length ? (
        <ul className="thread-list">
          {threads.map((t) => {
            const last = t.messages[t.messages.length - 1];
            const waiting = t.messages.some((m) => m.status === "draft" || m.status === "held");
            const qa = [...t.messages].reverse().find((m) => m.qa)?.qa;
            return (
              <li key={t.id} onClick={() => setOpen(t.id)}>
                <div>
                  <b>{t.contact.name}</b> <span className="muted small">· {t.subject}</span>
                  <div className="small muted ellipsis">{last.from === "contact" ? "↘ " : "↗ "}{last.text.replace(/\s+/g, " ").slice(0, 110)}</div>
                </div>
                <div className="tl-right">
                  {waiting && <span className="pbadge wait">needs review</span>}
                  {qa && <QaBadge score={qa.score} />}
                  <span className={`tstatus ${t.status}`}>{t.status}</span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        !form && <div className="muted small">No conversations yet. Simulate an inbound email to see {first} handle it like a team member: greeting, answer from the playbook, next step, signature, and escalation when it's outside their authority.</div>
      )}
    </div>
  );
}

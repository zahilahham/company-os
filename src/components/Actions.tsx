import { useState } from "react";
import type { Action, ActionStatus, Department, ToolCall, ToolKind, ToolStatus } from "../../shared/types";
import { fmtUsd } from "../../shared/harness";
import { depState, wouldCycle } from "../../shared/queue";
import { api } from "../game/api";
import { approveAll, decideTool, patchActionLinks, reviseAction, setActionStatus } from "../game/director";
import { setState, toast, upsertAction, useStore } from "../game/store";
import { Markdown } from "./Markdown";
import { ShortlistCard } from "./Hiring";

const STATUS: Record<ActionStatus, { label: string; icon: string }> = {
  proposed: { label: "Awaiting approval", icon: "📝" },
  queued: { label: "Approved · queued", icon: "⏳" },
  working: { label: "In progress", icon: "⚙️" },
  review: { label: "Needs your OK", icon: "✋" },
  done: { label: "Delivered", icon: "✅" },
  dismissed: { label: "Dismissed", icon: "🗑️" },
  failed: { label: "Failed", icon: "⚠️" },
};

const TOOL_ICON: Record<ToolKind, string> = { email: "📧", purchase: "🛒", api: "🔌" };
const TOOL_STATUS: Record<ToolStatus, string> = {
  needs_approval: "Needs your OK",
  approved: "Approved",
  rejected: "Rejected",
  done: "Done · sandbox",
  failed: "Failed",
  blocked: "Blocked",
};

function useDept(id: string): Department | undefined {
  return useStore((s) => s.company?.departments.find((d) => d.id === id));
}

export function openDeliverable(id: string) {
  setState({ modal: "deliverable", viewing: id });
}

function ToolCallRow({ a, t }: { a: Action; t: ToolCall }) {
  const [busy, setBusy] = useState(false);
  const decide = async (approve: boolean) => {
    setBusy(true);
    await decideTool(a.id, t.id, approve);
    setBusy(false);
  };
  const approveLabel = t.kind === "email" ? "✓ Approve & send" : t.kind === "purchase" ? `✓ Approve ${fmtUsd(Number(t.input.amountUsd))}` : "✓ Allow call";
  return (
    <div className={`toolcall ${t.status}`}>
      <div className="tc-top">
        <span>{TOOL_ICON[t.kind]}</span>
        <b>{t.title}</b>
        <span className={`tc-status ${t.status}`}>{TOOL_STATUS[t.status]}</span>
      </div>
      <div className="tc-body">
        {t.kind === "email" && (
          <>
            <div><span className="muted">To</span> {String(t.input.to)}</div>
            <div><span className="muted">Subject</span> {String(t.input.subject)}</div>
            <pre className="tc-pre">{String(t.input.body)}</pre>
          </>
        )}
        {t.kind === "purchase" && (
          <div>
            <b>{fmtUsd(Number(t.input.amountUsd))}</b> · {String(t.input.item)} <span className="muted">from {String(t.input.vendor)}</span>
          </div>
        )}
        {t.kind === "api" && <div className="tc-url"><span className="muted">GET</span> {String(t.input.url)}</div>}
        {t.reason && <div className={`tc-note ${t.status}`}>{t.reason}</div>}
        {t.result && <pre className="tc-pre result">{t.result}</pre>}
      </div>
      {t.status === "needs_approval" && (
        <div className="action-btns">
          <button className="btn small primary" disabled={busy} onClick={() => decide(true)}>{approveLabel}</button>
          <button className="btn small ghost" disabled={busy} onClick={() => decide(false)}>Reject</button>
        </div>
      )}
    </div>
  );
}

/** "Runs after…" links: shown on every card, editable before the work starts. */
function Deps({ a, editable }: { a: Action; editable: boolean }) {
  const all = useStore((s) => s.company?.actions ?? []);
  const deps = (a.dependsOn ?? []).map((id) => all.find((x) => x.id === id)).filter((x): x is Action => !!x);
  const options = all.filter((x) => x.id !== a.id && x.status !== "dismissed" && !a.dependsOn?.includes(x.id) && !wouldCycle(a.id, [x.id], all));
  if (!deps.length && !editable) return null;
  return (
    <div className="deps">
      {deps.map((d) => (
        <span key={d.id} className={`dep ${d.status}`} title={`${STATUS[d.status].label}: ${d.title}`}>
          ⛓ after {STATUS[d.status].icon} {d.title}
          {editable && (
            <button className="dep-x" title="Remove this link" onClick={() => patchActionLinks(a.id, { dependsOn: (a.dependsOn ?? []).filter((x) => x !== d.id) })}>×</button>
          )}
        </span>
      ))}
      {editable && options.length > 0 && (
        <select
          className="dep-add"
          value=""
          onChange={(e) => e.target.value && patchActionLinks(a.id, { dependsOn: [...(a.dependsOn ?? []), e.target.value] })}
          title="Make this action wait for another one and use its output"
        >
          <option value="">＋ Run after…</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>{o.title}</option>
          ))}
        </select>
      )}
    </div>
  );
}

export function ActionCard({ a, compact, reorder }: { a: Action; compact?: boolean; reorder?: boolean }) {
  const dept = useDept(a.deptId);
  const courier = useStore((s) => s.brand.courierName);
  const working = useStore((s) => s.working.some((w) => w.actionId === a.id));
  const all = useStore((s) => s.company?.actions ?? []);
  const queuePos = all.filter((x) => x.status === "queued").findIndex((x) => x.id === a.id);
  const deps = depState(a, all);
  const st = STATUS[a.status];
  const waiting = (a.status === "queued" || a.status === "proposed") && !deps.ready;
  const statusText =
    a.status === "queued" && deps.broken.length
      ? "⛔ Blocked"
      : a.status === "queued" && deps.waiting.length
        ? `⛓ Waiting on ${deps.waiting.length}`
        : a.status === "queued" && queuePos >= 0
          ? `${st.icon} Queued · #${queuePos + 1}`
          : null;
  const calls = a.toolCalls ?? [];
  return (
    <div className={`action ${a.status} ${compact ? "compact" : ""} ${waiting ? "waiting" : ""}`} style={{ ["--c" as string]: dept?.color ?? "#667" }}>
      <div className="action-top">
        <span className="chip">{dept ? `${dept.emoji} ${dept.name}` : "🏚️ Former dept"}</span>
        <span className="action-type">{a.deliverableType}</span>
        <span className={`status ${a.status}`}>
          {statusText ?? (
            <>
              {a.status === "working" ? <span className="spinner tiny" /> : st.icon} {st.label}
            </>
          )}
        </span>
      </div>
      <div className="action-title">{a.title}</div>
      {!compact && a.status !== "done" && a.status !== "review" && <div className="action-brief">{a.brief}</div>}
      <Deps a={a} editable={!compact && (a.status === "proposed" || a.status === "queued")} />
      {a.status === "queued" && deps.broken.length > 0 && (
        <div className="action-brief warn">It needs {deps.broken.map((d) => `“${d.title}”`).join(", ")}, which {deps.broken.length > 1 ? "were" : "was"} {deps.broken[0].status}. Retry or restore it, or remove the link.</div>
      )}
      {a.status === "working" && (
        <div className="action-brief muted">{working ? `${a.assignee ?? "The team"} is on it…` : `${courier} is delivering the order…`}</div>
      )}
      {(a.status === "done" || a.status === "review") && a.signoff && (
        <div className="action-brief signoff">“{a.signoff}” <span className="muted">· {dept?.head.name ?? "Head"}</span></div>
      )}
      {(a.status === "done" || a.status === "review") && <Approvals a={a} compact={compact} />}
      {a.status === "failed" && a.error && <div className="action-brief warn">{a.error}</div>}
      {!compact && calls.length > 0 && (
        <div className="toolcalls">
          {calls.map((t) => <ToolCallRow key={t.id} a={a} t={t} />)}
        </div>
      )}
      {compact && calls.some((t) => t.status === "needs_approval") && (
        <div className="action-brief warn">✋ {calls.filter((t) => t.status === "needs_approval").length} action(s) need your OK on the Actions board.</div>
      )}
      <div className="action-btns">
        {a.status === "proposed" && (
          <>
            <button className="btn small primary" onClick={() => setActionStatus(a.id, "queued")}>✓ Approve</button>
            <button className="btn small ghost" onClick={() => setActionStatus(a.id, "dismissed")}>Dismiss</button>
          </>
        )}
        {a.status === "queued" && <button className="btn small ghost" onClick={() => setActionStatus(a.id, "proposed")}>Hold</button>}
        {a.status === "queued" && reorder && (
          <>
            <button className="btn small ghost" title="Move up in the queue" onClick={() => patchActionLinks(a.id, { move: "up" })}>↑</button>
            <button className="btn small ghost" title="Move down in the queue" onClick={() => patchActionLinks(a.id, { move: "down" })}>↓</button>
          </>
        )}
        {(a.status === "done" || a.status === "review") && (
          <>
            <button className="btn small primary" onClick={() => openDeliverable(a.id)}>📄 Open {a.deliverableType.toLowerCase()}</button>
            {a.revisions > 0 && <span className="muted small">rev {a.revisions + 1}</span>}
          </>
        )}
        {a.status === "review" && compact && (
          <button className="btn small" onClick={() => setState({ tab: "actions" })}>✋ Review</button>
        )}
        {a.status === "review" && !compact && (
          <button className="btn small ghost" onClick={() => setActionStatus(a.id, "dismissed")}>Dismiss</button>
        )}
        {a.status === "failed" && <button className="btn small" onClick={() => setActionStatus(a.id, "queued")}>↻ Retry</button>}
        {a.status === "dismissed" && <button className="btn small ghost" onClick={() => setActionStatus(a.id, "proposed")}>Restore</button>}
        {!!a.costUsd && (
          <span className="cost" title={`Estimated AI cost${a.model ? ` on ${a.model}` : ""}`}>
            🪙 {fmtUsd(a.costUsd)}{a.model ? ` · ${a.model}` : ""}
          </span>
        )}
      </div>
    </div>
  );
}

const GROUPS: { title: string; match: ActionStatus[] }[] = [
  { title: "Needs your OK", match: ["review"] },
  { title: "In progress", match: ["working"] },
  { title: "Awaiting your approval", match: ["proposed"] },
  { title: "Queued", match: ["queued"] },
  { title: "Delivered", match: ["done"] },
  { title: "Failed", match: ["failed"] },
  { title: "Dismissed", match: ["dismissed"] },
];

export function ActionsBoard() {
  const actions = useStore((s) => s.company?.actions ?? []);
  const hires = useStore((s) => s.company?.hires ?? []);
  const openHires = hires.filter((h) => h.status === "open");
  const courier = useStore((s) => s.brand.courierName);
  const [showDismissed, setShowDismissed] = useState(false);
  const proposed = actions.filter((a) => a.status === "proposed");
  const finished = actions.some((a) => a.status === "done" || a.status === "dismissed" || a.status === "failed");

  const hiring = openHires.length > 0 && (
    <section className="board-group">
      <div className="pixel small board-title">HIRING · PICK A CANDIDATE <span className="muted">({openHires.length})</span></div>
      {openHires.map((h) => <ShortlistCard key={h.id} hire={h} />)}
    </section>
  );

  if (!actions.length) {
    if (hiring) return <div className="board">{hiring}</div>;
    return (
      <div className="empty">
        <div className="big-emoji">✅</div>
        <p>
          No actions yet. After each report {courier} proposes action items for you to approve. You can also switch the command bar to{" "}
          <b>⚡ Order</b> and give a department work directly.
        </p>
      </div>
    );
  }

  return (
    <div className="board">
      <div className="board-bar">
        {proposed.length > 1 && (
          <button className="btn small primary" onClick={() => approveAll(proposed.map((a) => a.id))}>✓ Approve all ({proposed.length})</button>
        )}
        <span style={{ flex: 1 }} />
        {finished && (
          <button
            className="btn small ghost"
            onClick={async () => {
              try {
                const left = await api.clearActions();
                setState((s) => (s.company ? { company: { ...s.company, actions: left } } : {}));
              } catch (e) {
                toast(e instanceof Error ? e.message : "Failed");
              }
            }}
          >
            Clear finished
          </button>
        )}
      </div>
      {hiring}
      {GROUPS.map((g) => {
        if (g.match.includes("dismissed") && !showDismissed) {
          const n = actions.filter((a) => a.status === "dismissed").length;
          return n ? <button key={g.title} className="linkish" onClick={() => setShowDismissed(true)}>Show {n} dismissed</button> : null;
        }
        const list = actions.filter((a) => g.match.includes(a.status));
        if (!list.length) return null;
        const ordered = g.match.includes("done") ? [...list].reverse() : list;
        return (
          <section key={g.title} className="board-group">
            <div className="pixel small board-title">{g.title.toUpperCase()} <span className="muted">({list.length})</span></div>
            {ordered.map((a) => <ActionCard key={a.id} a={a} reorder={g.match.includes("queued") && list.length > 1} />)}
          </section>
        );
      })}
    </div>
  );
}

export function DeliverableViewer() {
  const a = useStore((s) => s.company?.actions.find((x) => x.id === s.viewing));
  const dept = useDept(a?.deptId ?? "");
  const busy = useStore((s) => s.busy);
  const [notes, setNotes] = useState("");
  const [revising, setRevising] = useState(false);
  const close = () => setState({ modal: null, viewing: null });
  if (!a || !a.deliverable) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(a.deliverable!);
      toast("Copied to clipboard.");
    } catch {
      toast("Couldn't access the clipboard.");
    }
  };
  const download = () => {
    const blob = new Blob([a.deliverable!], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${a.title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "deliverable"}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const revise = () => {
    if (!notes.trim()) return;
    close();
    setState({ tab: "log" });
    void reviseAction(a.id, notes.trim());
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal doc-modal" style={{ ["--c" as string]: dept?.color ?? "#667" }}>
        <div className="doc-head">
          <div>
            <div className="pixel small" style={{ color: "var(--c)" }}>📄 {a.deliverableType.toUpperCase()} · {dept?.name.toUpperCase() ?? "FORMER DEPT"}</div>
            <div className="doc-title">{a.title}</div>
            <div className="muted small">
              by {a.assignee ?? "the team"}{dept ? `, approved by ${dept.head.name}` : ""}
              {a.doneAt ? ` · ${new Date(a.doneAt).toLocaleString()}` : ""}
              {a.revisions ? ` · revision ${a.revisions + 1}` : ""}
            </div>
          </div>
          <button className="x" onClick={close}>✕</button>
        </div>
        {a.qa && (
          <div className={`qa ${a.qa.pass ? "pass" : "fail"}`}>
            <div className="qa-head">
              <b>{a.qa.pass ? "✔ Passed review" : "⚠️ Review flagged issues"}</b>
              <span className="muted small">
                by {a.qa.reviewer} · {a.qa.checks.filter((x) => x.met).length}/{a.qa.checks.length} checks{a.qa.reworks ? " · sent back once and reworked" : " · right first time"}
              </span>
            </div>
            <ul>
              {a.qa.checks.map((x, i) => (
                <li key={i} className={x.met ? "met" : "miss"}>
                  <span>{x.met ? "✓" : "✗"}</span> <b>{x.criterion}</b> <span className="muted">· {x.note}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Approvals a={a} />
        <div className="doc-body">
          <Markdown text={a.deliverable} />
        </div>
        {revising ? (
          <div className="revise">
            <label>What should change? <span className="muted">(goes back to {dept?.head.name.split(" ")[0] ?? "the team"})</span></label>
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} autoFocus
              placeholder="e.g. Cut the budget by 30%, and make the tone more formal." />
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setRevising(false)}>Cancel</button>
              <button className="btn primary" disabled={!notes.trim() || !dept} onClick={revise}>
                {busy ? "Queue revision ▸" : "Send back for revision ▸"}
              </button>
            </div>
          </div>
        ) : (
          <div className="modal-actions">
            <button className="btn ghost" onClick={copy}>⧉ Copy</button>
            <button className="btn ghost" onClick={download}>⬇ Download .md</button>
            <span style={{ flex: 1 }} />
            <button className="btn" disabled={!dept} onClick={() => setRevising(true)}>✎ Request changes</button>
            <button className="btn primary" onClick={close}>Looks good ✓</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Heads who must approve a deliverable before it reaches the CEO (cross-department standing orders). */
export function Approvals({ a, compact }: { a: Action; compact?: boolean }) {
  const company = useStore((s) => s.company);
  const [note, setNote] = useState("");
  if (!a.approvals?.length) return null;
  const decide = async (deptId: string, approve: boolean) => {
    try {
      upsertAction(await api.approveAction(a.id, deptId, approve, note.trim() || undefined));
      setNote("");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
  const all = a.approvals.every((x) => x.status === "approved");
  const askAi = async (deptId: string) => {
    try {
      upsertAction(await api.aiApprove(a.id, deptId));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className={`approvals ${all ? "ok" : "held"}`}>
      <div className="approvals-head">{all ? "✔ Approved by every head before it reached the CEO" : "⏸️ Waiting on head approval before it reaches the CEO"}</div>
      {a.approvals.map((x) => {
        const d = company?.departments.find((dd) => dd.id === x.deptId);
        return (
          <div key={x.deptId} className={`approval ${x.status}`}>
            <span>{x.status === "approved" ? "✅" : x.status === "changes" ? "↩️" : "⏳"}</span> <b>{x.head}</b>{" "}
            <span className="muted small">{d ? `${d.emoji} ${d.name}` : ""}</span>
            {!compact && x.note && <div className="muted small approval-note">“{x.note}”</div>}
            {x.status !== "approved" && (
              <span className="approval-btns">
                {d && d.head.kind !== "human" && <button className="btn small" title="The AI head reviews it now" onClick={() => askAi(x.deptId)}>🤖 Ask {x.head.split(" ")[0]} to review</button>}
                <button className="btn small primary" title={d?.head.kind === "human" ? `Record ${x.head.split(" ")[0]}'s approval (they're human)` : "Approve on their behalf"} onClick={() => decide(x.deptId, true)}>{d?.head.kind === "human" ? "👤 " : ""}Approve for {x.head.split(" ")[0]}</button>
                {!compact && <button className="btn small ghost" onClick={() => decide(x.deptId, false)}>Send back</button>}
              </span>
            )}
          </div>
        );
      })}
      {!compact && !all && <input className="approval-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note from the head…" />}
    </div>
  );
}

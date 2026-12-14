import { ShortlistCard } from "./Hiring";
import { useEffect, useRef } from "react";
import type { Brand, Department, Speaker } from "../../shared/types";
import { setState, useStore, type ChatItem, type Mission } from "../game/store";
import { ActionCard, ActionsBoard, openDeliverable } from "./Actions";
import { Markdown } from "./Markdown";

function who(s: Speaker, depts: Department[], b: Brand) {
  if (s.kind === "ceo") return { name: "You", sub: b.ceoTitle, color: b.accentColor, emoji: "👑" };
  if (s.kind === "relay") return { name: b.courierName, sub: b.courierTitle, color: b.primaryColor, emoji: "📨" };
  const d = depts.find((x) => x.id === s.deptId);
  if (s.kind === "staff") {
    const role = d?.team.find((t) => t.name === s.name)?.role ?? "Team member";
    return { name: s.name, sub: `${role}${d ? ` · ${d.name}` : ""}`, color: d?.color ?? "#888", emoji: "🧑‍💻" };
  }
  return d
    ? d.head.kind === "human"
      ? { name: `${d.name} AI desk`, sub: `speaking for ${d.head.name} (human head)`, color: d.color, emoji: d.emoji }
      : { name: d.head.name, sub: `${d.head.title} · ${d.name}`, color: d.color, emoji: d.emoji }
    : { name: "Former department", sub: "", color: "#888", emoji: "🏚️" };
}

function Line({ item, depts }: { item: ChatItem; depts: Department[] }) {
  const brand = useStore((s) => s.brand);
  const w = who(item.speaker, depts, brand);
  const text = item.full.slice(0, Math.floor(item.shown));
  const typing = item.shown < item.full.length || !item.ended;
  if (item.deliverable) {
    return (
      <div className="deliv" style={{ ["--c" as string]: w.color }}>
        <div className="deliv-head">
          <span className="pixel small">📄 {item.deliverable.type.toUpperCase()}</span>
          <span className="muted small">{typing ? `${w.name.split(" ")[0]} is writing…` : `by ${w.name}`}</span>
        </div>
        <div className="deliv-title">{item.deliverable.title}</div>
        <div className={`deliv-body ${typing ? "live" : ""}`}>
          <Markdown text={text} />
          {typing && <span className="caret">▍</span>}
        </div>
        {!typing && (
          <button className="btn small ghost" onClick={() => openDeliverable(item.deliverable!.actionId)}>Open full document ▸</button>
        )}
      </div>
    );
  }
  if (item.final) {
    return (
      <div className="report">
        <div className="report-head">
          <span className="pixel small">📋 REPORT TO {brand.ceoTitle.toUpperCase()}</span>
        </div>
        <div className="report-body">
          <Markdown text={text} />
          {typing && <span className="caret">▍</span>}
        </div>
      </div>
    );
  }
  return (
    <div className={`line from-${item.speaker.kind}`} style={{ ["--c" as string]: w.color }}>
      <div className="avatar">{w.emoji}</div>
      <div className="line-body">
        <div className="line-who">
          <b>{w.name}</b> <span>{w.sub}</span>
        </div>
        <div className="line-text">
          <Markdown text={text || " "} />
          {typing && <span className="caret">▍</span>}
        </div>
      </div>
    </div>
  );
}

function MissionCard({ m, depts }: { m: Mission; depts: Department[] }) {
  const { courierName, ceoTitle } = useStore((s) => s.brand);
  const actions = useStore((s) => s.company?.actions);
  const proposed = m.actionIds.map((id) => actions?.find((a) => a.id === id)).filter((a) => !!a);
  const hire = useStore((s) => (m.hireId ? s.company?.hires.find((h) => h.id === m.hireId) : undefined));
  // Group lines by which department Relay was visiting.
  const groups: { deptId: string | null; items: ChatItem[] }[] = [];
  for (const it of m.items) {
    const dept = it.speaker.kind === "head" ? it.speaker.deptId : it.to.kind === "head" ? it.to.deptId : null;
    const last = groups[groups.length - 1];
    if (last && last.deptId === dept) last.items.push(it);
    else groups.push({ deptId: dept, items: [it] });
  }
  return (
    <div className={`mission ${m.done ? "done" : "live"}`}>
      <div className={`q ${m.kind}`}>
        <span className="pixel small">
          {m.kind === "ask" ? `${ceoTitle.toUpperCase()} ▸` : m.kind === "order" ? `⚡ ${ceoTitle.toUpperCase()} ORDER ▸` : m.kind === "hire" ? "🧑‍💼 HIRING ▸" : "✅ APPROVED ACTION ▸"}
        </span>{" "}
        {m.question}
      </div>
      {m.reasoning && (
        <div className="routing">
          <span className="pixel small">🧭 ROUTING</span>
          <div>{m.reasoning}</div>
          {!!m.steps?.length && (
            <div className="chips">
              {m.steps.map((s, i) => {
                const d = depts.find((x) => x.id === s.deptId);
                return (
                  <span key={i} className="chip" style={{ ["--c" as string]: d?.color ?? "#888" }} title={s.why}>
                    {i + 1}. {d?.emoji} {d?.name ?? "?"}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
      {!m.reasoning && !m.done && <div className="routing muted">{courierName} is thinking about who to ask…</div>}
      {groups.map((g, i) => {
        const d = g.deptId ? depts.find((x) => x.id === g.deptId) : null;
        return (
          <div key={i} className={d ? "visit" : "home"} style={{ ["--c" as string]: d?.color ?? "transparent" }}>
            {d && (
              <div className="visit-title">
                <span className="pixel small">📍 {d.name.toUpperCase()} OFFICE</span>
              </div>
            )}
            {g.items.map((it) => (
              <Line key={it.msgId} item={it} depts={depts} />
            ))}
          </div>
        );
      })}
      {proposed.length > 0 && (
        <div className="proposals">
          <div className="pixel small proposals-title">⚡ PROPOSED ACTIONS</div>
          {proposed.map((a) => <ActionCard key={a.id} a={a} compact />)}
        </div>
      )}
      {hire && <ShortlistCard hire={hire} />}
      {m.error && <div className="err">⚠️ {m.error}</div>}
    </div>
  );
}

export function Transcript() {
  const missions = useStore((s) => s.missions);
  const depts = useStore((s) => s.company?.departments ?? []);
  const courierName = useStore((s) => s.brand.courierName);
  const tab = useStore((s) => s.tab);
  const pendingCount = useStore((s) => s.company?.actions.filter((a) => a.status === "proposed").length ?? 0);
  const activeCount = useStore((s) => s.company?.actions.filter((a) => a.status === "queued" || a.status === "working").length ?? 0);
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  });

  return (
    <aside className="panel transcript">
      <div className="panel-tabs">
        <button className={`pixel ${tab === "log" ? "on" : ""}`} onClick={() => setState({ tab: "log" })}>COMMS LOG</button>
        <button className={`pixel ${tab === "actions" ? "on" : ""}`} onClick={() => setState({ tab: "actions" })}>
          ACTIONS
          {pendingCount > 0 && <span className="badge" title="Awaiting approval">{pendingCount}</span>}
          {activeCount > 0 && <span className="badge busy" title="Queued or in progress">{activeCount}</span>}
        </button>
      </div>
      {tab === "actions" ? (
        <div className="scroll"><ActionsBoard /></div>
      ) : (
      <div
        className="scroll"
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {missions.length === 0 ? (
          <div className="empty">
            <div className="big-emoji">📨</div>
            <p>Ask a question below. {courierName} will walk to the right department, and you'll see the whole conversation here and on the floor.</p>
          </div>
        ) : (
          missions.map((m) => <MissionCard key={m.id} m={m} depts={depts} />)
        )}
      </div>
      )}
    </aside>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar, openAgentEditor } from "../components/Agents";
import { MAX_SEATS } from "../../shared/people";
import { Bot } from "./Bot";
import type { RoomBox } from "./layout";
import { setState, speakerKey, useStore, type ChatItem } from "./store";
import { startBackfill } from "../components/People";
import { openWiring } from "../components/Wiring";
import { FloorWires } from "./FloorWires";
import { CampusLinks, FloorMenuView, startWireDrag } from "./CampusLinks";

/** Height of the Company / Department view switcher above the floor. */
const BAR = 48;

function useFitScale(w: number, h: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setBox({ w: r.width, h: r.height });
      setScale(Math.min(1.25, Math.min((r.width - 24) / w, (r.height - 24 - BAR) / h)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, h]);
  return { ref, scale, box };
}

/** Camera: fit the whole campus, or zoom into one room (leaving room on the left for the department panel). */
function camera(box: { w: number; h: number }, campus: { width: number; height: number }, scale: number, room: RoomBox | undefined) {
  if (!room || !box.w) return { x: (box.w - campus.width * scale) / 2, y: BAR + (box.h - BAR - campus.height * scale) / 2, s: scale };
  const inset = box.w > 900 ? 360 : 0; // the inspector panel is 330px wide at 14px from the left
  const aw = box.w - inset;
  const ah = box.h - BAR;
  const s = Math.min(3.2, (aw - 48) / room.w, (ah - 32) / room.h);
  return { x: inset + (aw - room.w * s) / 2 - room.x * s, y: BAR + (ah - room.h * s) / 2 - room.y * s, s };
}

/** Text a bubble should show: the tail of what's been typed so far. */
function bubbleText(item: ChatItem | undefined, max = 240): string {
  if (!item) return "";
  const t = item.full.slice(0, Math.floor(item.shown)).replace(/\*\*/g, "").replace(/(^|\s)_(\S[^_]*\S)_(?=\s|$|[.,!?])/g, "$1$2");
  return t.length > max ? "…" + t.slice(t.length - max) : t;
}

function Bubble({ item, side = "up" }: { item?: ChatItem; side?: "up" | "down" }) {
  const text = bubbleText(item);
  if (!item || !text) return null;
  const typing = item.shown < item.full.length || !item.ended;
  return (
    <div className={`bubble ${side}`}>
      {text}
      {typing && <span className="caret">▍</span>}
    </div>
  );
}

function Room({ room, items, talkingKey }: { room: RoomBox; items: Map<string, ChatItem | undefined>; talkingKey: string | null }) {
  const active = useStore((s) => s.activeRoom === room.key);
  const selected = useStore((s) => s.selected === room.key);
  const pendingName = useStore((s) => (room.kind === "lot" ? s.pending[Number(room.key.split("-")[1])] : undefined));
  const ceoBubble = useStore((s) => (room.kind === "ceo" ? s.ceoBubble : undefined));
  const relayHere = useStore((s) => s.relay.room === room.key && !s.relay.walking);
  const brand = useStore((s) => s.brand);
  const working = useStore((s) => s.working.find((w) => w.deptId === room.dept?.id) ?? null);
  // "Sara|Sara|Omar": one entry per reply waiting for a supervisor (a string keeps re-renders cheap).
  const drafts = useStore((s) => (s.company?.threads ?? []).filter((t) => t.deptId === room.dept?.id).flatMap((t) => t.messages.filter((m) => m.status === "draft").map(() => t.agent)).join("|"));
  const draftsBy = (name: string) => (drafts ? drafts.split("|").filter((n) => n === name).length : 0);
  const handoffs = useStore((s) => (s.company?.handoffs ?? []).filter((h) => h.deptId === room.dept?.id && h.status === "open").map((h) => h.to).join("|"));
  const handoffsTo = (name: string) => (handoffs ? handoffs.split("|").filter((n) => n === name).length : 0);
  const depts = useStore((s) => s.company?.departments);
  // Reports waiting for this head's approval before they reach the CEO ("id|id").
  const waitingApproval = useStore((s) => (room.dept ? (s.company?.actions ?? []).filter((a) => a.approvals?.some((x) => x.deptId === room.dept!.id && x.status === "pending")).map((a) => a.id).join("|") : ""));
  const dragging = useStore((s) => !!s.wireDrag);
  // People from other teams who also work for this one (e.g. a shared strategy tracker).
  const helpers = room.dept ? (depts ?? []).flatMap((x) => x.team.filter((t) => t.supports?.includes(room.dept!.id) && t.status !== "vacant").map((t) => ({ t, home: x }))) : [];
  const deptName = (id: string) => depts?.find((x) => x.id === id);
  const inTray = useStore((s) => (room.dept ? s.company?.actions.filter((a) => a.deptId === room.dept!.id && (a.status === "queued" || a.status === "working")).length ?? 0 : 0));
  const progress = useStore((s) => {
    const w = s.working.find((x) => x.deptId === room.dept?.id);
    if (!w) return 0;
    const it = s.missions[s.missions.length - 1]?.items.find((i) => i.deliverable?.actionId === w.actionId);
    return it ? Math.min(0.97, it.shown / 2600) : 0.03;
  });
  const d = room.dept;
  const color = d?.color ?? (room.kind === "ceo" ? brand.accentColor : "#3a4566");
  const bubbleSide = room.row === "top" ? "down" : "up";
  const showWires = useStore((s) => s.showWires);

  if (room.kind === "lot") {
    return (
      <div
        className={`room lot ${pendingName ? "building" : ""}`}
        style={{ left: room.x, top: room.y, width: room.w, height: room.h }}
        onClick={() => !pendingName && setState({ modal: "newDept" })}
      >
        {pendingName ? (
          <div className="lot-inner">
            <div className="crane">🏗️</div>
            <div className="pixel small">HIRING…</div>
            <div className="lot-name">{pendingName}</div>
            <div className="progress"><span /></div>
          </div>
        ) : (
          <div className="lot-inner">
            <div className="plus">＋</div>
            <div className="pixel small">VACANT LOT</div>
            <div className="lot-sub">Hire a team through HR</div>
          </div>
        )}
      </div>
    );
  }

  const hostKey = room.kind === "ceo" ? "ceo" : d!.id;
  const fresh = d && Date.now() - Date.parse(d.createdAt) < 4000;
  const hostItem = items.get(hostKey);
  return (
    <div
      data-room={room.key}
      className={`room ${room.kind} ${active ? "active" : ""} ${selected ? "selected" : ""} ${fresh ? "fresh" : ""} row-${room.row} ${dragging ? "drop-ok" : ""}`}
      style={{ left: room.x, top: room.y, width: room.w, height: room.h, ["--c" as string]: color }}
      onClick={() => d && setState({ selected: d.id })}
      onContextMenu={(e) => {
        if (!d) return;
        e.preventDefault();
        setState({ ctxMenu: { deptId: d.id, x: e.clientX, y: e.clientY } });
      }}
    >
      <div className="floor" />
      <div className={`door ${room.row}`} />
      <div className="sign">
        <span className="sign-emoji">{room.kind === "ceo" ? "👑" : d!.emoji}</span>
        <span className="pixel">{room.kind === "ceo" ? `${brand.ceoTitle.toUpperCase()} OFFICE` : d!.name.toUpperCase()}</span>
        {helpers.map(({ t, home }) => (
          <span key={t.name} className="helper-tag" style={{ ["--c" as string]: home.color }} title={`${t.name} (${t.role}, ${home.name}) also works for this team`}>🤝 {t.name.split(" ")[0]}</span>
        ))}
        {inTray > 0 && <span className="intray" title={`${inTray} order(s) in progress or queued`}>📥{inTray}</span>}
        {d && <button className="sign-wire" title="Open the wiring board: drag to change who reports to whom and who pairs" onClick={(e) => { e.stopPropagation(); openWiring(d.id); }}>🔌</button>}
      </div>

      {/* furniture */}
      {room.kind === "ceo" ? (
        <>
          <div className="desk big" style={{ left: 30, top: room.row === "top" ? 58 : 120 }}><div className="monitor" /><div className="monitor" /></div>
          <div className="plant" style={{ right: 16, top: 52 }}>🪴</div>
          <div className="rug" />
        </>
      ) : (
        <>
          {d!.team.slice(0, 4).map((t, i) => (
            <div
              key={t.name}
              data-seat={t.status === "vacant" ? undefined : `${d!.id}|${t.name}`}
              className={`workstation ${working?.assignee === t.name ? "working" : ""} ${t.status === "vacant" ? "vacant" : ""} ${t.kind === "human" ? "human" : ""} ${t.profile ? "hire" : ""}`}
              style={{ left: 22 + i * (d!.team.length + (d!.team.length < 4 ? 1 : 0) > 3 ? 62 : 86), top: room.row === "top" ? 46 : 108 }}
              title={t.status === "vacant" ? `Vacant: ${t.role} (was ${t.name}). Click to backfill with AI.` : `${t.name} — ${t.role}${t.kind === "human" ? " (human)" : t.profile ? " (AI hire)" : ""}. Click to open their card.`}
              onClick={(e) => {
                e.stopPropagation();
                if (t.status === "vacant") return void startBackfill(d!.id, t.name);
                setState({ modal: "person", person: { deptId: d!.id, name: t.name }, personTab: draftsBy(t.name) ? "comms" : handoffsTo(t.name) ? "handoffs" : "overview" });
              }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setState({ ctxMenu: { deptId: d!.id, person: t.name, x: e.clientX, y: e.clientY } }); }}
            >
              {working?.assignee === t.name && (
                <div className="work-pop">
                  <div className="work-label">⌨️ {working.title}</div>
                  <div className="work-bar"><span style={{ width: `${Math.round(progress * 100)}%` }} /></div>
                </div>
              )}
              <div className="desk"><div className="monitor" style={{ ["--glow" as string]: t.status === "vacant" ? "#2a3350" : d!.color }} /></div>
              {t.status === "vacant" ? (
                <div className="empty-chair">🪑</div>
              ) : (
                <div className="staff" style={{ animationDelay: `${i * 0.7}s` }}>
                  <Avatar p={t} color={d!.color} size={26} />
                  {(t.kind === "human" || t.profile) && <span className="seat-tag">{t.kind === "human" ? "👤" : "✨"}</span>}
                  {t.companion && <span className="pair-tag" title={`Paired with ${t.companion}`}>🔗</span>}
                  {showWires && <span className="plug" title={`Drag to wire ${t.name.split(" ")[0]}: onto a teammate (reports to / pair), another room (also works for that team; its head approves the reports) or the CEO office`} onPointerDown={(e) => startWireDrag(e, d!.id, t.name)} onClick={(e) => e.stopPropagation()}>🔌</span>}
                  {handoffsTo(t.name) > 0 && <span className="draft-tag handoff-tag" title={`${handoffsTo(t.name)} handoff${handoffsTo(t.name) > 1 ? "s" : ""} from AI teammates waiting`}>📤{handoffsTo(t.name)}</span>}
                  {draftsBy(t.name) > 0 && <span className="draft-tag" title={`${draftsBy(t.name)} repl${draftsBy(t.name) > 1 ? "ies" : "y"} waiting for your review`}>✉️{draftsBy(t.name)}</span>}
                </div>
              )}
              {working?.assignee !== t.name && <div className="nameplate">{t.status === "vacant" ? "VACANT" : t.name.split(" ")[0]}</div>}
              {working?.assignee !== t.name && <div className="roleplate">{t.status === "vacant" ? `was ${t.name}` : t.role}{t.supports?.length && t.status !== "vacant" ? <span className="xdept" title={`Also works for ${t.supports.map((id) => deptName(id)?.name).join(", ")}`}>+ {t.supports.map((id) => `${deptName(id)?.emoji ?? ""} ${deptName(id)?.name.split(" ")[0] ?? ""}`).join(", ")}</span> : null}</div>}
            </div>
          ))}
          {d!.team.length < 4 && (
            <div
              className="workstation add-seat"
              style={{ left: 22 + d!.team.length * (d!.team.length + 1 > 3 ? 62 : 86), top: room.row === "top" ? 46 : 108 }}
              title={`Add a team member to ${d!.name}: an AI agent or a human`}
              onClick={(e) => { e.stopPropagation(); openAgentEditor(d!.id); }}
            >
              <div className="add-seat-plus">＋</div>
              <div className="nameplate">Add</div>
              <div className="roleplate">AI or human</div>
            </div>
          )}
          {d!.team.length >= 4 && d!.team.length < MAX_SEATS && (
            <button className="add-seat-chip" style={{ top: room.row === "top" ? 130 : 24 }} title={`Add a team member to ${d!.name}: an AI agent or a human (${MAX_SEATS - d!.team.length} seat${MAX_SEATS - d!.team.length > 1 ? "s" : ""} left)`}
              onClick={(e) => { e.stopPropagation(); openAgentEditor(d!.id); }}>＋ Add</button>
          )}
          {d!.team.length > 4 && (
            <div className="more-seats" style={{ top: room.row === "top" ? 30 : 92 }} title={d!.team.slice(4).map((t) => `${t.name} — ${t.role}`).join("\n")}>
              +{d!.team.length - 4}
            </div>
          )}
          <div className="plant" style={{ right: 10, top: room.row === "top" ? 140 : 40 }}>🌿</div>
        </>
      )}

      {d && showWires && <FloorWires room={room} d={d} />}

      {/* host */}
      <div data-head={room.kind === "ceo" ? undefined : d!.id} className={`host ${room.x < room.w ? "anchor-left" : ""} ${relayHere ? "crowded" : ""}`} style={{ left: room.host.x - room.x - 24, top: room.host.y - room.y - 60 }}>
        {waitingApproval && (
          <button
            className="approve-tag"
            title={`${waitingApproval.split("|").length} report(s) waiting for ${d!.head.name.split(" ")[0]}'s approval before they reach you. Click to review.`}
            onClick={(e) => { e.stopPropagation(); setState({ modal: "deliverable", viewing: waitingApproval.split("|")[0] }); }}
          >
            ✋{waitingApproval.split("|").length}
          </button>
        )}
        {room.kind === "ceo" && ceoBubble && !hostItem && <div className={`bubble ceo-q ${bubbleSide}`}>{ceoBubble}</div>}
        <Bubble item={hostItem} side={bubbleSide} />
        {room.kind !== "ceo" && d!.head.avatar ? (
          <div className="host-avatar-wrap" onClick={(e) => { e.stopPropagation(); setState({ modal: "person", person: { deptId: d!.id, name: d!.head.name }, personTab: handoffsTo(d!.head.name) ? "handoffs" : "overview" }); }}>
            <Bot color={color} variant="head" facing={1} talking={talkingKey === hostKey} />
            <span className="host-avatar"><Avatar p={{ avatar: d!.head.avatar, kind: d!.head.kind }} color={color} size={22} /></span>
          </div>
        ) : (
          <Bot
            color={color}
            variant={room.kind === "ceo" ? "ceo" : "head"}
            facing={1}
            talking={talkingKey === hostKey}
          />
        )}
        {room.kind !== "ceo" && d!.head.kind === "human" && <span className="host-tag" title={`${d!.head.name} is human. The AI desk speaks for them.`}>👤</span>}
        {room.kind !== "ceo" && handoffsTo(d!.head.name) > 0 && <span className="draft-tag handoff-tag host-handoffs" title="Handoffs waiting for the head">📤{handoffsTo(d!.head.name)}</span>}
        <div className="host-label" onContextMenu={room.kind === "ceo" ? undefined : (e) => { e.preventDefault(); e.stopPropagation(); setState({ ctxMenu: { deptId: d!.id, person: d!.head.name, x: e.clientX, y: e.clientY } }); }}>{room.kind === "ceo" ? `You · ${brand.ceoTitle}` : `${d!.head.name.split(" ")[0]} · ${d!.head.title}${d!.head.kind === "human" ? " 👤" : ""}`}</div>
      </div>
    </div>
  );
}

export function World() {
  const campus = useStore((s) => s.campus);
  const relay = useStore((s) => s.relay);
  const bubbles = useStore((s) => s.bubbles);
  const missions = useStore((s) => s.missions);
  const brand = useStore((s) => s.brand);
  const carrying = useStore((s) => s.carrying);
  const { ref, scale, box } = useFitScale(campus.width, campus.height);
  const worldRef = useRef<HTMLDivElement>(null);
  const selected = useStore((s) => s.selected);
  const showWires = useStore((s) => s.showWires);
  const zoomRoom = campus.rooms.find((r) => r.dept && r.dept.id === selected);
  const cam = camera(box, campus, scale, zoomRoom);
  const depts = useStore((s) => s.company?.departments ?? []);
  const step = (dir: number) => {
    if (!depts.length) return;
    const i = depts.findIndex((d) => d.id === selected);
    setState({ selected: depts[(i + dir + depts.length) % depts.length].id });
  };
  useEffect(() => {
    if (!selected) return;
    const k = (e: KeyboardEvent) => {
      if (document.querySelector(".modal-bg")) return;
      // Arrows still switch departments from an empty command box (it keeps focus); otherwise they move the caret.
      const t = e.target;
      const typing = (t instanceof HTMLInputElement && t.value !== "") || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
      if (e.key === "Escape") setState({ selected: null });
      else if (!typing && e.key === "ArrowRight") step(1);
      else if (!typing && e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [selected, depts]);

  const items = useMemo(() => {
    const byId = new Map(missions.flatMap((m) => m.items).map((i) => [i.msgId, i]));
    const m = new Map<string, ChatItem | undefined>();
    for (const b of bubbles) m.set(b.key, byId.get(b.msgId));
    return m;
  }, [missions, bubbles]);

  const talking = bubbles.length ? bubbles[bubbles.length - 1] : null;
  const talkingItem = talking ? items.get(talking.key) : undefined;
  const talkingKey = talkingItem && (talkingItem.shown < talkingItem.full.length || !talkingItem.ended) ? speakerKey(talkingItem.speaker) : talking?.key ?? null;
  const relayRoom = campus.rooms.find((r) => r.key === relay.room);

  return (
    <div className={`world-wrap ${zoomRoom ? "zoomed" : ""}`} ref={ref} onClick={(e) => zoomRoom && e.target === e.currentTarget && setState({ selected: null })}>
      <div className={`viewbar ${zoomRoom && box.w > 900 ? "beside-panel" : ""}`}>
        <div className="seg view-seg">
          <button className={!zoomRoom ? "on" : ""} onClick={() => setState({ selected: null })} title="Whole company (Esc)">🏢 Company</button>
          <button className={zoomRoom ? "on" : ""} disabled={!depts.length} onClick={() => !zoomRoom && depts[0] && setState({ selected: depts[0].id })} title="Zoom into a department">🏬 Department</button>
        </div>
        {zoomRoom && depts.length > 1 && <button className="btn small ghost arrow" onClick={() => step(-1)} title="Previous department (←)">◀</button>}
        <div className="dept-tabs">
          {depts.map((d) => (
            <button key={d.id} className={`dept-tab ${d.id === selected ? "on" : ""}`} style={{ ["--c" as string]: d.color }} onClick={() => setState({ selected: d.id })} title={d.head.name + ", " + d.head.title}>
              <span>{d.emoji}</span> {d.name}
            </button>
          ))}
        </div>
        {zoomRoom && depts.length > 1 && <button className="btn small ghost arrow" onClick={() => step(1)} title="Next department (→)">▶</button>}
        <div className="seg wires-seg">
          <button className={showWires ? "on" : ""} onClick={() => { localStorage.setItem("showWires", showWires ? "0" : "1"); setState({ showWires: !showWires }); }} title="Show the wiring on the floor: arrows = reports to, dashed gold = pairs, dashed colored = also works for another team (its head approves their reports). Click any wire to change it, or drag the 🔌 on a desk onto a person, a room or the CEO office.">🔌 Wires {showWires ? "on" : "off"}</button>
          <button onClick={() => openWiring(selected ?? undefined)} title="Open the wiring board to rewire by dragging">Edit wiring</button>
        </div>
      </div>
      <FloorMenuView />
      <div ref={worldRef} className={`world ${zoomRoom ? "zoomed" : ""}`} style={{ width: campus.width, height: campus.height, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.s})`, visibility: box.w ? "visible" : "hidden" }}>
        <div className="corridor" style={{ top: campus.corridorY - 48, height: 96 }}>
          <div className="carpet" />
        </div>
        {campus.rooms.map((r) => (
          <Room key={r.key} room={r} items={items} talkingKey={talkingKey} />
        ))}
        {showWires && <CampusLinks campus={campus} worldRef={worldRef} />}

        {/* Relay — the courier bot */}
        <div className="relay" style={{ transform: `translate(${relay.x - 24}px, ${relay.y - 60}px)` }}>
          {relay.thought && !items.get("relay") && <div className="thought">💭 {relay.thought}</div>}
          {!relay.walking && (
            <div className={relay.x > campus.width * 0.6 ? "anchor-right" : ""}>
              <Bubble item={items.get("relay")} side={relayRoom?.row === "top" ? "down" : "up"} />
            </div>
          )}
          <Bot color="#e8f1ff" accent={brand.primaryColor} variant="relay" badge={carrying} walking={relay.walking} talking={talkingKey === "relay"} facing={relay.facing} />
          <div className={`host-label relay-label ${relay.walking || !relayRoom ? "" : "beside"}`}>{brand.courierName}</div>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "../components/Agents";
import { Bot } from "./Bot";
import type { RoomBox } from "./layout";
import { setState, speakerKey, useStore, type ChatItem } from "./store";
import { startBackfill } from "../components/People";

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
      setScale(Math.min(1.25, Math.min((r.width - 24) / w, (r.height - 24) / h)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, h]);
  return { ref, scale, box };
}

/** Camera: fit the whole campus, or zoom into one room (leaving room on the left for the department panel). */
function camera(box: { w: number; h: number }, campus: { width: number; height: number }, scale: number, room: RoomBox | undefined) {
  if (!room || !box.w) return { x: (box.w - campus.width * scale) / 2, y: (box.h - campus.height * scale) / 2, s: scale };
  const inset = box.w > 900 ? 360 : 0; // the inspector panel is 330px wide at 14px from the left
  const aw = box.w - inset;
  const ah = box.h;
  const s = Math.min(3.2, (aw - 48) / room.w, (ah - 48) / room.h);
  return { x: inset + (aw - room.w * s) / 2 - room.x * s, y: (ah - room.h * s) / 2 - room.y * s, s };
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
      className={`room ${room.kind} ${active ? "active" : ""} ${selected ? "selected" : ""} ${fresh ? "fresh" : ""} row-${room.row}`}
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
        {inTray > 0 && <span className="intray" title={`${inTray} order(s) in progress or queued`}>📥{inTray}</span>}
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
              className={`workstation ${working?.assignee === t.name ? "working" : ""} ${t.status === "vacant" ? "vacant" : ""} ${t.kind === "human" ? "human" : ""} ${t.profile ? "hire" : ""}`}
              style={{ left: 22 + i * (d!.team.length > 3 ? 62 : 86), top: room.row === "top" ? 46 : 108 }}
              title={t.status === "vacant" ? `Vacant: ${t.role} (was ${t.name}). Click to backfill with AI.` : `${t.name} — ${t.role}${t.kind === "human" ? " (human)" : t.profile ? " (AI hire)" : ""}`}
              onClick={t.status === "vacant" ? (e) => { e.stopPropagation(); void startBackfill(d!.id, t.name); } : undefined}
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
                </div>
              )}
              {working?.assignee !== t.name && <div className="nameplate">{t.status === "vacant" ? "VACANT" : t.name.split(" ")[0]}</div>}
              {working?.assignee !== t.name && <div className="roleplate">{t.status === "vacant" ? `was ${t.name}` : t.role}</div>}
            </div>
          ))}
          {d!.team.length > 4 && (
            <div className="more-seats" style={{ top: room.row === "top" ? 30 : 92 }} title={d!.team.slice(4).map((t) => `${t.name} — ${t.role}`).join("\n")}>
              +{d!.team.length - 4}
            </div>
          )}
          <div className="plant" style={{ right: 10, top: room.row === "top" ? 140 : 40 }}>🌿</div>
        </>
      )}

      {/* host */}
      <div className={`host ${room.x < room.w ? "anchor-left" : ""} ${relayHere ? "crowded" : ""}`} style={{ left: room.host.x - room.x - 24, top: room.host.y - room.y - 60 }}>
        {room.kind === "ceo" && ceoBubble && !hostItem && <div className={`bubble ceo-q ${bubbleSide}`}>{ceoBubble}</div>}
        <Bubble item={hostItem} side={bubbleSide} />
        <Bot
          color={color}
          variant={room.kind === "ceo" ? "ceo" : "head"}
          facing={1}
          talking={talkingKey === hostKey}
        />
        <div className="host-label">{room.kind === "ceo" ? `You · ${brand.ceoTitle}` : `${d!.head.name.split(" ")[0]} · ${d!.head.title}`}</div>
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
  const selected = useStore((s) => s.selected);
  const zoomRoom = campus.rooms.find((r) => r.dept && r.dept.id === selected);
  const cam = camera(box, campus, scale, zoomRoom);
  useEffect(() => {
    if (!selected) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(".modal-bg") && setState({ selected: null });
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [selected]);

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
      {zoomRoom && (
        <button className="btn small back-campus" onClick={() => setState({ selected: null })} title="Esc">
          ← Back to campus
        </button>
      )}
      <div className={`world ${zoomRoom ? "zoomed" : ""}`} style={{ width: campus.width, height: campus.height, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.s})`, visibility: box.w ? "visible" : "hidden" }}>
        <div className="corridor" style={{ top: campus.corridorY - 48, height: 96 }}>
          <div className="carpet" />
        </div>
        {campus.rooms.map((r) => (
          <Room key={r.key} room={r} items={items} talkingKey={talkingKey} />
        ))}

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

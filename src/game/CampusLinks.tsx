// Cross-room wiring on the main floor: who also works for another team (and so whose head approves their reports),
// plus drag-to-wire. Drag the 🔌 on any desk onto a person, a head, another room or the CEO office.
import { useEffect, useState } from "react";
import type { Company, Department, Person } from "../../shared/types";
import { headIsHuman, isVacant } from "../../shared/people";
import { api } from "./api";
import { seatPoints } from "./FloorWires";
import type { Campus, RoomBox } from "./layout";
import { getState, setState, toast, useStore } from "./store";

type P = { x: number; y: number };

export interface FloorMenuOption {
  label: string;
  hint?: string;
  danger?: boolean;
  run: () => Promise<unknown> | void;
}
export interface FloorMenu {
  x: number;
  y: number;
  title: string;
  body?: string;
  options: FloorMenuOption[];
}

let setMenuFn: ((m: FloorMenu | null) => void) | null = null;
export const openFloorMenu = (m: FloorMenu | null) => setMenuFn?.(m);

const reload = async () => setState({ company: await api.company() });

async function act(fn: () => Promise<unknown>, done: string) {
  try {
    await fn();
    await reload();
    toast(done);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  }
}

const first = (n: string) => n.split(" ")[0];

/** Absolute campus position of a person's desk, or a head. */
function pointOf(campus: Campus, d: Department, name: string): P | undefined {
  const room = campus.rooms.find((r) => r.key === d.id);
  if (!room) return;
  const p = seatPoints(room, d).get(name);
  return p ? { x: room.x + p.x, y: room.y + p.y } : undefined;
}

/** Standing orders a person owns, and whether a given head approves them. */
function ownedOrders(c: Company, d: Department, p: Person) {
  return c.schedules.filter((s) => s.deptId === d.id && s.assignee === p.name);
}

/** Change whether one head approves every standing order this person owns. */
async function setApprover(c: Company, d: Department, p: Person, deptId: string, on: boolean) {
  for (const s of ownedOrders(c, d, p)) {
    const cur = s.approvers ?? [];
    const next = on ? [...new Set([d.id, ...cur, deptId])] : cur.filter((id) => id !== deptId);
    await api.updateSchedule(s.id, { approvers: next });
  }
}

/** Menu for an existing "also works for" link. */
export function linkMenu(x: number, y: number, c: Company, home: Department, p: Person, target: Department): FloorMenu {
  const orders = ownedOrders(c, home, p);
  const approving = orders.filter((s) => s.approvers?.includes(target.id));
  const human = headIsHuman(target);
  return {
    x,
    y,
    title: `🤝 ${p.name} → ${target.emoji} ${target.name}`,
    body: `${first(p.name)} sits in ${home.name} and also works for ${target.name}. ${
      orders.length
        ? approving.length
          ? `${target.head.name}${human ? " (human)" : ""} approves ${approving.map((s) => `"${s.title}"`).join(", ")} before it reaches you.${human ? ` Being human, ${first(target.head.name)} approves in the app (✋ on their desk).` : ""}`
          : `${target.head.name} does not approve ${first(p.name)}'s standing orders.`
        : `${first(p.name)} owns no standing orders yet.`
    }`,
    options: [
      ...(orders.length
        ? [
            approving.length
              ? { label: `Stop ${first(target.head.name)}'s approval`, hint: "Reports skip this head", run: () => act(() => setApprover(c, home, p, target.id, false), `${first(target.head.name)} no longer approves ${first(p.name)}'s reports.`) }
              : { label: `${first(target.head.name)} approves the reports`, hint: "Before they reach you", run: () => act(() => setApprover(c, home, p, target.id, true), `${first(target.head.name)} now approves ${first(p.name)}'s reports.`) },
          ]
        : []),
      { label: `Open ${first(p.name)}'s card`, run: () => setState({ modal: "person", person: { deptId: home.id, name: p.name }, personTab: "overview" }) },
      {
        label: "Remove this link",
        danger: true,
        hint: `${first(target.head.name)} also stops approving`,
        run: () => act(() => api.patchPerson(home.id, p.name, { supports: (p.supports ?? []).filter((id) => id !== target.id) }), `${first(p.name)} no longer works for ${target.name}.`),
      },
    ],
  };
}

/** Menu shown after dropping a wire: what the new connection should mean. */
function dropMenu(x: number, y: number, c: Company, from: { deptId: string; name: string }, target: { kind: "ceo" } | { kind: "room"; deptId: string; name?: string }): FloorMenu | null {
  const home = c.departments.find((d) => d.id === from.deptId);
  const p = home?.team.find((t) => t.name === from.name);
  if (!home || !p) return null;
  const who = first(p.name);
  if (target.kind === "ceo") {
    if (p.reportsTo === "CEO") return { x, y, title: `${who} already reports to you`, options: [{ label: `Back to ${first(home.head.name)} (head)`, run: () => act(() => api.patchPerson(home.id, p.name, { reportsTo: home.head.name }), `${who} reports to ${first(home.head.name)} again.`) }] };
    return { x, y, title: `👑 ${who} → you`, options: [{ label: `${who} reports to you (CEO)`, run: () => act(() => api.patchPerson(home.id, p.name, { reportsTo: "CEO" }), `${who} now reports to you.`) }] };
  }
  const td = c.departments.find((d) => d.id === target.deptId);
  if (!td) return null;
  if (td.id === home.id) {
    const to = target.name ?? home.head.name;
    if (to === p.name) return null;
    const isHeadTarget = to === home.head.name;
    return {
      x,
      y,
      title: `${who} → ${first(to)}`,
      options: [
        { label: `${who} reports to ${first(to)}${isHeadTarget ? " (head)" : ""}`, run: () => act(() => api.patchPerson(home.id, p.name, { reportsTo: to }), `${who} now reports to ${first(to)}.`) },
        p.companion === to
          ? { label: `Unpair ${who} and ${first(to)}`, run: () => act(() => api.patchPerson(home.id, p.name, { companion: "" }), `${who} and ${first(to)} are no longer paired.`) }
          : { label: `Pair ${who} with ${first(to)}`, hint: "Companion: peer review / next step", run: () => act(() => api.patchPerson(home.id, p.name, { companion: to }), `${who} is paired with ${first(to)}.`) },
      ],
    };
  }
  if (p.supports?.includes(td.id)) return linkMenu(x, y, c, home, p, td);
  const orders = ownedOrders(c, home, p).length;
  return {
    x,
    y,
    title: `🤝 ${who} → ${td.emoji} ${td.name}`,
    body: `${who} keeps their desk in ${home.name} and also works for ${td.name}.${orders ? ` ${td.head.name}${headIsHuman(td) ? " (human, approves in the app)" : ""} will approve ${who}'s standing orders before they reach you.` : ""}`,
    options: [
      { label: `${who} also works for ${td.name}`, run: () => act(() => api.patchPerson(home.id, p.name, { supports: [...(p.supports ?? []), td.id] }), `${who} now also works for ${td.name}.`) },
    ],
  };
}

export function CampusLinks({ campus, worldRef }: { campus: Campus; worldRef: React.RefObject<HTMLDivElement | null> }) {
  const company = useStore((s) => s.company);
  const drag = useStore((s) => s.wireDrag);
  const [cursor, setCursor] = useState<P | null>(null);

  const toCampus = (cx: number, cy: number): P | null => {
    const r = worldRef.current?.getBoundingClientRect();
    if (!r || !r.width) return null;
    const s = r.width / campus.width;
    return { x: (cx - r.left) / s, y: (cy - r.top) / s };
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => setCursor(toCampus(e.clientX, e.clientY));
    const up = (e: PointerEvent) => {
      const from = getState().wireDrag;
      setState({ wireDrag: null });
      setCursor(null);
      const c = getState().company;
      if (!from || !c) return;
      const els = document.elementsFromPoint(e.clientX, e.clientY) as HTMLElement[];
      const seat = els.map((x) => x.closest<HTMLElement>("[data-seat]")).find(Boolean);
      const head = els.map((x) => x.closest<HTMLElement>("[data-head]")).find(Boolean);
      const room = els.map((x) => x.closest<HTMLElement>("[data-room]")).find(Boolean);
      let target: Parameters<typeof dropMenu>[4] | null = null;
      if (seat) {
        const [deptId, name] = seat.dataset.seat!.split("|");
        target = { kind: "room", deptId, name };
      } else if (head) target = { kind: "room", deptId: head.dataset.head!, name: c.departments.find((d) => d.id === head.dataset.head)?.head.name };
      else if (room?.dataset.room === "ceo") target = { kind: "ceo" };
      else if (room?.dataset.room && c.departments.some((d) => d.id === room.dataset.room)) target = { kind: "room", deptId: room.dataset.room };
      if (!target) return;
      const m = dropMenu(e.clientX, e.clientY, c, from, target);
      if (m) openFloorMenu(m);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [drag]);

  if (!company) return null;
  const links: { key: string; d: string; mid: P; color: string; home: Department; p: Person; target: Department; approves: boolean }[] = [];
  for (const home of company.departments) {
    for (const p of home.team.slice(0, 4)) {
      if (isVacant(p) || !p.supports?.length) continue;
      const a = pointOf(campus, home, p.name);
      if (!a) continue;
      for (const id of p.supports) {
        const target = company.departments.find((d) => d.id === id);
        const b = target && pointOf(campus, target, target.head.name);
        if (!target || !b) continue;
        // Bend through the corridor so the link never cuts across another room's desks.
        const cy = campus.corridorY + (a.x < b.x ? -18 : 18);
        // Leave the desk from its top/bottom edge, cross the corridor, then come in beside the head (clear of their name label).
        const sx = a.x + 12;
        const sy = a.y > campus.corridorY ? a.y - 16 : a.y + 16;
        const side = b.x + 78;
        const cx = (sx + side) / 2;
        const approves = company.schedules.some((s) => s.deptId === home.id && s.assignee === p.name && s.approvers?.includes(id));
        links.push({
          key: `${p.name}>${id}`,
          d: `M${sx},${sy} C${sx},${cy} ${side},${cy} ${side},${b.y + (b.y < campus.corridorY ? 40 : -40)} Q${side},${b.y} ${b.x + 24},${b.y}`,
          mid: { x: cx, y: cy },
          color: target.color,
          home,
          p,
          target,
          approves,
        });
      }
    }
  }
  let dragLine: string | null = null;
  if (drag && cursor) {
    const d = company.departments.find((x) => x.id === drag.deptId);
    const a = d && pointOf(campus, d, drag.name);
    if (a) dragLine = `M${a.x},${a.y} L${cursor.x},${cursor.y}`;
  }
  return (
    <svg className="campus-links" width={campus.width} height={campus.height}>
      <defs>
        <marker id="cl-arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
        </marker>
      </defs>
      {links.map((l) => (
        <g
          key={l.key}
          className="cl-link"
          style={{ ["--c" as string]: l.color }}
          onClick={(e) => {
            e.stopPropagation();
            openFloorMenu(linkMenu(e.clientX, e.clientY, company, l.home, l.p, l.target));
          }}
        >
          <title>{`${l.p.name} also works for ${l.target.name}${l.approves ? `; ${l.target.head.name} approves their reports` : ""}. Click to change.`}</title>
          <path d={l.d} className="cl-hit" />
          <path d={l.d} className="cl-line" markerEnd="url(#cl-arrow)" stroke={l.color} />
          <g transform={`translate(${l.mid.x},${l.mid.y})`}>
            <rect x={-38} y={-11} width={76} height={22} rx={11} className="cl-chip" stroke={l.color} />
            <text className="cl-chip-text">🤝 {first(l.p.name)}{l.approves ? " ✔" : ""}</text>
          </g>
        </g>
      ))}
      {dragLine && <path d={dragLine} className="cl-drag" />}
    </svg>
  );
}

/** Start dragging a wire from a desk. */
export function startWireDrag(e: React.PointerEvent, deptId: string, name: string) {
  e.preventDefault();
  e.stopPropagation();
  setState({ wireDrag: { deptId, name } });
}

/** The pop-up menu shown on the floor after a drop or a click on a wire (screen coordinates). */
export function FloorMenuView() {
  const [m, setM] = useState<FloorMenu | null>(null);
  setMenuFn = setM;
  useEffect(() => {
    if (!m) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setM(null);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [m]);
  if (!m) return null;
  const left = Math.min(m.x + 8, window.innerWidth - 320);
  const top = Math.min(m.y + 8, window.innerHeight - 60 - m.options.length * 44 - (m.body ? 70 : 0));
  return (
    <div className="floor-menu-bg" onPointerDown={(e) => e.target === e.currentTarget && setM(null)}>
      <div className="floor-menu" style={{ left, top }}>
        <div className="fm-title">{m.title}</div>
        {m.body && <div className="fm-body">{m.body}</div>}
        {m.options.map((o) => (
          <button
            key={o.label}
            className={`fm-opt ${o.danger ? "danger" : ""}`}
            onClick={async () => {
              setM(null);
              await o.run();
            }}
          >
            <span>{o.label}</span>
            {o.hint && <span className="fm-hint">{o.hint}</span>}
          </button>
        ))}
        <button className="fm-opt cancel" onClick={() => setM(null)}>Cancel</button>
      </div>
    </div>
  );
}

export type { RoomBox };

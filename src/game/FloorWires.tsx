// Wiring drawn on the office floor: who reports to whom (arrows) and who works in pairs (dashed gold 🔗).
import type { Department } from "../../shared/types";
import { isVacant, managerOf } from "../../shared/people";
import type { RoomBox } from "./layout";
import { api } from "./api";
import { openFloorMenu } from "./CampusLinks";
import { setState, toast } from "./store";

const first = (n: string) => n.split(" ")[0];
async function act(fn: () => Promise<unknown>, done: string) {
  try {
    await fn();
    setState({ company: await api.company() });
    toast(done);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  }
}

/** Click on a reporting arrow: change where it points. */
function reportMenu(e: React.MouseEvent, d: Department, name: string, to: string) {
  e.stopPropagation();
  const others = d.team.filter((t) => t.name !== name && t.name !== to && !isVacant(t) && t.reportsTo !== name);
  openFloorMenu({
    x: e.clientX,
    y: e.clientY,
    title: `${first(name)} reports to ${to === "CEO" ? "you (CEO)" : first(to)}`,
    body: "Pick a new manager, or drag the 🔌 on the desk onto anyone on the floor.",
    options: [
      ...(to !== d.head.name ? [{ label: `Report to ${first(d.head.name)} (head)`, run: () => act(() => api.patchPerson(d.id, name, { reportsTo: d.head.name }), `${first(name)} reports to ${first(d.head.name)}.`) }] : []),
      ...(to !== "CEO" ? [{ label: "Report to you (CEO)", run: () => act(() => api.patchPerson(d.id, name, { reportsTo: "CEO" }), `${first(name)} now reports to you.`) }] : []),
      ...others.slice(0, 3).map((t) => ({ label: `Report to ${first(t.name)}`, hint: t.role, run: () => act(() => api.patchPerson(d.id, name, { reportsTo: t.name }), `${first(name)} reports to ${first(t.name)}.`) })),
    ],
  });
}

function pairMenu(e: React.MouseEvent, d: Department, a: string, b: string) {
  e.stopPropagation();
  openFloorMenu({
    x: e.clientX,
    y: e.clientY,
    title: `🔗 ${first(a)} + ${first(b)}`,
    body: "Companions: an AI companion peer-reviews the work; a human companion gets the next step.",
    options: [{ label: "Unpair them", danger: true, run: () => act(() => api.patchPerson(d.id, a, { companion: "" }), `${first(a)} and ${first(b)} are no longer paired.`) }],
  });
}

type P = { x: number; y: number };

/** Where each person sits inside the room (room-local px). Mirrors the workstation/host layout in World.tsx. */
export function seatPoints(room: RoomBox, d: Department): Map<string, P> {
  const pts = new Map<string, P>();
  const n = d.team.length;
  const step = n + (n < 4 ? 1 : 0) > 3 ? 62 : 86;
  const top = room.row === "top" ? 46 : 108;
  d.team.slice(0, 4).forEach((t, i) => pts.set(t.name, { x: 22 + i * step + 35, y: top + 22 }));
  pts.set(d.head.name, { x: room.host.x - room.x, y: room.host.y - room.y - 30 });
  return pts;
}

/** Pull both ends in so arrows and lines stop at the sprite edge instead of under it. */
function trim(a: P, b: P, ra: number, rb: number): [P, P] {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  return [{ x: a.x + ux * ra, y: a.y + uy * ra }, { x: b.x - ux * rb, y: b.y - uy * rb }];
}

function curve(a: P, b: P, bend: number): { d: string; mid: P } {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const cx = mx - (dy / len) * bend, cy = my + (dx / len) * bend;
  return { d: `M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`, mid: { x: (a.x + 2 * cx + b.x) / 4, y: (a.y + 2 * cy + b.y) / 4 } };
}

export function FloorWires({ room, d }: { room: RoomBox; d: Department }) {
  const pts = seatPoints(room, d);
  const id = `fw-${d.id}`;
  const reports: { key: string; d: string; def: boolean; toCeo?: P; to: string }[] = [];
  const pairs: { key: string; d: string; mid: P; a: string; b: string }[] = [];
  const seen = new Set<string>();
  for (const t of d.team.slice(0, 4)) {
    if (isVacant(t)) continue;
    const a = pts.get(t.name)!;
    const m = managerOf(d, t);
    const def = !t.reportsTo || t.reportsTo === d.head.name;
    if (m === "CEO") {
      // Straight up and out through the door side: "reports to the CEO".
      const out = { x: a.x, y: room.row === "top" ? room.h + 6 : -6 };
      const [s, e] = trim(a, out, 18, 0);
      reports.push({ key: t.name, d: `M${s.x},${s.y} L${e.x},${e.y}`, def: false, toCeo: e, to: "CEO" });
    } else {
      const b = pts.get(m) ?? pts.get(d.head.name)!;
      const [s, e] = trim(a, b, 16, 26);
      reports.push({ key: t.name, d: curve(s, e, m === d.head.name ? 0 : 22).d, def, to: pts.has(m) ? m : d.head.name });
    }
    const c = t.companion;
    if (c && pts.has(c) && (c === d.head.name || !isVacant(d.team.find((x) => x.name === c)!))) {
      const k = [t.name, c].sort().join("|");
      if (seen.has(k)) continue;
      seen.add(k);
      const [s, e] = trim(a, pts.get(c)!, 18, 18);
      const sameRow = Math.abs(s.y - e.y) < 8;
      pairs.push({ key: k, a: t.name, b: c, ...curve(s, e, sameRow ? (room.row === "top" ? -30 : 30) : 26) });
    }
  }
  return (
    <svg className="floor-wires" width={room.w} height={room.h} style={{ ["--c" as string]: d.color }}>
      <defs>
        <marker id={id} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill={d.color} />
        </marker>
      </defs>
      {reports.map((r) => (
        <g key={r.key} onClick={(e) => reportMenu(e, d, r.key, r.to)}>
          <title>{`${r.key} reports to ${r.to === "CEO" ? "the CEO" : r.to}. Click to change.`}</title>
          <path d={r.d} className="fw-hit" />
          <path d={r.d} className={`fw-line ${r.def ? "def" : "custom"}`} markerEnd={`url(#${id})`} />
          {r.toCeo && <text x={r.toCeo.x} y={r.toCeo.y + (room.row === "top" ? -8 : 14)} className="fw-ceo">👑</text>}
        </g>
      ))}
      {pairs.map((p) => (
        <g key={p.key} onClick={(e) => pairMenu(e, d, p.a, p.b)}>
          <path d={p.d} className="fw-hit" />
          <path d={p.d} className="fw-pair" />
          <text x={p.mid.x} y={p.mid.y} className="fw-chip">🔗</text>
        </g>
      ))}
    </svg>
  );
}

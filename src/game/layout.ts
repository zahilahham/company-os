// Campus geometry: two rows of offices separated by a corridor.
// The CEO office sits in the middle of the top row. Every room has a door
// on the corridor side, so any path is: spot -> door -> corridor -> door -> spot.

import type { Department } from "../../shared/types";

export const ROOM_W = 280;
export const ROOM_H = 230;
export const GAP = 22;
export const CORRIDOR = 96;
export const MARGIN = 28;

export interface Pt {
  x: number;
  y: number;
}

export interface RoomBox {
  key: string; // "ceo", dept id, or "lot-N"
  kind: "ceo" | "dept" | "lot";
  dept?: Department;
  x: number;
  y: number;
  w: number;
  h: number;
  row: "top" | "bottom";
  door: Pt; // point just outside the door, on the corridor edge
  spot: Pt; // where Relay stands when visiting
  host: Pt; // where the host (head / CEO) stands
}

export interface Campus {
  width: number;
  height: number;
  corridorY: number;
  rooms: RoomBox[];
}

export function buildCampus(depts: Department[], pending: number): Campus {
  const needed = 1 + depts.length + pending + 1; // ceo + depts + constructing + one vacant lot
  const cols = Math.max(3, Math.ceil(needed / 2));
  const width = MARGIN * 2 + cols * ROOM_W + (cols - 1) * GAP;
  const height = MARGIN * 2 + ROOM_H * 2 + CORRIDOR;
  const corridorY = MARGIN + ROOM_H + CORRIDOR / 2;
  const ceoCol = Math.floor((cols - 1) / 2);

  // Slot order: top row (excluding CEO) outward from the center, then bottom row from the center.
  const order = (n: number, center: number) =>
    Array.from({ length: n }, (_, i) => i).sort((a, b) => Math.abs(a - center) - Math.abs(b - center) || a - b);
  const slots: { col: number; row: "top" | "bottom" }[] = [
    ...order(cols, ceoCol).filter((c) => c !== ceoCol).map((col) => ({ col, row: "top" as const })),
    ...order(cols, ceoCol).map((col) => ({ col, row: "bottom" as const })),
  ];

  const box = (col: number, row: "top" | "bottom") => {
    const x = MARGIN + col * (ROOM_W + GAP);
    const y = row === "top" ? MARGIN : MARGIN + ROOM_H + CORRIDOR;
    const cx = x + ROOM_W / 2;
    const doorY = row === "top" ? y + ROOM_H : y;
    const inner = row === "top" ? y + ROOM_H - 62 : y + 70;
    return {
      x, y, w: ROOM_W, h: ROOM_H, row,
      door: { x: cx, y: row === "top" ? doorY + 14 : doorY - 14 },
      host: { x: cx - 34, y: inner },
      spot: { x: cx + 34, y: inner },
    };
  };

  const rooms: RoomBox[] = [{ key: "ceo", kind: "ceo", ...box(ceoCol, "top") }];
  const items: Omit<RoomBox, "x" | "y" | "w" | "h" | "row" | "door" | "spot" | "host">[] = [
    ...depts.map((d) => ({ key: d.id, kind: "dept" as const, dept: d })),
    ...Array.from({ length: pending + 1 }, (_, i) => ({ key: `lot-${i}`, kind: "lot" as const })),
  ];
  items.forEach((it, i) => {
    const s = slots[i];
    if (s) rooms.push({ ...it, ...box(s.col, s.row) });
  });
  return { width, height, corridorY, rooms };
}

/** Waypoints for walking from one room's standing spot to another's. */
export function pathBetween(campus: Campus, from: Pt, fromRoom: RoomBox | undefined, toRoom: RoomBox): Pt[] {
  const y = campus.corridorY;
  const pts: Pt[] = [];
  if (fromRoom && fromRoom.key === toRoom.key) return [toRoom.spot];
  if (fromRoom) {
    pts.push({ x: fromRoom.door.x, y: from.y }); // line up with own door
    pts.push(fromRoom.door);
    pts.push({ x: fromRoom.door.x, y });
  } else {
    pts.push({ x: from.x, y });
  }
  pts.push({ x: toRoom.door.x, y });
  pts.push(toRoom.door);
  pts.push({ x: toRoom.door.x, y: toRoom.spot.y });
  pts.push(toRoom.spot);
  return pts;
}

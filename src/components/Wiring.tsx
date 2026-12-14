// Wiring board: see and change who reports to whom and who works in pairs, by dragging wires between people.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Department, Person } from "../../shared/types";
import { headAsPerson, isVacant, managerOf } from "../../shared/people";
import { api } from "../game/api";
import { setState, toast, useStore } from "../game/store";
import { Avatar } from "./Agents";

const NODE_W = 172;
const NODE_H = 64;
const ROW_H = 132;
const TOP = 24;

type NodeKind = "ceo" | "head" | "member";
interface WNode { id: string; kind: NodeKind; p: Person; x: number; y: number; depth: number }
interface Wire { key: string; type: "reports" | "companion"; from: string; to: string; isDefault?: boolean }
interface Drag { from: string; x: number; y: number; over?: string }
interface Drop { from: string; to: string; x: number; y: number }

const first = (n: string) => (n === "CEO" ? "you" : n.split(" ")[0]);
const icon = (p: Person) => (p.kind === "human" ? "👤" : "🤖");

function layout(d: Department, ceoTitle: string): { nodes: WNode[]; width: number; height: number } {
  const head = headAsPerson(d);
  const depthOf = new Map<string, number>([["CEO", 0], [head.name, 1]]);
  const depth = (p: Person, seen = new Set<string>()): number => {
    if (depthOf.has(p.name)) return depthOf.get(p.name)!;
    const m = managerOf(d, p);
    const mgr = m === "CEO" ? undefined : d.team.find((t) => t.name === m);
    let v: number;
    if (m === "CEO") v = 1;
    else if (!mgr || seen.has(p.name)) v = 2;
    else v = depth(mgr, new Set(seen).add(p.name)) + 1;
    depthOf.set(p.name, Math.min(v, 6));
    return depthOf.get(p.name)!;
  };
  d.team.forEach((t) => depth(t));
  const rows: Person[][] = [];
  const ceo: Person = { name: "CEO", role: ceoTitle, kind: "human" };
  rows[0] = [ceo];
  rows[1] = [head];
  for (const t of d.team) (rows[depthOf.get(t.name)!] ??= []).push(t);
  // Order each row under its managers so wires cross as little as possible.
  const order = new Map<string, number>();
  rows.forEach((row, i) => {
    if (i > 0) row.sort((a, b) => (order.get(a === head ? "CEO" : managerOf(d, a)) ?? 0) - (order.get(b === head ? "CEO" : managerOf(d, b)) ?? 0));
    row.forEach((p, j) => order.set(p.name, j / Math.max(1, row.length)));
  });
  const widest = Math.max(...rows.filter(Boolean).map((r) => r.length));
  const width = Math.max(760, widest * (NODE_W + 36));
  const nodes: WNode[] = [];
  rows.forEach((row, i) => row?.forEach((p, j) => nodes.push({
    id: p.name,
    kind: i === 0 ? "ceo" : p === head ? "head" : "member",
    p,
    depth: i,
    x: (width * (j + 0.5)) / row.length,
    y: TOP + i * ROW_H,
  })));
  return { nodes, width, height: TOP + rows.length * ROW_H - ROW_H + NODE_H + 70 };
}

function wiresOf(d: Department): Wire[] {
  const out: Wire[] = [{ key: `r:${d.head.name}`, type: "reports", from: d.head.name, to: "CEO", isDefault: true }];
  const live = (n?: string) => !!n && (n === d.head.name || d.team.some((t) => t.name === n && !isVacant(t)));
  const pairs = new Set<string>();
  for (const t of d.team) {
    if (isVacant(t)) continue;
    const m = managerOf(d, t);
    out.push({ key: `r:${t.name}`, type: "reports", from: t.name, to: m === "CEO" || live(m) ? m : d.head.name, isDefault: !t.reportsTo || t.reportsTo === d.head.name });
    if (t.companion && t.companion !== t.name && live(t.companion)) {
      const k = [t.name, t.companion].sort().join("|");
      if (!pairs.has(k)) {
        pairs.add(k);
        out.push({ key: `c:${k}`, type: "companion", from: t.name, to: t.companion });
      }
    }
  }
  return out;
}

/** What a wire changes in how the work flows, in plain words. */
function explain(d: Department, w: Wire): string[] {
  const p = (n: string) => (n === "CEO" ? undefined : n === d.head.name ? headAsPerson(d) : d.team.find((t) => t.name === n));
  const a = p(w.from)!;
  if (w.type === "reports") {
    const to = p(w.to);
    const lines = [`${icon(a)} ${a.name} escalates refunds, discounts, legal, cancellations and decisions to ${w.to === "CEO" ? "you (CEO)" : `${icon(to!)} ${to!.name}`}.`];
    if (to?.kind === "human") lines.push(`${first(to.name)} is human, so each escalation arrives as a "Decide: …" handoff written for their AI tool.`);
    if (w.isDefault && w.from !== d.head.name) lines.push("This is the default line (everyone reports to the head). Drag from the plug to rewire.");
    if (w.from === d.head.name) lines.push("Heads always report to you.");
    return lines;
  }
  const b = p(w.to)!;
  const side = (worker: Person, mate: Person) => {
    if (worker.kind === "human" || worker === headAsPerson(d) || worker.name === d.head.name) return "";
    return mate.kind === "human"
      ? `👤 ${mate.name} gets ${first(worker.name)}'s next step after every delivery, written for their AI tool.`
      : `🤖 ${mate.name} peer-reviews ${first(worker.name)}'s work against the brief before sign-off (one rework if it falls short).`;
  };
  return [side(a, b), side(b, a)].filter(Boolean).concat(["Companions are mutual: one pair per person (the head can pair with several)."]);
}

function wirePath(a: WNode, b: WNode, type: Wire["type"]): { d: string; mx: number; my: number } {
  if (type === "reports") {
    const x1 = a.x, y1 = a.y, x2 = b.x, y2 = b.y + NODE_H;
    const bend = Math.max(36, (y1 - y2) / 2);
    return { d: `M${x1},${y1} C${x1},${y1 - bend} ${x2},${y2 + bend} ${x2},${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
  }
  const x1 = a.x, y1 = a.y + NODE_H, x2 = b.x, y2 = b.y + NODE_H;
  const cy = Math.max(y1, y2) + 46;
  return { d: `M${x1},${y1} Q${(x1 + x2) / 2},${cy} ${x2},${y2}`, mx: (x1 + x2) / 2, my: (Math.max(y1, y2) + cy) / 2 + 2 };
}

/** The options a drop from one person onto another offers. */
function dropOptions(d: Department, from: string, to: string): { label: string; hint: string; disabled?: string; run: () => Promise<Department> }[] {
  const head = d.head.name;
  const member = (n: string) => d.team.find((t) => t.name === n);
  const src = from === head ? headAsPerson(d) : member(from);
  const tgt = to === "CEO" ? undefined : to === head ? headAsPerson(d) : member(to);
  if (!src || from === to) return [];
  const opts: ReturnType<typeof dropOptions> = [];
  if (from !== head) {
    const loop = tgt && to !== head && member(to)?.reportsTo === from;
    opts.push({
      label: `⬆ ${first(from)} reports to ${to === "CEO" ? "you (CEO)" : first(to)}`,
      hint: tgt?.kind === "human" ? "Escalations become handoffs to decide." : "Escalations go here.",
      disabled: managerOf(d, src) === to ? "Already wired" : loop ? `${first(to)} reports to ${first(from)}: that would be a loop` : undefined,
      run: () => api.patchPerson(d.id, from, { reportsTo: to }),
    });
  } else if (tgt && to !== "CEO") {
    opts.push({
      label: `⬆ ${first(to)} reports to ${first(head)}`,
      hint: "Back to the default line.",
      disabled: managerOf(d, tgt) === head ? "Already wired" : undefined,
      run: () => api.patchPerson(d.id, to, { reportsTo: head }),
    });
  }
  if (tgt) {
    const owner = from === head ? to : from; // companion is stored on the team member
    const other = from === head ? from : to;
    const already = member(owner)?.companion === other;
    opts.push({
      label: `🔗 Pair ${first(from)} with ${first(to)}`,
      hint: tgt.kind === "human" || src.kind === "human" ? "The human gets the next step after each delivery." : "They peer-review each other's work.",
      disabled: already ? "Already paired" : undefined,
      run: () => api.patchPerson(d.id, owner, { companion: other }),
    });
  }
  return opts;
}

export function WiringModal() {
  const company = useStore((s) => s.company);
  const brand = useStore((s) => s.brand);
  const wiringFor = useStore((s) => s.wiringFor);
  const depts = company?.departments ?? [];
  const dept = depts.find((d) => d.id === wiringFor) ?? depts[0];
  const [drag, setDrag] = useState<Drag | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const close = () => setState({ modal: null });

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (drop || sel) { setDrop(null); setSel(null); } else close();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [drop, sel]);
  useEffect(() => { setSel(null); setDrop(null); }, [dept?.id]);

  const { nodes, width, height } = useMemo(() => (dept ? layout(dept, brand.ceoTitle || "CEO") : { nodes: [], width: 760, height: 300 }), [dept, brand.ceoTitle]);
  const wires = useMemo(() => (dept ? wiresOf(dept) : []), [dept]);
  if (!company || !dept) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect(); // already includes scrolling and centering
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const hit = (x: number, y: number) => nodes.find((n) => x >= n.x - NODE_W / 2 && x <= n.x + NODE_W / 2 && y >= n.y && y <= n.y + NODE_H);

  const apply = async (run: () => Promise<Department>, ok: string) => {
    setBusy(true);
    try {
      const d = await run();
      setState((s) => (s.company ? { company: { ...s.company, departments: s.company.departments.map((x) => (x.id === d.id ? d : x)) } } : {}));
      toast(ok);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't change the wiring");
    } finally {
      setBusy(false);
      setDrop(null);
      setSel(null);
    }
  };

  const startDrag = (n: WNode) => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (n.kind === "ceo" || isVacant(n.p)) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setSel(null);
    setDrop(null);
    setDrag({ from: n.id, ...local(e) });
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const pt = local(e);
    const over = hit(pt.x, pt.y);
    setDrag({ ...drag, ...pt, over: over && over.id !== drag.from && !isVacant(over.p) ? over.id : undefined });
  };
  const onUp = (e: React.PointerEvent) => {
    if (!drag) return;
    const pt = local(e);
    const over = hit(pt.x, pt.y);
    setDrag(null);
    if (!over || over.id === drag.from) return;
    if (isVacant(over.p)) return toast(`${over.p.role}: that seat is vacant.`);
    if (drag.from === dept.head.name && over.kind === "ceo") return toast("The head always reports to you.");
    setDrop({ from: drag.from, to: over.id, x: pt.x, y: pt.y });
  };

  const selWire = wires.find((w) => w.key === sel);
  const dragFrom = drag ? byId.get(drag.from) : undefined;
  const opts = drop ? dropOptions(dept, drop.from, drop.to) : [];
  const nReports = wires.filter((w) => w.type === "reports" && !w.isDefault).length;
  const nPairs = wires.filter((w) => w.type === "companion").length;

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal office wiring-modal" style={{ ["--c" as string]: dept.color }}>
        <div className="office-head">
          <div className="modal-title pixel">🔌 WIRING</div>
          <button className="x" onClick={close}>✕</button>
        </div>
        <div className="office-tabs">
          {depts.map((d) => (
            <button key={d.id} className={d.id === dept.id ? "on" : ""} onClick={() => setState({ wiringFor: d.id })}>
              {d.emoji} {d.name}
            </button>
          ))}
        </div>
        <div className="wiring-bar">
          <span className="wl"><i className="wl-reports" /> Reports to <small className="muted">(escalations)</small></span>
          <span className="wl"><i className="wl-pair" /> Companion <small className="muted">(peer review / next step)</small></span>
          <span className="muted small" style={{ flex: 1, textAlign: "right" }}>
            Drag from a <b className="plug-dot">●</b> plug onto someone to wire them. Click a wire to see what it does or cut it. {nReports} custom line{nReports === 1 ? "" : "s"}, {nPairs} pair{nPairs === 1 ? "" : "s"}.
          </span>
        </div>
        <div className="wiring-board" onPointerMove={onMove} onPointerUp={onUp} onPointerDown={() => { setSel(null); setDrop(null); }}>
          <div className="wiring-canvas" ref={canvas} style={{ width, height }}>
            <svg width={width} height={height} className="wiring-svg">
              <defs>
                <marker id="warrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="var(--c)" />
                </marker>
              </defs>
              {wires.map((w) => {
                const a = byId.get(w.from), b = byId.get(w.to);
                if (!a || !b) return null;
                const { d: path, mx, my } = wirePath(a, b, w.type);
                const on = sel === w.key;
                const cls = `wire ${w.type} ${w.isDefault ? "default" : ""} ${on ? "on" : ""}`;
                return (
                  <g key={w.key} className={cls}>
                    <path d={path} className="wire-line" markerEnd={w.type === "reports" ? "url(#warrow)" : undefined} />
                    <path d={path} className="wire-hit" onPointerDown={(e) => { e.stopPropagation(); setDrop(null); setSel(on ? null : w.key); }} />
                    {w.type === "companion" && <text x={mx} y={my} className="wire-chip">🔗</text>}
                  </g>
                );
              })}
              {drag && dragFrom && (
                <path className="wire live" d={`M${dragFrom.x},${dragFrom.y + NODE_H} C${dragFrom.x},${dragFrom.y + NODE_H + 60} ${drag.x},${drag.y - 60} ${drag.x},${drag.y}`} />
              )}
            </svg>
            {nodes.map((n) => {
              const vacant = isVacant(n.p);
              const linked = selWire && (selWire.from === n.id || selWire.to === n.id);
              return (
                <div
                  key={n.id}
                  className={`wnode ${n.kind} ${vacant ? "vacant" : ""} ${drag?.over === n.id ? "target" : ""} ${drag?.from === n.id ? "source" : ""} ${linked ? "linked" : ""}`}
                  style={{ left: n.x - NODE_W / 2, top: n.y, width: NODE_W, height: NODE_H }}
                  onDoubleClick={() => n.kind !== "ceo" && !vacant && setState({ modal: "person", person: { deptId: dept.id, name: n.id }, personTab: "overview" })}
                  title={n.kind === "ceo" ? "You" : vacant ? "Vacant seat" : "Double-click to open their card"}
                >
                  <span className="wnode-av">{n.kind === "ceo" ? <span className="wnode-crown">👑</span> : <Avatar p={n.p} color={dept.color} size={30} />}</span>
                  <span className="wnode-txt">
                    <b>{n.kind === "ceo" ? `You · ${n.p.role}` : vacant ? "Vacant seat" : n.p.name}</b>
                    <small>{n.kind === "head" ? "Head · " : ""}{n.kind !== "ceo" && !vacant ? `${icon(n.p)} ` : ""}{vacant ? `was ${n.p.name} · ${n.p.role}` : n.kind === "ceo" ? "Everyone ends up here" : n.p.role}</small>
                  </span>
                  {n.kind !== "ceo" && !vacant && <span className="plug" onPointerDown={startDrag(n)} title={`Drag to wire ${first(n.id)}`} />}
                </div>
              );
            })}
            {drop && (
              <div className="wire-menu" style={{ left: Math.max(8, Math.min(drop.x - 145, width - 298)), top: Math.max(8, Math.min(drop.y + 12, height - 180)) }} onPointerDown={(e) => e.stopPropagation()}>
                <div className="ctx-title">Wire {first(drop.from)} → {first(drop.to)}</div>
                {opts.length === 0 && <div className="muted small" style={{ padding: "4px 8px" }}>Nothing to wire here.</div>}
                {opts.map((o) => (
                  <button key={o.label} disabled={!!o.disabled || busy} onClick={() => apply(o.run, `Wired: ${o.label.slice(2)}.`)}>
                    <span>{o.label}</span>
                    <small>{o.disabled ?? o.hint}</small>
                  </button>
                ))}
                <button className="cancel" onClick={() => setDrop(null)}><small>Cancel</small></button>
              </div>
            )}
          </div>
        </div>
        <div className={`wiring-detail ${selWire ? "on" : ""}`}>
          {selWire ? (
            <>
              <div style={{ flex: 1 }}>
                <b>{selWire.type === "reports" ? `⬆ ${first(selWire.from)} reports to ${first(selWire.to)}` : `🔗 ${first(selWire.from)} ⇄ ${first(selWire.to)}`}</b>
                {explain(dept, selWire).map((l) => <div key={l} className="small">{l}</div>)}
              </div>
              {selWire.type === "companion" && (
                <button className="btn small danger" disabled={busy} onClick={() => apply(() => api.patchPerson(dept.id, dept.team.some((t) => t.name === selWire.from && t.companion === selWire.to) ? selWire.from : selWire.to, { companion: "" }), "Pair disconnected.")}>✂ Cut pair</button>
              )}
              {selWire.type === "reports" && !selWire.isDefault && (
                <button className="btn small danger" disabled={busy} onClick={() => apply(() => api.patchPerson(dept.id, selWire.from, { reportsTo: dept.head.name }), `${first(selWire.from)} reports to ${first(dept.head.name)} again.`)}>✂ Cut (back to head)</button>
              )}
            </>
          ) : (
            <span className="muted small">
              Wiring changes how work flows: escalations follow the <b>reports to</b> lines; after every delivery, an AI companion peer-reviews it and a human companion gets the next step. Every change is written to the audit log.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function openWiring(deptId?: string) {
  setState({ modal: "wiring", wiringFor: deptId ?? null, ctxMenu: null, selected: null });
}

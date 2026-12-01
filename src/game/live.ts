// Live updates from the server: standing orders running in the background, inbox items, budget alerts.
import type { LiveEvent } from "../../shared/types";
import { api } from "./api";
import { getState, setState, toast } from "./store";

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function refresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    try {
      setState({ company: await api.company() });
    } catch {
      /* server restarting */
    }
  }, 200);
}

export function connectLive() {
  const es = new EventSource("/api/events");
  es.onmessage = (m) => {
    let ev: LiveEvent;
    try {
      ev = JSON.parse(m.data);
    } catch {
      return;
    }
    switch (ev.type) {
      case "changed":
        refresh();
        break;
      case "inbox":
        refresh();
        toast(`📥 ${ev.item.title}`);
        break;
      case "bg":
        setState({ bg: ev.running ? { title: ev.title ?? "Standing order", deptId: ev.deptId } : null });
        if (!ev.running) setState((s) => ({ working: s.busy ? s.working : [] }));
        break;
      case "work_start":
        if (getState().busy) break; // the client's own mission animates its desks
        setState((s) => ({
          working: [...s.working.filter((w) => w.actionId !== ev.actionId), { deptId: ev.deptId, assignee: ev.assignee, title: ev.title, actionId: ev.actionId }],
        }));
        break;
      case "work_end":
        if (getState().busy) break;
        setTimeout(() => setState((s) => ({ working: s.working.filter((w) => w.actionId !== ev.actionId) })), 1500);
        break;
    }
  };
  // EventSource reconnects by itself; refresh once it does, in case we missed something.
  es.onopen = () => refresh();
  return () => es.close();
}

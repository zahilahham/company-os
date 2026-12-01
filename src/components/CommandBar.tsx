import { runMission, runOrder } from "../game/director";
import { setState, useStore } from "../game/store";

const IDEAS = [
  "Should we launch a mobile app this quarter?",
  "How much should we budget for hiring 3 engineers?",
  "What are the legal risks of collecting customer data?",
  "Plan a product launch campaign for next month",
];

const ORDER_IDEAS = [
  "@Finance: build a launch budget with exchange rates, then email our customers the launch plan",
  "Draft a launch announcement email to our customers",
  "Buy 3 laptops for new hires ($1,800), then create an onboarding checklist",
  "Write a job description for a senior engineer",
];

export function CommandBar() {
  const mode = useStore((s) => s.mode);
  const q = useStore((s) => s.draft);
  const setQ = (draft: string) => setState({ draft });
  const busy = useStore((s) => s.busy);
  const courier = useStore((s) => s.brand.courierName);
  const n = useStore((s) => s.company?.departments.length ?? 0);

  const send = (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    setQ("");
    if (mode === "order") void runOrder(t);
    else void runMission(t);
  };

  return (
    <div className="command">
      {n > 0 && !busy && (
        <div className="ideas">
          {(mode === "order" ? ORDER_IDEAS : IDEAS).map((i) => (
            <button key={i} onClick={() => send(i)}>{i}</button>
          ))}
        </div>
      )}
      <form
        className="command-row"
        onSubmit={(e) => {
          e.preventDefault();
          send(q);
        }}
      >
        <button type="button" className="btn build" onClick={() => setState({ modal: "newDept" })}>
          🧑‍💼 <span>Hire a team</span>
        </button>
        <div className="seg mode-toggle" title="Ask = get advice from departments. Order = have a department produce real work.">
          <button type="button" className={mode === "ask" ? "on" : ""} onClick={() => setState({ mode: "ask" })}>❓ Ask</button>
          <button type="button" className={mode === "order" ? "on order" : ""} onClick={() => setState({ mode: "order" })}>⚡ Order</button>
        </div>
        <input
          className={mode === "order" ? "order" : ""}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={
            busy
              ? `${courier} is out on a mission…`
              : !n
                ? "Build your first department, then ask it anything…"
                : mode === "order"
                  ? "Give an order, e.g. “Draft a pricing page for our premium plan”…"
                  : "Ask your company anything…"
          }
          disabled={busy}
          autoFocus
        />
        <button className="btn send" disabled={busy || !q.trim()}>
          {busy ? <span className="spinner" /> : mode === "order" ? "Order ⚡" : "Send ▸"}
        </button>
      </form>
    </div>
  );
}

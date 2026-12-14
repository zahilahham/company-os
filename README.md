# Company OS

A game-like view of an AI company. You are the CEO. Each department you build is staffed by a Claude-powered head (with their own persona, team and memory). When you ask a question, **Relay**, your chief-of-staff bot, walks across the campus to the right department(s), and you watch the conversation happen live: speech bubbles on the floor, and the full transcript in the comms log. Relay then walks back and gives you a report.

## Run

```bash
npm install
cp .env.example .env      # add ANTHROPIC_API_KEY (without one the app runs in DEMO mode)
npm run dev               # API on :8787, UI on http://localhost:5173
```

Production: `npm run build && npm start` (Express serves `dist/`).

`npm run demo` always uses the scripted demo engine, even when an API key is set.

## White label

Branding covers the product name, tagline, logo image or text mark, primary and accent colors, the courier bot's name and title, and the CEO's title.

- **Per deployment:** edit `brand.json` at the project root (one per customer).
- **Per install, at runtime:** click 🎨 in the top bar. Changes preview live and are saved to `data/brand.json`, which overrides `brand.json`. "Restore defaults" removes those overrides.
- The courier name is also passed to the agents' prompts, so department heads address the bot by its branded name.
- "Powered by CompanyOS" is optional and only shows when the product has been renamed.

## How a mission works

1. **Route**: Relay (Claude, structured output) picks 1–3 departments and writes what it will ask each one. Address a department directly with `@Finance: ...`.
2. **Visit**: for each department, Relay walks the corridor to its office. The department head answers in character, streamed. Heads see what earlier departments said, so they can build on it or push back.
3. **Follow-up** (Thorough mode): Relay decides whether one pointed follow-up is worth asking.
4. **Report**: Relay walks back to the CEO office and streams a decision-ready summary.

## Actions: when the CEO wants something done

Asking gets you advice. **Actions** get you work.

- **Proposed actions:** after every report, Relay proposes 1-4 concrete work items (owner department, deliverable type, brief). They appear under the report and on the **Actions** tab. ✓ Approve or Dismiss each one, or use "Approve all".
- **Direct orders:** switch the command bar to **⚡ Order** and give an instruction, e.g. `@Finance: build a 6-month budget for the Dubai launch`. Relay files it with the best-fit department and runs it right away. Each department's inspector also has a "Give order" button.
- **Execution:** approved actions run one at a time. Relay walks the order to the department (📋), and the head acknowledges it and assigns a named team member. That person's desk lights up with a progress bar while the deliverable streams into the comms log. The head signs off, and Relay carries the document (📄) back to your office.
- **Deliverables:** open any finished action to read the full document. You can copy it, download it as `.md`, or **Request changes**: your notes go back to the same department, which produces a revised version.
- Departments remember work they delivered. The 📥 badge on an office sign shows queued work, and the HUD counts deliveries.

Actions produce written work products: plans, drafts, budgets, specs, emails, checklists. Nothing is sent or executed outside the app.

Each department remembers its last 12 missions, so it stays consistent over time. State lives in `data/company.json`.

## Hiring: People & HR builds the company

A new company starts with one department, **People & HR** (Grace Mensah, Chief People Officer). It recruits every other team and can't be dissolved.

1. Click **🧑‍💼 Hire a team** (or a vacant lot, or "Hire a team" in HR's panel). Describe the team you need, or paste a full job description.
2. Zippy takes it to HR; Tom (Talent Partner) opens a requisition and HR returns a **shortlist with one candidate per seniority level**.
3. **Seniority = model.** Junior → Claude Haiku 5.5 (low effort, $2 cap), Mid-level → Sonnet 5.5 ($5), Senior → Opus 5.5 ($10), Principal → Fable 5.2 (high effort, $25). Each card shows the rough cost per order.
4. Pick one: the department opens with that head, their team, and the matching agent harness (editable later). "Pass on all" closes the shortlist.

## People: backfill a missing person with an AI employee

Full walkthrough and demo script: [docs/POC.md](docs/POC.md).

- **Seats:** each team member is 🤖 AI or 👤 human (＋ Add person in the department panel). Humans appear in the org chart but never get AI work.
- **Someone leaves:** open their card → 🚪 Mark as left. The desk shows VACANT and the inbox flags it.
- **Backfill with AI:** an HR team member interviews you about the job: purpose, reporting line, recurring duties with timing, outputs, tools, stakeholders, quality bar, decides vs escalates, and handover. You can paste a JD or handover notes instead. HR then drafts a role profile you can edit, including the hire's seniority (= model).
- **Onboard:** the AI hire takes the desk. Their duties become standing orders they own, and they write a first-week plan that their head reviews.
- **Engaged:** orders can be addressed to them, and you can message them directly. Requests become their orders; out-of-authority asks are escalated to their manager. Their card shows the onboarding checklist, profile, work, first-time-right rate and cost. CEO office → 👥 People shows the org chart.

## Specialized agents (right-click a department)

Right-click a department on the floor → **＋ Add agent**: name, specialty/role, **email**, **avatar** (upload a photo, cropped and shrunk to 96px in the browser, or pick an emoji), what they specialize in, and seniority (= model). Right-click an agent's desk → **Edit** to change it later (also ✏️ Edit on their card). Up to 6 seats per department; the floor shows 4 desks and a +N badge.

- The head routes orders in an agent's specialty to them, and their specialty goes into their prompt.
- Emails they draft go out **from their address** (still sandboxed, still approval-gated).
- Avatars show on their desk, in the team list and on their card.

## Human team members and handoffs

Right-click a department → **＋ Add team member (AI or human)** and pick 🤖 AI agent or 👤 Human first.

- **AI agent:** the setup described above (specialty, email, avatar, seniority = model, workplace & communication).
- **Human:**
  - Fields: job title, email, avatar, **responsibilities** (one per line), **skills**, working hours, **the AI tool they use**, and how they like work handed over.
  - Supported tools: ChatGPT, Claude, Microsoft 365 Copilot, Gemini, GitHub Copilot, Cursor, other, or none.
  - Humans never get AI work.
- **Handoffs:** AI teammates hand work to humans as a cover note plus content written for that person's tool.

| Tool | What the handoff looks like |
|---|---|
| ChatGPT | Markdown role / context / task / done when / format |
| Claude | XML-tagged context, task and constraints |
| Copilot | Goal / context / source / expectations, pointing it at their Outlook, Teams and files |
| Gemini | Persona / task / context / format |
| GitHub Copilot, Cursor | A coding task with acceptance criteria |
| No tool | A plain brief and checklist |

- **Automatic:** when an AI teammate delivers work that touches a human's responsibilities, they hand over the next step (📤 on the desk, an inbox notice, and a line in Relay's report).
- **Manual:** the human's card → **📤 Handoffs** → pick the AI teammate, say what's needed, then **Prepare handoff**.
- **Using a handoff:** 📋 Copy, *Open in ChatGPT/Claude* (prefilled), or ✉ Email it. **Mark done** with what came back; the department remembers the result for follow-ups.
- The human's card shows handoffs open, done and average turnaround.

## Wiring a team: reports to, companions, AI or human head

### 🔌 Wiring board

Open it from the HUD (🔌 *wired*), a department's right-click menu (**🔌 Wire the team**), or **🔌 Wiring** in the department panel.

- One tab per department: you (CEO) at the top, the head, then the team laid out by who they report to.
- **Solid arrows** = reports to (faint dotted = the default line to the head). **Dashed gold 🔗** = companions.
- **Drag** from a person's ● plug onto someone, then pick *reports to* or *pair*. Invalid moves (loops, vacant seats, the head away from the CEO) are refused.
- **Click a wire** to see what it does to the work (who escalates where, who peer-reviews, who gets the next step), and **✂ Cut** it.
- Double-click a person to open their card. Every change lands in the audit log.

Or set the same fields on the **Team** page of the add/edit form:

- **Reports to:** the head (default), a teammate, or the CEO. Escalations go there. When that person is human, the escalation also reaches them as a handoff ("Decide: …"). Loops are refused.
- **Companion:** any teammate or the head, AI or human. Pairs are mutual and show as 🔗 on the desks and in the team list.

| The agent's companion is… | What happens |
|---|---|
| 🤖 an AI agent | It **peer-reviews** the agent's work against the brief (one rework if it falls short) before sign-off |
| 👤 a human | They get the agent's **next step after every delivery**, written for their AI tool |

- **Head, AI or human:** right-click the department → **👔 Head … · edit**, or ✏️ Edit head in the panel.
- **Human head:**
  - An **AI desk** speaks for them on the floor and in the comms log. It prepares the work but never decides for them.
  - Work with no other human to go to reaches them as a **"Review and sign off"** handoff.
  - Escalations to them arrive as handoffs too.
  - Their card shows their handoffs.
- Delivery handoffs go to one person, in this order: the assignee's human companion, then the human whose responsibilities the work touches, then a human head.

## Agents that communicate like your team

Pitch, demo script and pilot plan: [docs/POC.md](docs/POC.md).

- **Workplace** (agent form → Workplace & communication): working hours and time zone, first-response SLA, languages, tone, signature with optional AI disclosure, and a playbook of the client's SOPs.
- **Conversations** (person card → 📨 Conversations): simulate an inbound email or chat; the agent replies from the playbook, signs it, and escalates refunds, discounts, legal, cancellations and data requests to their manager.
- **Trust ladder:** Shadow (every reply approved) → Assisted (routine replies go out, sensitive ones wait) → Autonomous (only escalations wait). Outside working hours, replies are held until the shift starts.
- **QA scorecard** on every reply, and **corrections**: supervisor edits are stored and reused in later replies.
- **Guardrail:** a reply that tells a contact they're talking to a person is refused, whoever wrote it.

## Parallel work

Everything ready in the queue goes out together: Zippy hands each order to its department, the departments produce **at the same time** (one order per department, up to 4 at once), then Zippy collects sign-offs and reports once. Orders split on `;` or new lines are independent (parallel); `then` makes the next part wait for the previous one.

## Dependent work and the queue

- Actions can **depend on** other actions ("⛓ after …"). A dependent action stays queued until everything it depends on is delivered, then runs with their deliverables (and tool results) as input.
- Orders with a sequence become a chain: `@Finance: build a launch budget with exchange rates, then email our customers the launch plan` files two linked actions; the second starts automatically when the first is done.
- Add or remove links on any proposed/queued card with **＋ Run after…**; reorder the queue with ↑ ↓. Loops are refused. If a dependency fails or is dismissed, the dependent shows ⛔ Blocked until you retry, restore or unlink it.

## Agent harness and tools (per department)

Open a department → **⚙ Configure agent**:

- **Model**: Opus 5.5 (default), Sonnet 5.5, Haiku 5.5, Fable 5.2, or any custom model ID (enter its $/M token prices so caps stay accurate).
- **Effort**, **max output tokens** and **standing instructions** for that department's prompts.
- **Tools**: 📧 Email and 🛒 Purchases always wait for your approval (Actions board → "Needs your OK"); purchases over the per-purchase limit are blocked. 🔌 HTTP API calls to allowlisted hosts run automatically; other hosts ask you first; only https.
- **Monthly AI budget**: spend is metered per call at the department's model price and resets on the 1st. When the budget is reached the department stops starting new work; raise it, then Retry.
- **Level** (in the inspector): promote or re-level the head. Junior/Mid/Senior/Principal = Haiku/Sonnet/Opus/Fable.

## CEO office (👑 in the HUD)

- **Inbox**: scheduled reports, approval requests, budget alerts and failed runs. "Waiting on you" lists approvals, proposals and open shortlists.
- **Standing orders**: recurring work (daily, weekdays, weekly, monthly at a set time), e.g. Engineering's 08:00 incident & security report. Templates included. The server scheduler (every 20s, `schedulerTick` in `server/index.ts`) runs due orders headlessly when the courier is free; desks light up in open clients and the report lands in the inbox. ▶ runs one now with the courier visibly delivering it. A missed run (server was off) runs once on start-up, no backlog. Each order shows its projected $/month.
- **Finance**: month-to-date spend vs company budget, run-rate forecast, standing-order cost, 30-day daily spend, and per-team spend/budget/deliverables/cost per deliverable. The courier's own routing/report usage is the `_relay` line.
- **Policies**: company monthly AI budget (hard stop for all teams), alert threshold, auto-approve purchases up to $X, internal email domains that send without asking, and the quality-review switch.
- **Audit log**: every hire, re-level, dissolve, budget/harness/policy change, approval, auto-approval, block, delivery and review. Export as CSV.

**Proof of done:** with quality review on, the head derives 3-5 acceptance checks from the brief and checks the deliverable (`engine.review`). If it falls short, it goes back to the team once with concrete fixes, then is re-checked. The checks show at the top of the document viewer.

Live updates: clients subscribe to `GET /api/events` (SSE) for `changed`, `inbox`, `bg` and desk `work_start`/`work_end` events.

To test against throwaway data: run the API from another folder (`PORT=8799`, it uses `./data` of the cwd), then `WEB_PORT=5174 API_URL=http://localhost:8799 npx vite --bypass-lock`.

**Sandbox:** all tool execution is simulated in `server/tools.ts`. Nothing is emailed, charged or fetched. To wire real providers, replace `sendEmail` / `buy` / `callApi` there; the approval gates in `gate()` stay in front of them. In demo mode token usage is simulated too.

## Code map

- `shared/harness.ts` — model catalog + prices, default harness, cost math. `shared/queue.ts` — dependency rules (ready / waiting / blocked, cycle check).
- `shared/ops.ts` — policy defaults, month/day ledger math, forecasts, schedule timing (`nextRun`) and templates. `server/live.ts` — SSE broadcast, inbox, audit log, spend ledger + budget alerts.
- `src/components/Office.tsx` — CEO office (inbox, standing orders, finance, policies, audit log) and the floor banner for background runs. `src/game/live.ts` — live-update subscription.
- `server/tools.ts` — tool guardrails (`gate`) and sandbox execution.
- `src/components/Hiring.tsx` — hire request modal and shortlist cards. `server/store.ts` seeds People & HR.
- `src/components/Harness.tsx` — harness editor and the inspector summary.

| Path | What |
|---|---|
| `server/index.ts` | Express API, mission + action orchestration (`/api/ask`, `/api/run`, `/api/actions`), SSE stream |
| `server/claude.ts` | Claude agents (charter, router, heads, follow-up, report): `claude-opus-5-5`, server-side refusal fallback |
| `server/demo.ts` | Scripted offline engine |
| `src/game/director.ts` | Plays server events back as a scene (walk, typewriter speech, pacing) |
| `src/game/layout.ts` | Campus geometry and corridor pathfinding |
| `src/game/World.tsx`, `Bot.tsx` | Office rendering and pixel-art robots |
| `src/components/Actions.tsx` | Action cards, Actions board, deliverable viewer / revisions |
| `src/components/*` | HUD, comms log, inspector, modals, command bar |

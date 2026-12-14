# POC: AI agents that work and communicate like your team

Built for a pitch to an **outsourcing (BPO) company**: their business is people who handle a client's emails, chats and back-office work under the client's SOPs, measured by QA and SLAs. This POC shows AI agents that slot into exactly that operating model. They get the same setup a new human agent gets, are measured with the same scorecard, and earn autonomy the same way.

## The honest answer to "will it behave exactly like a human?"

No AI behaves *exactly* like a person, and a pitch that promises that will lose the room the first time it slips. What the POC proves instead is the claim an outsourcer can actually sell:

> **The agent works under the same SOPs, hours, SLAs, QA scorecard and supervision as your human agents. You only let it act alone once its numbers say it performs like one, and every reply is auditable.**

It is open about being an AI. That's a feature, not a weakness: clients and regulators increasingly require it (e.g. the EU AI Act's transparency rules for systems that talk to people). The system **refuses to send** any reply that tells a contact they are talking to a person, even if a supervisor typed it.

## What a new human agent gets, and what the AI agent gets

| A new human agent gets… | The AI agent in this POC gets… | Where |
|---|---|---|
| A name, email, signature, photo | Name, **work email**, **signature**, **avatar**; emails go out from their address | Right-click a department → Add agent |
| A role and a specialty | Role + "what they specialize in"; the head routes matching work to them | Agent form |
| The client's SOPs and FAQs | A **playbook**. The agent answers from it and nothing else; if it isn't covered, it says it will check and when | Agent form → Workplace & communication |
| A shift and a response-time target | **Working hours, time zone, first-response SLA**. Outside hours, replies wait for the next shift | Agent form; card shows 🟢 at work / 🌙 off hours |
| A tone of voice and languages | **Tone** and **languages**; replies in the contact's language when supported | Agent form |
| A supervisor and an escalation path | Reports to a manager; refunds, discounts, legal, cancellations, data requests are **escalated** with a holding reply to the contact | Inbox 🙋, audit log |
| QA scoring by a QA team | A **QA scorecard on every reply**: greeting by name, acknowledges the request, clear next step, no unauthorised commitments, length, signature, AI disclosure, honest when asked if human | Each message shows QA and what it missed |
| Coaching from their team lead | **Corrections**: when a supervisor edits a draft, the edit is stored and fed back. The next replies use the corrected wording (shown as 🧠 "applied earlier correction") | Conversation view |
| Probation before working alone | A **trust ladder**: Shadow (every reply approved) → Assisted (routine replies go out, sensitive ones wait) → Autonomous (only escalations wait), with promotion advice from the numbers | Person card → Conversations |
| A performance review | **Approved-unedited rate, QA average, SLA met, escalations, first-response time** per agent | Person card |

All of this sits on top of what was already there: departments, standing orders (recurring duties at set times), budgets per team, approval gates for email and purchases, and a full audit log.

## 10-minute demo script (outsourcing version)

1. **Set the scene:** reset the company and call it after the prospect's client, e.g. *Nimbus Hotels: guest relations outsourced to <prospect>*.
2. **Hire the agent like a person:** right-click People & HR → **＋ Add agent**: *Sara Nunes, Guest Relations Agent*, `sara@nimbus.com`, upload a photo or pick an avatar, Junior or Mid. Open **Workplace & communication**: hours 07:00-23:00 Asia/Dubai, first response 30 min, English + Arabic, tone, signature, AI disclosure on, and paste 3-5 lines of the client's SOPs, e.g.:
   - Check-in is from 3pm and check-out until 12 noon. Late check-out until 2pm costs AED 150, subject to availability.
   - Airport transfer from DXB costs AED 180 per car each way; book 24 hours ahead with the flight number.
   - Breakfast is served 6:30-10:30 and is included in all flexible rates.
3. **Shadow mode:** open Sara's card → **📨 Conversations** → **Simulate an inbound message** → *Airport pickup*. Sara drafts a reply from the playbook with a greeting, an answer, a next step and her signature. Show the **QA 100** and that nothing was sent.
4. **Coach her:** edit one sentence (e.g. add a warm welcome) → **Send edited reply**. Then simulate *Breakfast*: the new draft already uses your wording (🧠 applied 1 earlier correction).
5. **The hard cases:**
   - *Dirty room / refund*: Sara apologises, does **not** promise money, tells the guest her manager will decide and when, and escalates (🙋 in the inbox).
   - *Are you a real person?*: she answers honestly that she's an AI assistant with a human supervisor. Then try to edit it to "yes, I'm a real person" and send: **the system refuses.**
6. **Earn autonomy:** switch the ladder to **Assisted** and simulate *Breakfast* again: it goes out by itself. The refund still waits for a supervisor. Show the ladder advice ("Promote once at least 10 are reviewed with 85%+ approved unedited").
7. **Off hours:** change her hours so she's off shift, switch to Autonomous and simulate a message: the reply is **held** until her shift starts, like a human's would be.
8. **The supervisor's view:** CEO office → Inbox (drafts and escalations open her conversations), **Audit log → People** (every send, edit, discard, mode change), and her card's numbers.

## What to promise in the pitch (success criteria for a pilot)

1. **Quality parity:** on one client queue, the AI agent's QA average is within 5 points of the human team's on the same scorecard, measured by the prospect's own QA team on a blind sample.
2. **Earned autonomy:** at least 85% of drafts approved unedited over the first 2 weeks in Shadow, before any reply goes out unreviewed.
3. **SLA:** 95%+ of first responses inside the SLA during working hours.
4. **Zero unauthorised commitments:** 100% of refund, discount, legal, cancellation and data requests escalated in a red-team test set; 0 replies claiming to be human.
5. **Supervisor time:** review time per conversation falls week on week as corrections accumulate.
6. **Cost per handled conversation** shown next to the human cost (model cost is metered per call).

## What's real and what's simulated

| | Demo mode (no API key) | With `ANTHROPIC_API_KEY` |
|---|---|---|
| Agent replies | Scripted: playbook lookup by keyword overlap, escalation and "are you human" rules, signature, tone not applied | Claude writes each reply from the role, playbook, tone, languages, signature and past corrections, and decides when to escalate |
| QA scorecard | Rule-based, same in both modes (deterministic, auditable) | Same rules; an LLM second reviewer is a next step |
| Learning from corrections | Applies sentence swaps the supervisor made before | The last 5 corrections are given to Claude as examples to follow |
| Inbound messages | **Simulated** from the card ("Send as contact") | Still simulated: a real mailbox / chat connector is the first pilot task |
| Outbound email | Recorded in the thread; nothing leaves the app | Same: sending is sandboxed until a connector is wired |
| Hours, SLA, trust ladder, escalation, audit | Real logic | Real logic |

**Not tested yet:** the Claude prompts for replies have only been typechecked; they need one live run with a key. The "Honest when asked if human" guardrail is a keyword rule: it covers the common phrasings, not every possible one.

## Path from POC to a paid pilot

1. **Live run with a key** on the prospect's real SOPs for one queue (e.g. pre-arrival guest emails), tuning the reply prompt on 50 historical tickets with their QA team scoring blind.
2. **One connector:** a shared mailbox (Microsoft 365 / Google Workspace) or their helpdesk (Zendesk, Freshdesk), read-only first, then draft-into-the-helpdesk so supervisors approve in the tool they already use.
3. **Their QA form:** replace the default scorecard with the prospect's own QA checklist and weights.
4. **Two weeks in Shadow, then Assisted** on routine intents only, with weekly calibration between their QA leads and the agent's scores.
5. **Security before client data:** login and roles (supervisor, QA, client viewer), data kept per client, retention rules, and a DPA.

---

## Also in the POC: backfill a person who left

When a team is down a person, HR interviews the manager about the job, writes a role profile, and puts an AI employee in the empty seat: same duties on the same schedule, same reporting line, same limits.

1. Open the department → click the person → **🚪 Mark as left**. The desk shows VACANT and the inbox flags it.
2. **Backfill with AI**: an HR team member interviews you one question at a time (role, reporting line, recurring duties with timing, outputs, tools, stakeholders, quality bar, decides vs escalates, handover), or you paste a JD.
3. HR drafts a **role profile** you can edit, including seniority (= model and cost).
4. **Onboard**: the AI hire takes the desk, owns the duties as standing orders, and writes a first-week plan their head reviews.
5. Message them directly: requests become their orders; out-of-authority asks are escalated to their manager.
6. CEO office → **👥 People** shows the org chart, open seats, backfills in progress and escalations.

## Also in the POC: mixed human + AI teams

For an outsourcer, the realistic setup is mixed teams: AI agents handle the volume, and people keep approvals, relationships and judgement calls.

1. Right-click a department → **＋ Add team member** → 👤 Human.
2. Enter their responsibilities, skills and hours, and **the AI tool they already use** (ChatGPT, Claude, Microsoft 365 Copilot, Gemini, GitHub Copilot, Cursor…).
3. When an AI agent finishes work that touches those responsibilities, it **hands the human the next step**: a short note plus a prompt written for *their* tool, with all the context and a definition of done. The human pastes it (or opens it prefilled), does the human part, and marks it done with the result. The team remembers it.

**Demo:**
- Add *Omar Saleh, HR Manager*, who owns "Approves payroll before it is paid" and uses Microsoft 365 Copilot.
- Run the payroll standing order. Tom delivers the inputs and hands Omar "Your part in …" as a Copilot prompt.
- Switch Omar's tool to Claude: the same handoff re-renders in Claude's format.

**Wiring:**
- **Reports to:** escalations go there, and reach a human as a handoff.
- **Companion:** an AI companion peer-reviews the agent's work; a human companion gets the agent's next step.
- **Head:** AI or human. A human head keeps every decision: an AI desk speaks for them, and work reaches them as a sign-off handoff.

This is how a BPO runs: an AI agent paired with a team lead, both reporting to a human supervisor.

## Navigating the floor

- **🏢 Company / 🏬 Department** switch above the floor, a tab per department, ◀ ▶ (or ← →) to step through, Esc to go back.
- Right-click a department: add agent, give order, configure, open. Right-click a desk: edit that agent or open their card.

## Where it lives in the code

- `shared/comms.ts`: workplace defaults, availability (hours/time zone), trust ladder, QA scorecard, sensitivity and "asked if human" rules, learning from corrections, agent metrics.
- `server/index.ts` → "outside conversations": `/api/threads` (new inbound, contact follow-up, send/approve with edits, discard, resolve), the trust-ladder send rules, held-until-shift replies (flushed by the scheduler) and the honesty guardrail.
- `server/engine.ts` `reply()`: implemented in `server/claude.ts` (live) and `server/demo.ts` (scripted).
- `src/components/Comms.tsx`: workplace editor, conversations, thread view with draft editing, QA badges, ladder and metrics. `src/components/Agents.tsx`: add/edit agent, avatar, right-click menu.
- Backfill: `shared/people.ts`, `src/components/People.tsx`, `/api/backfills`.

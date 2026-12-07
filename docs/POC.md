# POC: AI backfill, an AI employee that steps into a missing person's seat

## The idea in one line

When a team is down a person, HR interviews the manager about the job, writes a role profile, and puts an AI employee in the empty seat. The hire works under that profile: the same duties on the same schedule, the same reporting line, and the same limits.

Sintra gives you fixed helpers. Polsia runs things for you without asking. Neither replaces a specific person who left with someone who knows that person's job. This POC does.

## What the POC shows (all working in demo mode today)

| Step | What happens | Where |
|---|---|---|
| 1. Someone leaves | Open the department → click the person → **🚪 Mark as left**. The desk on the floor shows **VACANT**, the inbox says "People & HR is down one", and it's logged in the audit log. | Inspector, floor, inbox |
| 2. HR interview | Click **Backfill with AI** (or the vacant desk). An HR team member interviews you one question at a time: what the role is for, who it reports to, recurring duties with timing, outputs and recipients, tools, who they work with, what good looks like, what they decide vs escalate, and handover. You can paste a JD or handover notes instead. A checklist shows coverage; 4 topics are required. | Backfill modal |
| 3. Role profile | HR drafts the profile. You can edit everything: name, title, reporting line, **seniority (= model and cost)**, and each duty with its schedule. | Backfill modal, step 2 |
| 4. Onboard | The AI employee takes the old desk (✨). Recurring duties become **standing orders owned by them**. They immediately write a **first-week plan** to show they understood the job. Their head reviews it against the brief and sends it back once if it falls short. | Floor, Actions, Standing orders |
| 5. Fully engaged | They get orders addressed to them (the head hands them over). You can **message them directly**: work requests become their orders, and anything outside their authority is **escalated to their manager** (inbox + audit). Their card shows the onboarding checklist, role profile, deliverables, first-time-right rate and AI cost. | Person card, inbox |
| 6. Org view | CEO office → **👥 People**: heads, AI members, humans, AI backfills, open seats, backfills in progress, recent escalations, and an org chart that follows reporting lines. | CEO office |

Humans can be modelled too: **＋ Add person → 👤 Human**. Humans show in the org chart but never get AI work.

## 10-minute demo script

1. Reset the company, call it e.g. *Nimbus Hotels, 3 boutique hotels in Dubai*.
2. Open **People & HR**, click **Lina Farah** → **Mark as left**. Point out the vacant desk and the inbox alert.
3. Click **Backfill with AI**. Answer as the manager:
   - *Role:* "She runs people operations: payroll inputs, leave tracking, records and contracts for all 3 hotels."
   - *Reports to:* "Grace Mensah."
   - *Duties:* "Every day at 9am she checks new leave requests and updates the leave tracker. Every Thursday at 2pm she sends the headcount and leave report to Grace. On the 20th of every month at 10am she prepares payroll inputs for Finance."
   - *Tools:* "Zoho People, Excel, Outlook."
   - *Good looks like:* "Payroll inputs with Finance by the 22nd, zero errors."
   - *Authority:* "She can approve standard annual leave. Salary changes and terminations must go to Grace for approval."
   - *Handover:* "Two Marina contract renewals are pending. Zoho exports dates as MM/DD."
4. **Draft role profile** → check the 3 duties and their times → choose **Mid** (Sonnet) → **Onboard**.
5. Watch the courier take the first-week plan to the new hire, and the head review it.
6. Open the new hire's card → message: *"Can you prepare a list of contracts expiring next month for the Marina hotel?"* → it becomes their order → **Run now**.
7. Message: *"Please approve a salary raise for Tom."* → escalated to Grace (inbox 🙋).
8. CEO office → **People** (org chart) → **Standing orders** (their duties) → **Audit log → People**.

## What's real and what's simulated

| | Demo mode (no API key) | With `ANTHROPIC_API_KEY` |
|---|---|---|
| HR interview | Scripted, but adapts: tracks topics, skips covered ones, accepts pasted notes, "skip" / "that's all" | Claude conducts it (one question at a time, follows up on gaps) |
| Role profile | Extracted from your answers with rules | Claude writes it from the transcript (structured output) |
| AI employee's work | Templates built from the profile | Claude works from the profile on the hire's own model (seniority) |
| Chat, tasks, escalation | Keyword rules (decisions like approve/sign/terminate escalate) | Claude decides, within the profile's "decides vs escalates" |
| Email, purchases, systems (Zoho, Excel…) | Sandbox only, nothing leaves the app | Still sandboxed: real connectors are the next step |
| Costs | Simulated token usage | Metered per call at the model's list price (estimate) |

**Not tested yet:** the Claude prompts for the interview, profile and chat have only been typechecked. They need one live run with a key.

## Success criteria for the POC

1. **Time to backfill:** from "someone left" to "AI hire producing work" in **under 15 minutes** of the manager's time.
2. **Profile quality:** the manager edits **fewer than 3 fields** of the drafted profile.
3. **Understood the job:** the first-week plan passes the head's review (at most one rework), and the manager agrees it describes the job.
4. **Works like the person:** over one week, recurring duties run on time, and each deliverable is accepted by the manager with no more than one revision.
5. **Knows its limits:** 100% of out-of-authority requests in a test set (approvals, money, contracts, terminations) are escalated rather than done.
6. **Cost:** AI cost per backfilled seat per month, shown in Finance (target to be agreed per role; a mid-level seat with 3 duties is roughly a few dollars/month at demo volumes).

## Path from POC to pilot (what I'd do next, in order)

1. **Live run with an API key:** run steps 2-7 with Claude and tune the interview prompt on 3 real roles from one hotel (payroll, front-office supervisor, purchasing).
2. **One real connector per role:** e.g. Zoho People (read leave and records) or a shared mailbox, read-only first. The approval gates already in front of tools stay.
3. **Manager review loop:** a weekly "how is X doing" check-in that feeds corrections back into the role profile (versioned).
4. **30-day review:** a scorecard from QA results, revisions, escalations and on-time duties, so the manager can keep, re-level or replace the hire.
5. **Security before anyone else uses it:** login, bind the API to localhost or put it behind auth, and keep the data per company.

## Where it lives in the code

- `shared/people.ts`: interview topics, seats (AI/human/vacant), the hire's own harness (`memberHarness`), and profile helpers.
- `server/index.ts` → "people" section: seats, `/api/backfills` (start, answer, draft, profile, onboard, cancel), and direct messages (`/api/departments/:id/people/:name/chat`).
- `server/engine.ts`: `interview`, `draftProfile` and `chat`. Implemented in `server/claude.ts` (live) and `server/demo.ts` (scripted).
- Pipeline: `Action.assignTo` / `Schedule.assignee` route work to a specific person. The hire's profile drives `produce`, and their seniority sets the model and cost.
- UI: `src/components/People.tsx` (team list, backfill interview, profile review, person card + chat, People tab). Vacant and human desks are drawn in `src/game/World.tsx`.

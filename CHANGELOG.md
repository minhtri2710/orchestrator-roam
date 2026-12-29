# Changelog

## [Unreleased]

- The plan, the settings and the commands also speak Vietnamese. What the agent writes stays in the agent's language.
- The done steps are under one fold with a triangle, as "16 done", so the running step is near the top. One with a note
  that is not sent yet stays outside it, and the fold then says "15 more done".
- The keyboard goes on where it was: to the plan's state after **Approve and run** or **Send notes**, into a note's form
  and back to its button.
- A double press on **Send notes** no longer approves the plan: each button has a place of its own, and for 0.8 seconds
  after the buttons changed they take no press. Goal mode's **Stop** works however often the plan changes.
- A double press on what opens the plan's page no longer stops goal mode or switches plan mode: for 0.8 seconds after the
  page opens, **Stop** and **Plan mode** take no press.
- A double press on the fold only opens or closes it: for 0.8 seconds after that the fold, **Stop** and **Plan mode** take
  no press. Its second press had undone the first, or switched plan mode when that came under the pointer.
- A double press on a note's **Cancel** or **Save** no longer opens the next step's note, nor closes another one being
  written: for 0.8 seconds after a note's form closes, the notes' buttons, the fold, **Stop** and **Plan mode** take no
  press.
- A double press on goal mode's **Stop** no longer switches plan mode where that comes under the pointer: for 0.8 seconds
  after goal mode starts or ends, the fold, **Stop** and **Plan mode** take no press.
- The **Plan mode** row is as wide as the page, also above a short plan.
- On a touch screen the plan's buttons are at least 44 pixels high.
- New: a level (easy, medium, hard) can run plans instead of a model. Its model comes from the Utils plugin's levels when
  a plan is written; without one the session's agent runs the plan.
- Going back to an older version: once that meets settings saved by this one, it refuses all Orchestrator settings, new
  ones too, and writing a plan may give no answer. Nothing is lost: install this version again and they work.
- The server itself reads **Run plans without approval** and the model that runs plans. It had relied on the session's
  worker for that.
- Closing the page while an approval is on its way no longer decides anything: it is taken back, with plan mode as it
  was, only when the agent could not be told.
- An approval that a restart of Pi cut off before the agent was told reaches it once Pi runs again,
  and only once. A press of **Approve and run** that approved nothing is never told as an approval.
- Notes reach the agent once, also when you leave while they are on their way and send them again on coming back.
  A restart of Pi in that moment can still leave them in the plan: see the README's limits.
- **Approve and run** sends the notes you had not sent, and clears them only once the agent heard them, also after a restart
  of Pi. They had stayed behind in the plan while it ran.
- After **Approve and run** the chat says what you approved, as "Approved: Faster start (24 steps).", not the orders for the
  agent.
- **Send notes** and **Approve and run** stay in place when a note's form opens or closes.
- A goal you stop just as the agent is sent on stays stopped.
- A Stop ends the goal also when Pi closes the session's worker right after it. The next message had started the audits
  again.
- Goal mode goes on when you turn plan mode off while a plan waits for approval.
- A goal marked complete in a separate part of the answer ends, instead of being audited again.
- A subagent still at work on an earlier plan can no longer mark steps of the new one done, or drop it.
- While a subagent runs a plan, the main agent can no longer mark its steps done.
- A goal and a plan that the agent sets at the same moment land in one plan, not two.
- A first plan that is refused no longer leaves plan mode on, with edits held back.
- An edit held back during the review says to write a new plan, not to send the change to a subagent that can't edit.
- The subagent of a plan that a new one replaced can no longer edit files; it is told to stop and report.
- No subagent started under an earlier plan can mark steps of the new one or drop it, whatever its name. That had held only
  for one named as the agent was told to name it.
- Goal mode goes on when the subagent that should run the plan was never started, failed or was stopped. It had waited for
  a report that never came.

## [0.1.1]

- Goal mode waits while one of the session's subagents works: its report starts the next run, and no audit is used up.

## [0.1.0]

- First version: plans with proof per step, notes and approval, a subagent on another model, goal mode, `/grill-me`.

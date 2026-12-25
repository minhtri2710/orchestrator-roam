# Changelog

## [Unreleased]

- The server itself reads **Run plans without approval** and the model that runs plans. It had relied on the session's
  worker for that.
- An approval is taken back when the agent didn't hear of it, also when the page is closed meanwhile: the button stays,
  and plan mode is as it was.
- A goal you stop just as the agent is sent on stays stopped.
- Goal mode goes on when you turn plan mode off while a plan waits for approval.
- A goal marked complete in a separate part of the answer ends, instead of being audited again.

## [0.1.1]

- Goal mode waits while one of the session's subagents works: its report starts the next run, and no audit is used up.

## [0.1.0]

- First version: plans with proof per step, notes and approval, a subagent on another model, goal mode, `/grill-me`.

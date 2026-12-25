# Changelog

## [Unreleased]

- The server itself reads **Run plans without approval** and the model that runs plans. It had relied on the session's
  worker for that.

## [0.1.1]

- Goal mode waits while one of the session's subagents works: its report starts the next run, and no audit is used up.

## [0.1.0]

- First version: plans with proof per step, notes and approval, a subagent on another model, goal mode, `/grill-me`.

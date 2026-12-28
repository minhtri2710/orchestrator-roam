# Orchestrator

The agent writes a plan before it changes anything: steps, where to look, and the check that proves each one. You see
the plan live beside the conversation, comment on any step, or approve it. It then works through the steps in order and
records proof for each.

A Pi Roam version of [pi-orchestrator](https://github.com/minhtri2710/pi-orchestrator).

## Use it

- **Start a plan.** Ask for one, or pick `/plan` in the composer. To turn plan mode on first, add a Plan to the session
  with + New, or use its switch.
- **Comment.** Add notes to steps in the plan, then Send notes. The agent gets them as your message.
- **Approve.** By default a plan runs as soon as it is written. To approve each one, open Settings, Orchestrator, and
  turn off "Run plans without approval". Notes you have not sent go to the agent with your approval.
- **Another model.** In the same settings, choose the model that runs plans. A subagent on it does the work and your
  session's agent reviews the result.
- **A level instead.** Or choose a level there: easy, medium or hard, as set in Beowulf's Utils plugin. Its model is
  looked up when a plan is written, and that plan keeps it. Without Utils, when it doesn't answer, or when the level has
  no model the session may use, your session's agent runs the plan itself, and is told so.
- **Keep going.** Pick `/goal`: when the agent stops without proof that everything is done, it is sent on, up to 20
  times. While a subagent works it waits for the report instead. Stop, or the plan's own Stop button, ends it.
- **Agree first.** Pick `/grill-me`: the agent reads the code, then asks you one question at a time.

Plans, notes and goals are kept through a restart.

## Limits

- While plan mode is on and no plan runs, the edit and write tools are blocked. Shell commands are not, so this is a way
  of working, not a lock.
- 1 to 30 steps in a plan; one plan at a time in a session.
- `/plan`, `/goal` and `/grill-me` write a request into your message for you to finish. The agent acts on it; they are
  not commands Pi runs itself.
- Goal mode does not wait for you when a swarm or a teamwork project waits for your approval: the agent is sent on
  meanwhile.
- The agent starts the subagent when its plan tells it to.
- Once a new plan is written, no subagent started under the one before can mark steps or drop the plan. Edits are held
  back only for the one that was given the old plan to carry out, known by its name (`plan-1`) or by the task the plan
  words for it. Started under another name and with other words, it can still edit; helpers always can.
- When Pi restarts just as notes are sent, they can stay in the plan though the agent got them. **Send notes** then sends
  them again. So does **Approve and run**, and the agent can also get them twice when you press **Send notes** while Pi,
  just started, still tells it of an approval the restart cut off.

## Different from pi-orchestrator

- Edits by subagents are blocked too until a plan runs. Starting subagents is never blocked.
- An approved plan stays approved after a restart, also with approval turned on.
- Left out: levels per step, switching models after an error, a model or tools chosen per plan, plan mode on in
  every new session, the run log, and the diff in the plan (Pi Roam has a Changes pane).

## Develop

```sh
npm install --ignore-scripts
mkdir -p node_modules/@earendil-works
# types and tests come from Pi Roam's own package: link the one your Pi runs, and the packages its pages use
R="<pi-roam package folder>"
ln -sfn "$R" node_modules/@earendil-works/pi-roam
ln -sfn "$R/node_modules/@earendil-works/elanor-react" node_modules/@earendil-works/elanor-react
ln -sfn "$R/node_modules/react" node_modules/react
ln -sfn "$R/node_modules/@types/react" node_modules/@types/react
npm run check && npm test
```

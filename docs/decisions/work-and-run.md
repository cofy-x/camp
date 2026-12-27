# Work and Run in a personal Camp installation

Accepted on 2026-12-26.

## What the owner needs

Leave several goals running on one machine, close the browser, then return to see what changed, answer a question and open a saved file. Routine use should require understanding a goal and its progress. Restarting a Runner, changing Agents or adding context must preserve the owner's intent and the limits they approved.

## Product decisions

- Keep one Platinum desktop. Work holds the goals. Inbox opens the decision on the original Work. Files opens exact versions. The desktop summarizes those same records and Runner availability. Filtering Work by Room uses the same list, ordering and cursor as the all-Room view.
- A message in Discussion can be posted alone or addressed to an Agent for a direct Run. Turning a message into Work is an explicit choice. Tracking a goal by itself starts no model work.
- A Work can span several sessions, with at most one active at a time. A Run records one Agent turn. Use the same Work to add context, answer, stop, request changes and inspect results. Keep technical identifiers in inspection and recovery views.
- Recommend an Agent once on the Server. Preserve deliberate choices, including the first Agent for a handoff. A session gets at most the smaller of its own request limit and the remaining Work allowance.
- Automation is optional. A rule may observe events, create Work or advance existing Work within an explicit grant. A conversation followed for the current session supplies context only. Following from Work can carry context into later sessions. Neither action grants extra execution.

## Owner control across turns

A start with attachments records the shared working baseline and an explicit selection of immutable references. Results show net changes across the session. Work Activity records handoffs, questions and owner instructions when they happen. The current decision remains separate from that history.

Pause is an owner hold on the next dispatch and publication. It survives restarts and leaves a claimed turn free to settle. Resume releases only that hold. A failed execution still needs deliberate recovery. Stop remains terminal. A related goal or read-only second opinion starts from a fresh decision and has its own allowance.

A top-level Room post starts a distinct request. Replies can follow that request. A blocked actionable request with no eligible existing matter gets its own owner decision without a new execution grant. Personal repeating reminders use the same manual wait and require acknowledgment before advancing.

The owner can separately authorize a finite sequence of AI starts. One Work holds the goal and limits. Each occurrence has one fresh Task, a frozen Room version and a unique admission receipt. Reuse the ordinary delivery-free execution and publication path. The next date depends on successful settlement, so an unanswered question or uncertain attempt cannot produce a second session. Manual reminders still require acknowledgment.

## Why two internal records remain

| Internal record | What would be lost by folding it away |
| --- | --- |
| Session (`Task`) | A shared allowance, approved participants, frozen input versions and a draft across handoffs. Treating each turn as a fresh grant would lose the cumulative limit. Keeping just one mutable session on Work would erase the previous result when changes start. |
| Runner lease (`Attempt`) | The ability to reject a late report from an earlier execution of the same Run and reconcile the Runner journal after a disconnect. Only the Server and Runner need the lease. |

Session identifiers still appear in progress, history, input and recovery APIs. A normal reply carries the current Work revision and the question reference shown to the owner. The Server resolves the session and rejects stale answers even if the Work revision stayed unchanged. A reply to an Agent uses the remaining grant. Starting another session requires an explicit start, a scheduled grant or an authorized rule.

## Where a change belongs

| Question | Owner |
| --- | --- |
| What may happen next, and what does it consume? | Orchestration plans transitions, decisions, grant use and recovery from facts. |
| Which facts are current, and what must commit together? | Storage reads live authority and versions, commits the accepted transition with its evidence and request receipt, and builds read projections. |
| Who executes a committed turn? | The Server scheduler dispatches a frozen command. The Runner owns its workspace, process cleanup and execution journal. |
| What should I do now? | The desktop shows the Server's current decision, keeps unsent input private and restores the return path to Work. |

A checkpoint saves a draft. Publication updates Room files. Human confirmation accepts an outcome. External delivery needs its own receipt. These facts can arrive separately. On an uncertain write, look up the original request or reconcile the external result before deciding what to do next.

## When to revisit

Revisit the one-active-session decision if a real goal needs independently approvable parallel branches with separate budgets and results. Multiple independent goals already run as separate Work items. A new event source, a second Agent or a Runner restart fits the existing model.

[Architecture](../architecture.md#work-and-run) maps the implementation. [Lifecycle ownership](../lifecycles.md) and the [API](../api.md) carry the changing details. [Local scenarios](../testing.md) describe how to exercise these decisions.

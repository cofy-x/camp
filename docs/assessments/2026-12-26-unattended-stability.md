# Parallel scheduled work under failure · 26 December 2026

**Verdict.** I would use this build for bounded personal reports and repeatable local audits with a clear completion test. The first half exposed real collisions, blocked independent work and misleading recovery. The final build completed 22 of 22 scheduled occurrences with the browser closed and no manual intervention. Uncertain writes still warrant review.

| Measure | Full exercise, including fault injection and repairs | Final unattended window |
| --- | ---: | ---: |
| Local observation window | 10:54:26–11:59:26 | 11:28:57–11:59:26 |
| Admitted occurrences | 53 | 22 |
| Completed / cancelled | 48 / 5 | 22 / 0 |
| Native execution Attempts | 56 | 22 |
| Charged model requests | 312 | 144 |
| New agent publications | 46 | 20 |
| Duplicate admissions for the same Work and due time | 0 | 0 |

The full 65 minutes include rebuilds, service outages and explicit recovery. The last window used a single unchanged build, five active schedules, a prearranged input update and no edits to jobs or intervention in execution. Times from admission through settlement in that window had a median of 49.9 seconds, a 95th percentile of 80.6 seconds and a maximum of 90.7 seconds. These include queuing after admission. The last result settled at 11:58:14.

## Test boundary

Local production builds ran with a fresh Camp database, four synthetic Git projects, five writers, a single Linux Docker Runner named Soak Bench and real DeepSeek V4 Pro through the Server. The Server admitted up to two simultaneous executions on a four-slot Runner. All restarts retained the same database, Runner identity, journal and repositories. No external publication was authorized. Times below are Shanghai local time. File keys and the [occurrence ledger](2026-12-26-unattended-stability/occurrences.csv) use UTC.

The test drove the owner API, including schedule previews and repeated submissions with the original request ID. A Chromium session inspected the desktop at selected points and exited between observations. A separate read-only process watched database transitions. The actual clock drove all live occurrences. Faults used signals to the private processes and temporary, narrowly targeted SQLite triggers in the test database. No provider response or successful execution was simulated.

![First four due jobs across two Server slots](2026-12-26-unattended-stability/soak-active2.png)

## Findings from the live run

### Conflicting writers

At 10:54:26 two schedules prepared different files from the same version `c9cd049d`. Sign-ups published `a007aef9` first. The coverage draft could no longer publish against the old base. Camp protected the first file but needed human intervention to finish a routine update.

![First shared project conflict](2026-12-26-unattended-stability/first-conflict.png)

The [writer check](../../apps/server/internal/storage/migrations/00052_schedule_writers.sql) now holds the later timer before reserving calls or choosing a base. It runs before the scan limit and again in the admission transaction. On the 10:59:26 collision, the waiting writer spent zero calls. Sign-ups published `981e62b6` at 11:00:02. Coverage started on that exact version at 11:00:03 and published `6a198488`. Both records survived.

![The second scheduled writer waits without a reservation](2026-12-26-unattended-stability/writer-gate.png)

A queued writer can hold up another scheduled writer on the same Resource while its Runner is offline. A dispatch hold releases the turn. Human edits and explicit continuation can still cause a genuine conflict. Publication must keep checking its base.

### Local failures affecting other projects

A failed receipt previously rolled back a whole group of timer admissions. From 11:01:21 to 11:01:35 one orchestration receipt was rejected. With [independent transactions](../../apps/server/internal/storage/work_flow.go), the inventory audit started at 11:01:26. The faulty Work retained one pending timer, no task and no charge until it started once at 11:01:35. Repeated grant requests created no additional admissions.

A second failure exposed an independent problem in the [remote scheduler](../../apps/server/internal/remoteruns/scheduler.go). One project could prevent reconciliation of every later task and prevent dispatch even with two free slots. During a publication failure starting at 11:08:45 the inventory audit also stalled at publication and the 11:09:26 coverage run remained queued. Both advanced when the fault cleared at 11:09:43.

![Two publications and an unrelated blocked queue before the fix](2026-12-26-unattended-stability/stuck-publication.png)

After isolating reconciliation failures, the same targeted rejection held a private checkpoint from 11:11:08 to 11:12:53. The independent headcount started at 11:11:35 and published at 11:11:53. Its report correctly gave 22 confirmed out of 26. On release, the first project published its original checkpoint `4553ece9` with shortages of 3 and 1. It stayed at five charged requests and one Attempt throughout.

![Independent headcount completed during a blocked publication](2026-12-26-unattended-stability/isolated-publication.png)

### Lost responses and uncertain writes

The test killed the Server during a charged model stream at 11:02:26. Recovery retained the charge and stopped for review. A finished Attempt incorrectly retained the in-flight flag. [Migration 53](../../apps/server/internal/storage/migrations/00053_terminal_model_streams.sql) repaired the stale flag without changing the receipt. Finishing an Attempt now clears the marker atomically. A second kill at 11:06:38 left a finished Attempt with the marker clear on the first restart. Neither request was automatically reissued across its next scheduled time.

The first case resumed only after an explicit check of the unchanged head and absence of tools. The additional turn wrote one note for the original due time. Its later scheduled occurrence added one more note. The second case was stopped after inspection.

At 11:17:22 a tool had already reported creating `marker.txt` inside a private workspace. The Runner was killed while the next model call was in flight and restarted at 11:17:26. The session remained interrupted past the next due time, with one Attempt, two charged calls and an unchanged shared head. The unaccepted write was never published or repeated. It was stopped explicitly after review.

![The interrupted session identifies the edit and preserves the last accepted version](2026-12-26-unattended-stability/crash-runner.png)

### Offline queue and expired authority

The Runner was down from 11:14:01 to 11:15:55. Coverage, dispatch and inventory each queued once. They made no new calls while offline, then published at 11:16:27, 11:16:35 and 11:17:04. Replaying the four initial authorization requests during the outage did not start another task.

A fourth job expired at 11:15:06 before a first claim. The queued Run was cancelled but its parent still held four requests. Work invited the owner to investigate possible side effects and continue, despite zero Attempts. The pre-fix state remained available for inspection.

![An expired unclaimed job originally offered the wrong recovery action](2026-12-26-unattended-stability/expired.png)

The [deadline transaction](../../apps/server/internal/storage/work_deadlines.go) now closes a queued first turn that has never been claimed. Whichever worker observes expiry first records one deadline, cancels the unstarted Run, releases its unspent reservation, retains the admission and raises one notice. The test used another four-request grant at 11:20:32. Its reservation fell from four to zero at expiry with zero Attempts before or after reconnection. An already claimed session retains its history and review path.

![The repeated case requires authorization and has no active session](2026-12-26-unattended-stability/expiry-released.png)

The original case also exercised the upgraded interface. An expired paused session now prioritizes renewal. In Chromium, saving a future deadline returned the session to explicit review. With the Runner online it still had no Attempt. The owner then stopped that test case.

![Renewal leaves execution under human control](2026-12-26-unattended-stability/renew-limits.png)

## Budget accounting

The initial dispatch job used its entire nine-request grant. Its JSON line existed in a private capture. Coverage initially hit a publication conflict and later exhausted its allowance during recovery. Both original schedules were ended before extending session limits. Recovery included explicit selection of the latest shared base or a reviewed capture. Dispatch used 12 of its revised 14 requests. Coverage used 19 of its revised 26 across four Runs. New grants continued the files. These two outcomes required intervention.

An independent one-call job asked the owner a question. Submitting the same answer twice preserved one answer and produced one attention notice on exhaustion. A later tick did not spend an extra call. This case was stopped deliberately.

The audit uses the Server's [request authorization transaction](../../apps/server/internal/storage/remote_attempts.go) and the Work and Task ledgers. The Runner can announce a model step that the Server refuses. A crash can also occur after the charge and before a step reaches the event log. Charged calls are a conservative unit of permission. They cannot determine exact provider billing.

## Recovery across the clock

The Server stopped at 11:22:06 and returned at 11:24:36. Four schedules admitted one session each, including a one-minute report with three elapsed dates. The first report cited 11:24:26, the latest eligible instant. The next two runs used 11:25:26 and 11:26:26. This preserves the original cadence and the finite number of authorized starts. Replaying the four grants created no extra tasks.

![One admitted and two skipped starts after the Server outage](2026-12-26-unattended-stability/coalesced.png)

Two additional grants expired while the Server was down. A temporary rejection of one deadline fact at restart left its timer pending while the independent deadline committed. The blocked timer could not authorize a late session. After the rejection was removed both had one deadline receipt, zero tasks and zero charges.

### Empty file revisions

Git inspection uncovered an issue that a successful status alone would hide. The three reports and an earlier receipt check changed no bytes, yet four new revisions had been published. A write-capable Agent returned a full workspace archive and the Server created a new commit even for an identical tree. That could invalidate the base of a concurrent edit.

[Archive capture](../../apps/server/internal/resources/archive.go) now reuses the exact input version when both content and executable flags match. The ordinary Run publication path also skips an unchanged version. The result and its immutable reference remain available. Two follow-up checks with the same writer at 11:30:51 and 11:32:51 both reported 22 confirmed, retained `f23adc86` and created zero publications. The historical empty revisions are still present.

## Final uninterrupted workload

| Output | Finished occurrences in the last window | Requests used / allowed | Independent check |
| --- | ---: | ---: | --- |
| [Coverage history](2026-12-26-unattended-stability/coverage.md) | 6 | 38 / 78 | One dated bullet per occurrence, total 4 |
| [Inventory audit](2026-12-26-unattended-stability/ledger.csv) | 5 | 37 / 60 | Total confirmed changed from 22 to 24, shortage from 4 to 2 |
| [Dispatch log](2026-12-26-unattended-stability/dispatch.jsonl) | 3 | 17 / 42 | Each parsed JSON object matched the source. Shortage changed from 4 to 6 |
| [Payment audit](2026-12-26-unattended-stability/totals.csv) | 6 | 47 / 96 | Ignore void and pending rows, count each paid ID once, include negative adjustments |
| Two confirmations with no edits | 2 | 5 / 16 | Both summaries retained the correct due time and the same file version |

At 11:42:46 a timed local edit changed the synthetic payment input. The first three results contained three unique paid IDs and 910 cents. The next three contained five IDs and 1,800 cents. This is a local arithmetic exercise. No payment was made.

![The six-run payment audit in Work](2026-12-26-unattended-stability/payments-complete.png)

![The exact saved CSV opened in Files](2026-12-26-unattended-stability/payments-file.png)

Across all builds, the four cumulative files and [parallel sign-ups](2026-12-26-unattended-stability/signups.csv) contained 38 entries. I read the input and result at each pair of Git versions, recalculated each value independently, checked the exact due time and allowed changed paths, and verified that the earlier bytes remained a prefix. Both generated shell scripts stayed unchanged after creation. Running each script twice per original timestamp in separate temporary copies reproduced the exact published output after each of 32 invocations. This checks repeatability on these inputs. The scripts have no general guarantee for simultaneous processes manipulating the same file.

## Final reconciliation

- Twenty Work items ended with 13 completed, four stopped and three expired items awaiting a decision. Two of the expired items never admitted a session. The other expired before its first Attempt. There were no pending timers, active grants for future starts, residual reservations or external deliveries.
- The 53 distinct fired timer receipts matched 53 scheduled admissions and 53 Tasks. Five explicit continuation decisions account for the difference between 53 Tasks and 58 Runs. Of those Runs, 50 succeeded, three reached a request ceiling, three were interrupted by the crash tests and two expired in the queue. Every claimed Run had one Attempt. All 56 Attempts matched terminal Runner receipts. The journal also held four input imports. All terminal stream flags were clear.
- The five cancelled Tasks comprise the one-call question, two deliberately interrupted cases closed by the owner, the original expired queue case stopped after renewal and the automatically settled repeat. No failed or cancelled case is counted as an unattended success.
- The [CSV](2026-12-26-unattended-stability/occurrences.csv) records each occurrence once. `base` is the shared base at settlement, including any explicitly accepted change of base. `publication` is blank when no new revision was published. Limits before and after operator approval are separate. Each request total stayed within its effective grant and Work ceiling.
- All four Git repositories passed `git fsck --full --no-dangling`. Publication chains were continuous to their recorded heads, including the private ancestors of two reviewed recoveries. There were 42 Agent revisions with changes, four earlier empty revisions and four controlled input edits. Server and Runner SQLite integrity and foreign key checks passed after shutdown.
- There were 675 successful cross-table checks between 11:02:46 and 11:59:35. A monitor restart created a 40-second gap before the final window. The final audit also covered every earlier occurrence directly. The final window had 184 ten-second process samples. Server and Runner peak resident memory were 53.9 and 57.3 MiB. Median idle file descriptor counts were 13 on both at the start and end of the sampled idle periods. The sample is too short to rule out slow growth.
- Both private services and all monitors were stopped. The original database, journal and immutable files remain in the private test directory. Only synthetic outputs, selected screenshots and a reduced ledger accompany this report.

## Other regression coverage

These cases used deterministic local fixtures. Their precise races were not induced against the live provider.

- A heartbeat renewed an Attempt after the scheduler took its snapshot. Rechecking expiry inside the write transaction preserved the stream. Actual expiry stopped it.
- A worker produced late output or a coordination decision after a terminal receipt. The Runner rejected the late data without suspending unrelated operations. A true failure to persist an event still stopped dispatch.
- A cold boot with four schedules on one disconnected Runner covered a lost response, pending publication, late instructions and a human answer. Running out of requests after a reply or an input now generates a durable attention notice.
- A mode-only file change still produced a new revision. Byte-identical files with identical executable flags reused their baseline.

## Verification and limits

Local checks passed for the production build, generated sqlc bindings, Go tests and vet in the affected packages (storage, eventflow, daemon, remoteruns, orchestration, httpapi and resources), targeted race tests, TypeScript, focused ESLint, 83 Work UI tests, six Chromium desktop and touch schedule tests and `git diff --check`. The browser suite used fixtures. The live exercise used native execution and DeepSeek.

This run tested one machine and a single Runner. It cannot establish multi-day reliability, behavior under disk exhaustion or power loss, or exactly-once effects at a remote service. No GitHub or Feishu delivery, release verification or full CI suite was run. The next useful measurement is an overnight run with a longer history and separate disk and memory budgets.

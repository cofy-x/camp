# Twelve hours of scheduled AI work · 26–27 December 2026

**I would leave Camp running overnight for bounded local work whose result I can independently check.** Five schedules produced all 175 expected rows. Nothing was published twice, no call allowance was exceeded, and prior rows survived every update. Four early incidents needed a human decision. An explicit continuation also repeated a local write in a separate control. For a job that can spend money, send messages or change an external system, I would keep a separate approval or an independently idempotent delivery mechanism.

The strongest evidence for unattended execution is **8 hours 22 minutes on one unchanged Server and Runner pair**. The whole exercise spans a 12-hour scheduling window plus settlement. It includes deliberate outages, two fault-injection builds, live repairs and later dashboard upgrades. The last result settled at **01:12:19**. I shut down the isolated processes at 01:15:03 after verifying that the grants had ended.

| Main workload | Occurrences | Attempts | Charged requests | Median / p95 / maximum seconds from due to settlement |
| --- | --: | --: | --: | --: |
| Entire window | 175 | 179 | 1,324 | 70.88 / 167.27 / 463.08 |
| Due after the timeout repair, including later upgrades | 148 | 148 | 1,097 | 69.88 / 140.18 / 196.68 |
| Within the uninterrupted process interval, 15:14:51–23:36:51 | 118 | 118 | 880 | 70.73 / 140.18 / 196.68 |
| Final production build after 23:50:54 | 21 | 21 | 148 | 62.84 / 130.84 / 139.64 |

The last three rows overlap. The fixed-process interval had no operator intervention in the scheduled work. It included planned source updates, receipt resubmissions and read-only observations. The 142 main occurrences due from 15:15 onward all finished on their first Attempt, across the UI upgrades. Controls are separate. Together the main and control series admitted 185 Tasks, made 190 native Attempts and charged **1,349 requests**. These are Camp's charged request counters, including interrupted calls. They cannot establish a token total, provider invoice or currency ceiling.

| Main series | Completed / planned | Attempts | Requests / ceiling | Tool calls with matching result counts |
| --- | --: | --: | --: | --: |
| Procurement | 61 / 61 | 63 | 437 / 854 | 625 |
| Device latency | 37 / 37 | 38 | 303 / 555 | 502 |
| Orders | 31 / 31 | 32 | 241 / 434 | 401 |
| Shift costs | 25 / 25 | 25 | 187 / 400 | 295 |
| Excess stock | 21 / 21 | 21 | 156 / 273 | 225 |
| **Total** | **175 / 175** | **179** | **1,324 / 2,516** | **2,048** |

## Concurrency, budget and durable results

The [occurrence ledger](2026-12-27-overnight-stability/occurrences.csv) contains the scheduled instant, admission, first claim, settlement, input version, charges, ceiling, tool count, base, publication and output length for every main Task. There were 97 distinct due times, including 45 shared by multiple jobs and three shared by all five. The clock never fired two Tasks for one Work and due time. The four extra main Attempts were explicit continuations of interrupted Tasks under the original caps. No consecutive occurrences of the same Work overlapped.

In the last wave, latency and orders took the two Server slots. Excess stock and shift costs queued. Procurement waited with its count still at 60/61. Excess stock published `42dbd90f29` at 01:11:39. Procurement was admitted at 01:11:40 with that exact base and published `b42e544389` at 01:12:19. In all **21 shared-project collisions**, the second publication was based on the first. The very first collision needed a human to choose that version after an interruption. The other 20 followed the writer gate.

![The final five due jobs on the Scheduled screen](2026-12-27-overnight-stability/night-final-wave.png)

The largest observed single-occurrence charge was 13 of 14. Repeated authorization did not increase a budget. Every minute, a separate reader checked Task counts, timer events, grants, reservations, usage, publication uniqueness and external-delivery tables in a consistent database read. At settlement, all unused reservations had been released. No active schedules, pending timers, in-flight claims or pending Runner events remained. Four Work items still showed attention, three from the earlier exercise and one from this exercise's expired authorization. The latter retained its cancelled Task, zero claims and zero charges.

For every occurrence I checked the input file in the actual base revision against the seven fixture generations, recomputed the output with independent Python arithmetic, verified the previous byte prefix and the exact one-line suffix, and checked the Git path set. The first result could add its script alongside the output. Later results changed only the output. All 175 distinct publications matched their Tasks and the telemetry recorded online. All five final files matched the complete histories and all four projects still carried generation six of their input.

![Procurement after the final publication, with 61 runs and no skips](2026-12-27-overnight-stability/night-complete.png)

## What actually ran

The first due time was **26 December 2026 at 13:10** in Shanghai. The last due time was **27 December at 01:10**. All times in the text are UTC+8. The ledgers use UTC. Each schedule included both endpoints and had a hard end at 01:31. The experiment used the real wall clock, production builds from the working tree, one Linux Docker Runner, five writer Agents, four local projects and real DeepSeek V4 Pro requests through the Server. Camp had two Server slots and four Runner slots. No browser or open UI session was needed to fire the timers. Chromium was opened for inspections and the two explicit recovery choices.

I reused the **isolated test data** from the [65-minute exercise](2026-12-26-unattended-stability.md) to exercise upgrades and accumulated history. It already held 20 Work items, 53 Tasks, 56 Attempts, 312 charged requests and four source imports. Those are excluded from campaign counts. The preflight limit test and initial input files predate the first due time. Their rows are already present in the initial disk and process samples. No personal project files, external delivery, provider responses, configuration or raw session journals are in this report.

I used the owner API to preview and authorize the five schedules. The grants pinned the Agent, access, model, Runner, cadence, count and per-run limits. All five had at most three turns per occurrence. Their goals called for local POSIX shell and awk scripts, creation on first use, reuse on subsequent runs, and a second invocation with the same due time to check idempotence. Each script was to append a single row keyed by that time. I verified the resulting files and history independently. I did not assume that every model response followed every procedural instruction.

| Report | Every | Planned | Requests per occurrence | Independent check |
| --- | --: | --: | --: | --- |
| [Procurement](2026-12-27-overnight-stability/buy.csv) | 12 min | 61 | 14 | Count and sum positive shortages across 41 SKUs, including inbound stock and safety targets |
| [Device latency](2026-12-27-overnight-stability/latency.csv) | 20 min | 37 | 15 | Filter invalid probes among 101 rows, count valid delays above 500 ms and compute nearest-rank p95 |
| [Order reconciliation](2026-12-27-overnight-stability/revenue.csv) | 24 min | 31 | 14 | Deduplicate 63 IDs with repeats, exclude void orders, sum units and revenue in cents |
| [Shift costs](2026-12-27-overnight-stability/payroll.csv) | 30 min | 25 | 16 | Compute three team totals across 84 shifts, with time and a half after eight hours |
| [Excess stock](2026-12-27-overnight-stability/surplus.csv) | 36 min | 21 | 13 | Count, sum and find the maximum positive surplus in the same project as procurement |

The four input files changed at 13:25, 15:25, 17:25, 19:25, 21:25 and 23:25. All 28 edits including initial setup were resubmitted under their original request IDs. The shared heads advanced once per edit. The five schedule grants were immediately resubmitted, then each was resubmitted twice in seven batches, including during an outage and six minutes before the final wave. These **75 repeated grant requests** returned the original receipts. The driver never resubmitted an uncertain tool call.

![Opening wave with two running, two queued and a shared writer waiting](2026-12-27-overnight-stability/night-parallel.png)

## Failures, repairs and recovery boundaries

### Four real interruptions in the main workload

**13:10, procurement 1.** The upstream stream ended without a complete terminal message after three charged requests. The recorded tools only read files. The excess-stock writer advanced the shared project while the first task was stopped. At 13:12:53 I explicitly chose that newer baseline for the original due time. The Task finished with 11 of 14 requests used. No automatic replay or new grant occurred. The missing terminal message alone cannot establish a provider-side root cause.

**14:46–14:50, procurement 9, orders 5 and latency 6.** Three calls failed while waiting for response headers at about 30.01 seconds. These were separate executions. The fixed header timeout in Camp cut off valid opportunities for the model to finish. A second, general HTTP write timer could also expire during inference. The orders and latency attempts had no writes. Procurement had run its script in a private workspace. Its unaccepted change was unavailable for recovery under the old implementation. Before explicitly continuing at 14:51:14–22, I checked the tool records, unchanged shared heads and absence of a published row. The three tasks finished with 13/14, 10/14 and 8/15 requests respectively. I did not grant a new allowance.

The [Server model proxy](../../apps/server/internal/remoteruns/model.go) now uses the original absolute Attempt deadline during inference. Each call inherits the time remaining. Cancellation stays active and blocked downstream writes have a separate bound. The [native relay](../../apps/server/internal/nativeexecutor/model_relay.go) also respects execution cancellation. A separate deterministic HTTP/2 test held the first byte for 32 seconds and completed with a single request. In live use the one-second sampler recorded 36 main requests in flight for at least 30 seconds, with the longest observation lasting about 69 seconds. That sampler cannot distinguish time waiting for headers from time reading the response body. The macOS relay was not exercised on a physical Mac.

### What happens to a file already written

The original failure path could close the Attempt before the Runner returned an otherwise valid archive. The [storage transaction](../../apps/server/internal/storage/remote_attempts.go) now ends further model authority and records a stop before allowing a qualifying live writer to return a private result. A later success cannot promote it. Explicit cancellation or revocation supersedes capture. The [recovery checks](../../apps/server/internal/storage/task_recovery_files.go) bind a candidate to the same Task, Resource, input, draft fence, writer, completed receipt and cleanup confirmation. The default starting point remains the accepted Task draft. An unverified capture requires an explicit choice. Publication still checks the shared version.

I used two short-lived local overlay builds to cut a real model stream after one byte on the request following a successful local write. The overlay introduced a failure only. The production build was restored before selecting each saved version through Chromium. The [control ledger](2026-12-27-overnight-stability/controls.csv) retains both outcomes.

| Trial | Captured contents | What happened on explicit continuation | Shared result |
| --- | --- | --- | --- |
| 15:01, cut | `aee78a8c`, CHECK-178 | The Agent listed, read, **wrote again**, read and finished, despite the instruction to verify only | One publication, identical contents |
| 15:14, check | `61c81a62`, CHECK-179 | The Agent listed, read and finished, with no shell, edit or write call | One publication, identical contents |

![The inspected private result selected for continuation on the first trial](2026-12-27-overnight-stability/night-accept.png)

The first trial exposed a duplicate **local tool action** even though the publication was unique. [Conversation construction](../../apps/server/internal/runinput/conversation.go) appended the original goal again after the current instructions. [Preparation](../../apps/server/internal/remoteruns/preparation.go) and the [Task brief](../../apps/server/internal/runinput/task.go) now give the current turn one authoritative request, describe earlier work as context and direct the Agent to ask about uncertain effects. The second result supports the change. Prompt wording alone cannot enforce exactly-once effects for arbitrary shell commands or external services.

### Independent controls

| Local time | Fault or limit | Observed outcome |
| --- | --- | --- |
| 13:04 | One-request preflight | One charge, next request blocked. I stopped the control after verifying the hold. |
| 13:15:28 | Killed the isolated Server during inference. Restarted six seconds later. | One request, one claim. The shared head stayed unchanged through the next due time. It waited for attention until explicitly stopped. |
| 13:49:28–13:51:14 | Runner offline during two grants | The expiring Task reserved four requests, released all four and never received a claim. The valid latency Task started once when the Runner returned. |
| 14:02:29 | Killed the Runner after the write tool returned for `stranded.txt`, then restarted it seven seconds later | Two charged requests, one claim, unchanged shared version. No automatic replay. A write in an abruptly killed workspace has no guarantee of a usable archive. |
| 15:07:30–15:10:15 | Server offline for 165 seconds across one-minute ticks | The first admitted due time was 15:10. The next two were 15:13 and 15:14. Four missed starts were skipped across the outage and shared-writer contention. All three summaries contained the correct 84 data rows and due time. |
| 23:40:20 | One-request writer created `midnight.txt` before exhausting its allowance | One claim and one charge. The private version `84d184af` contained exactly `MIDNIGHT-421` followed by a newline. No shared publication. Review and explicit stop retained the captured bytes. |

The ten control occurrences used 25 requests and 11 Attempts. Five were deliberately closed after a hold and five completed, with two publications. The expired control had zero Attempts. A cancelled Task in this table records the operator's final disposition. It does not mean the underlying fault recovered automatically.

## Everyday use after hundreds of events

The old Work list put unrelated exceptions and finished jobs alongside the timers. Its activity feed also spent four rows on a single routine success. The opening screenshot shows why a user returning after a night away would have trouble distinguishing a blocked writer from an expired grant.

![Before grouping, one success takes four events](2026-12-27-overnight-stability/night-mid-activity.png)

- **Find the active schedules.** The Scheduled filter applies on the Server before pagination. It retains paused schedules, excludes ended schedules and ordinary manual work, and puts the next time and start count beside the Agent. Completed jobs remain available through Completed and All work.
- **Read the budget without opening a form.** The [schedule panel](../../apps/dashboard/src/features/workitems/ScheduleStatus.tsx) shows counts and separate Platinum progress bars for starts and model requests. At 23:37 procurement had started 53/61 while spending 385/854. A single progress indication would have been misleading. At 440 px the schedule fitted a 396 px content area without horizontal overflow.
- **Scan a night's results.** [Activity](../../apps/dashboard/src/features/workitems/WorkItemActivity.tsx) combines only an unambiguous adjacent group for the same execution. The report and underlying events expand separately. Ambiguous or split groups remain visible. I checked expansion and earlier/newer navigation. No events are deleted.
- **Inspect an interruption.** [Work](../../apps/dashboard/src/features/workitems/WorkItemDetail.tsx) matches the current Task and revision before showing the unpublished capture. When a scheduled allowance is exhausted or unconfirmed, the action reads “Review execution”. Continuing cannot silently raise the cap. The details still explain the need to end the schedule before changing its scope.

![Five schedules in a focused view](2026-12-27-overnight-stability/current-list.png)

![The two independent progress indicators and the result](2026-12-27-overnight-stability/current-detail.png)

![Routine successes grouped with expandable reports and detail](2026-12-27-overnight-stability/current-activity.png)

![Narrow Platinum window with both counts visible](2026-12-27-overnight-stability/final-narrow.png)

The live one-request test exposed a second navigation problem. Opening the right commit originally selected `dispatch.jsonl`, the first unrelated file. The Server now supplies the first surviving changed path. Both Work and the Task details pass it with the immutable commit. Chromium opened `midnight.txt` directly, showed the exact read-only contents, and made no mutating Work, Task, Run or Resource request during inspection. The request count stayed at one. For pure deletions the UI points to the Run to inspect removals. That branch has component coverage, without a live deletion trial.

![Unpublished capture with the schedule at its hard limit](2026-12-27-overnight-stability/final-capture.png)

![The actual changed file selected in the immutable version](2026-12-27-overnight-stability/final-files.png)

## Resource growth and accumulated history

There were 1,451 process samples at 30-second intervals, 725 consistency checks a minute apart, 146 storage measurements and 144 sets of four local API reads. The monotonic span between the first and last process samples was 43,500 seconds. The first sample was nine seconds before the scheduled start. The [hourly table](2026-12-27-overnight-stability/hourly.csv) covers twelve complete hourly buckets before the final due instant. Its last row precedes the five final completions. No unexpected process exits were recorded.

### Fixed-process comparison

I separated intentional process restarts from the resource trend. The longest continuous pair contributed 1,005 samples. For the [idle comparison](2026-12-27-overnight-stability/idle.csv) I used 15:25–16:25 and 22:35–23:35, with 96 samples each after excluding active Attempts and in-flight model calls.

| Metric | Server | Runner |
| --- | --: | --: |
| Early → late idle median RSS | 10.715 → 10.715 MiB | 10.719 → 10.719 MiB |
| Peak sampled RSS on unchanged processes | 22.715 MiB | 27.219 MiB |
| Peak sampled RSS across all builds | 27.238 MiB | 33.246 MiB |
| Early → late median open descriptors | 12 → 12 | 12 → 12 |
| Early → late median threads | 78 → 84 | 73 → 79 |
| CPU seconds over 8 h 22 min | 139.30 | 113.36 |
| Average share of one CPU core | 0.462% | 0.376% |

No sustained growth appeared in idle RSS or open descriptors for this process pair. Both thread medians rose by six. I would track them over several days before drawing a conclusion about a leak. Linux process counters exclude Docker, model execution elsewhere and the full child-process tree. Sampling can miss short peaks.

### Disk and recovery state

| Measurement | 13:09:51 | 01:14:51, after settlement |
| --- | --: | --: |
| Server database bytes | 5,509,120 | 24,571,904 |
| Server WAL bytes | 4,276,592 | 4,346,632 |
| Runner database bytes | 176,128 | 503,808 |
| Runner WAL bytes | 300,792 | 4,173,592 |
| Private session bytes | 4,455,990 | 27,810,266 |
| Session directories / terminal receipts | 56 / 61 | 245 / 250 |
| Logical bytes under Server resources | 26,434 | 158,396 |
| Tasks / run events / Work decisions | 54 / 1,509 / 286 | 238 / 8,001 / 1,045 |
| Shared publication records, including edits | 54 | 255 |

Private sessions grew by **23,354,276 bytes**, about 1.84 MiB/hour in this workload. The Server database grew by 18.18 MiB. Write-ahead logs are separate working files and should not be extrapolated as linear growth. After shutdown the database files measured 24,571,904 and 512,000 bytes. The Server transfer area, Runner operation directory and layer workspace held zero file bytes. The retained sessions remained available.

Both SQLite integrity and foreign-key checks passed after shutdown. All **246** finished Attempt IDs and **four** completed import IDs matched exactly **250** terminal journal receipts including prior history. Terminal command bodies and results were cleared. Event and coordination queues were empty. All four underlying Git repositories passed full integrity checks. All 255 publication links connected from each original through to the current head. The four historical publications with no content difference were from the earlier exercise. This campaign added 175 main publications, two control publications and 28 input edits.

### History access

The [local API samples](2026-12-27-overnight-stability/readings.csv) used the owner's first Work page and the procurement detail and history pages. Page size was 20. The longest gap was ten minutes across the controlled Server outage. Measurements include local request overhead. The values are milliseconds and use nearest-rank p95.

| Endpoint | First hour median | Last scheduled hour median | Overall p95 | Maximum |
| --- | --: | --: | --: | --: |
| Work list | 25.81 | 25.23 | 33.10 | 40.41 |
| Current Work | 2.23 | 2.04 | 2.63 | 3.65 |
| Tasks | 0.84 | 1.17 | 1.69 | 2.96 |
| Timeline | 1.06 | 1.06 | 1.50 | 2.52 |

I captured 30 cursor chains at 14:07 with page size two, including the first five procurement Tasks. Nine later reads of these chains reproduced the same ordered 205 entries each time, even as records accumulated. The [final pagination audit](2026-12-27-overnight-stability/pagination.csv) traversed all six history views for each schedule at page size eleven. Its 209 pages contained 2,135 entries matching the database in order, with no missing or repeated IDs within any view. Decisions and the reverse timeline each expose the same 715 records. The remaining entries were 175 Tasks, 175 timers, 350 evidence records and five actions. The largest compact re-encoded response measured 10,452 bytes.

### Why history needed changes

Source inspection and query plans identified several hot paths whose cost grew with completed work. I kept the original records and changed the access paths.

| Path | Change |
| --- | --- |
| Task results and Work pages | [Migration 54](../../apps/server/internal/storage/migrations/00054_work_history_indexes.sql) scopes sequence indexes to a Work item. [Work views](../../apps/server/internal/storage/queries/work_views.sql) and [task lookups](../../apps/server/internal/storage/queries/tasks.sql) remove SQLite text affinity from the comparison operand where necessary so the JSON expression index can be used. |
| Server reconciliation | [Migration 55](../../apps/server/internal/storage/migrations/00055_scheduler_active_indexes.sql) keeps terminal history out of active Task, Attempt and import polls. [Migration 56](../../apps/server/internal/storage/migrations/00056_runner_active_slots.sql) covers per-Runner slot checks and active work. |
| Runner command journal | [Schema v2](../../apps/server/internal/daemon/schema_v2.sql) indexes only non-terminal commands in scheduling order. The 100 ms poll no longer needs to walk retained deduplication receipts. |

I regenerated sqlc, inspected query plans on the populated database and compared Work IDs, statuses, revisions and Runner receipts across upgrades. The first comparison covered 21 Work items and 61 terminal receipts. The last covered 33 items and 229 receipts. The **small live database showed no immediate speedup**. Eight warm local requests per route around the first upgrade gave list medians of 26.69 then 30.14 ms, current detail 2.05 then 2.35 ms, task history 0.92 then 1.07 ms and timeline 0.93 then 2.08 ms.

The following are separate synthetic SQLite measurements. They demonstrate the scaling issue and cannot predict interactive latency. With 100 then 5,000 retained 4 KiB Run snapshots, the paused execution query grew from 0.56 to 25.08 ms before the change and measured 0.131 and 0.130 ms after it. A Task result lookup grew from 1.38 to 36.8 ms before and measured 0.751 and 0.758 ms after. Three scheduler polls with 20,000 terminal rows per table took about 7.8 ms before and 0.044 ms after. A separate Python SQLite journal test with 50,000 terminal receipts and two active entries measured 1,820 and 2.59 microseconds. Differences in drivers, caches and row sizes matter.

### Retention policy and operational risk

The [Runner monitor](../../apps/server/internal/daemon/storage.go) now includes private sessions as well as retained workspaces. A [bounded scan](../../apps/server/internal/daemon/recovery_storage.go) counts logical file bytes every five minutes, with limits of five seconds, 20,000 entries and 64 levels. Incomplete scans are marked. At 23:37:17 a complete production reading of **24,822,287 bytes** agreed with an independent disk walk. Notices begin at 80% of 10 GiB. Reaching 10 GiB or falling below 2 GiB of free space produces a warning. These are advisory thresholds. No observation grants deletion authority or blocks execution.

The durable history remains the main long-term capacity risk. A warning alone will not prevent a full disk. The next step I would prioritize is a user-initiated archive with a verified restore exercise, explicit retention rules for captures, and a clear low-space hold **before** spending another grant. Preserve immutable originals, pending recovery data, Runner identity and receipts needed to reject duplicate actions. No such archival or low-space stop was tested here.

## Verification and remaining limits

- The production build, TypeScript checks, scoped ESLint, 100 frontend unit tests and 12 selected Chromium and touch Playwright cases passed. These browser cases included renewed authority, stale captures, preserving an unfinished form and opening the right version with an alphabetically earlier unrelated file. Live Chromium observation was separate from fixture-based tests.
- Go tests and vet passed for daemon, storage, runinput, remoteruns, runnerprotocol, nativeexecutor, eventflow and httpapi. Targeted race checks ran on the affected daemon, storage, nativeexecutor, runinput and remoteruns paths during development. The slow first-byte and forced-stream tests were separate from the final production binary. No release suite or hosted CI ran.
- This exercise covers one Linux host, one Runner, small synthetic projects, two live slots, one model and bounded intervals. A longer incident without the owner could leave a schedule held. It does not establish behavior under power loss, a full disk, month-long growth, multiple physical machines, macOS execution or remote delivery.
- The [offline verifier](2026-12-27-overnight-stability/verify.py) uses only Python's standard library. Run `python3 docs/assessments/2026-12-27-overnight-stability/verify.py` from the checkout. It reconstructs the schedule and synthetic numeric expectations, checks per-occurrence limits, and compares every byte of each exported report. Independent database, journal and Git checks required the private test environment. The exported data cannot by itself prove provider usage or reproduce those private checks.

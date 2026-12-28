# Unattended scheduled Work · 26 December 2026

This closes the recurring execution item in the [personal assessment](2026-12-26-personal-use.md). The [earlier refactor](2026-12-26-refactor.md) shipped acknowledgment-based reminders. They remain available without a model. [Scheduled AI work](../workflow.md#scheduled-ai-work) is a separate owner decision inside the same Work window.

The [parallel stability test](2026-12-26-unattended-stability.md) covers later changes to writer admission, expiry, fault isolation and crash recovery.

## What the owner approves

Save the goal with **Keep track**, choose **Schedule AI…**, pick an Agent and review the proposed times, access, Runner and finite allowance. The default proposes four daily runs and eight model requests per run when the remaining allowance permits. A writer can change the shared project. External delivery and followed conversations are excluded. Each run evaluates the submitted goal or its saved completion criteria. The last positive result closes the series automatically.

![Live authorization before the Runner outage](2026-12-26-scheduled-work/offline-preview.png)

The first live review showed only a shortened title above the authorization button. The revised Platinum view above places the full instruction before consent and explains how a queued run differs from a missed date. The final copy also makes automatic closure explicit and includes any separate completion test. The list and detail views use the same schedule status. The controls for pausing the current session and pausing future dates remain separately labeled.

## Live evidence

Local builds of Camp Server and a single-slot native Runner named Bench used an isolated database, Runner journal and Git project. Lin’s Assistant used DeepSeek V4 Pro through the Server. The test Room contained synthetic volunteer rosters. Times below use Asia/Shanghai. File entries record the intended UTC instant even when execution starts late. The tests used successive local builds during refinement. No external delivery was requested.

### Browser exit and Server restart

An owner authorized two runs one minute apart with a maximum of eight model requests and three turns per run. Pausing and resuming left one pending timer. Chromium stayed closed from 10:39:00 to 10:41:05. The Server received SIGTERM at 10:40:24, was down at 10:40:31 and restarted at 10:40:36.

| Due      | Enqueued | Finished | Shared versions         | Calls  |
| -------- | -------- | -------- | ----------------------- | ------ |
| 10:39:30 | 10:39:30 | 10:39:53 | `6e43bb12` → `6c51b7d8` | 4 of 8 |
| 10:40:30 | 10:40:36 | 10:40:59 | `6c51b7d8` → `411c4df6` | 4 of 8 |

Two timer receipts, two Tasks, two Attempts and two publications matched two lines in the saved Markdown. Each settlement released four unused requests. Both rows report three missing bike volunteers and one missing ticket volunteer. The original snapshot remained unchanged. Inbox had one completion and no outstanding decision. The next minute produced no additional start.

![Two real roster checks in the saved file](2026-12-26-scheduled-work/series-file.png)

### Runner outage and overlap

The second series authorized two one-minute starts to update `dispatch.md`. Bench stopped at 10:43:23. At 10:43:40 the Server admitted a single session. It held the frozen baseline and eight reserved requests. There were still zero Attempts or model calls after 10:44:40. The Work window named the missing Runner connection and offered controls for the current work and the future schedule.

![A queued occurrence with its Runner offline](2026-12-26-scheduled-work/offline-queued.png)

Bench restarted at 10:44:43. The first session finished at 10:45:57 using five requests. The 10:44:40 and 10:45:40 slots passed while queued and running. Neither consumed a start. The next eligible date was 10:46:40. The window showed two skipped dates, the new time, and the first saved result together.

![The next future time beside the first publication](2026-12-26-scheduled-work/offline-rearmed.png)

At 10:46:09 a human edit in Files changed confirmed ticket volunteers from 11 to 9, advancing the shared version from `2f1e2964` to `e22a068a`. The 10:46:40 occurrence used that new input and published `0934605f` at 10:47:26. The first line still showed four openings. The new line correctly showed six. The journal had two distinct admissions, two Attempts and ten charged model requests out of sixteen. The completion message recorded both skipped dates.

![Two results before and after the human edit](2026-12-26-scheduled-work/offline-file.png)

![The completed series and its counts](2026-12-26-scheduled-work/offline-final.png)

### One-request stress case

The third grant allowed one start with one model request. The job needed to read the CSV before producing a result. It started at 10:48:06. At 10:48:12 the request gate refused the second model step before transmission. The task stayed available for review with one recorded Attempt, one charged request, no file edits or shell commands and no new publication. Inbox had one pending issue. At 10:49:08 there was still no second Attempt or pending timer. The owner explicitly stopped the Work. Both Task and Work became cancelled, the charge remained recorded and the pending issue cleared.

![Exhausted request allowance on the live Runner](2026-12-26-scheduled-work/budget-blocked.png)

This capture exposed a redundant pause option after the last start and a singular label error. The final UI hides that option when no starts remain and uses singular labels. The session report still advises inspecting uncertain effects before choosing how to continue.

## Evidence and limits

Across the three live scenarios the Server accounted for **19 model requests in five Attempts**. Four runs saved results. The fifth stopped at its intended limit. The counts come from Camp’s request gate and journals. They do not establish a provider bill. No external delivery was made. The private test Server, Runner and browser were stopped and their local execution records retained.

The following checks used local fixtures or controlled clocks.

- Six Playwright cases passed across Chromium desktop and a 390 px touch viewport. They cover explicit preview, a dropped authorization response, changed Agent authority, failed execution controls, final counts, and a changed completion test invalidating a visible approval. Four related browser regressions, 82 Work unit tests, TypeScript and affected lint checks passed.
- The [storage cases](../../apps/server/internal/storage/work_schedule_test.go) exercise two connections racing for a due timer, storage rollback, database reopen, journal migration, duplicate occurrence rejection, ownership, insufficient budgets, target and model drift, human answers, pause, expiry, blocked subscription routes and an uncertain in-flight request. The [calendar cases](../../apps/server/internal/orchestration/work_schedule_test.go) cover missed dates, 500,000 elapsed minute slots, skipped and repeated civil hours, clock rollback and busy slots.
- The production build, sqlc generation, six affected Go packages, Go vet and focused race checks passed. The last wording change was rebuilt and checked against reservation, allowance and scheduled execution tests.

[Touch authorization review from the fixture Runner](2026-12-26-scheduled-work/touch-review.png)

The grant is finite and attached to one Work. Independent Work can still compete for the same Runner or shared files. Publication checks remain in force. The one-hour recovery window applies to missed timer admissions. An admitted session may wait longer for its Runner until authorization expires. The uniqueness guarantee covers admission for a Work and due instant. Uncertain execution effects still require human review. This was a short live trial with controlled outages. Multi-day operation, external delivery and provider billing were outside the test.

# Would I leave Camp running on my own machine?

**Personal use assessment · 26 December 2026 · Camp `aa614e7a415a5c784c96802e871d6852c82405e5`**

## Decision

**Yes, for bounded work I can inspect when I return. I would still check the source version before trusting a derivative document, and I would check rule activity separately before going offline.** Both precautions defeat part of the reason to leave Camp running.

My best session started as a Chinese conversation about a repair café. I changed the number of desks, turned the reply into a job, answered a question from Inbox and got a usable bilingual sign. While I was away, other work moved forward. My worst session produced a polished, plausible invitation to the wrong place at the wrong time. I could open the right attachment from that same Work. The Agent never received it.

I would build Camp around **returning to work after time away**. The decision test for every screen is whether I can tell what ran, what changed, what needs me and what I am about to authorize. A desktop full of separately configurable coworkers is an expensive way to answer those questions for one person.

### Three things that would stop me using it every day

1. **I cannot rely on “attached” to mean “used”.** In W6 the retained plan said Maple Studio at 14:30. The invitation used Cedar Hall at 17:00. A human had to supply the facts again. Fix the handoff from Files to execution first.
2. **I cannot rely on a quiet Inbox.** A blocked stock request said “Needs attention” in a source log while the all-Room Inbox counted zero. The desktop also hid the only running job behind queued jobs and ranked unchanged inputs above a new file. Even when work succeeds I have to investigate.
3. **Taking over requires learning the execution model.** Steering, asking for changes, stopping, continuing after interruption and extending a completed job have different entry points and consequences. I recovered a five-person rota, but the version already written before a crash was absent from the recoverable draft. “Stop” ended a different Work for good.

### Where it earns its keep

| My job | What I would choose today | Why |
| --- | --- | --- |
| Reconcile local notes, write a brief, revise it tomorrow | Camp, with manual version checks | A private edit, a published version, a decision and a new task can coexist. W4 produced a brief worth editing. |
| Run two small checks while I do something else | Camp with known capacity and different Agents | The browser can disappear. I can come back to a specific decision or report. Three submissions on one two-slot machine exposed the limits. |
| Debug one repository interactively | My existing Codex CLI or Claude Code workflow | I want my current checkout, command output, a diff and the next instruction together. Camp added import, membership, routing and result discovery to a one-line calculation bug. |
| Ask one question or think aloud | Ordinary chat | A recipient picker, a Room, a queue and file publication messages get in the way. Discussion earns its place when a reply becomes Work. |
| Turn stock posts into drafts or send anything unattended | Supervised draft generation only | The arithmetic was right and the cap held. A blocked request was easy to miss. No outgoing delivery was tested. |

These are workflow preferences grounded in this Camp trial. I did not benchmark competing clients or assume they lack background execution. Camp's distinct proposition is a **single private return point across unrelated jobs**, with versioned artifacts and explicit authority to continue.

## What was actually tested

I read the repository instructions and local setup guidance first, used the installed product, recorded screens, then checked the longer design documents and implementation against the observations. This is one operator using synthetic material on one machine. All model work described below was live. The browser was driven through visible controls with Playwright. Database reads, Git comparisons and independent tests were used to investigate results.

**Evidence convention.** “Observed” covers browser interactions, screenshots, responses, process operations, recorded events, stored rows and file comparisons. “Source” traces an explanation to this revision. “Judgment” and the proposed design and priorities are recommendations. W1–W14 are the local Work sequence numbers. All times are Asia/Shanghai, UTC+8. Short hashes identify this isolated installation only.

| Layer | Observed setup and scope |
| --- | --- |
| Build | Ubuntu 24.04.5 amd64, Go 1.27.3, Node 24.22.3 via fnm, pnpm 12.11.2. Ran `fnm exec --using 24.22.3 make install build`, used the embedded Dashboard in `dist/camp`, ran doctor and served on `127.0.0.1:43861`. |
| Isolation | Fresh private Server directory, SQLite database, Git stores, separate browser profile, two new Runner directories and journals. Fictional owner Lin, Team Studio, Rooms general, Pilot and Receipts. Four Markdown originals and four Node project files. All eight original SHA-256 checks matched afterwards. |
| Execution | Native Linux Runner with the prepared LayerFS runtime and Linux container isolation. Docker Engine 29.6.2, FUSE 3 and bubblewrap available. Bench had one slot, Twin had two. Both ran on the same host. The Server ran natively. No cold runtime build. |
| Model | Existing private, mode-600 Server configuration selected via `--env-file`. Configured fields were locked in Settings. Real `deepseek-v4-pro` through the Server on all 21 Runs. No provider credential entry in the browser. |
| Browser | Real headless Chromium 161.0.8219.4, Playwright 1.66.1. Desktop and compact viewports from 1440 × 900 to 390 × 844, including 1366 × 768, 1280 × 800, 820 × 600 and 540 × 520. Also emulated touch at 390 × 844, DPR 2. English interface, English and Chinese content. |
| Boundaries | Warm developer machine. About 20 minutes of interaction through 09:15:36. No overnight soak, second physical machine, macOS, real handset, independent human usability sample, hard power loss, external delivery, CI or release suite. Only local synthetic work and authorized model calls. The test rule was disabled and both Runners and the test Server stopped afterwards. |

**Observed accounting.** [Work ledger](2026-12-26/work.csv) records 13 completed including one manual reminder, and one cancelled. [Run ledger](2026-12-26/runs.csv) records 21 Runs, including two direct Discussion turns, across 21 distinct Attempts. Eighteen succeeded, two were interrupted and one cancelled. Fourteen internal Tasks include two for W6 and none for W14. There were 93 `model` events, 139 tool calls, 136 tool results and 18 completion events. The three unmatched calls were on the killed Runner's first W9 turn. Event counts do not establish billable requests or the outcome of an unacknowledged effect.

The ledgers contain selected fields and short IDs. Work descriptions are shorthand. Attempt creation approximates dispatch, and the final update approximates settlement. Neither measures pure inference. Tree IDs come from the backing Git stores. An empty result commit means there was no result commit on that Run. The separate file count is the Run's own list. Screenshots below are original browser captures. Session cookies, setup codes, raw model traces, full database rows and private configuration are excluded.

## A · From a blank installation to a useful file

**Observed — completed.** I counted **13 milestones** on my route, grouping form fields and navigation together. I counted decisions and context switches. Actual click counts will vary.

| Stage | Steps taken |
| --- | --- |
| Prepare the host | 1. Select the pinned tools and check the existing runtime. 2. Install dependencies. 3. Build. 4. Run doctor. 5. Start the Server with the fresh directory and private model settings. |
| Claim the desktop | 6. Use the private setup token and create the Team, display name, username and password. 7. Find **Set up AI…** at the bottom of Desktop and check Getting Ready and Models. |
| Supply execution | 8. Create a Runner enrollment called Bench. 9. Return to the terminal for Runner setup and allow two explicit source directories, `notes` and `till`. All 12 reported checks passed. 10. Start the Runner process. |
| Get a result | 11. Go back through Runners and Settings, choose a personal Lin’s Assistant for general, allow editing, create and add it. 12. Open New work from Getting Ready, describe a Saturday checklist for six volunteers and two tables with no walk-ins, start it. 13. Open the result in Work and Files. |

The account request was at 08:56:56, enrollment at 08:57:13, Agent creation at 08:57:37 and W1 submission at 08:57:45. At 08:58:04 I had a [19-line desk checklist](2026-12-26/checklist.png) covering preparation, check-in and handoff. That is about 19 seconds from submission and 68 seconds from account creation with automation on a prepared machine. A first-time human also has to find the configuration, install the runtime and interpret the options. The timings exclude that effort.

![First desktop with the main goal box, three empty groups and a small setup link in the bottom status strip](2026-12-26/first.png)

**First impression.** I understood the question at the top immediately. The next useful action was actually the smallest link at the bottom. [Getting Ready](2026-12-26/ready.png) correctly distinguished configured, connected and verified. [The online Runner](2026-12-26/runners.png) still offered two adjoining setup actions. The built-in Assistant had no usable route in my new Rooms. [New work from setup](2026-12-26/new.png) already selected AI delegation. Ordinary creation and Follow up required a deliberate choice.

**Observed second setup cost.** Files → Sources → Import from Runner → [choose an alias](2026-12-26/aliases.png) → create a Room, twice. Opening a Room took me to Discussion. The [access message](2026-12-26/noagent.png) directed me toward Runner ownership even though I had a working personal Agent elsewhere. I fixed both projects through Discussion → Manage → Join Room.

**Judgment.** Default the Team and general Room in personal use. Show one guided route from the main goal field to a usable local Assistant. Put the exact next terminal command and a live return point together. After import offer “Use Lin’s Assistant here” with the actual machine and access to approve. Never inherit a new directory grant silently.

## B · Conversation that turns into a job

**Observed — completed.** I addressed Lin’s Assistant in Chinese in general. For the fictional 松果 repair café, 24 people at three minutes each and two simultaneous desks gave 36 minutes. I then reduced this to one desk beginning at 09:15 without repeating the name or counts. The reply retained the context and calculated 10:27. The first turn briefly waited behind W1. The second reused the session.

![Discussion after two Chinese turns, with the message action menu open](2026-12-26/follow.png)

I used **Follow up…** from the overflow menu. [The handoff form](2026-12-26/transfer.png) copied the answer into an editable goal with its origin and follow-replies option. I replaced the answer with the actual deliverable, a bilingual notice, asked for a decision about contact details, selected AI delegation and started W2. The output retained the changed desk count, time and name. That demonstrates continuity in this thread. It says little about long histories or other Rooms.

**Observed contradiction.** I had asked for no files. The UI reported “Saved to room files” and showed checks as unconfigured. Both direct Runs recorded zero changed files and `published=1`. Commits `2e2dd763 → 186c906b → ee67472a` all pointed to tree `8bbdff67`.

**Judgment.** Keep the conversation in its original language. Put **Make work** beside Reply. Prefill a short editable goal, show which messages travel with it, and keep the original available. Distinguish posting, asking and spending an existing allowance. Hide empty file and check metadata on ordinary answers.

## C · Fixing and extending a real program

**Observed — completed, with a separate Work for the extension.** I made a dependency-free Node 24 project with a README specifying integer cents and one rounded discount per combined receipt. A bad implementation rounded each ticket separately. Two 995-cent tickets at 10% returned 1,790 instead of 1,791. Running `node --test` locally gave three passes and one failure.

In Receipts I selected a writer and a read-only reviewer, specified who should start, and requested diagnosis, a fix, tests and review. W3's [tool view](2026-12-26/tools.png) and [session](2026-12-26/session.png) exposed reads, shell activity and edits. The writer read the requirements, ran the test suite, changed `receipt.js` and `receipt.test.js` and ran it again. The added half-cent case required a final amount of one cent for three one-cent tickets at 50% off.

| Independent check | Evidence |
| --- | --- |
| During review | I opened the [draft](2026-12-26/draft.png) and [corrected source](2026-12-26/change.png). I exported Git commit `46ea3dcc` into an isolated directory. Five tests passed. [Actual two-file diff](2026-12-26/receipt.diff) from base `4445ab3b`. |
| After handoff | Published `4c809482` had exactly the same tree as the reviewed draft, `22d0cbc9`. [Completed Work](2026-12-26/codecomplete.png) offered four paths including unchanged README and package metadata with review actions. I needed the Git comparison to establish the overall change. |
| Extension | The completed item's More menu exposed Records, Open Room and Refresh. I created W7 in Receipts to reject −1, 101 and fractional percentages with `RangeError` and retain the earlier tests. I exported `9be4be4c` separately. Eight of eight passed. The original folder still contained the original bug. |

**Judgment.** This is useful for an isolated patch. The result should lead with “2 files changed · 5 tests passed in an Agent command · View diff”. A configured Camp check requires its own receipt. Do not promote a model's claim or a shell transcript into one. Offer **Continue from this version** with a linked goal, an explicit allowance and a reviewable patch back to the user's checkout. Keep originals immutable.

## D · Editing a brief and using it as the next input

**Observed — good brief, failed reuse.** I imported a pilot export, a correction, a cost note and an operations note into Pilot. W4 read them and wrote `January-plan.md`. [Open the original generated Markdown](2026-12-26/January-plan.md.txt) or [see the preview](2026-12-26/report.png). I checked the recommendation against all four sources.

- Removing six duplicates from 102 produced 96 reservations. Visits per available slot rose from 72/120 to 85/120, or 60.0% to 70.8%. The report separated attendance from booking rate.
- East Hall cost $180 against $250 available. Adding West took it to $290. The recommendation saved $70 of headroom and identified the missing reconciliation volunteer.
- It named Mira for Fridays and Sam for the January 6 fix test. “Plan author” for the January 31 report was an assumption. The notes assigned no owner for that report. I would label proposed owners explicitly.

From the read-only result I used **Return to Latest → Edit Text**. I saw a [private editor](2026-12-26/editor.png), published changes, checked [version history](2026-12-26/versions.png) and reopened the document. I set Lin as owner and added a meeting location and time. This distinction between my unfinished edit and shared input is worth keeping. During generation [the progress view](2026-12-26/late.png) could show writing activity while Files still showed zero. A live write, a captured draft and a published file arrive at different times.

### The same Work showed one plan and used another

This was a deliberate two-version test with one discriminating fact. No invitation was sent.

| Step | Observed state |
| --- | --- |
| 1. Track without delegating | W6 used Keep track → [Attach File…](2026-12-26/attachplan.png). At 09:05:27 the attachment row pinned `January-plan.md` at **A** `905b55c2`, Maple Studio at 14:30. |
| 2. Change the shared copy | I published **B** `d1c62a32`, Cedar Hall at 17:00. The attached A still reopened correctly. |
| 3. Delegate at 09:06:54 | My additional instruction was “Use the exact attached version, even if the shared Room copy has changed. Do not send the invitation.” Run `55307f35` recorded B for both `inputCommit` and `baselineCommit`. Its references were empty and A was absent. |
| 4. Inspect actual inputs and output | `camp_read_task_inputs` supplied the extra instruction. At 09:07:28 the Agent read `/workspace/January-plan.md`. The invitation `1963234d` used **Cedar Hall at 17:00**, with the right owner and $70 remaining. It was already in Room files when Camp asked whether the Work was complete. |
| 5. Repair and verify | I used Request changes, supplied the correct location and time explicitly and verified `e58d00f2` from Run `b07c9ad8` before marking done. It said **Maple Studio at 14:30**. Both Task records survived. |

![W6 attachment opened from Work. The meeting update at the bottom says Maple Studio at 14:30](2026-12-26/attached.png)

![W6 first saved invitation. The first line says Cedar Hall at 17:00](2026-12-26/wronginvite.png)

**Judgment.** This is the highest-risk product defect. Historical storage worked. The transition from a human-visible attachment to an authorized model input failed. A carefully worded prompt cannot supply missing bytes. Keep **Link for me** distinct from **Use this exact version**. At delegation preview both the pinned reference and the writable Room baseline. Require an explicit choice on a conflict. Block a promised input that cannot be mounted. Do not silently grant access to everything a human linked.

## E · Leaving several jobs running

**Observed — parallel execution and browser independence verified.** I switched between Desktop, Work, Discussion, Inbox and Files, then closed the persistent browser process entirely and reopened the same profile. I tested three combinations to separate normal queueing from parallel progress.

| Trial | What happened |
| --- | --- |
| One slot, Bench | W3 and W4 arrived 1.33 seconds apart behind W2. [Desktop counted three](2026-12-26/parallel.png), showed two queued and hid the running turn under “Show 1 more”. Browser closed 09:00:34–09:00:47. W2 had tool activity at :38 and :44. I returned to [Work](2026-12-26/reopened.png) and had to reopen progress. |
| Two Runners | W7 on Bench and W8 on Twin overlapped from 09:08:09 to 09:08:18. Both showed model work in flight. I [checked the pair](2026-12-26/livepair.png), closed the browser from 09:08:10 to 09:08:17 and returned before stopping W8. |
| Two slots on Twin | At 09:13:29 Editor started W11 in general. At :30 Editor's W12 in Pilot queued. At :31 Tester started W13 in Receipts. While the browser was closed from 09:13:42 to 09:14:02, W11 finished and W12 started at 09:13:58. W12 produced `budget.csv` with $180 and $290 options. W13 ran through 09:14:27. |

![Two working rows and one queued. The later Tester job overtook the second Editor job](2026-12-26/twins.png)

After the one-slot trial I stopped Bench and repeated setup with `--slots 2`. The command succeeded but its effective capacity stayed at one. A newly enrolled Twin with two slots provided the control above. Concurrent jobs are real. Assigning both to my favorite Assistant can serialize independent projects even when capacity is available.

**Judgment.** Desktop is the fastest reentry when it shows the right rows. Work is the reliable inventory. Inbox worked for questions and interruptions. “Queued” needs the actual cause and a route to it. Say “Waiting for Editor, now on the rota”, “Bench offline” or “Both slots busy”. Keep the current authority unless I explicitly change the assignment.

## F · Intervening without losing the thread

**Observed — answer and steer worked, pause was missing.**

- **Answer.** I explicitly asked W2 to ask through Camp about the contact choice. The Agent asked at 08:58:55. [Inbox → Answer…](2026-12-26/inbox.png) offered front desk only or a phone. I chose the desk, added a request for bold booking confirmation and used [Answer and continue](2026-12-26/answer.png) at 08:59:55. The same Task resumed. `notice.md` at `03fac2c5` included both languages, 24 guests, three minutes, one desk, 09:15–10:27, the bold reminder and no phone. This tested the question mechanism. Spontaneous judgment about when to ask remains unverified.
- **Steer.** During W3 I used View progress → Open session → Add input for next turn at 09:01:12. I asked for a short TESTING file or a README command. The reviewer subsequently acknowledged the README already documented the command. This was next-turn input. More → Add context is a distinct action, and I could not assume an active tool would immediately change course.
- **Revise.** W6's explicit review step allowed Request changes under the same Work. It created a new Task. W3 had already ended, so I used a separate Work for the next change.
- **Stop.** During W8 I used [Stop work…](2026-12-26/stop.png) and entered “Wait for a revised headcount.” The [terminal item](2026-12-26/stopped.png) retained the note and history. Its unpublished commit `ba26f392` had the same tree as its baseline. There was no new rota and no pause or same-item resume action. I created W9 for five staff manually.

**Judgment.** Give each Work a persistent input field with a clear destination and effective time. Separate **Pause after this safe step** from **End work**. After a terminal stop offer **Start related work** with inherited context shown and fresh consent. A completed or cancelled authorization must stay closed.

## G · Writer and reviewer

**Observed — real handoff, high setup cost.** In Receipts I used [the Agent creation form](2026-12-26/agent.png) to create Auditor with handle `@audit`, review instructions, read-only access and Bench. I checked [membership](2026-12-26/agents.png), selected the allowed participants under Change…, picked Lin’s Assistant first, inspected the [allowance form](2026-12-26/allowance.png) and asked explicitly for a [handoff](2026-12-26/handoff.png) before completion.

| W3 turn | Approximate queue | Attempt interval | Evidence |
| --- | --: | --: | --- |
| Lin, fix | 30 s | 83 s | Ran tests, wrote two files and handed over a draft. |
| Auditor, review | 122 s | 74 s | Read the draft, explained the arithmetic and reported PASS. Explicitly did not run a shell test. |
| Lin, finish | 27 s | 16 s | Returned after the stock job, completed publication with the same tree. |

Elapsed time was about 351 seconds. Roughly half was waiting, including time behind an unrelated brief and stock note. [Work Activity during review](2026-12-26/reviewhistory.png) showed only “Work created”. Useful evidence lived in the session. The same underlying model played both roles. Checking a participant permits that Agent to act. The checkbox alone is no guarantee that review will occur.

**Judgment.** Keep optional read-only review for risky changes or a requested second perspective. A deterministic test is more valuable for a tiny rounding fix. Offer “Review this patch” with scope, cost and the last check result. Avoid a permanent cast of Agents and a return turn just to repeat a verdict. Preserve the writer's publication authority and distinguish an AI opinion from human approval.

## H · What survived three different interruptions

**Observed — durable queue and safe refusal to retry, incomplete draft recovery.** I used only the isolated processes, same private directories and original Runner identities. The browser request log retained method, path, status and time without bodies, headers or query strings. I correlated it with Server restart warnings, Runner connection loss, terminal journal entries, Run events, Attempt rows and Git contents. The primary browser log captured 2,846 responses under `/api/`, all HTTP 200, including frequent refreshes. This count excludes failed connections without responses. None of those status codes identified the wrong invitation or the missing decision.

| Fault injected | Observation and disposition |
| --- | --- |
| Bench temporarily offline, then clean Server restart | I stopped Bench around 09:06:37, submitted W6 for execution and created W7. Both queued. I sent SIGTERM to the Server at 09:07:13. [The offline view](2026-12-26/serverdown.png) kept the last known rows. After starting both again the original queued turns each acquired one Attempt. No enrollment or repeat submission was required. |
| Twin killed during W9 | At 09:09:13 I killed the Runner while `5a7e5fd1` was reading inputs. It restarted from its journal. The turn became interrupted at 09:09:23. [Inbox](2026-12-26/recoveryinbox.png) led to [the reason and draft](2026-12-26/resume.png). I reviewed the state and explicitly continued at 09:09:50. |
| Server killed during a command on Bench | W10 `f417b942` recorded one `sleep 18 && node --test` at 09:10:12. I killed the Server at 09:10:17 and restarted it by 09:10:20. The same Attempt finished at 09:10:39 with `smoke.md` and eight passing tests. One recorded invocation, no second Attempt. |
| Same Server crash during a model stream on Twin | W9 `aabda7dc` wrote `rota.md` at 09:10:12 and read it back at 09:10:14. The stream was interrupted at restart. No accepted artifact digest or result commit. Open Task Draft showed only `desk.md`, `notice.md` and `restock.md`. I inspected the gap, authorized continuation at 09:10:56 and got a fresh five-row rota at 09:11:27, commit `37435456`. |

![The same restart interrupted a model stream and left a local test command running](2026-12-26/aftercrash.png)

[The draft after the write](2026-12-26/lostdraft.png) is the critical distinction. I could not open the written rota as a file through recovery. Some text may remain in tool history. I could establish that the recoverable version was missing. I could not establish whether other copies survived. Previously accepted versions remained readable. I observed no unauthorized replay in these trials. A short local test cannot establish exactly-once external effects.

**Judgment.** The error saying the stream cannot resume and was not retried is excellent. The route Check issue → Review and continue → Continue → [choose settings](2026-12-26/continue.png) → Continue work asks me to reason about Agent, extra turns, requests, rerouting, starting files and next instruction at the worst moment. Lead with the last accepted filename, time, later observed writes and any uncertain operation. Offer one reviewed continuation from that point. Where safe, capture a private candidate after settled edits for inspection and explicit adoption. Never publish, resume or rerun an uncertain action as a side effect of inspection.

## I · Restocking from posts and a one-time reminder

**Observed — automatic follow-up worked once, a limit exposed an attention gap.** In Discussion → More → [Sources & rules](2026-12-26/rules.png) I chose Room discussion, Auto and a rule for `STOCK:` posts. It could calculate the deficit and write `restock.md`. I instructed it to place no orders and send nothing. I selected Lin and Lin’s Assistant. [The form](2026-12-26/auto.png) initially offered 20 assessments and five tasks per day, six turns and 24 requests per task, plus five per-Work limits. I reduced the daily caps to four assessments and one task before saving revision 1.

| Input | Actual decision |
| --- | --- |
| Wristbands, target 48, available 17, Post only | `post_only`. Discussion only. No Work. |
| Badges, target 36, available 13, normal Room post | Automatically admitted W5. `restock.md` at `7d91f66e` correctly requested 23. [Room publication](2026-12-26/autocheck.png) occurred at 09:06:00. I confirmed completion at 09:06:37. |
| Zip bags, target 12, available 5, separate top-level post while W5 was active | `daily_task_limit` at 09:02:50. The source said Needs attention. No second task. The all-Room Inbox below showed zero pending. |

![Source Activity shows the zip bag limit, badge work and discussion-only control](2026-12-26/compact.png)

![All-Room Inbox moments later says nothing needs attention](2026-12-26/attention.png)

I found three evaluation records, `accepted`, `needs_attention` and `complete`. Daily usage was three evaluations and one task. The final evaluation related to completion. There were zero delivery rows. I switched the policy Off and saved revision 2. A text instruction such as “no orders” is weaker than restricting available actions. The tested limit bounded task admission. It does not cap money spent.

**Observed reminder control.** I created W14 to review badge stock manually, chose Keep track → More → Set reminder for 09:15, and got one Inbox item at 09:15:01. [The due Work](2026-12-26/duework.png) favored Start work. More → Mark done closed it at 09:15:36 without any Task. I found a one-time reminder and event follow-up, no general repeating calendar control in the tested UI. I did not simulate recurring success.

**Judgment.** For one person, “Prepare a stock note when I post counts” is useful. A policy editor distributed across Room membership, participants, several overlapping allowances and source activity is too expensive. Start with a disabled template, a sample event preview, a minimal grant, next possible action, limit reset time in local time and a visible off switch. For manual reminders lead with Mark done and Snooze. Offer model work separately.

## Reading the desktop as a designer

**Observed and judged from the captures.** The gray raised controls, tiny campfire, lavender texture, recessed white panes, blue selection and pinstriped active title bars form a coherent Platinum desktop. The most convincing details are focus, active versus inactive frames and the small icons that still read as objects. A modern card grid would lose that character. The weakest details are the little seams between unrelated controls, multiple levels of frames and similar emphasis for actions with very different cost.

![The desktop window overview with several tools still open](2026-12-26/windows.png)

| Surface | What I saw | What I would change |
| --- | --- | --- |
| Desktop | Strong first focal point. Most of the first screen was empty. Three empty groups competed with a small setup link. After W9, [recent results](2026-12-26/last.png) led with `desk.md` and `notice.md` at 09:11. Only `rota.md` was new. | Put one actionable setup row beside the goal until ready. Show running ahead of queued, then one actual change or summary per job. Keep the bottom strip for machine status. |
| Work | Good bold goal, quiet Room and Agent line, readable dot plus text. “Working” here and “Running” on Desktop describe the same turn. Long generated goals dominate lists and truncate in detail. | Use one vocabulary and a short editable title. Put the current action, last meaningful tool event, elapsed time, input and Stop in the first pane. |
| Inbox | Questions with concrete alternatives were fast. [Activity](2026-12-26/inboxlog.png) showed the 08:58 question as a later creation summary, adjacent to the 09:00 completion. Unread dots compete with the decision count. | Preserve original event type and time. Reserve the prominent badge for decisions and display the current resolution separately. Give every actionable exception an owner. |
| Files | Preview and Source were clear. History and publication protected my edits. A disabled Edit Text near the title and “Historical version” at the very bottom were far apart. Tables fitted but wrapped heavily. | Place a version strip beside the filename with Compare, Edit latest and Use version. Expand the reader for wide tables. Show pending capture separately from saved files. |
| Discussion | Reply was obvious. Turning a message into a job lived beside Ask agent and Remember this in overflow. Progress summaries pushed my own text out of view. | Default to the last consciously selected recipient in context, show the audience before sending, group system updates under the linked goal and expose Make work. |
| Settings, Agents, Runners | The readiness table was frank. Similar Assistants had different access. I managed identity, membership, owner, default machine and grants in different places. Getting Ready and Verify Runner touched in the Runner pane. | Show one local machine row with effective slots, current use and an explicit grant editor. Present the personal Assistant first. Leave a visible gap between adjacent controls. |
| Automation | The Activity tab made all three outcomes legible. Finding it required a Room and More. The save bar stayed visible while nested allowances scrolled. | Keep the pinned save action. Add a Work-level Rules list and link each blocked event directly to its rule and decision. |
| Progress and history | A session exposed useful tool calls while Work Activity could look empty. Separate Files and result sections and per-file review commands obscured the answer. | Put milestones, input receipts, handoffs, checks and final changes in time order. Expand commands on demand. Put a single review action at result level. |
| Menus, forms and dialogs | Stop allowed a reason, the answer form accepted extra requirements, and Escape dismissed menus. Long allowance forms pushed submission below the visible pane. More hid both daily actions and diagnostics. | Use a persistent confirmation row, one verb describing the consequence, and one expandable advanced group. Put common actions next to the object. Keep keyboard focus visible. |
| Loading and failure | [Offline Desktop](2026-12-26/serverdown.png) retained data with a useful yellow warning. I also saw several section errors during downtime and briefly an offline menu with refreshed running content on reconnect. | Coordinate one freshness time per connection, retain last-known content, indicate partial loading locally and provide a single retry for a shared outage. No latency percentile was measured. |

### Type, scale and movement

**Observed.** Sampled controls used Chicago Kare at about 12 px with 18 px line height. Markdown body text was about 15 px with 25.5 px line height in the Inter and Unicode fallback stack. The report and Chinese replies were easier to read at length than execution metadata. The fine bevels work at desktop size. Dark small text, blue links and little button outlines at equal weight can make the bottom of a form look like a row of unrelated commands.

I shaded, expanded and zoomed windows, switched via the Control Strip and used Show All Windows. The overview recovered buried windows. The shared Work, Inbox and Files frame kept switching cheap but prevented leaving a reference and the work detail side by side in that frame. Overlapping Settings, Runners and Agent setup stayed around long after initial setup.

- [820 × 600](2026-12-26/small.png) and [540 × 520](2026-12-26/narrow.png) showed part of the New work heading under the filter row after a resize. The smaller view stacked status well. This is an observed scroll or resize state. The captures alone do not isolate the CSS cause.
- At 390 × 844, [Desktop](2026-12-26/phone.png) truncated both active titles, while [Work](2026-12-26/phonework.png) wrapped them usefully. The [Discussion participant strip](2026-12-26/narrowchat.png) clipped the next Agent. I could tap Open Inbox in [touch emulation](2026-12-26/touch.png). A successful tap is limited evidence of touch ergonomics.

**Judgment.** Retain the compact desktop and use larger invisible hit areas around its small glyphs. For touch, target roughly 44 CSS pixels for primary actions, allow two lines per goal and use one maximized window with a labeled recipient selector. Keep Chicago for chrome, reserve the body face for prose and long statuses, align controls on common baselines, and give text links room to separate from beveled buttons. Test a side-by-side file inspector on wide screens before adding more floating windows.

## What the implementation explains

**Source analysis.** I compared the experience with the [README](../../README.md), [Work and Run decision](../decisions/work-and-run.md), [architecture](../architecture.md), [lifecycles](../lifecycles.md), [design principles](../design.md) and [workflow](../workflow.md). The distinction between a goal and its execution held up well. Two intended promises failed in the product I used. The interface did not reliably show the exact inputs for the next execution or every decision still needing me.

### 1. A stored link and an execution reference have different paths

[Attachment storage](../../apps/server/internal/storage/work_files.go#L43) checks Room ownership, the current commit and path, then records the attachment and a decision. [Migration 50](../../apps/server/internal/storage/migrations/00050_work_item_files.sql) protects the rows. The [API](../api.md#L247) and [Work result type](../../apps/server/internal/orchestration/work_results.go#L50) distinguish `manualFiles` from Agent results.

On **later delegation**, [the change handler](../../apps/server/internal/storage/work_changes.go#L195) constructs a session input with participant IDs and the first Agent. [Task creation](../../apps/server/internal/storage/tasks.go#L185) admits the Room's current commit and freezes references supplied in that input. [Work attachment to the Task](../../apps/server/internal/storage/work_tasks.go#L43) copies event evidence and omits manual file rows. [Run preparation](../../apps/server/internal/remoteruns/preparation.go#L47) can already [materialize selected references](../../apps/server/internal/runinput/references.go#L15) under read-only `/references` separately from `/workspace`. That existing path had no A to materialize in W6.

**Implication.** This is a missing product contract in the tracked-then-delegated route. It does not show corruption of Git history or failure of all reference mechanisms. Include selected immutable identities in the authorized start request and its receipt, validate them again at admission and retain them through handoff. Do not replace the current writable tree with an old snapshot.

### 2. An assessment can require attention without creating an Inbox decision

[Room event capture](../../apps/server/internal/storage/automation_events.go#L96) uses the same Room-level thread key for unthreaded posts. [Watches](../../apps/server/internal/storage/work_decisions.go#L27) and [candidate selection](../../apps/server/internal/storage/work_flow.go#L70) associated the later post with W5. The recorded candidate set contained that one active Work. [The limit check](../../apps/server/internal/orchestration/automation_assessment.go#L99) rejected execution. [Settlement](../../apps/server/internal/storage/automation_evaluations.go#L353) records the source outcome and calls [attention handling](../../apps/server/internal/storage/work_decisions.go#L76).

The fallback Work is created only when the candidate list is empty. The loop skips candidates with an active Task. Here the list was nonempty and every candidate was skipped. [The attention query](../../apps/server/internal/storage/queries/attention.sql) reads [a view](../../apps/server/internal/storage/migrations/00038_github_delivery_attention.sql#L3) with no independent route for this source event. That explains the difference between the two screens. It does not establish that every quota rejection disappears.

**Implication.** Record one durable, owner-visible unresolved event even if it cannot safely interrupt the current Task. Link the event to its source and related Work. Acknowledge, defer or authorize a new action explicitly. Deduplicate by originating decision. Reopening a log must never start execution.

### 3. Competing definitions of result and history

- [Archive import](../../apps/server/internal/resources/archive.go#L25) computes changes and can still [save a commit](../../apps/server/internal/resources/git.go#L253) for an unchanged tree. [Room settlement](../../apps/server/internal/storage/room_runs.go#L261) records publication. [The Run label](../../apps/dashboard/src/features/workspace/runPresentation.ts#L9) tests publication first. This explains the file banner on both zero-change conversations.
- [Desktop SQL](../../apps/server/internal/storage/queries/desktop.sql#L40) prioritizes declared artifact paths, then name. [Work results](../../apps/server/internal/storage/queries/work_views.sql#L35) combine declared paths with the publishing turn's changes. [The renderer](../../apps/dashboard/src/features/workitems/WorkItemResult.tsx#L120) gives a saved path little distinguishing information. A declaration can include unchanged material. W9's inputs sorted ahead of its only new file. W3's last turn had zero changes even though the whole Task changed two files. Merely filtering to the final turn's delta would lose the fix.
- [Work Activity](../../apps/server/internal/storage/queries/work_item_history.sql#L37) reads decisions. Tool evidence is deeper in [Run Inspector](../../apps/dashboard/src/features/workspace/RunInspector.tsx#L195). [Inbox SQL](../../apps/server/internal/storage/queries/inbox.sql#L6) joins the current Task summary and question to earlier notifications, and [presentation](../../apps/dashboard/src/team/inboxPresentation.ts#L16) favors the goal and available detail. The old W2 `task_question` at 08:58:55 appeared to describe a result before my answer. The two rows represented different events. The interface obscured that distinction.

**Implication.** Compute each session's net change from its original approved baseline to its accepted result, including deletions. Store a small immutable summary with a version link. Highlight actual outputs, label unchanged references separately and show a report for read-only work. Share that summary across Work, Desktop and Files. Use event-time text in Activity, with a separate link to current state.

### 4. Queues have more than one gate

[Claiming a Run](../../apps/server/internal/storage/room_runs.go#L127) enforces [one active Run and FIFO per Agent](../../apps/server/internal/storage/queries/rooms.sql#L112) across Rooms. [Attempt allocation](../../apps/server/internal/storage/remote_attempts.go#L127) also checks Runner capacity. The [scheduler](../../apps/server/internal/remoteruns/scheduler.go#L112) checks global concurrency and readiness and starts one preparation at a time, skipping busy candidates. [The queue label](../../apps/server/internal/remoteruns/room_run_timeline.go#L34) distinguishes an offline machine but gives an online Runner a generic slot or file-writer explanation. The W11–W13 timing fits the Agent gate exactly.

[Runner setup](../../apps/server/internal/daemon/config.go#L175) returns the previous enrolled configuration before processing the requested slot count. The later [runtime settings save](../../apps/server/internal/daemon/registration.go#L104) changes the paths and socket only. Preserve identity and the journal. Either apply a supported, validated capacity update at a safe point or reject ignored flags with the current value. Do not suggest deleting Runner data.

### 5. Cancellation, interruption and captured bytes

[Work commands](../../apps/server/internal/orchestration/work_commands.go#L43), [terminal policy](../../apps/server/internal/orchestration/work_policy.go#L16) and [storage cleanup](../../apps/server/internal/storage/work_changes.go#L274) explain W8. Stopping withdraws future authority and cancels follow-up paths. A pause needs a separate transition. [Task input](../../apps/dashboard/src/features/collaboration/TaskDetail.tsx#L71) and [Work context](../../apps/dashboard/src/features/workitems/WorkActionFields.tsx#L167) live at different levels.

[Server recovery](../../apps/server/internal/remoteruns/scheduler.go#L12) interrupts Attempts with a model request in flight. [Storage](../../apps/server/internal/storage/remote_attempts.go#L734) closes the Attempt without starting a replacement. [Runner restart](../../apps/server/internal/daemon/daemon.go#L632) treats a previous running journal record differently from a reconnecting process. [Native capture](../../apps/server/internal/nativeexecutor/executor.go#L215) requires settled tools. [Transfer](../../apps/server/internal/daemon/transfer.go#L83) still requires authority, and [Open Task Draft](../../apps/dashboard/src/features/collaboration/TaskDetail.tsx#L176) opens a stored version. [Linux workspace cleanup](../../apps/server/internal/layerfs/containers.go#L233) makes the temporary execution tree unsuitable as a durable draft store. A successful write tool event cannot prove acceptance of a checkpoint.

## Architecture verdict

**Judgment.** Keep the four internal records. Collapse the number of surfaces the owner must operate. An attempt to simplify the database into one mutable job row would remove the evidence that made these failures diagnosable.

| Record | Responsibility to retain | Personal interface |
| --- | --- | --- |
| Work | Goal, owner, decision history, finite authority, timers, completion and related outputs. Allow zero executions. | The durable object I bookmark. A new goal can refer to a terminal one without reviving it. |
| Task | A bounded session with participants, baseline, references, draft, cumulative spend and handoffs. W6 needed two, W3 needed three turns in one. | A phase in the timeline. Expose its limits and start version when accepting a consequential change. One active session per Work is adequate here. |
| Run | One Agent turn with evidence and outcome. Direct chat can have a Run without a Work. | Expand a turn for tools, files and checks. Do not require it for steering. |
| Attempt | Lease, fencing, Runner identity, upload authority and reconciliation of late receipts. | Diagnostics only. An interrupted turn needs a human explanation and a safe next action. |

**Source and maintenance implications.**

- [The SQLite store](../../apps/server/internal/storage/store.go#L75) uses WAL and a single open connection. Immutable Git objects plus small transactional decisions fit one owner. The main risk is long reads, repeated JSON extraction and several projections competing with execution updates. I measured no database bottleneck. First instrument decision-to-screen delay and queue waits. Keep expensive file comparisons outside write transactions and bind the derived result to exact commits.
- The [DSH overlay](../../apps/server/internal/dsh/overlay.go) configures the session. [Camp tools](../../packages/dsh-tools/package.json) pin the model/tool integration to `0.3.0-rc.4`. [LayerFS](../../apps/server/internal/layerfs/runtime.go) is pinned to [revision `148ffdd9`](../../runtime/layerfs/revision) by the [2.0.0 installer](../../runtime/layerfs/install.sh). The [execution contract](../dsh.md) separates the Server model proxy, session, file tools, command container, read-only evidence and archive acceptance. The shared dependency checkouts were references only. Neither a harness change nor a filesystem replacement is needed to fix an omitted input or a misleading file label.
- Native setup, sandbox lifecycle, protocol versions and journal reconciliation are real maintenance costs. They buy isolation and the ability to survive a browser exit. Keep a small set of local tests for readiness, capture, disconnect and rejection of late results. Avoid a second execution stack just to make chat feel quicker.
- The more avoidable cost is repeating business meaning in SQL, orchestration and several React views. New review, delivery and event branches multiply the places where state can disagree. Keep the policy and transaction owners, give each accepted fact one presentation contract, and remove obsolete readers as each flow moves. No new message broker, service split or general workflow builder is justified by these tests.

**Is the loop closed?** Work → Inbox → answer → Work → Files worked for W2. Files → edited version → Work broke at delegation for W6. Automation → Inbox broke for the blocked post. Run → draft → recovery was incomplete for W9. The product has the right destinations. Trust depends on what crosses their boundaries.

## A smaller personal Camp

**Proposal.** Keep a desktop that tells me what changed since I left. Let me work in one main window. A project is a friendly name for the existing Room boundary. Renaming it should not introduce another entity.

### Proposed information architecture

```text
Camp desktop
├─ Start a goal · Ask Assistant · Import a folder
├─ Needs me → Inbox → decision in its original context
├─ Running and queued → Work → progress, input, pause, end
├─ Recent changes → Files or a report → compare, edit, reuse
└─ Main window
   ├─ Work      All projects / selected project · Rules · History
   │  └─ Goal   What changed · Next action · Timeline · Details
   ├─ Inbox     Questions · Exceptions · Reviews · Activity
   ├─ Files     Project files · Versions · Inputs · Outputs
   ├─ Chat      Ask · Reply · Make work
   └─ Settings  Assistant · Machine · Model · Advanced
```

### Proposed core flow

```text
Goal / chat selection / exact file / authorized rule
    ↓
Work with provenance ── Track only → Reminder or done
    ↓
Review access, inputs and allowance
    ↓
Queue with a reason ←────────────────────────────────────┐
    ↓                                                    │
Execute a turn                                           │
    ├─ Question → Inbox → Answer within grant ────────────┤
    ├─ Pause → Safe checkpoint → Explicit resume ─────────┤
    ├─ Fault → Reconcile → Inspect → Authorize next turn ┤
    ├─ End → Revoke future work → History                │
    └─ Accepted draft → Optional authorized handoff ──────┤
          ↓                                              │
       Authorized publication → Files → Reuse version    │
          ↓                                              │
       Completion decision → Request changes + grant ────┘
          ↓
       Close goal → History

Human approval, when required → Person and exact version
External delivery, if authorized → Send → Receipt or reconcile
```

A checkpoint saves a draft. Publication changes shared project files. A completion decision closes a goal. Human approval covers a specific result. Delivery requires its own permission and evidence. A rule can start work only under its existing grant. A pause must stop new dispatch while leaving the remaining grant and its expiry visible. A crash cannot be treated as permission to try again.

| Treatment | Concrete product changes |
| --- | --- |
| **Keep** | Platinum desktop, Work and Inbox separation, direct conversation, immutable files and private edits, single-machine Runner, scoped permissions, recovery journal and event-driven drafts. |
| **Merge** | Show the Room and its files as one project selector. Bring context, answers and next-turn input into one composer with explicit scope. Combine decisions and execution milestones into one readable history. Put rules and reminders under Work. |
| **Hide by default** | Team administration for a sole owner, alternate personas, handles, Room membership management, multi-machine routing, model tuning, individual counters, Task and Attempt identifiers, external channels and delivery setup. Surface access and cost before granting them. |
| **Remove** | Empty chat publication and check banners, repeated per-file review prompts, duplicate status labels, false setup success for ignored options, separate dead-end setup routes and the prominent manual-reminder action that launches AI. Retire each old presentation path once its replacement works. |
| **Defer** | General-purpose agent teams, parallel branches inside one goal, additional integrations and a visual workflow editor. Keep one optional reviewer and independent Work items until a real job demands more. |

## Priorities and next product refactor

**P0 means I would fix it before relying on unsupervised decisions. P1 is the daily-use threshold. P2 is refinement after that threshold.** These are proposed gates for the next iteration. No product changes are included in this assessment.

| Priority | Intervention | Acceptance case |
| --- | --- | --- |
| **P0** | Bind explicitly selected inputs to execution and expose version conflicts. | Repeat W6 with A attached and B shared. Show both before start. On explicit selection of A, the Agent can read A under a stable reference, writes against B and produces Maple Studio at 14:30. Missing or revoked A blocks the promised start. Test a handoff and a revision as well. |
| **P0** | Make every actionable source outcome reachable. | Run W5 and inject a second top-level post over quota during the active Task. Exactly one unresolved item appears on Desktop and in Inbox. The first job continues, no extra task starts, acknowledgment survives restart. Include empty and inactive candidate controls. |
| **P1** | Show actual changes and event-time history. | W3 shows two changed files across three turns. W9 leads with the rota. The read-only W13 leads with a report. Pure chat has no file banner. W2 history still says a question was asked at 08:58. |
| **P1** | Put steering, deliberate pause and recovery on Work. | One visible place to add instructions and see when they take effect. Pause blocks the next dispatch. End is terminal. Repeat the paired crash in H. Show checkpoint age and any later unaccepted edits. Never replay an uncertain command or stream. |
| **P1** | Make one Assistant usable across explicitly approved projects. | From a prepared host, reach first work with owner setup, machine approval and a goal. Import a second project and approve the existing Assistant in place. Show effective slots, warn on an ignored flag, and identify all three waits in E. |
| **P1** | Offer a simple personal rule and manual reminder path. | Preview the stock event and destination, cap work, show last outcome and turn it off in one place. Complete a reminder without entering AI setup. |
| **P2** | Refine compact layouts and optional review. | Restore headings and focus after resize. Keep actions reachable at 540 × 520 and names understandable at 390 × 844. Make a read-only second opinion optional from a changed result. |
| **P2** | Add recurring work only after reliable attention and limits. | Preview the next three occurrences with timezone, grant expiry, missed-run policy, overlap behavior and a pause switch. Test restart across a due time without duplicating work. |

### Delivery sequence

1. **Fix the two broken handoffs.** Start with small storage and orchestration cases for W6 and W5 plus one browser reproduction each. Extend the existing evidence and attention paths. Preserve revision checks, use append-only migrations if needed and regenerate sqlc after SQL changes. No redesign dependency.
2. **Give each Work one trustworthy summary.** Create a shared, versioned result and progress read model with real change status, queue cause, last event, next decision and checkpoint. Move Work first, then Desktop, Inbox and Files. Remove each superseded query or label. Verify W2, W3, W9 and W13 before changing layout.
3. **Make intervention safe and ordinary.** Add the Work composer, distinct pause and end actions, and explicit related work after closure. Start recovery with a truthful checkpoint comparison. Add optional private salvage only after validating settled tools, current access and stale-attempt rejection. Repeat H with a command counter and browser absence.
4. **Simplify the first week of use.** Collapse personal setup, expose optional review and a stock-rule template, then refine the shared Platinum components across desktop and touch. Run a longer personal trial with real return visits before building recurrence or new adapters.

For that trial I would record four outcomes. Can I find the current blocker and latest changed file within ten seconds of returning? Can I respond without opening a technical session? Does every selected input match the execution receipt? Did every interrupted or blocked action end in a visible, explainable state? These are proposed measures for that longer trial.

**Bottom line.** I would keep Camp and narrow its ambition. A dependable place to leave work and pick it up again is valuable even for one person. Another layer of agents or workflow configuration would make the current trust problems harder to see.

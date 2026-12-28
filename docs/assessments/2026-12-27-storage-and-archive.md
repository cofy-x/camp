# Camp storage, history and recovery

**27 December 2026 · Shanghai time · Linux, Docker, LayerFS, local native Runner and DeepSeek V4 Pro**

This is a focused implementation and recovery exercise following the [12-hour overnight assessment](2026-12-27-overnight-stability.md). I would use this version for bounded recurring personal work on the tested machine. A disk warning can now prevent a scheduled start, new sessions occupy compressed storage, and finished items can leave daily views without losing their results. A fixed free-space threshold still cannot guarantee that an in-progress job will fit.

## What changed for a personal user

- **Work → Completed → Archive Work** moves a finished or cancelled item out of the ordinary lists and Desktop results. **Archived** has search and Room filters. **Restore to Completed** returns the item without restarting it. Activity, saved files, exact version links and related work remain available. An outstanding delivery check prevents filing.
- **Waiting for space** names the Server or Runner in the schedule. Keep 2 GiB free on each data volume. Pending starts spend no allowance during the hold. Expiry, missed-date handling and manual controls continue to apply. The separate 10 GiB retained-size warning remains advisory.
- New native sessions use the harness's Zstandard format automatically. The [stopped Runner command](../install.md#compress-older-runner-sessions) previews or compresses confirmed older plaintext sessions. Resume unpacks an eligible older session automatically. The owner can also restore all converted logs.

These are independent controls. Archiving a Work item makes no remote change to its Runner. Storage cleanup never grants permission to run a model, deliver a result or replay an uncertain action.

## Live evidence

I started with a private copy of the stopped overnight test environment. I changed the copy's local path references, retained the test Runner's identity and journal, and confirmed there were no pending timers or live attempts. The original test environment stayed stopped. Synthetic inventory files were the only project inputs. Camp used its existing private Server model configuration. No external delivery or repository writes ran.

The two private data directories were on separate Linux tmpfs mounts. I changed their limits between 1 GiB and 4 GiB, so the production binaries saw real filesystem free-space changes. No fake storage probe or clock was used. A preliminary mount did not support Docker's required shared propagation. I corrected the isolated Runner mount and waited for the native workspace self-test before authorizing any work. This exercise used successive production builds. The last restart, final scheduled validation and archived file inspection used the final build.

### Scheduled work

Six starts produced **six Tasks, six Runs, six Attempts and six publications**. Each reserved at most 12 requests, stayed inside its allowance and released the unused balance. Camp recorded **41 model requests** across those six sessions. The separate conversation checks are excluded. One obsolete start was skipped and one unused authorization expired.

| Work | Due time | Actual start | Requests | Independently checked result |
| --- | --- | --- | --: | --- |
| Shortage report | 09:07:08 and 09:08:08 | 09:08:12 | 6 | One start after the hold. Only `storage-check.txt` changed. Bikes 1, Tickets 1, Total 2. |
| Inventory A, first | 09:15:36 | 09:15:47 | 8 | Added `26,22,4` and a newline to a new ledger. |
| Inventory B, first | 09:15:36 | 09:15:47 | 6 | Added `26,24,2` and a newline in another Room. |
| Inventory A, second | 09:16:36 | 09:16:36 | 8 | Exactly two complete lines. First published commit became the new baseline. |
| Inventory B, second | 09:16:36 | 09:16:36 | 7 | Exactly two complete lines. First published commit became the new baseline. |
| Validate A | 09:21:49 | 09:22:09 | 6 | Read both rows and the source. Added only `ledger-check.txt` with `VERIFIED 2` and a final newline. |
| Expiry control | 09:15:36 | Never | 0 | Authorization expired at 09:15:43. No Task or reservation. Owner attention required. |

I compared the published files with the source quantities and checked each Git diff. A's source had 26 required and 22 confirmed. B's had 26 required and 24 confirmed. Each ledger grew by exactly one row per authorized occurrence. Multiple identical lines alone would have been weak evidence. Task links, due times, distinct Attempts, commit ancestry and complete file contents agreed.

- At 09:07:12 the first due timer was pending with the Runner reporting 1,066,528,768 bytes free. The Server then also reported low space. Restoring the Runner alone left the timer held by the Server. At 09:08:12 all usage counters were still zero just before the Server limit was raised. Camp chose the latest due time once.
- At 09:15:39 all three timers had passed their due time without creating Tasks. I stopped and restarted the Server while it was still low. The expiring item moved to owner attention. Raising the Server limit released only A and B. The open Chromium window updated without a manual reload.
- At 09:21:54 I stopped the low-space Runner after the validation was due. I checked zero usage before shutdown, while offline and after reconnection with 1,066,381,312 bytes free. Once space returned the job ran once. The earlier report in B remained available throughout.

### What the owner saw

The same Platinum panel showed the affected machine, the floor, zero requests and the existing pause and end actions. After recovery the panel changed to one admitted run and 12 reserved requests. The separate usage meter still read zero before the first call. These are real browser captures.

![Server hold before the two parallel starts](2026-12-27-storage-and-archive/live-hold.png)

![The same window after Server recovery](2026-12-27-storage-and-archive/live-resume.png)

![A later low-space hold on the named Runner at 835 by 685](2026-12-27-storage-and-archive/runner-warning.png)

I archived the shortage report in Chromium, restored it and filed it again after newer Room publications. I opened its saved file from **Archived**. Files selected the correct report from commit `15c8e0de`, displayed the three verified lines and identified the historical version as read-only. The later ledger was absent from that tree. The immediate restore control makes a mistaken archive reversible.

![Archived Work retains its result and execution outcome](2026-12-27-storage-and-archive/kept.png)

![Historical report opened from the archived Work](2026-12-27-storage-and-archive/archived-file.png)

### Runner storage and conversation continuity

| Check | Measured result |
| --- | --- |
| Offline preview and conversion of eligible logs | 229 logs, 27,087,918 → 5,422,718 logical bytes, a 79.98% reduction |
| Second apply | Zero replacements |
| Full restore on the independent copy | Identical relative paths and SHA-256 digests for all 497 regular files checked, excluding SQLite WAL and shared-memory sidecars |
| Logs without a confirmed journal binding | 16 plaintext logs left alone |
| Live conversation across compression | Stopped the Runner, compressed, restarted and asked for the prior test identifier without including it again. Same session ID, mode `resume`, correct answer and exact original file prefix. |
| Prior conversation after enabling native compression | An additional turn resumed the same older generation and returned the correct reference. |
| New compressed conversation | First file 7,741 bytes. After offline archive, restart and recall, the 12,437-byte file retained the first frame bytes, original session ID and correct answer. |

The five Discussion turns and six scheduled Runs all succeeded. The eleven Run snapshots recorded `deepseek-v4-pro`, with eight new sessions and three resumes. The observed 79.98% applies to the older sample only. The native frame format has a different compression ratio.

### Server history

A large completed Work had 1,182 event receipts with 309,075 inline body bytes. Filing linked 755 exact matches to their immutable events. Inline bodies fell to 11,346 bytes. I compared each reconstructed operation, sequence, hash, kind and body before filing, after filing and after restoration. All matched. Usage and the shared commit were unchanged. Across the final test database 875 linked receipts resolved successfully, including 120 new ones. No physical SQLite file-size saving is inferred from logical bytes.

Before and after installing the filing indexes, I compared all 37 existing Work IDs, statuses and revisions, the identities and hashes of 7,943 event receipts, and the count of 256 Attempts. They matched. The final validation added one Work, one Attempt and 28 event receipts. Both databases passed integrity checks. The Server had zero foreign-key violations. The Runner had 261 terminal command receipts including earlier history, no unfinished commands and no pending events. All six new reservation records were released. No scheduled timer remained pending.

After stopping both processes I copied the two temporary filesystems back to ordinary private directories, compared every regular file by digest and unmounted both volumes. The checks covered 515 Runner files and 1,097 Server files. The stopped Server's `camp storage verify` returned complete and verified.

### Separate synthetic query measurement

I copied the populated database into Python SQLite memory, added 12,000 terminal items with 2,048-character synthetic goals, half archived, and queried the first four results as the owner. Each measurement used one warm-up and the median of six further reads. The baseline was this iteration's combined list query before the filing indexes. The closed views previously sorted a temporary result and now use `work_filed_page`.

| View                  | Combined query | Final query |
| --------------------- | -------------: | ----------: |
| My work               |       4.941 ms |    2.726 ms |
| Completed             |      10.197 ms |    0.018 ms |
| Archived              |      15.110 ms |    0.021 ms |
| Scheduled, no matches |       3.629 ms |    0.022 ms |

These figures measure SQL alone. Attention resolution still adds cost on the active page. Room filtering, substring search, deep cursors, driver behavior and UI rendering can change the result.

## Implementation and limits

- [Storage gates](../../apps/server/internal/storage/migrations/00057_storage_holds.sql) exclude held schedules before the batch limit. [Admission](../../apps/server/internal/storage/work_schedule_execution.go) checks again before spending. Admission and claim are separate. A hold that starts after admission leaves the existing reservation and deadline in force. A late local drop before execution interrupts the claim before a model request.
- [Receipt storage](../../apps/server/internal/storage/queries/remote.sql) shares only matching bodies longer than 64 bytes. Historical conversion is limited to 4,096 matches per filing. Sequence conflicts still require exact payload validation. [Filing indexes](../../apps/server/internal/storage/migrations/00059_work_filing_indexes.sql) separate open and historical reads.
- [Archive code](../../apps/server/internal/daemon/session_archive.go) accepts only journal-confirmed sessions of the pinned format. Conversion requires exclusive ownership and a quiet journal. A verified duplicate pair can be reconciled after interruption. Conflicting files remain untouched. Protected material includes imported originals, published versions, private drafts, interrupted captures, unresolved transfers, identity and deduplication receipts. Nothing here enables age-based deletion.
- Production build, TypeScript, scoped ESLint, 147 frontend tests, eight selected desktop and touch Chromium cases, scoped Go tests and vet, targeted race checks, and the native TLS isolation and resume test passed. [Runner cases](../../apps/server/internal/daemon/session_archive_test.go) cover damaged data, mismatched identity, links, conflicting pairs, lock contention and pending transfers. [Storage cases](../../apps/server/internal/storage/work_storage_test.go) cover late drops, expiry, replay, historical mismatches and filtered cursors. The uncertain-delivery check used local fixtures only.
- This was a short follow-up on one Linux host. It did not repeat the overnight duration, exhaust the disk, simulate physical power loss, test macOS or measure a month of growth. An observation can lag a heartbeat. A large in-flight write can still exhaust free space. Old logs above 64 MiB are skipped. Keep full backups and monitor both data volumes. The next useful measurement is sustained growth with native compression, including immutable Git history and SQLite pages.

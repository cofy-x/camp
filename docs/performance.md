# Response and storage performance

This contract applies when adding UI reads, live events, histories, rendering or streamed writes. It records the constraints behind the existing performance work and the checks to extend with a feature. It is not a latency guarantee or a dated benchmark report.

[Architecture](architecture.md) owns state, transactions and module boundaries. [API](api.md) owns wire formats, cursors and exact limits. [Design](design.md) owns visible interactions, attention cost and visual review. Keep those details with their owner rather than copying them here.

## Primary content and bounded work

- Let the conversation, matter state, result or file open independently of optional members, configuration, history and diagnostics. Give dependent panels their own loading, errors and retry. A permission-dependent action still waits for matching current context; fast reading must not invent an execution default.
- Read a small projection for a list or current status. Load file bodies, frozen requests, complete execution records and raw logs only for the view that needs them. Do not fetch a full object and discard most of it in the browser.
- Bound history by both records and encoded bytes. Filter and seek in storage before paging; do not fetch all rows and slice them or aggregate every Room in the browser. Direct message references seek to the target without walking intervening pages.
- Retain one selected display window. Earlier/Later replaces that window, a historical frontier stays frozen and Latest explicitly resumes current observations. In Inbox Activity, Work history, Review lists and decision history, denial on either the visible cursor or the requested cursor clears the visible rows and paging controls until an authorized read succeeds. Never drain earlier pages in the background to populate a normal view. Explicit refresh of Automation history selects the latest cursor and freezes its frontier after the matching read succeeds. API limits and fixture coverage live in the linked contracts and tests below.
- Keep input updates local to the composer/form, with stable message and reading controls. Reuse unchanged parsed Markdown; parse long reports when opened. Preserve focus, selection, reading anchors and drafts during updates. Optimize additional rendering or virtualization only for measured work remaining after reads and mounted history are bounded.

The initial Room renders Markdown synchronously. Hashed renderer assets remain reusable across a desktop shell update. The [compiled bundle check](../scripts/frontend-bundle.test.mjs) verifies both properties against a shell-only change.

When replacing an ordinary-view read path, remove its superseded callers and refresh loops. Full or compatibility readers need an explicit remaining owner; normal navigation must not fetch both the old heavy record and its new projection.

The compatibility Room Run list reads full snapshots in one batch and adds live queue explanations only for queued Runs. Dashboard conversation selects Runs by the visible message IDs, reads summary metadata in bounded groups, and resolves their task links together. Each summary and the complete response have separate byte limits. Room timeline and single-Run summary queries read the same metadata view and seek by the Room index or the Run primary key.

File previews use an exact Resource, path and commit. A historical reference missing any of these retains its metadata and shows the original as unavailable. Library lists Resources and their display provenance in one query. Its current scoped catalog controls the selected content and actions. When access changes, mounted forms retain their unsaved input and frozen revisions while the user retries the catalog. Private draft metadata starts after the Library list and resumes from its shared read scope when leaving the editor. Shared-version comparison reads the selected Resource directly.

Personal project settings extend the existing one-Room Work defaults read; never add a fetch per Room to the desktop or Work list. Project changes invalidate only matching scoped proposals, while submitted drafts retain their frozen revision. Accepted source ledgers and repair diagnostics are not loaded into list projections. Work list and detail reads check a retained completion using the owner and the latest indexed evidence and decision sequence for that matter. Ordinary items skip this lookup.

Work checks Runner access only while proposing a finite execution. Key the advisory read by the Room, selected Agents and completion mode. Goal and instruction editing reuse the accepted result. Relevant route, membership and grant changes revalidate the proposal through the shared read store.

GitHub source delivery uses an indexed due queue, not browser polling or Room-wide refresh. Empty-queue checks take no write transaction; active CI/deployment observations have a finite deadline and check allowance. Worker claim leases stay internal. Unchanged waiting results retain transport receipts without appending duplicate matter evidence or invalidating ordinary Work views. Repository metadata is read through the shared store only when Settings or selected delivery options need it. [The protocol](github.md#authorized-code-delivery), [queue queries](../apps/server/internal/storage/queries/github_delivery.sql) and [browser cases](../tests/github-delivery.spec.ts) own this scope.

The [GitHub comment outbox](../apps/server/internal/storage/automation_deliveries.go) checks for queued or stale deliveries before starting a write transaction. Withdrawal and claims recheck their current state inside that transaction. An empty scan does not wake workspace event streams.

## Reads and live observations

Use the account-scoped shared read store for accepted GET responses and in-flight deduplication. The path and query identify the read scope. Use the feature's endpoint builder across subscribers and related writes when the same route is composed in multiple views. A transient failure retains that scope's accepted content with a local retry; revoked access clears it. An old Room, file or page response cannot replace a newer navigation choice. Conversation, Run Activity and collaboration cursor reads can retain one authorized prior page from the same collection. Denial removes both that page and its navigation controls. Workspace consumes catalog and membership directly from the scoped read. A denied Room catalog detaches the selected pane and suspends its reads. A change in the selected Room or its authority dismisses its menus and unanswered confirmations. An interrupted rename retains the typed name and original Room revision for explicit saving after access returns. Private editors and pending write receipts stay mounted for that account and Room, and recover when its catalog entry returns. Its conversation page is retained during pending navigation and transient failures, and discarded on access denial while the private composer draft survives.

Automation history and the evidence chooser share the Room event page path. The chooser subscribes only while open and visible. A denied page hides event previews and page navigation. The draft keeps its selected identities, and Retry Evidence rechecks the same cursor.

An open assessment reads frozen context by evaluation, record kind and offset. The assessment summary can supply initial records at offset zero. A denied context page clears its rows and navigation until that exact page is authorized again. Closing the assessment suspends its open context reads and preserves their offsets.

The Room notes index supplies current rows and their edit baselines. Selecting a revision subscribes to its exact note path, and returning to the current row checks the current detail path. Denial hides the note and its controls until retry succeeds. Editing a note suspends the index rows’ detail reads.

Runner verification reads the Room catalog while choosing a sample target. A new submission requires the chosen Room in the accepted catalog. On Access, a private Runner’s specific-Agent controls require both the Agent catalog and its own grant list. Grant changes invalidate the affected Runner’s grants.

Complete a slow active read, then perform a needed follow-up when notifications arrive. Do not create a cancel/restart loop for each event. Suspend read subscriptions for shaded windows and hidden documents without discarding their mounted interaction state; revalidate on return. Optional apps load inside their existing window and recover a failed chunk locally.

Keep browser queries/commands on HTTP and observations on the shared reconnectable SSE subscription. Capture the startup frontier before domain reads; reconnect from the durable event cursor. Commit notifications before waking readers, and retain durable replay/repair independently of process-local wakeups. Runner control and model traffic retain their separate [execution protocol](architecture.md#remote-execution-and-recovery).

Batch affected identities and invalidate matching reads. A new event or view must update the shared invalidation map and its focused coverage. Pure output activity must not refetch Room conversations, task grants or current business-state summaries. Broad team changes and reconnect/foreground recovery can revalidate more widely; a healthy idle desktop must not periodically reload every open app. Health checks and stream heartbeats are separate from business-list refreshes.

The desktop subscribes to the Activity unread count without loading notice bodies. The Activity tab subscribes only to its displayed page and an explicitly requested destination page. Both reads use the current account, and personal read events do not invalidate another person's caches. Reading a notice still follows successful draft-safe navigation.

When a detail composes a linked object's current state, include the owning detail identity in the durable notification path. A collaboration update carries its linked Work identity so an open Work detail can reflect a pause without interrupting navigation. Verify the change while the detail is already open, including the case where only the linked object's revision changes.

Writes, private-draft CAS, uncertain-request receipts and explicit verification reads remain outside the shared response cache. Cached presentation is never a new permission or decision baseline. Preserve the current review, publication and execution preconditions in their owning controllers and Server transactions.

## Streamed writes and storage

Keep frequent output appends on the small progress/chunk projection, separate from frozen execution requests, grants and pending commands. Compose the existing full read contract only on demand. A streamed chunk must not materialize or rewrite a whole historical Run or Task.

Retain original event bodies, sequence/hash receipts, immutable file versions and restart recovery. A display tail or summary is not an audit replacement. Separate output-activity notifications from actual business-state transitions.

Keep SQLite transaction callbacks short. Git, filesystem preparation, network and model work happen outside business transactions, with current authority and frozen versions rechecked at acceptance. Preserve the [storage configuration and snapshot rules](architecture.md#package-boundaries); increasing connections, weakening durability or replaying a transaction callback is not a default response to a slow UI.

Measure contention and write amplification before changing the storage engine, database concurrency, worker count or browser transport. Such changes need a measured bottleneck, an owning contract and equivalent authorization/recovery coverage. A faster transport cannot remove oversized reads, unnecessary writes or repeated rendering.

## Source and regression map

These are current entry points, not a second list of implementation constants. Read the affected source and extend its focused regression cases.

| Area | Implementation | Regression evidence |
| --- | --- | --- |
| Shared reads, invalidation and visibility | [Read store](../apps/dashboard/src/shared/reads/store.ts), [invalidation](../apps/dashboard/src/shared/reads/invalidation.ts), [visibility hook](../apps/dashboard/src/shared/reads/useRead.tsx), [team observations](../apps/dashboard/src/team/TeamContext.tsx) | [Read-store cases](../apps/dashboard/src/shared/reads/store.test.ts), [live desktop cases](../tests/scoped-live-reads.spec.ts) |
| Bounded conversations and related execution metadata | [Conversation queries](../apps/server/internal/storage/queries/conversation_pages.sql), [activity projection](../apps/server/internal/storage/conversation_activity.go) | [Large-history/storage cases](../apps/server/internal/storage/conversation_pages_test.go), [Room loading/navigation cases](../tests/room-loading.spec.ts) |
| Status, reply, files, activity and diagnostics separation | [Run inspector](../apps/dashboard/src/features/workspace/useRunInspector.ts), [activity projection](../apps/server/internal/storage/run_activity.go) | [Inspector cases](../tests/execution-inspector-performance.spec.ts), [activity storage cases](../apps/server/internal/storage/run_activity_test.go) |
| Streaming ingestion and retained originals | [Output projection](../apps/server/internal/storage/run_output.go), [output queries](../apps/server/internal/storage/queries/run_output.sql) | [Output cases](../apps/server/internal/storage/run_output_test.go), [migration/restart cases](../apps/server/internal/storage/run_output_migration_test.go), [opt-in contention measurement](../apps/server/internal/storage/run_stream_qualification_test.go) |
| Notification frontier and post-commit wakeup | [Bootstrap](../apps/server/internal/storage/settings.go), [durable events](../apps/server/internal/storage/rooms.go), [post-commit wakeup](../apps/server/internal/storage/store.go) | [Atomic message/cursor/wakeup cases](../apps/server/internal/storage/workspace_updates_test.go), [live desktop cases](../tests/scoped-live-reads.spec.ts) |
| File reading and optional workflows | [Library controller](../apps/dashboard/src/features/library/useLibraryController.ts), [bounded preview](../apps/dashboard/src/shared/content/readFilePreview.ts) | [Library reading cases](../tests/library-reading.spec.ts), [preview bounds](../apps/dashboard/src/shared/content/readFilePreview.test.ts) |
| Matter progress and retained records | [Timeline/history queries](../apps/server/internal/storage/queries/work_item_history.sql), [page controller](../apps/dashboard/src/features/workitems/WorkItemHistory.tsx), [shared defaults](../apps/dashboard/src/features/workitems/useWorkDefaults.ts) | [History bounds/frontier cases](../apps/server/internal/storage/work_item_history_test.go), [matter interaction/recovery](../tests/work-items.spec.ts), [hidden inspection reads](../tests/work-progress.spec.ts) |
| Scoped human review history | [Current state and receipts](../apps/server/internal/storage/reviews.go), [audit seek](../apps/server/internal/storage/review_events.go), [list storage](../apps/server/internal/storage/review_list.go), [history navigation](../apps/dashboard/src/features/reviews/ReviewHistory.tsx) | [Large-audit/receipt/authority cases](../apps/server/internal/storage/review_events_test.go), [HTTP projections](../apps/server/internal/httpapi/review_events_test.go), [decision/history recovery](../tests/reviews.spec.ts), [list paging](../tests/review-history.spec.ts) |

Needs me remains a Server-owned [attention projection](architecture.md#personal-attention); reading Activity never resolves it. Native checkpoint costs belong to the [checkpoint contract](layerfs-worker.md), and CI/package cost and cache validity belong to [contribution checks](../CONTRIBUTING.md#checks) and [release verification](releasing.md). None is established by browser fixtures alone.

## Validation and evidence

Start from the actual slow journey: cold desktop, Room switch, completed Work, file preview, activity history or a live stream. Record the source revision, build, browser/host, data size, connection conditions, cache state and selected window/page. Compare before/after with the same scenario; a sleep or screenshot inside a script is not application latency.

Inspect requests and encoded bytes as well as perceived delay. For the affected path, measure input-to-visible-content time, long tasks/rendering, reads per navigation/event, cancellation/restart behavior and idle requests. For streamed storage, also inspect transaction/read latency, connection waits and WAL/write cost. Use the existing bounded-history fixtures and opt-in streaming probe where relevant; synthetic local measurements do not establish remote, native or real-provider latency.

Exercise only the affected boundaries, including slow/failed related reads, obsolete responses, notification bursts, multiple windows, shade/resume and frozen history. Confirm primary content stays usable, drafts and focus survive, accepted errors have recovery, and unknown data is not shown as an empty/zero state. Preserve authority, immutable originals and uncertain-write behavior while improving speed.

Run affected checks first through [CONTRIBUTING](../CONTRIBUTING.md#checks). Use deterministic request, projection, page-size and recovery assertions for regression; add or change timing gates only with reproducible host-specific evidence. Record actual executed/skipped checks, fixture/protocol/native/provider scope and matching inputs for any reused result. A previous pass or a source-only check is not new performance evidence.

Keep traces and benchmarks as scoped evidence, not permanent universal timing claims. Put unresolved performance work, its owner and completion condition in an issue and the owning [implementation limits](architecture.md#current-implementation-limits). Update this source map when owners move and remove superseded rules. Follow the [UI checklist](design.md#review-checklist) for visible changes and the [private-data policy](../AGENTS.md) for any real-data observation.

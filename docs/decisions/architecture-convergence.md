# Architecture convergence

## Scope and progress

The audit starts at `fc550a3`. The [architecture](../architecture.md#package-boundaries) maps package responsibilities and the [lifecycle map](../lifecycles.md) identifies the authority for each transition. The [December audit](#governance-audit-from-89bcd14) records the latest migration decisions and verification. The [task pool](#remaining-work) retains outstanding decisions and measurements.

| Area | Evidence to inspect | Initial finding |
| --- | --- | --- |
| Desktop components and styling | [Platinum](../../packages/platinum/src), [design ownership](../design.md#sources-of-truth), [Dashboard features](../../apps/dashboard/src/features) | Platinum supplies the window system and shared controls. Feature views and scoped styles own application-specific interactions. Check imports at the public package boundary. |
| Browser data and state | [Read store](../../apps/dashboard/src/shared/reads), [desktop providers](../../apps/dashboard/src/app), [browser lifecycles](../lifecycles.md#account-and-browser-state) | Reads have scoped identities and accepted snapshots. Some feature adapters also expose unused direct fetches for these paths. |
| API and error handling | [Wire contract](../api.md), [shared HTTP](../../apps/dashboard/src/shared/api/http.ts), [HTTP responses](../../apps/server/internal/httpapi/response.go) | JSON encoding is repeated across feature adapters. The layout writer measures already-encoded bytes for keepalive. Multipart upload, event streams and binary downloads have distinct browser contracts. |
| Domain, permissions and storage | [Admission](../architecture.md#event-admission-and-orchestration), [storage](../../apps/server/internal/storage), [review and delivery](../architecture.md#human-review-and-delivery) | Storage rechecks current permissions and revisions inside transactions. Ten page shapes independently encode continuation positions. Some readers require a canonical token spelling, others compare decoded JSON or accept older forms. |
| Runner and file contracts | [Native execution](../native-runner.md), [resource manager](../../apps/server/internal/resources), [Runner protocol](../../apps/server/internal/runnerprotocol) | The native executor transitively imports team storage through resource upload errors and Run file summaries. The daemon also legitimately imports SQLite for its own journal. |
| Configuration and credentials | [Configuration](../../apps/server/internal/configuration), [source bootstrap](../dsh.md#configuration-and-budgets) | Three credential managers repeat directory preparation and immutable private file handling. Their validation and persisted JSON fields differ. |
| Logging and recovery | [Service logs](../../apps/server/internal/servicelog), [execution and process state](../lifecycles.md#execution-and-process-state), [diagnostics](../../apps/server/internal/configuration/diagnostics.go) | Rotating service logs, durable Runner events and model diagnostics have different retention, failure and replay contracts. |
| Build, test and distribution | [Contribution checks](../../CONTRIBUTING.md#checks), [release ownership](../releasing.md), [change policy](../../scripts/change-policy.mjs) | Go, Node and pnpm are pinned. Source, browser, host-native and package checks exercise different inputs. |

## Dependency inventory

For the active Go target, `go list -f '{{.ImportPath}} {{join .Imports " "}}' ./...` prints all production packages and direct imports. Use `GOOS=darwin GOARCH=arm64` for Mac-only edges. The CLI composes Server and Runner commands. Server composes HTTP, event processing, scheduling and storage. The outbound daemon composes journal, protocol and native execution. Git bytes and SQLite publication pointers have independent commit points. The launcher and release tools use separate entry points. The [execution diagram](../architecture.md) includes process and network edges outside the Go graph.

The Dashboard entry point composes the app registry, team/session and feature modules. The browser uses Platinum through its [workspace exports](../../packages/platinum/package.json). The [performance contract](../performance.md#source-and-regression-map) identifies scoped read and invalidation owners. The [workspace manifest](../../pnpm-workspace.yaml), Go package lists and runtime tool manifests describe build dependencies independently of process and state ownership.

## Decisions and verification

### Dashboard request bodies

The shared HTTP request now accepts a JSON object, a multipart form or no payload. All production JSON writers use it. A standalone encoding helper would still allow pre-serialized strings and split keepalive sizing from the actual encoding. Tests exercise DELETE with and without a payload, empty objects, original file uploads, cancellation signals and multibyte layout bytes at the keepalive boundary. All 256 Vitest tests, TypeScript and changed-file lint and formatting passed.

### Private configuration files

Configuration owns private directory preparation, atomic JSON replacement and immutable credential references. Each provider owns the persisted record fields, validation and outward representation. Keeping these operations inside configuration preserves its fsync, rename and directory-sync sequence without coupling the Runner journal to model settings. Handwritten historical records for all three credential formats passed against the old and new readers. Configuration, GitHub comment and delivery, and event processing race tests passed.

### Human publication leases

Library acquires the durable human writer lease from storage and passes it explicitly when committing publication. The former scheduler callbacks had one production implementation and one lease-free test implementation. Removing the optional interface exposed contention to the tests. They now exercise exact receipt replay during contention, new writes returning `resource_busy`, retry after release and rejection of stale fences. The Go build, affected vet and focused race tests passed.

### Scoped read adapters

Room policies and collaboration summaries now use the same endpoint builders at each subscriber. The Runner installation read keeps its selected-platform key. Four unused request methods were removed after tracing value references, type references and service injection. The shared read store still controls fetching and invalidation. Regression cases assert encoded identities, policy invalidation and the exact Run reply request. All 257 Vitest tests and TypeScript passed.

### Storage page cursors

Ten typed positions share the raw URL-base64 JSON writer. Each reader still owns its filters, frontier and error. Five require canonical decoded JSON, and two of those also require the original base64 spelling. A uniform strict decoder would have invalidated previously accepted tokens. Historical fixtures passed against the old and new readers, including embedded line breaks in the base64 spelling and extra JSON fields. Room, task and Work history readers retain their own compatibility rules.

### Automation subscriptions

Task subscription commands and Work watches share one SQL upsert. It returns the stored identity, revision and closure boundary. Admission retains its insert-if-absent semantics. Delivery and display queries have separate sort orders. Generated queries now run on the existing transaction. The historical receipt and cutoff fixture passed on both implementations, the affected automation/watch tests passed and sqlc regeneration matched. The separate streaming answer selector still depends on examining waiting task snapshots incrementally.

### Environment limits

The administrator settings response reads its file count, per-file byte limit and aggregate byte limit from the ingestion constants. Its HTTP contract test compares all three keys and units with the resource package. The endpoint test passed before migration and under the race detector after migration.

### Runner file handling and retained previews

`runfiles` owns the preview JSON shape, size and path checks, and omission of previews when the array reaches its byte limit. Resource capture detects changed paths and SQLite revalidates the retained projection. Upload failures belong to resources and HTTP maps them to their existing status, code and message. Making storage import the Git manager would have coupled persistence to filesystem I/O. The production import test failed on the original tree for both supported Runner targets and passed after migration. Resource, preview and upload race tests passed.

The former projection re-encoded the accepted prefix for every change. `BenchmarkPreviewProjection` measures 2,000 added files with 14-byte contents. Three Linux amd64 samples with three iterations each took 413–419 ms and allocated 166–168 MB per operation on the original tree, compared with 1.08–1.34 ms and 0.87 MB after incremental accounting. This measures preview construction in memory. The exact encoded ceiling, omitted sides and retained prefix are covered separately.

### Runner archive identity

The Runner packager consumes the archive builder's filename, SHA-256, compressed size and unpacked byte count for the installer pin and offline catalog. The staging manifest supplies its digest once. The previous packager repeated the hash and tree walk. Verification still reads transferred bytes and validates the descriptor. The archive test checks identical tar bytes, content-addressed naming, byte counts and link handling. The release/worker tests and Go archive tool tests passed. Host-native package qualification requires its separately installed runtimes.

### File mode fixtures

A full source run under umask 077 exposed two checkpoint tests that requested exact modes only during file creation. Their synthetic source now explicitly sets the modes whose restoration is under test. The managed runtime install check now compares the extracted executable with a file created with its archive mode under the same umask, and also requires owner execute permission. This retains the installer’s private runtime semantics. The previous tests failed under 077. The checkpoint suite passed under 077 and 022, and the CLI install test passed under 077, 027 and 022.

### Workspace read ownership

The Workspace catalog, members, readiness and errors now come from the account-scoped read store. Removing nine mirrored state values lets a denied read clear its rows immediately. Conversation navigation still retains its displayed page during a transient failure and clears it on denial. The private draft survives both. On the old implementation a former member and an accepted message remained visible after a 403. Two browser regressions reproduced the fault at 1440×900, 390×844 touch and 1024×480. All six viewport cases passed after migration, along with 17 Chromium read/lifecycle cases. Screenshots used synthetic data.

### Browser import graph and live event ownership

`node scripts/frontend-dependencies.mjs` prints the production TypeScript file graph for Dashboard and Platinum with workspace packages resolved, including type-only edges and literal lazy imports. The ordinary script suite checks cycles and selected ownership boundaries. The initial graph had no file-level cycle, but both the read store and invalidation rule depended on the Workspace feature for a team-wide event. The guard failed on that edge before migration. Moving the event contract to the invalidation owner removed it without introducing a parallel wire model. TypeScript, the graph check and all 35 focused read-store tests passed.

Grouping files by feature still yields mutual imports. Team composes Workspace state cleanup and Workspace consumes Team identity. Work composes delivery views that operate on the current Work. Directory-level dependencies and file initialization are tracked separately.

### Release catalog verification

Public downloads and staged verification enumerate the same nine Server, installer, runtime and offline archives. Public download compares the supported component records with the aggregate catalog before transfer. Staged verification rehashes disk bytes, checks exact sidecars and validates provenance and unpacked sizes. Treating the entire aggregate catalog as an exact component record would reject ancillary metadata. Six offline scenarios compared old and new downloader traces, including mismatches and truncated or oversized data. All 15 release tests passed.

### Terminal Runner results and transfer retention

The Runner protocol owns the four allowed result outcomes shared by remote results and stored Runs and source captures. Transfer inspection additionally recognizes the Attempt phase `finished`. Storage returns one cleanup decision per transfer ID, protecting an ID while any retained owner remains active. Historical stopped database copies cover distinct phases and shared IDs. Focused race tests in protocol, storage, remote execution and offline maintenance passed, as did affected Go vet.

### Collaboration task state

The stored task owns its finished predicate and its stopping-or-finished predicate. Command admission and parent accounting use the former. Subscription fan-out and reconciliation exclude cancelling tasks as well. Keeping these two predicates separate preserves in-flight cancellation. A nine-status fixture compares the Go classification with the open-task, reconciliation and event-routing SQL queries. The baseline and migrated focused race tests passed.

### Test executable ownership

The Linux test harness copies its own binary into a temporary directory for a separate test account. A restrictive umask made the copy inaccessible before the helper started. The fixture now writes the bytes privately and sets the required execute mode after the copy completes. The normal streaming case passed with umask 077. Sandbox execution policy and native qualification retain their existing owners.

### Project runtime pins

The project-runtime manifest owns the Node and pnpm pair used by the project toolchain. Packaging reads the manifest, and the repository pin check verifies the Go constants against it. This keeps validation and cache keys usable in a standalone Go binary. DSH's Node remains independently pinned. Project environment race tests, vet, formatter and 20 documentation/release tests passed. Historical values and diagnostic text are preserved.

### Project environment editor

The editor reads the project manifest for both displayed and submitted versions. Command controls receive the resolved package-script capability. The Docker Dashboard stage copies the same manifest. Fifteen focused unit tests passed. The Node editor passed before and after at desktop, touch and short sizes. An expanded run passed 23 of 24 cases. The long Commands form reproduced the same offscreen Save assertion before this change at 900 × 480. Scrolling the short single pane to Save preserved every literal argument on readback.

### Work detail and delivery recovery

The Work detail binds the current Work ID, expected revision, scoped read and recorded operation. The delivery view presents recovery for the current delivery and supplies its revision to the selected action. This removes the view's reverse imports of Work API and operation internals. A direct dependency check protects the boundary. All 257 Dashboard unit tests and 18 targeted browser cases across three viewport sizes passed.

### Concurrent first use of an empty resource

A human save and an authorized task draft capture can use different managers for the same Git directory. In an isolated race run the original implementation failed 12 of 24 concurrent pairs. A lock on the existing resource marker now serializes lazy initialization and rechecks the canonical revision after acquisition. Both writes then retain independent Git objects and publication checks. A process-wide manager would also serialize unrelated resources. The regression covers cancellation, incomplete initialization, marker identity and the initialized fast path. Repeated paired writes, four package race suites, remote publication and recovery cases, vet and Darwin arm64 compilation passed.

### Library access and mounted drafts

The resource catalog and Room list now come directly from the account-scoped read. A denied or filtered resource hides the selected document, environment and review controls. Current draft state and frozen revisions survive while access is rechecked. The previous editor remained visible in all three denied viewport snapshots. The new cases verify recovery even when private draft persistence is unavailable. Thirty Chromium Library and environment cases and all 257 Dashboard unit tests passed. The before/after screenshots are retained in the local review evidence.

### Source tool selection

The source pin check covers the Go and Node tool-manager files, the direct Node and Go base images in the root Dockerfile and explicit pnpm bootstrap commands used in Make, Docker and workflow jobs. Independent tools can still read their required native configuration. The browser policy check reads the pnpm expectation from the package manifest. A mismatched checkout fixture failed on the old checker and passed the new diagnostics. The 21 documentation and CI policy tests passed, as did lint and the repository documentation check.

### Runner manifest identity

The installer pin and runtime sidecar each validate the same manifest bytes before decoding. The legacy standalone bundle and the inexpensive installed-status path retain their separate checks. A system-call trace of a real stage changed from two read opens to one for the installed manifest. Pin and sidecar error ordering, Linux and Mac roles, the installation barrier and ten focused race tests passed, including six verification passes over 10,004 declared files.

### Run summary metadata

Migration 47 creates a read-only SQLite view used by both the Room timeline and the single-Run summary. It changes no stored row. Handwritten older and malformed values, Unicode, nulls, integer and boolean fields produced identical JSON bytes before and after migration. Both generated queries kept their index lookups without a temporary sort. The new plan regression observes actual generated SQL. sqlc regeneration, migration, storage, collaboration, HTTP and remote Run cases passed under the race detector.

### Run inspector scopes

The summary, full details and paged Activity each gate their retained data on the corresponding read scope. A stale Stop response cannot restore a cleared Run. Three browser regressions on the original view displayed an agent identity, a file outside the summary, or a prior Activity entry after its read was denied. Each passed at desktop, touch and short sizes after migration. The full nine-case Chromium inspector suite passed, including Stop, frozen Activity and diagnostics.

### Stopped Runner configuration

Workspace selection, tool grants and source aliases use one private update path. It holds the stopped-owner lock, reloads disk state, checks Runner, storage and registration identities and saves a single selected change. Each caller retains its validation order and field-specific error. Installation metadata uses a different identity contract. The stale-snapshot fixture exercises independent edits without losing unrelated fields. The six targeted cases, full daemon race suite and vet passed.

### Pinned review and private decision

A denied review detail hid neither its previously inspected document nor its decision controls at the three tested viewport sizes. The view now requires a current scoped read, resets the accepted baseline on denial and guards asynchronous decision and navigation completions. The original decision writer stays mounted and the next allowed read re-establishes the baseline. The review regression preserves the unfinished comment with both private persistence paths unavailable, retains the authorized content during a transient error, then hides it after denial until retry succeeds. All three sizes and the adjacent Chromium review flows passed.

### Review list and decision history

Both pagers used their accepted rows while an earlier-page read was pending. A 403 on that read left 20 rows visible on the original revision at desktop, narrow and short sizes. Each pager now checks both read scopes. A 503 before denial retains the page, a 503 after denial keeps the page hidden, and an authorized retry shows the correct older row. All 27 review-history browser cases passed across the three sizes, including focus, scroll and return navigation.

### Work history navigation

The Work history page now applies the current and destination read authority before displaying retained records or navigation. The original view showed a prior record after a denied Earlier request. The updated transient and denied navigation cases passed at desktop, touch and short sizes while retaining the independent Work answer draft.

### Retained pages and collaboration reads

Conversation, Run Activity and collaboration lists use one hook to show the last accepted page while another cursor in the same collection is pending. A denied read clears that fallback. Room, thread and attention filters define different collections. Collaboration details match recovery to the observed task revision and read member choices directly from the current member scope. Separate tests on the original UI exposed retained goals, task details, members and paging controls. Eighteen denial cases passed across three viewport sizes and the 37-case Chromium Workspace, Inspector and collaboration run passed.

### Shared Dashboard dependencies

Three imports made the shared source layer depend on Team. Recorded-operation recovery needs the current actor and Team refresh. Private-draft comparison consumes the Team draft writer's contract. Both existing modules now live beside their owners. All nine feature callers use them there and no forwarding files remain. Their implementation bodies are unchanged. The graph guard failed before migration and now covers every shared source import, including type-only imports. The graph checks, TypeScript and 257 unit tests passed.

### Authority across two page reads

Inbox, Work history, the Review list and Review history now use the same typed selector while both their current and destination reads are active. A transient destination error retains the current page, including an authorized empty result. Denial on either read hides it. Only the individual navigation owner can commit the destination. Eight table cases, all 43 read-store tests and 15 targeted browser cases across three viewport sizes passed.

### GitHub source submission and recovery

A tab-storage failure previously displayed receipt recovery for a request that had never been sent. A synchronous submission guard now preserves the distinction between storage failure, an in-flight write and an uncertain response. The same retained ID is available to check after a lost response. Source creation shows recovery above the source list and disabled fields, making it reachable immediately on short windows. The former code failed the storage case at each of three viewport sizes and the post-reload viewport check at 900 × 480. All six corrected cases passed, including two submissions in one event turn producing a single POST.

### LayerFS image tool versions

The LayerFS installer supplies the Node and pnpm versions from its runtime pin to the generated image build. The build still checks the installed Node version, checks pnpm as the runtime UID and runs Node's exporter syntax check as that UID. The root source toolchain and DSH remain separate authorities. Old and new Dockerfiles built with the same 190 MiB staged context, including the real binaries, and independently mismatched Node and pnpm arguments each failed the build. Direct rebuilds of an already staged context now require the two version arguments supplied by the installer.

### Conversation Run and task lookups

The conversation query now starts from the visible message identities, uses indexed seeks for direct, originating and thread Runs, and fetches metadata in groups of 16. One query retrieves the linked tasks. The existing single-summary bound runs before the whole response bound. The 20-pair legacy fixture dropped from 43 SQL reads to five with identical ordered projections, malformed checks and missing-link handling. On a local fixture with 10,000 messages and 1,000 Runs, 50 warm reads of a 50-message window returned the same six Runs and 4,450 bytes. Median latency fell from 15.168 ms to 0.782 ms and p95 from 15.579 ms to 1.245 ms. The regression checks indexed seeks and query count. Storage, collaboration and remote execution race tests, sqlc regeneration and storage vet passed.

### Automation event cursor

Explicit refresh previously read the latest and frozen cursors imperatively while the view continued to subscribe to its old cursor. A denied latest read left the old event visible and retry refreshed the wrong page. The history now selects the live cursor, lets the scoped store own the request and freezes the accepted frontier. Source filters, pending reads and transient errors retain their existing behavior. The original denial case failed and the corrected recovery and frozen-filter cases passed at three viewport sizes.

### Room note editing

The selected note provides a frozen editing baseline, but a denied list read can no longer expose its content or edit controls. The local draft writer stays mounted and the user can retry the Room memory read. The browser case denied both private persistence mechanisms and verified the unsaved edit survived. It failed on the original view and passed at desktop, touch and short sizes.

### Import status and request identity

Selecting a Runner import from history previously left its status and Cancel control visible when the selected import read was denied. The exact selected status now remains subscribed while visible, including after completion. Denial hides the shared result and controls while retaining the request identity for retry. There is no polling. The original denial reproduced and the corrected case passed at desktop, touch and short sizes. The combined Chromium Automation, Workspace navigation and remote Runner suites passed all 52 cases.

### Account changes and Workspace drafts

The application now supplies the single synchronous owner-change callback to the authentication gate. It suspends uploads and switches the conversation owner before publishing the accepted session. Sign Out still waits for private writers and logout. This removed two reverse feature imports from the authentication gate. A graph rule rejects their return. The 23 upload and conversation unit cases, 15 auth and draft scenarios, and three real sign-out and sign-in round trips at different viewport sizes passed. The latter recovered the same Room and unsent text.

### Runner connection code

The connection view drops the issued plaintext when it observes consumption or revocation. A denied history read hides the code and registration details. A later allowed read can restore the known terminal status even when the bounded history has dropped that row. The former fallback showed the consumed credential again after denial. Nine connection cases across three viewport sizes covered issuance, consumption, denial and history eviction.

### Agent instructions and catalog authority

Both the standalone and Room Agent editors retained their initial instruction text on a denied Agent catalog read. They now hide the form and catalog-derived identity while keeping the editor mounted. The same authorized retry restores the unfinished responsibilities. All 12 Agent editor browser cases passed across desktop, touch and short windows.

### GitHub inbox pagination

The inbox uses the same URL builder and scoped read store for its first and requested pages. The old imperative loader tracked separate cancellation, generation and error state and kept the first issue visible when the next read was denied. Appended rows now belong to the exact accepted first response. All three viewport sizes retained the first page through a transient error, hid the rows on denial and retried the original frozen cursor. All nine Chromium GitHub observation cases passed.

### Immutable file previews and original references

Library, Workspace and Reviews now share the resource, path and commit contract, URL construction, bounded reader and preview. Each caller still owns the original reference it sends. A saved reference missing its commit previously displayed the current file and offered those bytes as the original download. The card now preserves its historical metadata and reports the exact version unavailable. The old behavior reproduced against a real Server at three sizes. Original Run provenance, downloadable bytes and incomplete reference recovery passed at the same sizes. A source rule prevents the former Reviews dependency on Workspace. The reader and its low-level tests moved unchanged.

### Work start fixture ordering

One case in the first full Firefox run loaded the real unavailable workspace status before its ready fixture was installed. The retained trace showed this disabled the Start action. Installing the fixture before sign-in preserves the scenario's explicit precondition. Firefox passed the full 288-case rerun. Chromium, touch Chromium and WebKit each passed all 288 cases on the same application snapshot.

### Project command editor height

The source profile accepts structured command arguments. Its Library browser check assumed the Save button always stayed in view after focus returned to the first check. The existing short-window layout scrolls the entire Environment pane. The test now checks the fixed footer at standard sizes and the reachable footer in that scrolling pane. The normal, narrow and 900 × 480 runs all recovered the eight exact argument values after save.

### Page restoration and foreground reads

The account read provider owns document visibility and page restoration. Team owns SSE events, reconnect and its disconnection fallback. Workspace previously invalidated the whole account a second time after a persisted page restore. On a real Server with the notification stream closed, restoring a hidden page now makes one Room catalog GET and one members GET, down from two of each. Hidden pages stayed quiet. Visible signals, including an already-active persisted restore, recovered the latest Room name. Twenty targeted cases passed across Chromium, touch Chromium, Firefox and WebKit, together with the 43 read-store tests.

### Reproducible browser owner graph

The existing graph command accepts `--owners` to group file imports by feature or layer and `--runtime` to inspect imports retained in emitted JavaScript before bundling. This includes conditional and lazy loaders. An independent file-by-file comparison confirmed the default graph was unchanged and that grouping either file graph yielded exactly its reported owner edges. The pre-migration snapshot had 195 TypeScript files with 790 distinct source edges and 659 emitted edges. The 22 owners had 101 and 94 edges respectively. The file graph was acyclic. The emitted graph grouped by directory has mutual reachability among Automation, Collaboration, GitHub, Memory, Runners, Work and Workspace. These groups compose each other's views and consume domain APIs. The file-level cycle check remains in force.

### Type-only imports and runtime boundaries

With verbatim module syntax, three declarations that contained only inline type bindings still emitted side-effect imports. All three destination API modules expose declarations without setup side effects. Moving the type marker to the import declaration removed the three emitted edges, including Automation's runtime dependency on the Workspace API. The source types and lazy loaders remain available. The pinned ESLint rule reported all three old declarations. Full lint, TypeScript and the three source-graph tests passed after migration.

### File preview position in short windows

Opening Review history in a short Library switched the same scrolling pane away from the preview. Returning reset its measured 180-pixel offset to zero on the original and migrated views. The controller now restores the outer pane before paint only when resource, path and commit still match. The regression also opens history twice, resizes an existing window and verifies focus restoration. All 42 adjacent browser cases across three sizes and six independent repetitions of the reading case passed.

### Camp as an imported project

The full checkout test command uses repository metadata and the Go toolchain. The opt-in real Camp regression failed on the original commit after successfully installing its locked dependencies because the disposable verification copy has no `.git` directory. The full checkout command now invokes the same named frontend suite as the explicit Camp project profile. The configured copy passed all 265 frontend tests, typecheck and the Vite build. The full checkout passed documentation, 284 Node cases and the frontend suite. Automatic detection and previously frozen script names retain their original meaning.

### Feature-level runtime cycles

The same emitted graph reporter on the starting and current source found 22 owners in both. Inter-owner edges fell from 98 to 93. The only mutually reachable group shrank from 13 owners to seven. Workspace composes Automation, collaboration and memory views. Work renders Run inspection and collaboration. GitHub opens the collaboration form for a selected event. Automation reads task, memory and Work evidence. Runners consumes Room and Run APIs while Workspace reads Runner readiness. The regression prints a concrete return path if an owner outside that group enters any emitted cycle. Remove an owner from the reviewed set when its last cycle disappears. It allows edges to disappear, the group to split and unrelated one-way dependencies to be added. Temporary test graphs independently verified all three failure patterns and both allowed changes.

### Reusing Markdown after a desktop update

Moving the account-change imports to App caused the pinned bundler to fold an already eager Markdown chunk into the entry. The same 311 modules still loaded on first access. An isolated shell-copy change on a warm Chromium origin served 150,634 Brotli JavaScript bytes through Camp’s asset handler, up from 110,758 at the audit baseline. An explicit group rooted at MarkdownContent now needs 111,249 bytes for that update. The corrected cold page served 192,985 JavaScript and CSS bytes, 1,499 more than the combined entry and 379 fewer than the starting version. An unchanged repeat visit transferred zero script or stylesheet bytes. Reordering imports would tie cache reuse to file order. Lazy rendering would change the first Room read. The compiled-output check builds two in-memory releases, checks their entry changes and verifies the same independent, synchronous renderer and dependency hashes.

## Ownership decisions retained after review

| Boundary | Decision and evidence |
| --- | --- |
| Mutation receipts | [Task commands](../../apps/server/internal/storage/tasks.go) replay a scoped request. [GitHub sources](../../apps/server/internal/storage/github.go) compare the body hash before decoding a saved outcome. [Memory](../../apps/server/internal/storage/memories.go), [Automation](../../apps/server/internal/storage/automation.go) and [Feishu](../../apps/server/internal/storage/feishu.go) recognize a cancellation tombstone before reporting changed-content reuse. [Work](../../apps/server/internal/storage/work_items.go) also reconstructs accepted decisions from legacy receipts. A single hash-first replay function would change results for existing requests. |
| Browser recovery | The shared session receipt encodes its historical version and key. The Room composer, [private draft writer](../../apps/dashboard/src/team/usePrivateDraft.ts), [source import](../../apps/dashboard/src/features/library/sourceImportState.ts) and [Work operation](../../apps/dashboard/src/features/workitems/useWorkItemOperation.tsx) have distinct keys, persisted payloads and behavior when tab storage fails. Preserve those inputs and the authorization required to resume. |
| Git and SQLite | A Git directory owns immutable objects. SQLite compares authority and the expected pointer before publication. Coordinating first use on an existing resource marker solves the demonstrated initialization race. One shared manager mutex would also serialize unrelated resource captures and human saves. |
| Service logs and diagnostics | [Service logs](../../apps/server/internal/servicelog) own private bounded byte streams and rotation. The Server owns model-key redaction, controlled readiness labels and [private diagnostic retention](../../apps/server/internal/configuration/diagnostics.go). The Runner owns durable protocol events and cleanup evidence. A byte writer cannot infer actor, credential or receipt semantics. |
| Toolchains | The source manifests, project runtime, DSH, LayerFS and separately qualified Mac worker have distinct consumers. Release checks validate staged artifacts, installer pins bind incoming bytes and an installed-status receipt serves inexpensive local status. Substituting a prior stage's success for a fresh transfer check would lose evidence. |
| File and directory dependencies | The Go compiler checks package cycles. The production frontend graph checks both runtime and type-only file edges. Grouping by feature still shows mutual dependencies. Work renders Attention, whose projection includes a Work decision; Workspace composes review and collaboration views. Features share several typed navigation payloads. Keep the owning wire type when reorganizing a view. |

## Local qualification

The full application matrix below ran at `ad3fea9` on Linux amd64. The subsequent Room catalog review has separate results below. The audit followed all 38 Dashboard consumers of shared reads. The [package map](../architecture.md#package-boundaries), [state ownership map](../lifecycles.md) and [performance contracts](../performance.md) describe the resulting system. The direct Go graphs contain 47 packages and 115 internal edges on Linux amd64 and 121 on Darwin ARM64. The Dashboard and Platinum have 195 production source files, 791 distinct source edges and 656 emitted JavaScript edges before bundling.

| Scope | Qualification |
| --- | --- |
| Source and data | TypeScript, ESLint, Prettier, Go vet, gofmt, sqlc generation, documentation links and pinned versions passed. The checkout suite passed all 286 Node cases and 265 frontend cases. The Go race suite reported 1,536 passing tests and subtests, 23 conditional skips and six packages with no tests. The opt-in project environment ran the configured frontend tests, typecheck and Vite build in a disposable copy of the captured source. Separate Linux runs also passed the fixed-runtime archive and I/O measurements, input preparation and streamed-storage cases. |
| Browser | Chromium, Firefox, WebKit and touch Chromium each passed 308 cases with zero failures, skips or retries. An additional 28 cases passed at 900 × 480. The Work follow-through gate passed its storage case, 43 read-store cases and 16 Chromium scenarios. A full Chromium native history navigation verified the back/forward cache request counts separately. |
| Server upgrades | Separate Linux installations from the public `v0.1.0-alpha.2`, `v0.1.0-alpha.8` and `v0.1.0-alpha.16` packages upgraded with their data, authentication, write receipts and original file bytes intact. The embedded Server at `ad3fea9` passed its production smoke and Linux archive verification. |
| Remote and native execution | The two-Runner TLS Compose fixture passed restart, cancellation, collaboration, handoff and reconnection. Installed DSH, LayerFS, the Linux sandbox and native remote Runner tests passed. The local Linux Runner and Server packages built from clean `c324352` passed online and offline installation. All three public Runner upgrades retained the journal and source receipts. The two newer baselines also recovered a lost completion reply. Protocol-1 work waited for the incompatible alpha.8 Runner to upgrade and stayed queued while the compatible alpha.16 Runner was offline. Subsequent product changes affect the Dashboard and Platinum. |
| Host and provider coverage | Native execution used local synthetic model responses. The Darwin dependency checks and cross-built Server binaries cover source compatibility. Native Mac execution, the Mac checkpoint worker on its qualified host, paid model providers and live external delivery require their respective acceptance environments. |

### Room catalog review

At `bf12842`, denying the Room catalog during an edit discarded the Agent instructions or in-memory comment credential when the user retried. The selected Room now keeps its private editors and outstanding write receipts mounted while its pane is detached. A successful catalog response that omits the Room retires the pane. An open membership confirmation or message menu also follows the lifetime of the Room that opened it. Returning to the Room requires a new confirmation before changing membership. An interrupted rename keeps the typed value, original Room ID and expected revision. When an authorized catalog removes the Room, Workspace retires its pending navigation and opens the fallback discussion without carrying over a task, review or message-seeded note.

At `4b83f2e`, the production browser graph contains 196 source files, 794 source edges and 658 emitted edges. The 22 owners have 93 emitted edges between them. Desktop, touch and short-window regressions cover the dirty-editor close guard, removal of a Room from the catalog, withdrawal of an open confirmation and retention of the original policy revision for a credential edit.

The final application passed 286 Node tests, 267 frontend unit tests, typecheck, lint, formatting and the embedded Server smoke. Its broader Chromium regression passed 53 cases. The Work follow-through gate passed its storage case, 43 read-store tests and 16 Chromium cases. A Firefox run exposed a test race when a background read restored the catalog before the test clicked Retry. At `c8c458d`, the fixture controls the permission transition directly. All eight targeted scenarios then passed in Chromium, Firefox, WebKit and touch Chromium, and at 900 × 480, with zero retries.

### Stopped Runner installation settings

The renewed audit starts at `a1a4fb1`. Its Linux amd64 and Darwin ARM64 Go lists each contain 47 production packages with 115 and 121 internal edges. The browser graph has 196 source files, 794 source edges and 658 emitted edges across 22 owners. The package and lifecycle maps above continue to identify their responsibilities.

Setup previously repeated the stopped-owner lock and configuration reload for installation changes. Its Runner ID check accepted both a stale storage ID and a stale registration ID in the baseline fixture. Installation, workspace, source and tool changes now share one update owner and return the saved settings to the next setup step under the same lock. Reading again after releasing the lock would allow a different registration to enter the next step. The full daemon and CLI Linux race suites and affected Go vet passed. Setup still acquires ownership separately for its observation and verification phases.

### Browser fixture endpoint and session identity

Playwright, the temporary Server and the sign-in helper now derive the endpoint and session manifest from the same validated numeric port. With a leading zero in E2E_PORT, Chromium previously reached the Server and then failed to find its session manifest. The same browser case signed in successfully after the change. Six runtime tests passed, including decimal aliases, defaults and invalid values. The Server still has to announce its own successful bind.

### Selecting Room evidence

Work creation, Work actions and Room memory use the same evidence chooser. Automation history and the chooser now share the exact Room event-page URL and account read store. This removes a second fetch, cancellation and retry lifecycle. In the baseline browser case a frozen page survived a transient failure as intended but its selectable row also survived a denied retry. The migrated view hides the denied page and retains the selected draft identities for recovery. Chromium, Firefox, WebKit, touch and short-window Chromium passed the same denial and retry scenario. TypeScript, the graph checks and all 43 read-store tests passed.

### Frozen assessment context

The Work and memory context panels now read each frozen page by evaluation, kind and offset. The parent supplies its initial projection only on the first offset while access permits it. The earlier view reused that projection after a denied read and while loading later pages. Baseline Chromium retained the goal and its Work navigation control after denial. The corrected case covered both kinds, transient errors, denials and authorized retries on Chromium, Firefox, WebKit, touch and short-window Chromium. Eleven related Chromium scenarios passed.

### Runner startup and stopped configuration changes

Foreground and service startup now open the registration under the journal directory lock before loading settings, resolving the bundle or opening logs. The same descriptor remains owned while the daemon drains its workers and closes the journal. Acquiring it only after reading settings let startup use an older source or tool grant. A contender presented with a partially prepared synthetic record previously returned a JSON parse error while setup held the lock. It now reports contention. Linux CLI, daemon and remote execution race tests covered startup, receipt recovery and reconnect.

### Immutable source event insertion

Ingress, explicit task commands, Work facts and historical message linking now write the immutable event JSON and its indexed identifiers through the source event storage owner. Each producer still owns admission, routing and notification order inside its transaction. All nine Work fact producers supply empty external and message lookup IDs. The compatibility case checks the original pending status and zero sequence alongside the assigned sequence and accepted status after processing. Seven focused race cases passed before migration. The full storage race suite passed after migration (360 seconds), along with storage vet and the documentation checks.

### Room note revision reads

Room memory now requests a selected revision through the account read store. The Room catalog owns the current row and its edit revision. Historical contents and provenance come from the selected detail response. The previous browser case kept displaying a prior note body after a denied request for the current revision. The corrected view retains an accepted note through a transient failure, removes it on denial and retries the same revision. The expanded browser case passed in Chromium, Firefox, WebKit, touch and short-window Chromium.

### Browser fixture process and session lifetime

Two concurrent launchers could pass the same port preflight. When one later lost the bind, it deleted the live Server's sign-in manifest. The session manifest now lives in each launcher's private scratch directory. Playwright receives its file URL after the fixture verifies its own child's bind and health. A controlled child-process regression kept the winning fixture available after the contender exited, and Chromium completed a real sign-in with a padded port. Seven runtime tests passed.

### Runner setup preparation and observations

Managed preflight and the final self-test previously accepted stale configuration and could replace a newer readiness observation. The regressions reproduced this for a replacement registration and a changed set of tool grants. Setup now compares the complete persisted configuration under the registration lock, then retains that owner through runtime preparation, image staging, activation and publication of its receipts. The locked registration supplies both probe inputs and the identity written with the observation. Historical unbound records remain readable. The complete Linux CLI and daemon race suites, Go vet, formatting and documentation checks passed.

### Concurrent browser builds

Two builds in the same checkout could both compile the second build's dashboard bytes. Browser qualification now uses a fresh private Go module and asset destination per invocation. It copies the checked-in and untracked working Go inputs from the same source boundary used by the Server image, preserves source deletions and excludes ignored configuration. Vite reads the installed frontend from the checkout. Normal production builds still stage assets for direct Go and cross-platform packaging. A gated two-compiler fixture verified distinct embedded bytes, including a working-tree edit. Simultaneous production Chromium and Firefox runs, a normal build, a direct production-tagged Go build and the embedded Server smoke passed. The [local browser commands](../../CONTRIBUTING.md#checks) give concurrent processes separate result paths and console reporters.

### Registration basis for setup

The setup form derives defaults before taking ownership. If another stopped setup replaced a CA file while the earlier invocation checked its bundle, the earlier invocation could restore the stale trust setting. BeginSetup now verifies the presence and complete saved contents of the expected registration before changing credentials or contacting the Server. The same owner covers enrollment, explicit grant changes, installation and the final observation. Clearing grants canonicalizes empty collections to their saved representation so the next startup recognizes the resulting observation. Local regression cases exercised the CA race, new versus existing records and recovery with pending credentials. CLI and daemon race suites and affected vet passed.

### Runner verification Rooms and grants

Runner verification resolves its selected Room against the current authorized catalog before creating an Agent or sending a sample. Runner permissions read the Agent catalog and selected Runner's grants only while that view is visible. The former local reads retained a Room or grant controls after access changed. The browser regressions covered denied and omitted Rooms, restored access, denial of either grant catalog, suspension on another tab and a lost reply after a committed grant removal. An explicit refresh recovered the outcome with one write. Ten cases passed across five browser configurations and all 27 Chromium Runner cases passed. Read-store tests distinguish the encoded Runner identity during invalidation.

### Frozen execution budgets

Configuration projects a model revision into one orchestration execution budget. Seven production call sites now use this projection. Task and evaluation storage use the same five persisted fields. The model settings endpoint and Work's cumulative allowance have different consumers and bounds. Room routing is a transient admission check and remains outside request fingerprints and persisted budgets. The original and migrated task/evaluation fixtures produced identical historical JSON. The new package guard detected a team storage dependency through the old event processor on both supported targets and passed after migration. Targeted route replay, repair, model refresh and assessment race tests passed, together with the complete configuration, eventflow, delivery, remote execution and HTTP race suites.

### Package ownership inventory

The direct import lists on Linux amd64 and Darwin ARM64 locate the composition roots, external ingress and delivery, native process ownership, host storage, service logging, HTTP downloads, generated queries and packaging. The package map now identifies these owners beside their existing operating contracts. The inventory links to the implementation for each responsibility. The documentation checker verified all local links, anchors and toolchain pins.

### Source events across Memory, Work and Automation

Memory previously loaded its evidence controls before their Work stylesheet. Opening Work changed the chooser from block to grid and narrowed the form from 882 to 760 pixels in Chromium. The three features now use a source-event owner for the wire types, page and original reads, chooser and disclosure. Shared record styles load with their callers. Keeping these under Work or Automation would preserve a reverse dependency. The emitted browser owner graph grew from 22 owners and 93 edges to 23 and 97, while its single cyclic group shrank from seven owners to six and excludes Memory. Source and production-bundle checks enforce the new dependency boundary and keep Work's view and styles lazy. All 269 frontend unit tests and five graph and bundle checks passed. Five related browser cases passed in all five configurations. The cold and warm Memory case passed twice more per configuration, including keyboard use and stable dimensions.

### Room execution destinations

Only the remote manager creates Room messages in production, and it always requested a resolved Runner. New sends now require a permitted personal, Room or team destination at the storage boundary. The old flag also allowed missing fallback revisions. A baseline send with no destination created a Run. The regression now finds no Message, Run, journal entry or source event, then reuses the same request ID after configuring a destination. Fixture callers register Runners and active execution tests claim actual remote attempts. A persisted historical snapshot without Runner fields still replays and the scheduler settles it after revocation. Focused routing and recovery races, complete Linux HTTP, remote execution, collaboration and run-input race suites, and the Work follow-through gate passed.

### Verification command dependencies

Five operator commands imported their Camp client, ledger operations or GitHub transport from another executable command. The common client now owns origin-bound access, private evidence writes, model preflight and Run receipts. Automation's shared ledger retains its own campaign allowances and error handling. Read-only reconciliation imports the GitHub adapter directly. Seven dependencies between command entry points were removed. The two former library entry points export only main. All six commands kept their missing-argument output and exit status. All 58 local contract cases passed, including private evidence access, per-campaign ceilings, frozen revisions and the CLI module boundary.

### Model and Runner admission for actual Room recipients

Two reads of private model settings could approve one revision and freeze another. At baseline, clearing the connection during an immutable file read still admitted a Room Run or collaboration. Separately, an Agent joining the Room during that read could turn a discussion into an executable mention after its readiness check. The Server now checks referenced bytes once, then chooses one available model budget for the new grant. The Room message transaction resolves its actual recipients and their Runners and checks the supplied policy before writing any effect. Discussion needs no execution configuration. Accepted requests replay their original result before policy checks. The old preflight recipient and Runner APIs have no production callers and were removed. The three original failure cases now pass, together with fixture policy, readiness, frozen revision, replay and post-only checks. The complete Linux remote execution, storage, HTTP, collaboration and run-input race suites passed in an isolated source snapshot.

### Private credential write errors

GitHub webhook, Feishu and GitHub comment credential writes now use the settings response owner for typed configuration errors. The three route trees retain their own request receipt, authorization, missing-service and success handling. Matching configuration errors globally would also change unrelated private model failures. Nine HTTP cases established the baseline and checked the exact missing-backend, invalid-input and private-storage responses after migration. Credential rotation and request replay tests passed, along with complete uncached HTTP and configuration race suites.

### Model settings observation and editing

An open Models panel missed settings saved by another administrator. It now observes the sanitized model settings for the account. The form retains its own edited fields and write-only key while current settings can refresh. The shared read owner accepts a confirmed write only for the original baseline. Denial clears the corresponding authorized data and a late response from a retired editor cannot affect its replacement. An earlier implementation retained the form after a forbidden write followed by a failed read, and a delayed denial erased edits after access returned. All 14 cases passed on Chromium, Firefox, WebKit, touch Chromium and short-window Chromium. All 271 frontend unit tests, typechecking, lint, format and documentation checks passed.

### Reviewed runtime cycle edges

Six feature owners remain mutually reachable through fourteen directed dependencies. The former owner-only exception accepted an additional Runners to GitHub edge, even though Workspace and collaboration already provide a return path. The guard now checks each cyclic edge against its explicit exception and reports a concrete cycle for an addition. The same synthetic edge failed with its return path, a one-way addition passed, and removing a cyclic edge required deleting its retired exception. The actual browser graph, lint and documentation checks passed.

### Historical local execution recovery

Startup previously decoded all active Runs before selecting pre-Runner work. An unrelated remote result with an opaque older file shape prevented a local interruption. Storage now selects one active unassigned Run ID, reads its projection in the transaction and finalizes it with its original identity. Missing progress or a mismatched snapshot fails explicitly. Restoring the retained projection permits a retry. Two restarts leave one completion and preserve queued local work and the active remote attempt. Generic local claim, update, finish, notice, conversation and event mutations have no other production callers. Their public wrappers were removed and cross-package fixtures use remote attempts and receipts. The recovery and historical queue race cases passed. SQL generation, affected vet, Darwin ARM64 compilation, the complete remote execution, HTTP and collaboration race suites and the Work follow-through gate passed.

### Library ownership of Resource metadata

Resource metadata reads, revision-checked changes and administrator imports lived under the Workspace client. Library now owns their types and requests in one leaf module. The Library document and configuration editors and Settings import the applicable operation directly. Workspace continues to subscribe to the Room resource collection with its existing invalidations. The runtime graph lost one edge (97 to 96), with the same six mutually reachable owners. Counting erased type imports adds one edge (106 to 107) while the source file graph remains acyclic. Forty browser cases passed across desktop Chromium, Firefox, WebKit, touch and short Chromium, including uncertain writes, frozen publication and rejected Server import. All 271 frontend units, five graph and bundle checks and the Server import policy checks passed.

### Ordering live execution observations

The Server emits UTC RFC3339Nano timestamps with variable fractional precision. The import merge previously discarded a newer uploading observation, and the Files tab showed none of 25 retained files when its complete response followed the summary by one nanosecond. Dashboard now compares the full instant for import responses, accepted Run summaries and details, and thread Run selection. Display formatting and elapsed-time checks keep their original precision. Both reproductions passed after migrating all four order comparisons. All 273 frontend tests and 50 inspector checks across the three desktop engines, touch and short Chromium passed, as did typechecking, lint, formatting and documentation checks.

### Private browser binary for nested Servers and Runners

A clean checkout at daa36cc ran 1,292 browser cases. Four failed, one per project, because a nested Server read the checkout dist/camp before a separate build created it. Running the same four cases after that build passed. The launcher now records its compiled executable in the private session manifest. Nested Servers and Runners read that same path and shutdown removes the binary with the fixture. All 48 cases from the four dependent specs then passed in a fresh checkout without a dist/camp, with no skips or retries. The launcher, typecheck, lint, format and docs checks passed.

### Recovering frozen input before command activation

A shipped preparation sequence could retain the project digest and path before it saved the Runner command. A restart could replace those original archive bytes even when activation subsequently rejected the rebuilt digest. Recovery now verifies the current operation directory, keeps existing matching bytes, rejects a conflict without replacing either version, and recreates a missing file only after a matching digest. A stopped restore to a new directory retains the old receipt as data and serves only the verified local archive. The storage command and input mutations used by old test setups were retired. New work and tests activate through the same transactional owner. Three red archive cases and two relocated restores passed after the change, including authenticated HTTP access with the old root absent or altered. All affected ordinary Go suites, targeted recovery races and the Work gate passed.

### Enforcing Platinum package entry points

The owner graph already required Platinum to be independent of applications. A direct Dashboard import of the private controls module nevertheless passed all four previous graph tests while bypassing the package interface. The existing dependency traversal now checks Dashboard specifiers against Platinum's declared exports, including imports erased by TypeScript and stylesheet side effects outside its module graph. The original probe now reports the importing file and the private path. Public component, type and stylesheet imports pass. The graph, bundle and two-target Go boundary tests, lint, formatting and documentation checks passed.

### Enforcing the tool-free orchestration boundary

The Go dependency check originally rejected team storage anywhere in the Runner and assessment dependencies. An overlay adding the concrete native executor to pure orchestration still passed that check on both supported targets. The check now reads each named package's transitive dependencies and enforces its own storage and execution boundaries. The same overlay failed on Linux amd64 and Darwin arm64 with the importing owner named. Both unmodified graphs passed with their existing value-type dependencies, including storage and event processing depending on orchestration and the native executor depending on execution.

### Confirmed Runner outcomes across Dashboard features

Run and source capture use the four outcomes defined by the Runner protocol. Previously an unfamiliar progress status could trigger an early final reply read or freeze an import so its confirmed outcome could never replace it. The Dashboard uses one typed result predicate for diagnostics, final replies, sample task receipts and import recovery. Run and import progress, actions and labels keep their own contracts. A known import ID still permits an explicit cancellation while its status read is temporarily unavailable. A denied or unrecognized status preserves the receipt and hides that action. The reproduced failures passed after migration, along with 275 frontend tests. Five related browser specs passed 141 checks on three engines. The final recovery cases passed 12 checks at desktop, touch and short sizes.

### Restored Runner result and source uploads

Run completion and source capture completion used the absolute upload path stored before a stopped backup. Both rejected valid bytes at the restored location, and retrying the identical upload could conflict with the original path. The operation archive owner now derives filesystem locations from the current Server directory, verifies digest and length on the open file consumed by publication, and preserves the original receipt. Both authenticated flows passed with the old root missing or containing different bytes. An identical retry restores a missing transfer. Completed operations replay after transfer removal. Wrong bodies, lengths and operation identities and an unrelated Runner were rejected. The stopped inventory protected active transfers. Focused race suites, the complete maintenance race suite, the Work gate, Go vet and Darwin arm64 compilation passed.

### Retention for transfer directories with more than one owner

Stopped inspection already protected transfer IDs still owned by an active operation. The running collector checked the Attempt first and removed its project archive even when a source import with the same ID was queued. Storage now checks both owners in one indexed statement and applies the same terminal-state rules as stopped inspection. The collector also requires every owner's one-minute grace period to have elapsed. Unknown directories and invalid timestamps remain protected. The original removal reproduced before the fix. The live collector and stopped-storage race checks passed, both branches of the query use their primary keys, and generated SQL matches its inputs.

## Integrated qualification at baed05b

The 33 commits in `a1a4fb1..baed05b` cover the owners described in the [package map](../architecture.md#package-boundaries) and the 34 entries in the [lifecycle map](../lifecycles.md). The decisions above record the replaced paths, real compatibility callers and regression checks for each migration. Public Server method/path literals in HTTP, Runner transport and Server composition matched the base (171). The versioned Runner protocol package, existing migration files, dependency pins and package manifests matched the base as well.

| Boundary | Evidence at the integrated code revision |
| --- | --- |
| Browser packages and feature ownership | The production TypeScript graph grew from 196 to 202 files and stayed acyclic, including type imports. A separate source-events owner increased the owner count from 22 to 23. Runtime edges increased from 93 to 96 while owners in a cycle fell from seven to six and cyclic edges fell from 17 to 14. The import guard names each of the 14 permitted edges. Including type-only imports, cyclic edges increased from 40 to 43. Library Resource metadata and Workspace Room references account for dependencies in both directions. |
| Server, Runner and storage | Go listed 48 packages on each target, with 116 internal imports on Linux amd64 and 122 on Darwin arm64. The Go compiler rejects import cycles. The [package checks](../../scripts/server-dependencies.test.mjs) constrain storage and execution dependencies for four packages on both targets. The uncached Linux race suite passed 41 packages and recorded 1,584 passing test and subtest events, 24 opt-in, platform or helper skips and seven packages without tests. SQL generation, Go vet and formatting passed. Darwin arm64 application and test binaries cross-compiled. |
| Desktop and tooling | All 294 Node checks and 275 frontend tests passed. Each of Chromium, Firefox, WebKit and touch Chromium ran 325 browser cases. The 1,300 results matched the test inventory individually with zero skips, failures or retries. The Work follow-through gate passed one storage case, 46 scoped read tests and 16 Chromium cases. Short-window, stale-response, file-version and draft recovery evidence is recorded with the individual decisions. |
| Native execution and portable fixtures | Linux native DSH and LayerFS exercised TLS isolation, cross-Runner collaboration, reconnection, revocation, Server restart and Runner process loss. The installed runtime paths were also verified after relocation. The separate TLS Compose fixture passed routing, cancellation, restart, source capture and human delivery on two Runners. The opt-in runtime archive, verification and extraction probes passed. Input preparation completed 15 samples across five synthetic workloads. Four streamed storage cases exercised 2,000 events. |
| Release packages and public baselines | The clean Linux production build, online and offline Runner installers, repeat setup, native work, human delivery and stopped restore passed. The online installer passed on an independent rerun after the first process was terminated. Server and Runner upgrades from public releases `v0.1.0-alpha.2`, `v0.1.0-alpha.8` and `v0.1.0-alpha.16` passed. Each Runner upgrade passed 15 checks, retained its identity, journal and source receipt, and reported the final installer binary digest. The alpha.8 retry used a fresh identity and a verified historical runtime cache after an interrupted download. |

The runtime and release checks used deterministic local model responses. Native Mac execution, system service installation, external delivery and paid model calls have separate acceptance requirements. The [implementation limits](../architecture.md#current-implementation-limits) and task pool below retain the decisions and measurements needed for further changes.

## Governance audit from 89bcd14

The source tree at `89bcd14` matches the integrated owner-convergence branch at `d581eca`. The package map, import checks and lifecycle inventory above still apply. This pass traces paths where an owner can be selected again after composition, a scoped read or an operator decision.

### Full and bounded Run reads

HTTP previously selected a reader independently for five views. Three projections also passed through capability assertions in collaboration before reaching the scheduler. Extending the Room command interface would preserve five forwarding methods and tie future projection changes to Room commands. The API now selects the scheduler or store through a complete typed reader. The scheduler owns current queue reasons. Storage owns bounded SQL projections and batching. Removing the reader interface would put the selection back in each endpoint. The authenticated regression exercises all five views with an offline assigned Runner. Store-only tests continue to cover complete originals, bounded summaries, invalid positions and member access.

### Member disable and the original cancellation reason

The access transaction records revocations for work requested by the member and for work using their Agents and Runners. HTTP used to query active Runs again after commit and submit another cancel command for each Run the disabled member requested. On a historical queued request, the second command replaced the recorded reason with an ordinary cancellation. Reading a fresh list after commit also widens the scope if the member is re-enabled and new work arrives. HTTP now wakes the scheduler after a successful disable. The scheduler consumes the committed revocations, including after restart. The regression sends the disable through HTTP, restores access, submits a new request with a fresh session and checks the two Run outcomes.

### Runner setup, release qualification and CI selection

Runner setup carries the observed registration or its absence through the operator prompts to the locked write. A second read after the prompts could authorize replacing a concurrently installed service socket. Two CLI regressions change the installation during the prompt and check that the intervening registration survives. The [release verifier](../../scripts/release.mjs) now checks all nine published artifact identities against their role descriptors before transfer, including the protocol and Linux Server alias. Download integrity still belongs to the installer. Change-policy version 3 includes the native Darwin helpers and packaging modules imported by qualification. The [platform scope test](../../scripts/platform-scope.test.mjs) derives the required coverage from real Go and script dependencies. The trusted-base workflow still owns the choice of policy.

### Bounded storage reads and historical revocation

Each of five bounded page readers accounts for the encoded envelope and each candidate record once. The task reader previously counted unescaped SQL bytes. A nominal 320 KiB page serialized to 986,308 bytes with accepted text containing escapable characters. Regression fixtures traverse the cursor and recover the complete ordered originals. On the 20-Review fixture, repeated prefix serialization took 3.1 ms and 3,473,043 bytes per operation. Incremental accounting took 0.505 ms and 377,127 bytes on the same host. Room tasks and Room attention now share the summary SQL projection. Mutually exclusive branches retain the two indexed scopes, checked with query plans. Storage row IDs use the existing generator directly.

A full scheduler used to stop scanning upon reaching a modern queued Run. An older-format queued Run later in that scan could retain its committed revocation indefinitely. Admission capacity is now checked once per tick. Historical revocations settle without allocating a slot. The regression holds a real active Attempt and verifies the intervening modern Run and its frozen inputs.

### Dashboard state and feature dependencies

Library selects import sources from the current eligible Runner catalog. The source list can disappear on loss of authority while the original request remains recoverable. Shared Run progress and task status now own the labels and terminal classifications used across features. Stopping a task ends its eligibility for new followed context before a terminal result arrives. Unknown historical status values retain the caller's display fallback. The runtime owner guard removed the collaboration-to-Workspace and automation-to-collaboration exceptions. At `d2e3365` the graph had 205 production TypeScript files, 848 source imports and 689 runtime imports, with zero file cycles. Among 23 grouped owners, the runtime graph has 94 edges and 12 reviewed cyclic edges, down from 96 and 14 at the starting revision. The graph including type imports has 107 owner edges and 43 cyclic edges.

Report readers share rendering and account-scoped tab persistence. Work binds both the mounted report and its persisted reading choice to the displayed execution's task ID. A completed task can remain readable after its active ID clears. Preserving historical key prefixes maintains existing choices for identifiable tasks. Ambiguous old entries cannot identify an execution. Browser regressions cover task switching, release and reload with normal, short and touch layouts.

### Model writes, bootstrap and diagnostics

The administrator check formerly followed the private file write. A fixture retained a previous administrator context, changed the actor's role, then submitted a model update. The update returned an error but changed the effective revision. Team storage now rechecks authority under the writer lock it shares with role changes. Requests waiting for admission can cancel. A disconnect during the admitted private write lets the Server settle the metadata audit. Only the revision identity crosses into the team database. An injected audit failure returns the same safe model view as a successful write, together with a distinct HTTP error. Models accepts that confirmed receipt against the original read baseline. It retains unrelated edits when clearing a key. A second read or another PATCH would introduce a recovery race. A process crash between commits is tracked below.

Bootstrap had separate parsed CLI fields and override maps. Three invalid values (blank or overlong model name, overlong key) let setup create team data before the private configuration rejected startup. File selection and literal parsing stay in the CLI. The configuration owner resolves both source maps and validates the effective values before startup, using the same rules for persisted settings. CLI regressions check that rejected synthetic input leaves the target directory absent, then open the production model store to verify precedence and field provenance for valid input.

The Run redactor builds its replacement table once per distinct key loaded by the private revision resolver. Previously each retained revision added another replacement pass and map iteration could leave a rotated key's suffix in output. A 128-revision synthetic fixture dropped from about 12.5 to 3.1 microseconds per event on the same host. Reopening and resolving an old revision still masks its loaded key. The separate readiness journal retains 64 connection observations. Parsing each timestamp before eviction fixes whole-second and mixed-precision ordering. Equal instants use the connection ID. Reopened fixtures cover all three boundaries and preserve execution observations.

### Source import receipts across window and account changes

An import receipt belongs to its submitting account and frozen input. The previous component-local copy let a delayed acceptance restore an old request or a delayed rejection clear its successor after reopening Library. The account-scoped owner publishes updates to mounted panels and tracks overlapping attempts at the same input. A confirmed server ID survives a later response. Unmounting suppresses source refreshes for the old panel while the original receipt can still settle. Three window sizes compared the original and revised Library and Work scenes using synthetic data. Separate real-Server checks exercised navigation and recovery on all four browser projects.

### Room commands and Unicode name collisions

HTTP passes both forms of Room creation to one typed collaboration command. Storage hashes the original input for requests with an ID. A legacy submission still creates a new Room or reports a name conflict, and failed creation cleans up its prepared Git directory. The tests exercise both forms with a real member account and compare the retained resources. Room writes and source imports now use the same case-insensitive name check. SQLite projects only IDs and names, with no sort, and Go preserves Unicode simple folding. On 1,025 Rooms with 4 KiB descriptions, a name save dropped from 10.05–11.20 ms and 5.15 MB to 1.22–1.27 ms and 221 KB of allocation. Tests include same-Room renames, long-s/ASCII-S collisions, source publication and receipt replay.

Starting collaboration on an existing installation now checks whether any Room exists. The first-boot transaction still rechecks and returns the first Room by its historical creation-time and ID order. On the same 1,025-Room fixture, reopening collaboration fell from 7.55–7.63 ms and 5.31 MB to 6.09–6.34 microseconds and 624 bytes. Concurrent initializer tests held both prepared directories until the transaction could select the owner. The losing initializer removes only a candidate the database confirms is unregistered. Room creation and the Server-side resource importer use the same check after a submitted metadata write.

### Login lifetime and overlapping import decisions

A protected 401 belongs to the login that issued its request. The HTTP client checks the login generation before expiring the desktop. An expired request still returns its own error. In a real-Server browser fixture, a double click on Sign Out sent two logout requests. The desktop now shares the one pending logout, including the private-draft flush. A fresh sign-in can begin after it settles. Tests cover the same user signing back in, a different user, a current 401 while logout is pending, failed draft flushing and network recovery.

A duplicate Room name is a definite source-import refusal before admission. The form can accept a new name and request ID. Overlapping attempts with identical frozen input must all definitely refuse before the draft reopens. A mixed or uncertain result keeps the original request recoverable and an accepted ID settles it. A source revision refusal also retires the actual observed catalog until a new GET supplies a replacement. The regressions reversed reply order, remounted the panel, held the fresh GET and verified the submitted revision, identity and account.

### Independent boundary review

The review compared UI controls, domain transitions, HTTP contracts, state ownership, storage access, configuration, retries, observability, authority, import boundaries, shared utilities and tooling against the starting tree. All 171 literal HTTP method/path registrations match. The shipped Runner protocol, team migration history, Platinum package and dependency manifests match as well. The approved grouped runtime cycles are listed individually in the [import guard](../../scripts/frontend-dependencies.test.mjs). Their actual file imports form a directed acyclic graph. The [ownership decisions](#ownership-decisions-retained-after-review) explain why receipt families, Git objects and SQL pointers, native logs and diagnostic observations still have separate lifetimes.

The published `v0.1.0-alpha.17` catalog and role descriptors matched all nine artifact identities against the local tag commit `bbe3e4a`. This check fetched public metadata. The archive integrity and installer gates still verify transferred bytes independently.

### Verification checkpoint

The exact source at `1f38dca` passed an uncached Linux Go race run across 41 tested packages. Seven packages had no tests. The production Go graph still has 48 packages and 116 internal edges on Linux amd64, 48 packages and 122 edges on Darwin arm64. The event log contains 1,592 passing test/subtest events and 23 conditional skips (three Mac-only, two subprocess helpers, five measurements and thirteen opt-in execution or dependency cases). Go vet and pinned SQL generation passed at that checkpoint. The [integrated qualification](#integrated-qualification-at-96d338a) covers the subsequent configuration, storage and browser changes.

### Integrated qualification at 96d338a

| Scope | Evidence |
| --- | --- |
| Dependencies and build | The production browser source graph has 205 files and 847 edges including type imports. Its 689 runtime edges also form an acyclic file graph. Among 23 owners, 12 of the 94 runtime edges participate in reviewed cycles. The graph including type imports has 107 owner edges, 43 cyclic. Go vet, gofmt, sqlc consistency, TypeScript, ESLint, Prettier and documentation checks passed. All 302 Node checks and 298 frontend tests passed. Go has 48 production packages on each inspected target, with 116 internal edges on Linux amd64 and 122 on Darwin arm64. All 48 packages and their tests cross-compiled at the candidate revision for Darwin arm64 and amd64. |
| Linux Go | The complete uncached race run passed 41 tested packages with 1,604 passing case events, including 950 top-level cases. Seven packages had no tests and 23 cases were conditional. An earlier process was terminated before completion. The reported counts come from the complete rerun. |
| Desktop | The eight completed shard reports match all 1,356 listed tests individually, 339 each on Chromium, Firefox, WebKit and touch Chromium. Each case passed on its first execution in the accepted reports. One earlier WebKit shard was terminated at case 34 and restarted with its own fresh fixture. An earlier integration run also exposed a touch test that assumed Workspace would be in front after login. The regression now respects the restored Settings window. The Work gate passed its storage case, 46 read tests and 16 Chromium scenarios. |
| UI evidence | The index contains 48 synthetic before/after captures covering visible source eligibility, report identity, import reply order, name refusal, account expiry and source refresh at desktop, short and narrow sizes. Separate screenshots and real-session checks cover the model audit response and single pending logout. |
| Production and upgrades | The embedded Server passed its production smoke. Actual Linux Server installations from `v0.1.0-alpha.2`, `v0.1.0-alpha.8` and `v0.1.0-alpha.16` upgraded to the candidate with authentication, discussion, file bytes, drafts, history and write replay intact. |
| Linux Runner packages | The online and offline installers each passed 12 checks. The standard upgrades from `v0.1.0-alpha.2`, `v0.1.0-alpha.8` and `v0.1.0-alpha.16` each passed 15, including preservation of identity, journal and source receipt, native work after upgrade, human delivery and stopped restore. Alpha.2 used a cold historical download. The other two standard fixtures used verified immutable runtime caches with fresh installations and identities. A second alpha.2 run exercised the extended upgrade with its verified cache. The local `dev` receipts have an empty release source field. All six identify the same installer executable by SHA-256. Its Go build metadata records the exact candidate revision and a clean source tree. |
| Native execution | All eleven selected Linux native race cases passed, including LayerFS, DSH, revocation, process loss and recovery. Two actual project-environment cases passed with a loopback-only network and a warm package store. The Camp project ran its frontend suite, typecheck and production build. The hybrid checkpoint proof verified nine samples including 10,000 files and 128 MiB. A two-Runner TLS Compose fixture exercised routing, cancellation, handoff, restart, source capture and human delivery. It used the exact candidate binary on verified local image bases. |

At the candidate revision, all five optional measurements passed, covering immutable runtime archive sizing, extraction, verification, private input preparation and streamed SQLite history. These and the thirteen native and project tests exercised eighteen of the default race suite's conditional skips. Two others are subprocess helpers invoked by parent tests. The remaining three require macOS. Native Mac execution and service installation, paid providers and real external delivery still require their own acceptance environments. The generic release Server installation entry requires a complete multi-platform release catalog. This local qualification exercised the Linux role installers.

### Pre-PR review

A delayed receipt check could disable cancellation after another reply supplied the import ID. Library now tracks the submitted request and the cancellation separately. A definite Room name refusal retains the Runner, directory, editable name and error for the submitting account across window close and reload. Viewing import history preserves the editable draft. A new submission takes the current observed revision and a new request ID. Existing frozen requests and accepted receipts are still readable.

A second cancellation could overwrite the first committed revocation on a historical queued Run before the scheduler settled it. The same storage transaction now preserves that reason on finalization and on subsequent retries. Configuration also covers overlapping matches when masking text before retention. The regression uses synthetic values from multiple revisions.

The native qualification job builds the shared command used by the Runner installer and invokes the production build through Make. Change policy version 4 selects native qualification for edits to that command, the production build script and its asset-compression dependency. The scope test follows local imports from the production command in the package manifest.

## Remaining work

- Decide whether overlapping administrator edits to one model setting require a conflict response. Current field-level PATCH semantics and the decision boundary are documented under [concurrent model settings edits](../architecture.md#concurrent-model-settings-edits).
- Decide whether the [private model save and team audit](../architecture.md#concurrent-model-settings-edits) need crash reconciliation across the filesystem and SQLite. A durable design needs the admitted actor and exact revision, recovery after either commit, and compatibility with private backups. Current error handling can report a partially confirmed outcome while the process is alive.
- Design a compatible durable sort key for [indexed timestamps](../architecture.md#ordering-indexed-timestamps). [Issue #178](https://github.com/cofy-x/camp/issues/178) records the reproducible Review ordering error. The browser comparison fix preserves current SQL cursors. A storage migration must qualify old cursors, mixed timestamp precisions and query plans before rollout. A legacy cursor at the `.12Z` row in a descending page continues into the `.1234567Z` and `.123456789Z` rows. A switch to chronological ordering at that cursor would miss both rows and can repeat the whole-second row.
- Track the qualified Mac worker unmount cost and upstream pin under [issue #121](https://github.com/cofy-x/camp/issues/121). Full sealing, readback and recovery remain acceptance requirements for an upstream change.
- Reconsider the [external answer lookup](../../apps/server/internal/storage/automation_tasks.go) when measurements show many tasks waiting on the same source thread. SQLite already seeks the subscription index and task primary key. The supported one-task fixture decoded one 1,742-byte snapshot and averaged 23.6 microseconds over 100 warm lookups. Preserve exact question identity, sent delivery and current authorization in any future projection.
- Reconsider mutation locking across Resources after measuring overlapping writes, peak memory and the age of the acquired publication lease. The four role-specific managers can already overlap. Read and streaming archive paths do not take the mutation lock. A concurrency change must account for simultaneous old and new file snapshots and preserve the stopped maintenance contract.
- Historical [Work timer allowance repairs](../architecture.md#work-and-runner-costs) need evidence identifying each excess charge before changing durable usage.
- Expiration of [referenced checkpoints](../architecture.md#checkpoint-cost-and-retention) requires a decision on reconstruction ancestry and restoration guarantees before a collector may remove a retained version.

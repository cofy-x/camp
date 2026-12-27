# DSH and LayerFS execution

Camp uses DSH for model sessions and the model/tool loop. The [native Runner](native-runner.md) owns isolated execution on Linux amd64 and macOS ARM64. [Architecture](architecture.md#remote-execution-and-recovery) describes Server authority, journals and publication.

## Public integration

The [DSH package](../packages/dsh-tools/README.md) pins the published CLI and implements TypeScript providers using public interfaces. The [Go overlay](../apps/server/internal/dsh/overlay.go) starts each Run with its approved persona, [Camp file and shell capabilities](../packages/dsh-tools/src/README.md) and private session storage. It disables persistent and background shells, local file access through DSH tools, image tools and automatic model retries. The Runner supplies active paths each turn. Only task rounds receive [collaboration tools](#collaboration-decisions).

On Linux, DSH runs inside Bubblewrap with private sessions and an empty read-only workspace placeholder. The [LayerFS runtime](../apps/server/internal/layerfs/runtime.go) controls a storage container running the [pinned SDK](../runtime/layerfs/revision). A separate command container receives the mounted working tree at `/workspace` and read-only references at `/references`. Commands execute as a non-root user without network, Store, FUSE device or Docker socket access.

On macOS, the Runner prepares a private native copy for each Attempt. File operations accept the active native paths and logical workspace and reference roots. Shell commands use the actual native paths. A Seatbelt profile limits DSH file access and networking to authorized runtime files, workspace and Attempt control ports. A Go relay retains the Server model capability and TLS trust. Commands have no network access.

On both platforms, the [workspace provider](../apps/server/internal/workspace/workspace.go) and [tool backend](../apps/server/internal/runnertools/backend.go) must confirm process cleanup before capture or publication. Uncertain cleanup suspends execution. Interrupted copies on Mac remain available for recovery after quiescence is established.

## Environment and persistence

Read-only Agents receive file reading and bounded discovery tools, without shell execution. The per-Run capability brief states this actual tool grant; a Reviewer inspects source/check evidence and hands command or final-check requirements back to an approved writer. Missing shell access alone is not a human judgment or a reason to widen permissions. Tool adapters and storage continue to enforce access independently of that brief.

Resource environments are optional. [Project preparation](../runtime/project/README.md) owns locked Node installation, restricted network access, disabled scripts/hooks and private caches. Production copies prepared dependencies into the selected Linux/Mac workspace; tools and final checks run without networking. Missing tools/preparation failures remain explicit, and Server validates check coverage.

Go validates exported archive paths, types, limits and digest before [Server publication](architecture.md#file-and-publication-ownership). Only confirmed captured bytes survive failure. The Runner can rebuild LayerFS state. Prepared Linux baselines use the bounded [cache policy](../apps/server/internal/nativeexecutor/cache.go), and private session logs have a separate lifetime from temporary seeds/archives.

[Native resume eligibility](architecture.md#remote-execution-and-recovery) requires accepted completion and matching runtime/session identity. Crash, cancellation or missing state invalidates resume. A later explicit request rebuilds bounded visible context without replaying an uncertain prompt.

## Configuration and budgets

Server model precedence is **nonempty process environment → selected private file → managed Settings → defaults**. File selection is `serve --env-file` → `CAMP_ENV_FILE` → working-directory `.env`. A missing default file is allowed; a missing explicitly selected file fails. Parsing uses an allowlist without shell execution or interpolation; [.env.example](../.env.example) lists accepted keys. The [CLI](../apps/server/internal/cli/service_settings.go) reads the selected private file. [Model configuration](../apps/server/internal/configuration/models.go) resolves the source layers and validates the effective settings, including startup overrides before Server creates its data directory.

Keep the file mode 600. Keys are write-only in Settings and stay on Server. Queued work freezes an opaque private revision that can resolve old credentials after restart. Before retaining Run events and results, Server masks the distinct model keys from revisions loaded in the current process. When matches overlap, masking covers their combined span. Settings reports external overrides and cannot overwrite them. A configured key does not prove connectivity; observed provider responses are a separate fact.

Agent execution has an optional **Reasoning effort** control under Settings → Models → Request limits, also available as `CAMP_DSH_REASONING_EFFORT`. Empty means provider default; explicit values are `off`, `low`, `high` and `max`. The selected mode is frozen in the same private model revision as the connection and limits, passed through DSH's public `initialize.reasoningEffort`, and checked by the Server before an upstream request is charged. DSH maps `off` to Messages `thinking: {type: "disabled"}` and the other values to enabled thinking with that effort. Reasoning shares the output-token allowance; the [DeepSeek Messages contract](https://api-docs.deepseek.com/guides/anthropic_api/) does not use `budget_tokens` as an independent cap. Event assessment retains its separate non-thinking policy.

Protocol v3 requires both endpoints to support explicit reasoning, bounded task inputs, Work completion and runtime fingerprint checks. Server and Runner must use the same protocol.

[Model configuration](../apps/server/internal/configuration/models.go) resolves the source layers and validates the effective settings, including startup overrides before Server creates its data directory. It projects a selected revision into the [execution budget](../apps/server/internal/orchestration/events.go) shared by task admission, assessments and delivery repair. It contains the model name, private revision reference, output token and step limits, and timeout. Provider credentials and connection settings stay with the revision owner. For new Room Runs, collaborations and explicitly started Work, the Server checks model availability and freezes the budget from the same snapshot. It verifies any referenced file bytes before choosing that snapshot. Retrying an accepted request returns its original grant.

Changing settings does not rewrite queued Runs or an existing task grant. An explicit continuation may select **Use current model settings** to freeze the current configuration for subsequent rounds, retaining earlier Runs and the existing cumulative turn/request ceilings. Its durable request identity includes that choice; an uncertain response retries the accepted authorization without adopting a later setting. A changed private model revision invalidates native session resume, including changes that keep the same model name.

| Setting                         | Default | Maximum |
| ------------------------------- | ------- | ------- |
| Output tokens per model request | 8192    | 8192    |
| Observed model steps per Run    | 32      | 32      |
| Execution timeout in seconds    | 600     | 900     |
| Concurrent Server Runs          | 2       | 64      |

`CAMP_MAX_CONCURRENT_RUNS` or `serve --max-concurrent-runs` sets Server concurrency. Runner `setup --slots` independently selects its capacity (default one). Each Agent executes serially. These controls bound execution, not exact monetary cost. Collaboration request/round allowances are specified once in the [task API](api.md#work-execution-sessions); each upstream request is reserved before sending, including unknown outcomes.

The defaults allow a complete coding round without the previous short output and eight-step ceilings. Explicitly managed values and environment overrides retain their values; frozen model revisions and existing task grants are never rewritten. Work proposes up to twelve rounds and 96 model requests inside its own cumulative allowance, or the selected policy's smaller finite execution limit. A final completed, cancelled or interrupted task releases only its unused reservation for later, separately authorized work. Charged and unknown requests remain spent.

The Runner receives an expiring, revocable **Attempt-scoped** capability for the Server's HTTPS Messages proxy. It cannot choose an upstream URL. Server resolves the frozen model revision, validates authority/budget and never transparently retries a transmitted request or follows provider redirects. Real keys never reach the Runner. DSH receives only that capability; tools receive neither. A custom Server CA is mounted privately and passed via `NODE_EXTRA_CA_CERTS`; TLS verification stays enabled.

The Messages proxy waits for inference within the original Attempt deadline. A later call inherits the remaining time. The Server and native relay bound downstream writes separately from the wait for response headers or the next event. Transport failures and cancellation can still interrupt a request. A complete SSE `message_stop` durably ends one request before forwarding its final frame, allowing the next step even if the provider keeps the connection open.

An incomplete response retains its charge and closes model access. A live Task writer with a current lease and draft fence can still return captured files after stopping. Camp requires a committed receipt confirming cleanup before offering those files for inspection. The capture stays separate from accepted checkpoints and shared files. Only explicit continuation can adopt it. The new turn receives the chosen draft and frozen Task inputs. Camp presents the original goal once in the Task brief and asks the model to check for completed steps. This guidance cannot guarantee that a writer will avoid repeating a tool call.

WSS control loss and model HTTPS have separate lifetimes within the authorization lease. Server restart interrupts in-flight model streams. Daemon restart can upload only fully retained results. Safe diagnostic classifications exclude raw credential-bearing provider errors.

## Event assessment

The [event worker](../apps/server/internal/eventflow/assessment.go) makes bounded, tool-free Server model calls for enabled Room/source policies and delegated matter follow-ups. This assessment is separate from the DSH execution loop: it has no Runner, workspace, shell, file tools or model-selectable URL. Its frozen candidate contains the policy, immutable event batch, related tasks and Work Items, selected memory revisions and model revision. Source text, memory and actor identities are untrusted quoted evidence; the response is advisory and cannot grant execution.

The decision instructions distinguish a starting condition from completion evidence. When an authorized timer fires, the scheduled time is satisfied. The assessor can propose execution to produce a missing deliverable. Waiting requires a concrete prerequisite that a later event or time can satisfy.

An assessment uses the frozen private model configuration through the Messages API, at most 1024 output tokens and a 30-second timeout, further bounded by that configuration. One deadline covers the connection, response headers and response body; non-streaming generation has no shorter header timeout. Frozen candidates are limited to 128 KiB; an oversized history becomes unavailable without a provider call and remains available for explicit human admission. Responses are limited to 256 KiB and require a completed turn with one strict JSON decision to execute, wait, request judgment, complete or ignore. A new matter needs a faithful goal; waiting needs a condition, and judgment needs a question. The reason is bounded at 1024 bytes. The Server applies the [assessment policy](../apps/server/internal/orchestration/automation_assessment.go) to current transaction facts and checks referenced matters, authority, expiry and cumulative limits before recording any effects. Incomplete, invalid, failed or unknown requests become unavailable and are never transparently retried. Storage reserves the daily assessment slot and targeted matter allowance before transmission; it can retry only persistence of an already received result. Restart retains charged allowances and closes an interrupted assessment without replaying its provider request.

The assessor explicitly sends `thinking: {type: "disabled"}` so provider-default reasoning cannot consume its short response allowance. Its configured Messages provider must support this non-thinking request; rejection remains unavailable without a fallback or a larger budget. DeepSeek documents both its enabled default and this explicit toggle in its [thinking guide](https://api-docs.deepseek.com/guides/thinking_mode/) and [Anthropic compatibility contract](https://api-docs.deepseek.com/guides/anthropic_api/). DSH execution keeps its existing independent model behavior.

The [automation API](api.md#event-automation) owns daily limits and finite task allowances. Observation can spend assessment requests while starting no task. Auto acceptance delegates a normal CollaborationTask through the existing frozen Agent/Runner and publication checks. Reading/configuring policies and the event history make no model calls. Routine source/browser tests use keyless or local deterministic providers; a real assessment test still requires an explicit real-provider allowance.

## Source Runner setup

Follow the [installation guide](install.md) for host prerequisites. From the Camp checkout, build both executables and install runtime dependencies. Create a connection code in Runners and save it to a private file.

```sh
make install build runtime
./dist/camp runner setup --server http://127.0.0.1:3001 --name dev-runner \
  --data-dir "$PWD/.data/runner" --code-file /private/connect-code
make runner
```

Setup records the source checkout and selected Node executable. Linux uses Docker, FUSE and Bubblewrap. On Mac use the original unprivileged account and explicitly select additional tool roots as needed. Run `make test-native` to exercise installed runtimes using deterministic providers.

## Collaboration decisions

Only task rounds install `camp_handoff`, `camp_ask_person` and `camp_finish` using the public DSH tool registration and `concludeTurn()` API. The separate private coordinator validates approved participants and relative artifact paths, seals and drains workspace tools, and journals one call-ID/body decision before acknowledging it. Identical replays return that acknowledgement; another decision conflicts. The pre-step guard consumes queued context after conclusion without another model request. Ordinary `@` output cannot dispatch work.

Task rounds with a frozen input frontier also register `camp_read_task_inputs(after, limit)`. The full goal, current handoff and bounded next batch are always supplied. The tool retrieves whole originals only through the Attempt's frozen input frontier, with 20-entry/64 KiB page limits; reading does not acknowledge inputs or grant work. DSH uses the existing private coordinator port/token, while the distinct Server read credential stays in the daemon's Go closure. The model cannot select a Task, origin or URL. The coordinator disables reads before sealing a decision, even when its outcome is uncertain. Server also denies reads after cancellation, permission revocation, expiry, upload or completion. Ordinary Runs omit this tool. This adds no shell network access or sandbox port.

For an explicitly automatic parent Work, `camp_finish` also supplies `workItemCompletion:{criteriaMet,reason}` against its frozen criteria. The native coordinator rejects this field without that scope, on another intent, or without bounded evidence; an authorized finish requires it. This judgment grants no extra execution and cannot bypass checks, cleanup, publication or confirmed external effects.

Handoff/question rounds retain an unpublished checkpoint and defer final checks. A writer finish runs configured checks before export/cleanup. Server validates the complete result before committing a checkpoint and any successor. Intent alone cannot restart execution after a crash. Adapter modules participate in the runtime fingerprint, so changes invalidate incompatible native sessions. Final shared publication and human review follow [architecture](architecture.md#work-execution-sessions).

## Real-provider verification

The [live scenarios](../tests/live) spend real model requests and some also write to external services. Choose only an explicitly authorized scenario. Run a separate Server with private model configuration and a ready native Runner. For create and revise, use at most 4096 output tokens, eight steps and 180 seconds per Run. Supply a mode-600 access file containing the target `origin` and `admin` credentials with `username` and `password`. Keep it outside the checkout and never include the provider key.

```sh
make test-real ORIGIN=https://camp.example.com ACCESS_JSON=/private/access.json RUNNER_ID=…
```

[Create and revise](../tests/live/verify-remote-real.mjs) authorizes two Runs and checks native resume, review and delivery through HTTP. [Collaboration](../tests/live/verify-collaboration-real.mjs) authorizes a separate task across two native Runners. The [browser demo](../tests/live/demo-remote-ui.mjs) uses its own two-Run allowance. The [shared client](../tests/live/verification-client.mjs) enforces scenario preconditions and retains private request evidence. Inspect existing identifiers after an uncertain outcome before authorizing more work.

### GitHub CI repair

The [repair scenario](../tests/live/verify-github-repair-real.mjs) requires a dedicated private GitHub repository, the [fixture workflow](../tests/fixtures/camp-ci-repair.yml), a trusted HTTPS webhook relay and authorization for actual external writes through a squash merge. [Event automation](../tests/live/verify-automation-real.mjs) can create real issues, comments and public webhook registrations. Both require independent authorization. Use the [GitHub contract](github.md) for intake, delivery permissions and receipt recovery.

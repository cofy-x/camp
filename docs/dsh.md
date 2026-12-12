# DSH and LayerFS execution

The [native Runner contract](native-runner.md) separates sandbox, workspace, process and checkpoint ownership. Source supports Linux LayerFS, Mac ARM64 native-local and the optional Mac checkpoint worker; published package support follows the exact release's [installation guide](install.md).

DSH owns model sessions and the model/tool loop. [Architecture](architecture.md#remote-execution-and-recovery) owns Server/Runner authority, journals and publication; the [native contract](native-runner.md) owns workspace, sandbox and process boundaries.

## Public integration

The maintained pins are in the [DSH manifest](../tools/dsh-runtime/package.json), its lockfile and [LayerFS pin](../tools/layerfs-runtime/pin.json). Runtime installation uses private Camp directories and public APIs, never modifies shared checkouts. [DSH wire lifecycle](../tools/dsh-runtime/README.md), [Camp tool protocol](../tools/dsh-runtime/camp-tools/README.md), [LayerFS bridge](../tools/layerfs-runtime/README.md) and [sandbox helper](../apps/server/internal/sandboxexec/README.md) own adapter details. The [workspace contract](../apps/server/internal/workspace/workspace.go) and [tool backend](../apps/server/internal/runnertools/backend.go) separate those implementations from the shared execution loop and Runner journal/publication ownership.

Each Run starts a separate DSH process through the [public wire lifecycle](../tools/dsh-runtime/README.md#wire-lifecycle). The [production overlay](../apps/server/internal/dsh/remote_overlay.go) freezes persona, substitutes Camp file/shell capabilities, and disables persistent/background shells, image tools and automatic model retry. Only task rounds receive [collaboration tools](#collaboration-decisions).

On Linux, DSH runs inside Bubblewrap with private sessions/configuration and an empty read-only `/workspace` placeholder. Commands execute in the separately pinned LayerFS container at `/workspace`, with references under `/references`. The [Linux runtime](../tools/layerfs-runtime/README.md#boundary-and-lifetime) owns container identity, nonroot commands and descendant cleanup.

On macOS 15+ ARM64, the unprivileged provider prepares a private native copy with a stable session directory and fresh frozen input each request. Commands use the actual native path. File tools retain logical `/workspace` and `/references` compatibility aliases. Each turn announces its active workspace and read-only reference root. Discovery defaults to `.`; use relative paths or the announced native paths in shell commands, including after continuation. Those aliases do not create host shell directories.

The private Mac DSH profile limits reads to the authorized workspace, pinned runtime/private state and necessary system runtime files; networking permits only IPv4 TCP to this Attempt's control ports. Workspace writes use the capability service; a Go relay retains the Server model capability and TLS trust. Commands/checks receive neither that capability nor network access. Read-only Agents receive no write/shell tools. The [native permission contract](native-runner.md#seatbelt-qualification) owns detailed denial and process-owner requirements.

Mac DSH state reserves an owner-only `package.json` with the fixed private ES module scope, preventing SDK plugin discovery from consulting ancestor packages. Create it exclusively; incompatible existing contents fail without overwriting sessions or broadening reads. The optional [checkpoint worker](layerfs-worker.md) changes checkpointing, not execution/model authority.

Both platforms require confirmed descendant quiescence before checks, capture and publication. Unknown cleanup suspends execution. Mac startup retains interrupted copies under `native-recovery` only after proving quiescence; recovery neither publishes them nor replays prompts.

## Environment and persistence

Read-only Agents receive file reading and bounded discovery tools, without shell execution. The per-Run capability brief states this actual tool grant; a Reviewer inspects source/check evidence and hands command or final-check requirements back to an approved writer. Missing shell access alone is not a human judgment or a reason to widen permissions. Tool adapters and storage continue to enforce access independently of that brief.

Resource environments are optional. [Project preparation](../tools/project-runtime/README.md) owns locked Node installation, restricted network access, disabled scripts/hooks and private caches. Production copies prepared dependencies into the selected Linux/Mac workspace; tools and final checks run without networking. Missing tools/preparation failures remain explicit, and Server validates check coverage.

Go validates exported archive paths, types, limits and digest before [Server publication](architecture.md#file-and-publication-ownership). Only confirmed captured bytes survive failure. LayerFS is disposable; prepared Linux baselines use the bounded [cache policy](../apps/server/internal/nativeexecutor/cache.go), and private session logs have a separate lifetime from temporary seeds/archives.

[Native resume eligibility](architecture.md#remote-execution-and-recovery) requires accepted completion and matching runtime/session identity. Crash, cancellation or missing state invalidates resume. A later explicit request rebuilds bounded visible context without replaying an uncertain prompt.

## Configuration and budgets

Server model precedence is **nonempty process environment → selected private file → managed Settings → defaults**. File selection is `serve --env-file` → `CAMP_ENV_FILE` → working-directory `.env`. A missing default file is allowed; a missing explicitly selected file fails. Parsing uses an allowlist without shell execution or interpolation; [.env.example](../.env.example) lists accepted keys. The [CLI](../apps/server/internal/cli/service_settings.go) reads the selected private file. [Model configuration](../apps/server/internal/configuration/models.go) resolves the source layers and validates the effective settings, including startup overrides before Server creates its data directory.

Keep the file mode 600. Keys are write-only in Settings and stay on Server. Queued work freezes an opaque private revision that can resolve old credentials after restart. Before retaining Run events and results, Server masks the distinct model keys from revisions loaded in the current process. When a rotated key extends a previous key, the complete longer value is masked. Settings reports external overrides and cannot overwrite them. A configured key does not prove connectivity; observed provider responses are a separate fact.

Agent execution has an optional **Reasoning effort** control under Settings → Models → Request limits, also available as `CAMP_DSH_REASONING_EFFORT`. Empty means provider default; explicit values are `off`, `low`, `high` and `max`. The selected mode is frozen in the same private model revision as the connection and limits, passed through DSH's public `initialize.reasoningEffort`, and checked by the Server before an upstream request is charged. DSH maps `off` to Messages `thinking: {type: "disabled"}` and the other values to enabled thinking with that effort. Reasoning shares the output-token allowance; the [DeepSeek Messages contract](https://api-docs.deepseek.com/guides/anthropic_api/) does not use `budget_tokens` as an independent cap. Event assessment retains its separate non-thinking policy.

Explicit reasoning requires a Runner advertising `reasoningEffortVersion: 1`. An older Runner remains eligible for provider-default work, but readiness and input preparation reject an explicit mode with an upgrade instruction. Upgrading is an operator action; the Server does not retry work or replace the mode.

[Model configuration](../apps/server/internal/configuration/models.go) projects a selected revision into the [execution budget](../apps/server/internal/orchestration/events.go) shared by task admission, assessments and delivery repair. It contains the model name, private revision reference, output token and step limits, and timeout. Provider credentials and connection settings stay with the revision owner. For new Room Runs, collaborations and explicitly started Work, the Server checks model availability and freezes the budget from the same snapshot. It verifies any referenced file bytes before choosing that snapshot. Retrying an accepted request returns its original grant.

Changing settings does not rewrite queued Runs or an existing task grant. An explicit continuation may select **Use current model settings** to freeze the current configuration for subsequent rounds, retaining earlier Runs and the existing cumulative turn/request ceilings. Its durable request identity includes that choice; an uncertain response retries the accepted authorization without adopting a later setting. A changed private model revision invalidates native session resume, including changes that keep the same model name.

| Setting                         | Default | Maximum |
| ------------------------------- | ------- | ------- |
| Output tokens per model request | 8192    | 8192    |
| Observed model steps per Run    | 32      | 32      |
| Execution timeout in seconds    | 600     | 900     |
| Concurrent Server Runs          | 2       | 64      |

`CAMP_MAX_CONCURRENT_RUNS` or `serve --max-concurrent-runs` sets Server concurrency. Runner `setup --slots` independently selects its capacity (default one). Each Agent executes serially. These controls bound execution, not exact monetary cost. Collaboration request/round allowances are specified once in the [task API](api.md#collaborations); each upstream request is reserved before sending, including unknown outcomes.

The defaults allow a complete coding round without the previous short output and eight-step ceilings. Explicitly managed values and environment overrides retain their values; frozen model revisions and existing task grants are never rewritten. Work proposes up to twelve rounds and 96 model requests inside its own cumulative allowance, or the selected policy's smaller finite execution limit. A final completed, cancelled or interrupted task releases only its unused reservation for later, separately authorized work. Charged and unknown requests remain spent.

The Runner receives an expiring, revocable **Attempt-scoped** capability for the Server's HTTPS Messages proxy. It cannot choose an upstream URL. Server resolves the frozen model revision, validates authority/budget and never transparently retries a transmitted request or follows provider redirects. Real keys never reach the Runner. DSH receives only that capability; tools receive neither. A custom Server CA is mounted privately and passed via `NODE_EXTRA_CA_CERTS`; TLS verification stays enabled.

A complete SSE `message_stop` durably ends one request before forwarding its final frame, allowing the next step even if the provider keeps the connection open. Incomplete EOF interrupts the Attempt. WSS control loss and model HTTPS have separate lifetimes within the authorization lease. Server restart interrupts in-flight model streams; daemon restart can upload only fully retained results. Safe diagnostic classifications exclude raw credential-bearing provider errors.

## Event assessment

The [event worker](../apps/server/internal/eventflow/assessment.go) makes bounded, tool-free Server model calls for enabled Room/source policies and delegated matter follow-ups. This assessment is separate from the DSH execution loop: it has no Runner, workspace, shell, file tools or model-selectable URL. Its frozen candidate contains the policy, immutable event batch, related tasks and Work Items, selected memory revisions and model revision. Source text, memory and actor identities are untrusted quoted evidence; the response is advisory and cannot grant execution.

The decision instructions distinguish a starting condition from completion evidence. When an authorized timer fires, the scheduled time is satisfied. The assessor can propose execution to produce a missing deliverable. Waiting requires a concrete prerequisite that a later event or time can satisfy.

An assessment uses the frozen private model configuration through the Messages API, at most 1024 output tokens and a 30-second timeout, further bounded by that configuration. One deadline covers the connection, response headers and response body; non-streaming generation has no shorter header timeout. Frozen candidates are limited to 128 KiB; an oversized history becomes unavailable without a provider call and remains available for explicit human admission. Responses are limited to 256 KiB and require a completed turn with one strict JSON decision to execute, wait, request judgment, complete or ignore. A new matter needs a faithful goal; waiting needs a condition, and judgment needs a question. The reason is bounded at 1024 bytes. Storage independently checks referenced matters, state, authority, deadlines and cumulative limits. Incomplete, invalid, failed or unknown requests become unavailable and are never transparently retried. Storage reserves the daily assessment slot and targeted matter allowance before transmission; it can retry only persistence of an already received result. Restart retains charged allowances and closes an interrupted assessment without replaying its provider request.

The assessor explicitly sends `thinking: {type: "disabled"}` so provider-default reasoning cannot consume its short response allowance. Its configured Messages provider must support this non-thinking request; rejection remains unavailable without a fallback or a larger budget. DeepSeek documents both its enabled default and this explicit toggle in its [thinking guide](https://api-docs.deepseek.com/guides/thinking_mode/) and [Anthropic compatibility contract](https://api-docs.deepseek.com/guides/anthropic_api/). DSH execution keeps its existing independent model behavior.

The [automation API](api.md#event-automation) owns daily limits and finite task allowances. Observation can spend assessment requests while starting no task. Auto acceptance delegates a normal CollaborationTask through the existing frozen Agent/Runner and publication checks. Reading/configuring policies and the event history make no model calls. Routine source/browser tests use keyless or local deterministic providers; a real assessment test still requires an explicit real-provider allowance.

## Source Runner setup

This is a development workflow; members use the [packaged installer](install.md). Run from the Camp repository root on a host meeting its native prerequisites:

```sh
make install-dsh install-project-runtime
# Linux LayerFS backend only:
make install-layerfs
make build-sandbox
make build
./dist/camp runner setup --development-runtime \
  --server http://127.0.0.1:3001 --name dev-runner \
  --data-dir "$PWD/.data/runner-dev" --code-file /private/connect-code
./dist/camp runner run --data-dir "$PWD/.data/runner-dev"
```

Create the code in Runners and keep its file private. `--development-runtime` is required for an unbundled source binary. On macOS 15+ ARM64, skip `make install-layerfs`, use the original unprivileged account, and optionally provide explicit `--tool-root` directories as described in the [native operator contract](native-runner.md#operator-setup-and-lifecycle). Linux uses the privileged account required by LayerFS. Runner runtime paths come from process variables (`CAMP_DSH_RUNTIME`, `CAMP_LAYERFS_RUNTIME`, `CAMP_SANDBOX_HELPER`) or source-relative defaults. Keep the working directory or provide absolute paths. DSH runs on its private installed interpreter. The legacy `CAMP_DSH_NODE` variable selects the repository Node for workspace and project operations. `CAMP_DOCKER_SOCKET` chooses the Linux local socket. Keep the model key in Server's private `.env`.

`CAMP_DAEMON_DATA_DIR` optionally lets `make dev` start an already registered local Runner with the same development Server origin. It does not enroll or install a service. [Installation](install.md) owns packaged cache repair and explicit service lifecycle.

## Deterministic native checks

After installing the fixed runtimes and building the helper:

```sh
make test-layerfs test-dsh test-project-env
make test-remote-native
```

`test-dsh` exercises the production remote Runner, including pinned references, prepared dependencies, rollback and recovery. These checks use real native processes with deterministic local providers, not a paid model key. Missing prerequisites can skip gated Go tests; inspect skips rather than treating a zero exit as native acceptance. See [contribution checks](../CONTRIBUTING.md#checks) for source/browser checks and [remote validation](../tools/remote-dev/README.md) for Compose Fixture scope.

## Collaboration decisions

Only task rounds install `camp_handoff`, `camp_ask_person` and `camp_finish` using the public DSH tool registration and `concludeTurn()` API. The separate private coordinator validates approved participants and relative artifact paths, seals and drains workspace tools, and journals one call-ID/body decision before acknowledging it. Identical replays return that acknowledgement; another decision conflicts. The pre-step guard consumes queued context after conclusion without another model request. Ordinary `@` output cannot dispatch work.

Protocol-1 task rounds also register `camp_read_task_inputs(after, limit)`. The full goal, current handoff and bounded next batch are always supplied. The tool retrieves whole originals only through the Attempt's frozen input frontier, with 20-entry/64 KiB page limits; reading does not acknowledge inputs or grant work. DSH uses the existing private coordinator port/token, while the distinct Server read credential stays in the daemon's Go closure. The model cannot select a Task, origin or URL. The coordinator disables reads before sealing a decision, even when its outcome is uncertain. Server also denies reads after cancellation, permission revocation, expiry, upload or completion. Legacy task and ordinary profiles do not install this tool. This adds no shell network access or sandbox port.

For an explicitly automatic parent Work, `camp_finish` also supplies `workItemCompletion:{criteriaMet,reason}` against its frozen criteria. The native coordinator rejects this field without that scope, on another intent, or without bounded evidence; an authorized finish requires it. The Runner advertises `workItemCompletionVersion:1`. This judgment grants no extra execution and cannot bypass checks, cleanup, publication or confirmed external effects. Legacy and human-confirmed work keep their prior finish contract.

Handoff/question rounds retain an unpublished checkpoint and defer final checks. A writer finish runs configured checks before export/cleanup. Server validates the complete result before committing a checkpoint and any successor. Intent alone cannot restart execution after a crash. Adapter modules participate in the runtime fingerprint, so changes invalidate incompatible native sessions. Final shared publication and human review follow [architecture](architecture.md#collaboration-tasks).

## Real-provider verification

These are separately authorized acceptance tools, never routine tests. With Server, model configuration and ready native Runner(s) already running, choose the intended budgeted scenario:

```sh
node scripts/verify-remote-real.mjs --allow-two-real-runs \
  https://camp.example.com /private/access.json RUNNER_ID /private/new-remote-report
node scripts/verify-collaboration-real.mjs --allow-one-real-task \
  https://camp.example.com /private/access.json RUNNER_A RUNNER_B /private/new-task-report
```

The first submits two Runs (create/revise), checks native resume and human review/resubmission/delivery through HTTP. The second submits the current bounded input protocol with summary responses, checks that every admitted Run retains protocol 1, and authorizes one bounded Writer → read-only Reviewer → Writer collaboration across distinct native Runners, then verifies exact publication and human delivery. Neither is browser acceptance.

### GitHub CI repair

Install [the fixture workflow](../scripts/fixtures/camp-ci-repair.yml) as `.github/workflows/camp-ci-repair.yml` on `main` in a dedicated private repository. Enable issues, Actions and squash merging. In Camp's GitHub Settings, connect the fixture repository and select `camp-ci-repair.yml` for required CI. Use a repository-restricted credential. The `gh` account owns the fixture and can administer its hooks and Actions variables. Start an HTTPS ingress for [the exact webhook route](#real-provider-verification) and select an enabled writing Agent routed to the ready native Runner.

```sh
node scripts/verify-github-repair-real.mjs --allow-real-ci-repair \
  http://127.0.0.1:3001 /private/access.json RUNNER_ID AGENT_ID \
  owner/private-ci-fixture https://temporary-callback.example.com /private/new-repair-report
```

Each run authorizes one issue, one assessment, two collaborations with at most three turns and twelve model requests each, and four external effects through one squash merge. The test uses the existing Server model settings within ceilings of 8192 tokens, 32 steps and 600 seconds per Run. It sets a synthetic deployment marker in the fixture repository's Actions variable. The required workflow supplies that marker in a failed **Camp source check** step with an explicit source repair diagnostic. The exact-workflow check verifies a later head passes on the same PR and the merged note preserves the original summary and adds the marker.

The private report records real callback receipts, the failed and successful workflow runs, the final merge commit, actual request usage and sampled Needs me outcomes. One redelivery checks the original event receipt after completion. The temporary rule and hook are disabled and read back. Each new run claims a fresh report directory and creates a fresh note path in the same fixture. Investigate a stopped run from its ledger and retained identities before granting another. The fixture repository retains the issue, PR and workflow history.

Event orchestration has a separate explicit allowance. With `gh` authenticated to an account that can read and comment in a fresh private example repository, run:

```sh
node scripts/verify-automation-real.mjs --allow-two-real-tasks \
  https://camp.example.com /private/access.json NATIVE_RUNNER_ID \
  owner/fresh-example-repository /private/new-automation-report
```

This permits at most four assessments and two tasks, each limited to three rounds and twelve model requests, with at most eight actual GitHub comments. It creates a real issue and comments, reads those objects back through GitHub's API, and forwards locally signed payloads into Camp. It checks Observe without execution, the Auto intake frontier, a native question and external answer, configured checks and exact file publication, actual comment receipts, duplicate ingress, own-output suppression and a separate task after completion. It does not establish externally delivered webhooks, DNS or public TLS reachability. The private permanent ledger is fsynced before each setup/work mutation and policy revocation; an existing report directory is refused. Before reporting success, the verifier disables the temporary policy and confirms it by reading back the saved state. Failure shares that one disable attempt and requests cancellation of active test tasks while retaining all evidence and identities. A lost disable response permits only readback; an unconfirmed disable leaves verification stopped without another mutation. The verifier never changes model settings or grants another continuation allowance.

To qualify GitHub-initiated public delivery instead, supply an already running HTTPS ingress and a fresh report:

```sh
node scripts/verify-automation-real.mjs --allow-two-real-tasks \
  http://127.0.0.1:3001 /private/access.json NATIVE_RUNNER_ID \
  owner/fresh-example-repository /private/new-public-report \
  --public-webhook https://temporary-callback.example.com
```

This mode requires repository webhook administration in addition to the comment credential. The operator owns the ingress and its lifetime; the verifier does not install a tunnel or expose the team API. A temporary relay should forward only the test source's exact `POST /api/hooks/github/{sourceId}` path, preserve raw bytes and GitHub signature headers, enforce the webhook body limit and avoid automatic request retries. A loopback Server still requires a loopback upstream Host. Keep TLS verification enabled and credentials, payloads and signatures out of relay logs. The private report publishes the source ID before hook creation so a relay can restrict its route to that source.

Public mode creates one signed repository hook for Issues and Issue comments, confirms GitHub's automatic ping before paid work, and reserves task/assessment allowances before the GitHub write that can trigger them. It waits for GitHub's actual callbacks without a locally signed fallback. Delivery IDs, GUIDs, HTTP acknowledgements and the retained original's hash bind each real object to its Camp event; the verifier also checks the original signature against those exact bytes. Delivery attempt IDs remain exact decimal strings, including values beyond JavaScript's safe integer range. One explicitly journaled GitHub redelivery confirms the original receipt without new work. All three Camp output comments must arrive back as ignored own output without assessment. Success requires both the temporary policy and the GitHub hook to be disabled and read back; failure attempts those independent authority removals once while retaining uncertain outcomes. Hook creation, that one redelivery and hook deactivation do not increase the fixed task/model allowance. Public callback qualification does not establish production availability or a public deployment of the whole application.

Append `--github-observation` to the collaboration command to first create a private test source and send a locally signed synthetic GitHub delivery. The same one-task allowance then confirms that event, freezes its source context and checks original-payload retention and one source-linked admission. It verifies the ingress protocol against the real Server, not GitHub's external delivery configuration, and does not increase the authorized task or model-request ceiling.

The access format is `{"origin":"https://camp.example.com","admin":{"username":"...","password":"..."}}`. Use an enabled administrator and a small owner-only file (mode 600 on Unix). The [shared paid acceptance preflight](../scripts/verification-client.mjs) caps the remote Run, collaboration, automation and browser demo scenarios at 4096 output tokens per request, 8 observed steps and 180 seconds per Run. Apply these limits to an isolated Server with `CAMP_DSH_MAX_TOKENS`, `CAMP_DSH_MAX_STEPS` and `CAMP_DSH_TIMEOUT_SECONDS` before starting it. The CI repair verifier has the separate ceiling documented above. The tools leave model settings in place. Keep configuration stable during a run. Use `NODE_EXTRA_CA_CERTS` for a private CA rather than disabling verification.

Report/ledger identities are reserved durably before work submission. Unknown outcomes consume the authorization; commands refuse reused reports and never retry work automatically. Inspect saved request/Room/Run/Task IDs after failure and use explicit cancellation if needed. A new report path grants new work; it is not a recovery instruction. Keep reports private.

[The browser demonstration](../scripts/demo-remote-ui.mjs) has a separate two-Run allowance:

```sh
node scripts/demo-remote-ui.mjs --allow-two-real-runs \
  https://camp.example.com /private/access.json RUNNER_ID SOURCE_ALIAS /private/new-ui-report
```

The registered source must contain a nonempty `brief.md` and no `onboarding.md`. Through the current UI, the demo imports a new Room, creates and joins its own writing Agent, explicitly selects the source Runner, and selects that Agent in the composer. The Runner must permit the new owned Agent. A legacy team Assistant may be present; neither Room defaults nor personal execution defaults choose the demo recipient or machine. These setup operations start no Agent work.

Two subsequent UI sends create and revise the document around human review. Before each send, the demo rechecks model limits/revision, current membership, Agent revision and explicit route. The dispatch guard journals the exact message before forwarding it, rejects unexpected recipients/references and other work admission, and never re-arms an uncertain or unsuccessful request. The existing exclusive private report claim, screenshots/video, original-source checks, native session resume and immutable human delivery remain required.

[Model-free browser qualification](../tests/paid-ui-demo.spec.ts) uses the same setup/composer/dispatch driver with a real Server and Fixture Runners. It covers imports with and without a legacy default Agent, a different personal Runner default, no work during setup, and an uncertain response without resubmission. This establishes UI setup and dispatch behavior. Native execution and real-provider acceptance require their own explicitly authorized checks.

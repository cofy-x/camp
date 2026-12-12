# Contributing to Camp

Follow the [cofy-x contribution guidelines](https://github.com/cofy-x/.github/blob/main/CONTRIBUTING.md). Use [Issues](https://github.com/cofy-x/camp/issues) for reproducible bugs and focused proposals, and [SECURITY.md](SECURITY.md) for possible vulnerabilities. Discuss changes to execution authorization, persistence, public APIs or deployment boundaries before building a large change.

## Development

Create a branch for the change and follow any enclosing workspace rules. Read [AGENTS.md](AGENTS.md) and the task's owning contract from the [documentation map](docs/README.md). A source Server needs no native Runner runtime or model credentials.

Use Go **1.27.3**, Node **24.16.0** and pnpm **12.11.2**, as pinned in [go.mod](go.mod), [.node-version](.node-version) and [package.json](package.json). Run commands from the Camp repository root. The Makefile invokes fixed pnpm via `npx`. The pin check compares tool-manager files, direct build image tags and pnpm bootstrap commands with those three sources.

```sh
git clone https://github.com/cofy-x/camp.git
cd camp
make install
DATA_DIR="$PWD/.data/dev" make dev
```

Open `http://127.0.0.1:5173`. Vite proxies `/api` to Go on `127.0.0.1:3001`; restart development after Go changes. `PORT`, `WEB_PORT` and `DATA_DIR` select independent listeners and storage. Always set a project-owned development data directory; the bare CLI otherwise defaults to the OS user configuration directory. Keep development worktrees outside runtime `.data/` directories.

First startup writes `team-setup.token` inside that data directory. Enter it privately in the setup screen, create the administrator and configure Settings. Keep private model values in the ignored root `.env` with mode 600, using [.env.example](.env.example) as the key reference. See [configuration and budgets](docs/dsh.md#configuration-and-budgets).

The Server requires Git for file storage. Discussion, Markdown and plain-text file work need no model or native execution runtime. Markdown is rendered directly; other attachments retain their original bytes and readable UTF-8 files can be viewed as source. Agent execution requires a registered Runner; follow [source Runner setup](docs/dsh.md#source-runner-setup) or the [packaged installer](docs/install.md). [Installation](docs/install.md#supported-deployment) owns platform support and host prerequisites. No service starts automatically.

## Build

```sh
make build
./dist/camp serve --addr 127.0.0.1:3001 --data-dir "$PWD/.data/dev"
```

The executable embeds Web/API; development and ordinary Go tests do not need generated frontend assets. Server/Runner packages and the Server image have a separate [release build and publication guide](docs/releasing.md).

## Checks

[The change policy](scripts/change-policy.mjs) classifies actual Git base/head changes, including deletions and both rename paths. CI loads the policy from the trusted base. Missing policy, unknown paths, workflow or policy changes and shared build inputs select complete validation. Recognized code and browser test paths select their applicable checks even when the change also updates documentation. README changes inside runtime directories remain documentation. `AGENTS.md` and process-rule edits require review of behavioral effects in addition to automated checks.

Locally, run affected checks first. For Markdown changes, use the [documentation checks](#documentation). For workflow-policy changes, run the classifier and gate tests and the pinned actionlint. For permission-sensitive fixtures, establish the intended source mode explicitly when checking exact restoration. Runtime installation checks account for the invoking account's umask. Test workspace orchestration on affected hosts. Use the enclosing workspace's automatic planning or check command when available. Record which checks ran and their results.

For UI changes, use the affected section of the [design contract](docs/design.md) and its [review checklist](docs/design.md#review-checklist). Follow the [performance contract](docs/performance.md) for reads, live events, histories and streamed writes. Update the owning contract and focused checks with intentional behavior changes.

Branch pushes preserve identity, cleanliness, fixed target/branch and fast-forward history; full dual-host regression is not a push gate. Merge CI always resolves protected **Source**, **Browser** and **Fixture** checks, with explicit scope-based skips inside the graph. Uncertain classification fails closed or selects complete checks; cancelled/skipped required work never counts as successful validation. Main protection remains enabled. Formal releases run complete Linux and portable Mac source regression, browser/fixture checks and [native/package/public acceptance](docs/releasing.md), even after documentation-only main CI.

A `main` push produces its own Source, Browser and Fixture results. It can reuse Mac Server, native Mac or Linux checkpoint qualification when the associated same-repository merged PR's latest CI succeeded. Each group requires all of its named jobs to have succeeded and the PR's validation plan to match the actual merged checkout tree, base and policy identity. The main validation plan records the earlier run and the groups reused. Direct pushes, full validation scope and unavailable or mismatched evidence execute applicable checks on the new commit.

Source CI runs static checks, SQL generation consistency, script/frontend tests, production verification and three Linux Go race-test shards independently. The Go shards discover all test, example and fuzz names from the actual race-enabled package build and keep nested cases with their top-level names. All three shards are required. Run `make test-go-race` for the full local suite or `make test-go-shard GO_TEST_SHARD=1/3` with the desired shard index. SQL consistency has its own required CI check.

Storage business tests copy an empty database built by the production migrations once per test process. Each test opens its own file through the normal Store constructor. Initialization and migration regressions exercise their own fresh or historical databases.

Release-only portable Mac source qualification uses the same name partitioner over its exact portable package set, retaining the single documented Linux-only exclusion and package parallelism of two. It discovers names with race detection enabled, then executes both complementary shards sequentially with `-count=1`; every nested test, example and fuzz seed stays with its top-level name. Both shards must pass, with Go's default per-package timeout and the existing job deadline unchanged. Run `node scripts/check-portable-go.mjs` on Mac to reproduce the complete qualification.

Every browser project runs both file shards with one worker and an isolated temporary Server/database per job. Add `--shard=1/2` or `--shard=2/2` to `E2E_ARGS` to reproduce one. Evidence uploads remain strict; a separate cancelable job verifies all eight successful shards and exactly one successful upload of each project's keyboard, preview and review evidence, including reused successful jobs after a failed-job re-run. The protected Browser gate requires this evidence check as well as the test matrix. Fixture and checkpoint caches store build inputs and artifacts. Qualification jobs execute their checks on cache hits and misses. When a main push executes these jobs, it can populate caches within the existing quota. PRs only read them.

Linux browser CI uses the official Playwright Noble image pinned by version and registry digest. Its version must match the exact `@playwright/test` dependency; update both together and qualify all projects. Container preparation gives the existing job home directory to the executing user (required by Firefox) and trusts only the current checkout for Git's ownership check. The image supplies browsers and their system libraries, while frozen project installation, the production Server build, every test shard and evidence collection still run. Playwright has a 35-minute deadline inside the 45-minute job so shutdown and failure-evidence uploads can finish. CI invokes `test:e2e` directly; local `make test-e2e` continues to install requested browsers. Browser containers do not establish host-native Runner or FUSE acceptance.

Linux host jobs in source, checkpoint and release workflows use [one dependency installer](scripts/install-linux-deps.mjs). A temporary source file selects Canonical's archives for the actual amd64/arm64 architecture, retaining release, updates, backports and security pockets without modifying hosted source files or contacting unrelated package repositories. It only downloads `main`/`universe` package indices needed by CI, omitting translations and command-not-found catalogs. If a source fails its five-second DNS check or strict index refresh, it makes one bounded attempt through the independent [MIT Ubuntu mirror](https://mirrors.mit.edu/), using the same Ubuntu signing key and pockets. Installation starts only after a complete successful refresh; failures never permit stale metadata or disable signature verification. Acquisition has two retries and 15-second transfer timeouts; each of the two possible refreshes has a 120-second deadline and installation has a 180-second deadline inside an eight-minute workflow step. On final failure, source/image details, resolver configuration and bounded DNS lookups (including a GitHub control lookup) accompany the original failure status. Tests and native checks are never retried or skipped by this installer. Hosted network/DNS failure can still fail a job; source selection and bounded retries do not guarantee network availability.

Before merging cache changes, maintainers can manually qualify a branch with `gh workflow run ci.yml --ref BRANCH -f populate_build_cache=true`, then repeat with `populate_build_cache=false` to verify restoration. Both runs execute complete validation. Manual runs have a separate concurrency group from push CI. The option enables writes within GitHub's branch-scoped cache permissions for manual dispatches. Checkpoint qualification also exposes this option when dispatched directly.

Native Mac qualification covers the shared Server and Runner command entry point, the Darwin Runner and sandbox helper dependencies, the production build, the package builder and the online/offline installation harness. The [platform scope test](scripts/platform-scope.test.mjs) compares the change policy with their Go imports and the qualification scripts’ local module imports.

Native Mac CI measures dependency installation, embedded builds, Runner packaging and online/offline acceptance separately on both existing macOS versions. Compiler outputs and pinned dependency directories share a build cache keyed by the actual sandbox helper dependencies, runtime sources, toolchains and hosted image. Frozen installs, every native test and the retained operator qualification still execute on a hit. Successful main or explicit manual qualification can populate this cache; native qualification exposes the same manual option as checkpoint qualification.

Runtime packaging can reuse compression with `CAMP_RUNTIME_ARCHIVE_CACHE=/owned/cache/path`. The packager still assembles and inventories the current runtime. Before reuse, the archive tool hashes its complete normalized tar stream and compares the decompressed cached stream, including bytes, executable modes, directories and symlinks; changed or corrupt inputs regenerate the archive. Installer compilation, catalogs and checksums remain current. Online and offline acceptance run sequentially on each host, avoiding contention during complete native installation checks. Each scenario has fresh independent installations, databases, ports and launchd identities. Both complete scenarios, their archive/source-bound reports, all native checks and cleanup must pass. Timing and installation evidence remain in the existing native artifacts; runtime homes, journals and test results are not restored as validation.

Reuse local results only for identical actual inputs, tool versions and validation scope; record base, commit/tree, executed/skipped checks and any original reused receipt. Relevant validator/tool changes invalidate affected results. CI owns PR/main integration, and release owns complete distribution acceptance.

On Linux, ordinary Go tests require Bubblewrap (`bwrap`) on PATH to validate execution command construction. Install it through the host package manager before running those tests. Native integration cases have additional prerequisites and remain opt-in.

| Command | Scope and prerequisites |
| --- | --- |
| `node --test scripts/change-policy.test.mjs scripts/ci-policy.test.mjs scripts/ci-evidence.test.mjs` | Change classification, protected checks, platform evidence and release preflight |
| `go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12` | Workflow syntax and reusable-job contracts; fixed tool version |
| `make test-go-race` | SQL generation consistency and Go tests with race detection; opt-in native cases can skip |
| `make typecheck lint format-check` | TypeScript, ESLint, Go vet/gofmt and Prettier |
| `make check-docs` | Local Markdown links/heading anchors and documented toolchain/runtime versions against their pins; no network requests |
| `make test` | Documentation consistency, SQL generation, ordinary Go tests, script and frontend unit tests |
| `make test-e2e` | Production-built UI with temporary keyless data; Chromium by default |
| `make build smoke-production` | Embedded production binary, API/authentication and restart smoke |
| `node scripts/smoke-upgrade.mjs` | Linux public-baseline Server data upgrade; Go/Git and GitHub access, no model call |
| `make test-layerfs test-dsh test-project-env` | Opt-in native checks; install fixed runtimes and Linux host prerequisites first |
| `make test-remote` | Two fixture Runners over TLS/Compose; Docker required |
| `make test-remote-native` | Actual remote DSH/LayerFS path; Linux native prerequisites |
| `make build package-runner smoke-bundle` | Host-native Runner packages and relocated online/offline acceptance on Linux amd64 or ARM64 Mac; installed native runtimes required |
| `make package-daemon` | Complete Linux Runner and Server development packages; Linux amd64 native host required |

For the four-project browser matrix:

```sh
npx --yes pnpm@12.11.2 exec playwright install chromium firefox webkit
make test-e2e E2E_ARGS="--project=chromium --project=firefox --project=webkit --project=touch"
```

`E2E_PORT` overrides the test listener (default 13009); the runner refuses an occupied port. Decimal values with leading zeros select the same listener as their canonical port number. Each browser run builds the current working source in a private directory with its own frontend assets and binaries. After the listener is healthy, the test launcher publishes the private binary path and data directory in the session manifest. Tests use that binary for nested Servers and Runners. Reports and screenshots remain ignored. Failed CI browser jobs retain reports, screenshots and traces as workflow artifacts. See [remote validation](tools/remote-dev/README.md) and the [UI review checklist](docs/design.md#review-checklist) for their distinct scopes. A native skip is not a pass. Real-provider checks require an explicit allowance under [execution](docs/dsh.md#real-provider-verification).

For concurrent local suites in one checkout, run these commands in separate terminals. Each suite uses its own port and results directory and writes the line report to its terminal.

```sh
E2E_PORT=13010 pnpm run test:e2e --project=chromium --output=test-results/chromium-local --reporter=line
E2E_PORT=13011 pnpm run test:e2e --project=firefox --output=test-results/firefox-local --reporter=line
```

SQL migrations and named queries live in `apps/server/internal/storage`. After changing them, run `make generate` and `make generate-check`; maintain generated sqlc output with its inputs. Use `make format` or `make lint-fix-format` for formatting and safe lint fixes. Preserve existing data through append-only migrations; never reset a database to repair an upgrade.

### Work follow-through

Run `make test-work-loop` for a focused GitHub intake, Activity and allowance recovery check. It reuses the storage and read-store regressions and a tagged browser suite with fresh keyless data. Install the selected Playwright browsers first. Use `E2E_ARGS` and `E2E_PORT` from the browser checks above when needed.

Use a signed fixture to check intake, deduplication and setup recovery before spending a real request. Verify that Activity opens the recorded Work directly. Leave Work open while its collaboration pauses and check that its recovery action appears in place. Save a higher Work cap, confirm that execution remains paused, then explicitly continue the same collaboration from its saved files.

For explicitly authorized live acceptance, use a separate test Room or repository and the [real-provider tools](docs/dsh.md#real-provider-verification) for the relevant boundary. Record the revision, scenario, Work and collaboration identities, consumed requests and verified result. A real GitHub callback requires a GitHub delivery receipt and Camp's recorded event. A real recovery requires an observed pause, authorization and continuation from the same checkpoint, followed by reading the exact saved version. Keep credentials and real-data evidence private. Use synthetic data for comparisons that will be shared.

Use the [GitHub CI repair verifier](docs/dsh.md#github-ci-repair) to exercise one real issue through a failed check, one bounded repair on the same PR and the exact-head merge. Its private ledger retains the GitHub and Camp identities for readback.

### Scheduled Work verification

Use the local [weekly feedback fixture](apps/server/internal/remoteruns/scheduled_digest_test.go) to check two authorized periods in one Room through a deterministic provider and fixture Runner. The test stops the event worker across each due time. It exercises restart, duplicate scans, Work request replay, exact feedback evidence and distinct Library versions.

```sh
go test ./apps/server/internal/remoteruns -run '^TestScheduledRoomFeedbackDigestPublishesOncePerPeriod$' -count=1
go test ./apps/server/internal/eventflow -run '^TestTimersAndDeliveryContinueWhileAssessmentWaitsForProvider$' -count=1
```

Each period is a separate Work item with a scheduled one-shot follow-up. An overdue stored timer proceeds under its current authorization. Expired authority routes to the existing judgment path.

## Documentation

Keep each rule or procedure in its owning contract/tool README and link to it elsewhere. README owns quick start; the [documentation map](docs/README.md) routes readers by task. Update incoming links when moving a section. Prefer links to authoritative manifests and code over copying constants or job matrices.

Current guides describe implemented behavior and repeatable procedures. Record unresolved mismatches with an owner and completion condition in [implementation limits](docs/architecture.md#current-implementation-limits). Remove completed plans and superseded instructions; retain dated outcomes through [release evidence](docs/releasing.md#release-evidence).

`make check-docs` checks new and unignored Markdown, local links and anchors, and documented Go, Node, pnpm and DSH pins. Historical `docs/decisions/` receive link checks only. Verify described behavior against its implementation and check external URLs and unlabelled versions against their sources. Run the pinned formatter on changed Markdown. Documentation-only changes use these checks and source review.

## Pull requests

Keep changes focused and update the owning documentation when behavior changes. Add tests for meaningful behavior and failure cases. Explain the problem, resulting behavior and relevant tradeoffs. Include the commands you actually ran and their results, including skipped cases.

Use Conventional Commits for PR titles and new commit messages: `type(scope): summary`, with an optional scope. Choose `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci`, `chore` or `revert` according to the primary change. For example, `feat(runner): add task input history reads` or `fix: preserve unsaved Library edits`. Keep the summary concise and describe the final change. Mark breaking changes with `!` before the colon and explain their impact in the PR description.

Camp uses squash merges with the PR title as the commit subject. Verify the PR title and final squash subject before merging. Correct merged PR titles through GitHub metadata; do not rewrite published main history just to normalize old messages. Preserve release tags and their recorded commit identities.

For visible UI changes, follow the [design review checklist](docs/design.md#review-checklist) for before/after evidence. Keep secrets, personal team data and generated runtime files out of patches and public attachments. Retain formal acceptance under the [release evidence policy](docs/releasing.md#release-evidence).

The [CI workflow](.github/workflows/ci.yml) owns the current source/browser/fixture and Mac Server job matrix. [Native Mac qualification](.github/workflows/native-mac.yml), [Linux checkpoint qualification](.github/workflows/checkpoint-proof.yml) and [release verification](docs/releasing.md) establish separate guarantees. CI uses fresh test data without model credentials; source or fixture success does not establish native isolation, public installation or real-provider success.

Third-party code and assets retain their own licenses and notices. Preserve those notices when changing dependencies or distribution contents; see [license information](README.md#license).

## Mac checkpoint worker

The optional [Mac checkpoint tooling](tools/layerfs-worker/README.md#source-builds-and-qualification) owns source installation, actual-host qualification, comparison campaigns and package-restart checks. Read the [worker contract](docs/layerfs-worker.md) before changing capture, transport or recovery. Standalone probes, packaged Runner acceptance and public release verification establish separate guarantees.

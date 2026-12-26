# Test Camp locally

Run `make install` once with the [source toolchain](../CONTRIBUTING.md). Pick the scenario that matches the change. Development, builds and commits run independently of these commands. The [GitHub workflow](../.github/workflows/ci.yml) runs only when started manually. It offers the local test, browser and Compose targets. Live model tests run separately on your machine.

## Choose a scenario

| Command | What it exercises | Requirements |
| --- | --- | --- |
| `make test` | Go packages, frontend state and controls, offline tests for the live scenario clients | Go, Git, Node and pnpm |
| `make test-smoke` | Build, CLI, embedded Dashboard, setup, authentication, versioned files, restart and recovery | Source toolchain |
| `make test-ui` | [Playwright scenarios](../tests/browser) against a private loopback instance, including drafts, Runner pairing, Tasks, Work, automation, review and delivery | Run `pnpm exec playwright install chromium` once |
| `make test-integration` | [Two fixture Runners](../tests/integration/harness.mjs) with TLS, routing, cross-Runner handoff, question and answer replay, immutable delivery, cancellation, disconnect and crash recovery | Docker Engine and Compose |
| `make test-native` | Typed DSH tools, workspace isolation, command cleanup, cache, checkpoints, recovery and native Agent sessions against a local provider fixture | Run `make runtime` first on the [execution host](native-runner.md) |
| `make verify` | All five local targets and Dashboard type checking | All the above, no provider key |
| `make test-real-work` | Two paid assessments and one native Task, from Room discussion through human confirmation | Local build, native runtime and private Server `.env` |
| `make test-real` | Two paid native Runs with a human review and delivery sequence | Local build, native runtime and private Server `.env` |

## Focus on one change

`go test` accepts ordinary Go package and case filters. Vitest and Playwright accept a file or a test name. The helper targets also accept overrides.

```sh
go test ./apps/server/internal/orchestration
go test ./apps/server/internal/{storage,httpapi,remoteruns} -run 'Work|Task|Automation' -count=1
pnpm exec vitest run apps/dashboard/src/features/workitems
make test-ui UI_ARGS='--project=chromium tests/browser/discussion-agent.spec.ts tests/browser/work-progress.spec.ts'
make test-ui UI_ARGS='--project=chromium --project=touch tests/browser/remote-runners.spec.ts'
make test-native GO_ARGS='-run TestRuntimeNativeLifecycle'
```

The [orchestration tests](../apps/server/internal/orchestration) exercise Work grants, Task transitions and Automation plans directly with fixed clocks and explicit facts. The [storage tests](../apps/server/internal/storage) cover frozen inputs, authority changes, replay, publication conflicts and schema migrations. [Remote execution tests](../apps/server/internal/remoteruns) exercise the same admission, model proxy, cancellation and delivery paths over the machine protocol. [Linux lifecycle tests](../apps/server/internal/layerfs/runtime_native_test.go) exercise real Docker and FUSE with isolated Runner homes. Mac-specific tests need Apple Silicon and the local login session.

For the [Work and Run decision](decisions/work-and-run.md), [Discussion](../tests/browser/discussion-agent.spec.ts) exercises a direct conversation, an explicit delegation, an Agent handoff and an Inbox answer through to saved files. [Progress](../tests/browser/work-progress.spec.ts) covers navigation, wrong owners and private drafts. [Work lists](../apps/server/internal/storage/work_list_test.go) exercise scope and filtering before pagination.

Browser failure screenshots and traces go to `test-results/`. Open `pnpm exec playwright show-report` for the HTML report. The default project is Chromium. Add `--project=touch` for the 390 × 844 viewport. Individual tests also resize the browser to cover short windows.

To inspect the Camp window and try a Room conversation with an Agent, run

```sh
make test-ui UI_ARGS='--project=chromium --project=touch tests/browser/desktop-runtime.spec.ts tests/browser/discussion-agent.spec.ts'
```

The [desktop scenario](../tests/browser/desktop-runtime.spec.ts) uses a temporary Server and a local fixture Runner. It opens Work, Inbox, a question, a pinned file and the Runner, then stops the job and checks the desktop update. Compare the `desktop-*.png` screenshots in each project’s result directory. The [window scenarios](../tests/browser/desktop-chrome.spec.ts) cover moving, zooming, folding and returning to the same private goal before recording it.

The [Discussion scenario](../tests/browser/discussion-agent.spec.ts) checks that a mention in a **Post only** message starts no run, then sends a draft to a selected Agent and follows up in the same thread. The local Runner returns a fixed reply. Compare the `discussion-*.png` screenshots with the desktop views. These scenarios require no provider key.

Compose records the project and result under `.data/remote/` and removes its own volumes on success. If Docker has no free default subnet, set `CAMP_REMOTE_SUBNET` to a free private subnet, for example `10.217.249.0/28`. After a failed run, use its printed project name to inspect or remove that specific fixture.

```sh
node tests/integration/remote.mjs logs --project camp-remote-example
node tests/integration/remote.mjs down --project camp-remote-example
```

## Run a paid DeepSeek check

Use `make build runtime`, then set `DEEPSEEK_API_KEY` in the ignored mode-600 Server `.env`. Keep it out of shell exports, browser settings files and Runner configuration. Each local scenario creates a fresh team and enrolls its own native Runner. A Run has an eight-step limit, 4096 output tokens per request and a 180-second timeout. It can make multiple model requests.

`make test-real-work` sends a synthetic Room discussion to an Auto rule. The rule allows at most two assessments and one single-round Task with eight model requests. The scenario checks the published file bytes, release of unused reservations, the pending human decision and an exact replay of the confirmation receipt. It uses a local Room without contacting GitHub.

`make test-real` submits up to two Runs. It writes a three-line document, requests changes, verifies session resume, checks the new file, approves and delivers it, then reads back both immutable versions.

The [local client](../tests/live/verify-remote-real.mjs) stops both processes after each scenario. The private directory under `.data/verification/` holds the Server and Runner state, account, request ledger and `report.json`. A network failure can leave a paid request in an unknown state. Check the ledger before starting another run.

For an existing instance pass `ORIGIN`, `ACCESS_JSON` and `RUNNER_ID` together as described in the [DSH guide](dsh.md). The [additional live scenarios](../tests/live) cover collaboration, GitHub automation, repair and webhook reconciliation. Some write to external services. They require their own credentials and explicit command-line authorization. None runs as part of `make verify`.

# Camp DSH tools

Camp uses the published [DSH 0.3.0-rc.4 CLI](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4). This private pnpm workspace owns the CLI, TypeScript tool providers and their lockfile. The Runner uses the Node 24.22.3 executable selected during setup. Run `make runtime` in the checkout root to install and compile the tools.

## Wire lifecycle

The [Go adapter](../../apps/server/internal/dsh) launches `dsh --profile sdk-minimal --patch …` once per Run. Its [overlay](../../apps/server/internal/dsh/overlay.go) selects the compiled ESM providers from `dist`. The installed CLI manifest, Node version, lockfile and provider bytes participate in the Runner fingerprint.

1. The Runner initializes the JSON-RPC stdio connection with the workspace, provider, model, output limit and optional reasoning effort.
2. It resumes an eligible private session, sends the authorized prompt once and streams tool and assistant events.
3. It waits for the root turn to complete with `session/wait`. An admission receipt or idle event cannot establish success.
4. It requests shutdown and verifies process exit. On cancellation the platform process owner supervises termination. The [Runner](../../docs/native-runner.md) requires confirmed cleanup before publication.

Only the Server holds the provider key. DSH receives a restricted model proxy capability and separate authenticated loopback endpoints for the [tool protocol](src/README.md). The command environment contains none of those capabilities.

Run `pnpm --dir packages/dsh-tools test` after building to check adapter behavior. The [native integration test](../../apps/server/internal/layerfs/dsh_integration_test.go) exercises the same overlay, CLI, tool services and Linux workspace against a local deterministic provider.

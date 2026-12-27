# Native Runner

Camp runs from a local checkout. The [workspace interface](../apps/server/internal/workspace/workspace.go) separates the frozen project and its references from the tools allowed to use them. The [Runner](../apps/server/internal/nativeexecutor/executor.go) owns each attempt, command cancellation, cleanup and result capture. [DSH](dsh.md) manages the conversation and tool calls. Provider keys stay on Server.

## Operator setup and lifecycle

Use the [development toolchain](../CONTRIBUTING.md) and the same private data directory and account for setup, foreground use and service operation.

| Host | Execution account | Additional requirements |
| --- | --- | --- |
| Ubuntu 24.04 amd64 | Dedicated root account | Local Docker Engine with API 1.54, Docker CLI with BuildKit, Linux-local volumes, shared mount propagation at Runner storage, FUSE 3, Bubblewrap, Bash, rustup, a C build toolchain, pkg-config and OpenSSL development headers |
| macOS 15+ on Apple Silicon | Unprivileged user | Seatbelt, launchd and Bash |

Build the Server/Runner binary, local tools and platform runtime from the repository root. The Server alone only needs the first two build steps.

```sh
make install
make build
make runtime
./dist/camp runner setup --server http://127.0.0.1:3001 --name local --data-dir "$PWD/.data/runner"
make runner
```

Get the connection code from Runners in the Dashboard. Use HTTPS for a non-loopback Server. Interactive setup saves the checkout and Node paths, verifies the local runtime and exercises execution without a model request. Stop the Runner before changing its setup. Rerun setup after moving the checkout or Node binary. A changed runtime fingerprint may invalidate session resume. Keep the original Runner identity, journal and private data.

Once the Runner is online and the Server has a model, the pairing view lets you choose a Room and add your Assistant. New Agents start with read access unless you explicitly allow editing. After importing a snapshot from Files, choose an existing Agent in the import receipt and review its machine and access. **Use this Agent here** adds it to the Room. **New work…** opens the draft for review. Neither action starts execution or changes the registered source directories.

A new Runner has one execution slot by default. To change its capacity, stop it and repeat setup with the same directory, for example `./dist/camp runner setup --data-dir "$PWD/.data/runner" --slots 2`. Choose 1 to 16 slots. Omitting `--slots` retains the saved count. Check `runner status` locally and the Runner overview after reconnecting. Runs and source imports share those slots. The Server concurrency limit and each Agent's own queue still apply.

On Linux, `LAYERFS_SOURCE=/path/to/layerfs make runtime` uses a read-only Git archive of the [pinned revision](../runtime/layerfs/revision). Without a local checkout the [installer](../runtime/layerfs/install.sh) fetches the source into its private cache. The build produces two local images and records their immutable IDs in `runtime/layerfs/installed.json`. Use the same Docker engine during build and execution. Select a local Unix socket with `--docker-socket` during setup if necessary.

## Linux execution and checkpoints

The [Go runtime](../apps/server/internal/layerfs/runtime.go) takes an exclusive lock on the Runner's LayerFS home and checks both images against the source pin. It controls containers and volumes over the selected Docker socket. Only the trusted storage image contains the upstream Rust CLI and daemon.

1. For each frozen baseline and dependency environment, a short-lived initializer imports the read-only source into an owned, local SQLite volume. LayerFS 2 uses its normal Store profile.
2. A separate storage container runs the daemon as an unprivileged user. This container receives the FUSE device and mount privileges. Each attempt forks a branch from the initial layer and mounts it through the public CLI in host mode. The mount propagates through the private project directory.
3. Each attempt has a distinct command container with only its own workspace mounted. Camp installs the trusted helper and copies the permitted references before admitting tools. Commands run as a non-root user without networking, Docker access, the Store volume or a FUSE device. The helper streams output and reaps descendants. DSH runs separately under Bubblewrap.
4. After commands and configured checks settle, Camp commits with the expected parent and streams a bounded archive from the workspace. A changed parent, uncertain response or partial archive cannot establish success. A checkpoint has no Server publication authority.
5. Close stops and removes the command container before unmounting the branch. Idle projects are cached for subsequent attempts. On shutdown or restart, Camp stops owned command containers first, then storage, and removes stale mounts and volumes using the private home and project identities. It never opens a crashed Store to resume an attempt.

Keep the Runner data directory private. A local Docker daemon and shared mount propagation are required because the command container receives a bind mount of the exact LayerFS workspace. A Docker group membership alone does not supply the host filesystem privileges. The Store is an execution cache. Server revisions, original inputs and Runner journals remain the recovery authorities.

## Mac native execution

The [Mac provider](../apps/server/internal/nativeexecutor/native_workspace_darwin.go) prepares a fresh local tree from the frozen input. Commands run with native paths under Seatbelt. File tools also understand the logical workspace and reference paths. No Docker, Linux VM, LayerFS or separate checkpoint service is required.

Seatbelt limits file reads to the workspace, authorized references, required system files and approved native tools. Commands can write to the workspace and private temporary directories. They receive no command networking or model credentials. DSH has a separate profile for its private control channels.

During stopped setup, use repeated `--tool-root /absolute/tool/directory` arguments to replace read/execute grants or `--clear-tool-roots` to revoke them. Omission retains saved grants. Choose the specific tool installation. A grant excludes signing services, user credentials and network access.

Before capture, Camp seals the workspace and reconciles its native jobs. It writes the filtered local archive directly and records its size and digest. On startup, interrupted workspaces move to private recovery storage after process cleanup is confirmed. Recovery never automatically submits another prompt or publishes the interrupted tree.

## Shared limits

Read-only Agents receive file reading and discovery tools. Write-capable Agents can edit and run commands within their granted workspace. Project dependency preparation has a separate network policy and uses frozen package inputs with scripts and hooks disabled. Managed dependencies can be present in the working tree while excluded from publication.

Unconfirmed process cleanup suspends execution. The Runner journals delivery separately, and Server checks current authorization, file types, budgets and frozen resource versions before accepting an archive. See [local testing](testing.md) for optional integration checks on the actual host.

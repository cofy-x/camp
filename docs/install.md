# Run Camp from source

The Server hosts the browser desktop and owns team data. Each Runner connects outbound to that Server and executes authorized Agent work. Only the Server needs a model configuration.

## Supported deployment

| Role | Platform and account | Requirements |
| --- | --- | --- |
| Server | Linux amd64 or macOS on Apple Silicon or Intel | Git and a private local data directory |
| Linux Runner | Ubuntu 24.04 amd64, dedicated root account | Local Docker Engine with API 1.54, FUSE 3, Bubblewrap, Bash and shared mount propagation at Runner storage |
| Mac Runner | macOS 15+ on Apple Silicon, unprivileged account | Seatbelt, launchd and Bash |

Use Git, make, Go 1.27.3, Node 24.22.3 and pnpm 12.11.2 for source builds. The Linux runtime build also needs the Docker CLI with BuildKit, rustup, a C build toolchain, pkg-config and OpenSSL development headers. See [native execution](native-runner.md) for host requirements and isolation.

Use matching source revisions on Server and Runner. Keep the checkout and executables under trusted ownership, especially on a privileged Linux host. Store each process’s data in a separate private directory. Keep both directories outside any shared or imported source tree.

## Start Server

From the repository root, build the Dashboard into the Go executable and start the Server on loopback.

```sh
make install
make build
./dist/camp doctor --addr 127.0.0.1:3001 --data-dir "$PWD/.data/server"
./dist/camp serve --addr 127.0.0.1:3001 --data-dir "$PWD/.data/server"
```

`doctor` checks the local address, Git and storage. Open [the local desktop](http://127.0.0.1:3001) and enter the token from the private `team-setup.token` file named in the terminal. Create the administrator and team, then invite other members.

Use **Settings → Models** or a private Server environment file to configure a model. The Server reads the selected `--env-file`, `CAMP_ENV_FILE` or working-directory `.env`. Keep that file ignored and mode 600. See [model configuration](dsh.md#configuration-and-budgets) for precedence. Use `./dist/camp open --print` with the same address and TLS options to inspect the browser address.

## Docker Server

Build the Server image locally with Docker and make. It includes Git and the embedded Dashboard. A persistent `/data` mount holds the team database, files, settings and first setup token.

```sh
make docker
mkdir -p "$PWD/.data/docker-server"
chmod 700 "$PWD/.data/docker-server"
```

On Linux, host networking keeps the client and listener on loopback for local HTTP. Open `http://127.0.0.1:3001` and read the setup token from the mounted directory as its owner.

```sh
docker run --rm --name camp-server --network host \
  -v "$PWD/.data/docker-server:/data" \
  camp-server:local serve --addr 127.0.0.1:3001 --data-dir /data
```

For a bridged network or remote use, configure TLS. Replace the hostname and certificate paths with yours. Mount only the certificate chain and private key needed by this Server.

```sh
docker run --rm --name camp-server -p 3443:3443 \
  -v "$PWD/.data/docker-server:/data" \
  -v /private/server.crt:/camp.crt:ro -v /private/server.key:/camp.key:ro \
  -e CAMP_PUBLIC_ORIGIN=https://camp.example.com:3443 \
  camp-server:local serve --addr 0.0.0.0:3443 --data-dir /data \
  --tls-cert /camp.crt --tls-key /camp.key --allowed-hosts camp.example.com
```

Run the Runner on its own host account. The Server container needs no Docker socket, Runner directory or runtime mount.

## Remote access

Use a trusted certificate and an exact HTTPS origin reachable from both the browser and the Runner. A direct listener from the source build works as follows.

```sh
CAMP_PUBLIC_ORIGIN=https://camp.example.com:3443 \
  ./dist/camp serve --addr 0.0.0.0:3443 --data-dir /private/camp \
  --tls-cert /private/server.crt --tls-key /private/server.key \
  --allowed-hosts camp.example.com
```

For this listener use `https://camp.example.com:3443`, including the port. Preserve the original Host and TLS at Camp when proxying Runner connections. Forwarded headers do not redefine trust. Use `--ca-file /private/ca.crt` during Runner setup to add a private CA. See [API authentication](api.md#boundary-and-authentication).

## Connect a Runner

Build in a matching checkout on the Runner machine. The same build works on a machine already hosting the Server. Keep Node 24.22.3 on `PATH` for setup.

```sh
make install
make build
make runtime
```

`make runtime` builds the sandbox helper and DSH tools, prepares project dependencies and, on Linux, builds the pinned LayerFS 2 images. To use an existing LayerFS source repository, run `LAYERFS_SOURCE=/path/to/layerfs make runtime`. The build reads an archive of the pinned commit. Use the same local Docker engine for build and execution. Select a non-default Unix socket during setup with `--docker-socket /absolute/path/docker.sock`.

Open **Settings → Runners… → Connect Runner** in Camp. Enter a name, create a connection code and run the command shown there. For example, on the same machine as the loopback Server, use

```sh
./dist/camp runner setup --server http://127.0.0.1:3001 --name Studio \
  --data-dir "$PWD/.data/runner"
./dist/camp runner run --data-dir "$PWD/.data/runner"
```

Paste the code into setup’s hidden prompt. The authenticated member who created the code owns the Runner. Revoke unused codes in **Runners**. For automation, provide `--server`, `--name` and `--data-dir` explicitly, plus `--code-file /private/connection-code` with a mode-600 file, or `--code-file -` for standard input.

Setup checks host prerequisites, saves registration and absolute checkout and Node paths, then runs a local execution check without calling the model. If registration succeeded but a check failed, fix the reported prerequisite and repeat setup with the same account and directory. The saved registration is reused. Run the printed foreground command when ready.

Inspect connection and readiness with

```sh
./dist/camp runner status --data-dir "$PWD/.data/runner"
./dist/camp runner status --data-dir "$PWD/.data/runner" --json
```

A recorded check belongs to the saved configuration. A current check also matches a recent execution observation. Changed settings, runtime or identity can make a check historical. **Verify Runner… → Run Sample** is optional. It creates and shares an Agent and requests model-backed work in the selected Room. Ordinary completed native work also provides verification evidence.

### Sources and native tools

Only register directories the Runner may read for imports in Files. The operator can pass `--source notes=/absolute/notes` at initial setup. Stop the Runner before replacing the complete source map or revoking all aliases. On this example machine, run the relevant command from the checkout.

```sh
./dist/camp runner config show --data-dir "$PWD/.data/runner" --json
./dist/camp runner setup --data-dir "$PWD/.data/runner" --replace-sources \
  --source notes=/absolute/notes --source project=/absolute/project
./dist/camp runner setup --data-dir "$PWD/.data/runner" --clear-sources
```

Omitting source flags retains existing grants. Local config output includes absolute paths. The browser sees source aliases. An import captures a new snapshot without writing back to the source directory. Pause host edits during capture for a consistent tree. Changing an alias leaves previously captured files intact.

On Mac, repeated `--tool-root /absolute/tool/directory` arguments replace native read and execute grants. `--clear-tool-roots` revokes them. Omission retains the saved grants. Choose a specific tool installation and keep credentials outside the grant. See [Mac execution](native-runner.md#mac-native-execution).

### Inspect Runner recovery storage

The native Runner counts private model sessions on Linux and macOS, plus any interrupted Mac workspaces retained under `native-recovery`. A new scheduled occurrence can create its own session even when it reuses the same files. A successful Runner receipt can precede final publication or a follow-up turn. Keep the sessions with the journal when backing up the Runner.

Diagnostics and `runner status --json` show the last observation. A five-minute scan counts file bytes in the two trees within five seconds and 20,000 entries. A partial count is a lower bound. It excludes SQLite, the journal, operation scratch and the LayerFS cache. The 10 GiB retained budget triggers advice only.

Keep at least **2 GiB free** on both data volumes. The native Runner checks its free space on startup, every five seconds and before local execution. Changes cross the network on a heartbeat. The Server checks its data volume on timer scans and again before admission and claim. If either reports low space or explicitly cannot measure it, a new scheduled start waits without spending allowance. New Run claims wait too. Reads, cancellation, receipt processing and existing work remain available. Keep headroom for work already in progress.

### Compress older Runner sessions

New native sessions use the pinned harness's compressed format. Previously confirmed plaintext sessions can be compressed in place while the Runner is stopped. Wait for transfers and pending recovery to finish, stop the service or foreground process and keep a backup of the **whole** private directory. Use the same installation and account. Run the preview first.

```sh
./dist/camp runner archive --data-dir /private/camp-runner
./dist/camp runner archive --data-dir /private/camp-runner --apply
```

Restart the Runner normally. Continuing an eligible conversation automatically unpacks its log. To unpack all Camp archives instead, run the following while stopped.

```sh
./dist/camp runner archive --data-dir /private/camp-runner --restore
```

The preview reports logical bytes for eligible logs. The command visits confirmed session IDs in the journal. It skips native Zstandard logs, unknown versions and plaintext logs larger than 64 MiB. It leaves unconfirmed data, recovery workspaces and operation receipts in place. Allow space for the new copy and for future restores. Each file commits separately. A second invocation can finish an interrupted batch. If copies disagree or verification fails, keep both, check free space and compare with the private backup. Never remove the journal or create a replacement identity to recover space.

## Background services

Service installation, starting and automatic startup are separate choices. Use the same account and absolute data directory throughout. Stop foreground operation before starting a service.

On macOS, manage the Server’s launchd job independently from its Runner.

```sh
./dist/camp service install --data-dir "$PWD/.data/server" --addr 127.0.0.1:3001
./dist/camp service start --data-dir "$PWD/.data/server"
./dist/camp service status --data-dir "$PWD/.data/server" --json
./dist/camp service enable-login --data-dir "$PWD/.data/server"
```

Installation records resolved listener settings, TLS paths, import policy and the selected environment-file path. Keep that file accessible to the service account. Use `stop`, `disable-login` and `remove` with the same directory to turn it off.

On Linux with systemd or on Mac with launchd, manage the Runner using

```sh
./dist/camp runner service install --data-dir "$PWD/.data/runner"
./dist/camp runner service start --data-dir "$PWD/.data/runner"
./dist/camp runner service status --data-dir "$PWD/.data/runner"
```

For automatic startup use `runner service enable-boot` on Linux or `runner service enable-login` on Mac with the same `--data-dir`. Use `disable-boot` or `disable-login` to reverse that choice. `stop` and `remove` preserve Runner identity, journal and data. Reinstall the service after moving its executable.

## Data, upgrades and backup

This source project makes breaking changes. Keep the exact Git revision with each backup. Stop the Server and copy the entire private directory with permissions, including SQLite and WAL, Git resources, immutable originals and model revisions. Protect and back up any external private environment file separately. Stop and back up each Runner independently, including registration, journal, native sessions and recovery data. A LayerFS Store is a disposable execution cache.

Restore into separate, empty directories with the matching checkout. Keep one Server per data directory and one Runner per journal. A Runner with an unsupported configuration or journal must use a separate directory and a new enrollment for a fresh start. Never overwrite an uncertain journal or clear a database to fix startup. After moving a supported checkout or Node executable, repeat stopped setup and reinstall affected services.

## Stopped Server storage

Use the matching Server build on a stopped, private data directory. These commands operate independently of model configuration and require an explicit directory. Active owners, unsupported schemas, broken references and incomplete inventories block maintenance.

```sh
./dist/camp storage inspect --data-dir /private/camp
./dist/camp storage verify --data-dir /private/camp
./dist/camp storage plan --data-dir /private/camp --limit 50
./dist/camp storage apply --data-dir /private/camp --plan PLAN_ID
./dist/camp storage status --data-dir /private/camp --plan PLAN_ID
./dist/camp storage restore --data-dir /private/camp --plan PLAN_ID
```

`inspect` uses a private temporary copy of SQLite and its WAL. `verify` also checks retained Git snapshots and objects. Inspection is limited to 100,000 entries, depth 64 and a 1 GiB database/WAL copy. A plan is limited to 50 objects, 512 MiB of payload, 10,000 entries per object and 32 MiB of metadata.

Registered resources, versions, originals, drafts, messages, review history, receipts and settings stay protected. Only unregistered resources and unknown or terminal transfer copies qualify for a plan. An active owner protects a transfer directory. The running Server also observes a one-minute completion grace period and skips unknown owners or completion times.

A plan binds the Server identity, reference snapshot, relative paths, file modes and hashes. `apply` rechecks references, journals intent and moves exact objects into quarantine. Retrying the same ID reconciles an interrupted action. `cancel` restores a partial quarantine. Restore never overwrites a destination. Keep quarantine and its receipts in backups, including the `.storage-maintenance` directory. Verify restored copies before startup.

Quarantine has no expiry and retains the bytes. Permanent deletion requires a separate explicit action.

```sh
./dist/camp storage purge --data-dir /private/camp --plan PLAN_ID --confirm-permanent
```

A dispatched purge cannot be cancelled or restored. Retrying its exact ID reconciles missing expected files after an interruption. Unexpected or changed files stop the operation. Receipts record the operation and logical bytes, which can differ from physical space reclaimed. Server maintenance never touches Runner journals or recovery storage.

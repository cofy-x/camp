# Install Camp Server and Camp Runner

Camp serves one trusted team from one Server. Ordinary members use a browser; people contributing machines install Camp Runner. The default small installer uses `setup` to download, verify and cache one fixed runtime. The offline package contains that same runtime. Neither path asks members to install or configure DSH, LayerFS, Node or pnpm separately. Provider keys stay on Server.

## Supported deployment

The native Runner packages target **Ubuntu 24.04 amd64** and **macOS 15+ Apple Silicon**. By default Mac uses a native local workspace and Seatbelt, without Docker, Linux VM, FUSE or root. The optional checkpoint worker adds a Linux engine dependency while keeping commands native. Use the original unprivileged account for setup and operation; Intel Mac supports Server only. Native tool installations require explicit read/execute grants described in the [native Runner contract](native-runner.md#operator-setup-and-lifecycle).

The Linux Runner uses LayerFS. Its host requires Docker Engine with a local Unix socket and local volume access, `/dev/fuse`, Bubblewrap with working user/PID namespaces, Git and Bash. The fixed native binaries use the platform's system libraries; setup reports missing prerequisites without installing packages or changing host policy.

Runner discovers the selected local engine's volume directory through Docker's system-info API, including custom Docker data directories. That directory must be directly accessible to the privileged Runner account; a remote Docker endpoint cannot provide this execution environment.

The LayerFS local-volume backend requires privileged filesystem access. Docker group membership alone is insufficient. Use the same dedicated privileged account for setup, foreground operation and service installation. Linux native services require root-owned private storage and refuse another account's existing journal. Unprivileged/rootless Linux execution is unsupported. Treat the Runner operator as a trusted privileged host owner; tool containers receive no Docker control. Ubuntu policy may require an administrator-approved Bubblewrap profile.

Server packages target Linux amd64 and macOS arm64/amd64. Server needs Git and private storage, without Node, Docker, DSH or LayerFS. Markdown supports document reading and editing. UTF-8 files can be viewed as source, and other attachments preserve their original bytes for download. Controlled Server-host directory import uses the operator allowlist on Linux and Mac; ordinary Library imports select a Runner source alias. Browser access from Windows requires no CLI. Mac/Windows browser and Compose usage does not imply native Runner support.

## Choose a version

Choose an explicit version from [GitHub Releases](https://github.com/cofy-x/camp/releases), including prereleases. Each release contains a Server archive, Runner installer, digest-addressed runtime, offline package, checksums and sanitized acceptance evidence. The Server image is published in [GHCR](https://github.com/cofy-x/camp/pkgs/container/camp); `release.json` records its immutable registry digest. Verify `SHA256SUMS` before extraction and use that exact version's installation guide.

Early releases use numbered `alpha`, `beta` and `rc` versions. Alpha/beta versions may change APIs, configuration and protocols; an RC is appropriate only when its intended release scope is ready for stabilization. A tag is never moved and asset bytes are never replaced. Fixes receive a new version. Camp does not select `latest`, automatically update an installation or promise compatibility merely because two versions share a `0.x` version prefix.

## Start Server

### Go installation

Install the fixed release entrypoint using the [pinned Go toolchain](../CONTRIBUTING.md#development):

```sh
go install github.com/cofy-x/camp@v0.1.0-alpha.17
camp
```

Put Go's binary installation directory on PATH. This entrypoint downloads the same complete Server archive as a manual installation; it does not compile an API-only development Server or require Node/pnpm. `camp runner ...` selects the matching native Runner installer instead.

The launcher derives its immutable version from Go's build information. It never selects `latest`, substitutes another platform or advances an existing installation. Downloads use system TLS and only GitHub release redirects, without Camp credentials. Archive/checksum names are fixed by version, role and platform. Checksums establish release-channel integrity, not a separate publisher signature.

Complete packages, including licenses, live under the OS user cache directory's `camp/releases/<version>/`. Installation uses a private staging directory and lock; only a bounded, checksum-verified archive with safe regular files can become runnable. Subsequent invocations verify the cached executable without a network request. Missing or damaged cache files trigger repair of that same version; failed transfers retain the prior cache and are retried by repeating the command. Server data and Runner identity/journals remain outside this cache. Deleting a release cache does not delete team data, but stop any service using that cached executable before removing it.

`camp help` and `camp version` work without downloads or private configuration. A source/pseudo-version entrypoint refuses to guess a public release: developers use `make build`. Downloads support cancellation and report controlled network errors without signed URLs or transport credentials. Offline hosts use the standalone archives; this launcher is an online installation channel.

### Homebrew installation

On Apple Silicon and Intel Mac, the maintained [formula](../Formula/camp.rb) installs the complete Server and Git from fixed, checksum-verified release archives. It requires neither Go nor Node/pnpm:

```sh
brew tap cofy-x/camp https://github.com/cofy-x/camp
brew install cofy-x/camp/camp
camp
```

The explicit repository URL is required because this tap lives in the Camp repository. The fully qualified formula selects Camp's own package. The formula pins `v0.1.0-alpha.17`; release maintainers update it in a reviewed PR after public verification. `brew upgrade cofy-x/camp/camp` is an explicit installation update; stop Camp and retain a full backup first. Homebrew keeps team data outside its Cellar and never starts a Camp service. On Apple Silicon, run `camp runner setup` directly: its compiled catalog pins the native runtime without a second installer download. Intel Mac connects a separate supported Runner.

### Standalone Server

Run `camp doctor` to inspect the selected local address, Git and private storage without creating data or reading model credentials. It accepts `--addr`, `--data-dir` and paired TLS path options with the same environment/default resolution as Server. It checks local prerequisites, not provider connectivity or Runner execution. `camp open` opens the resolved browser address with the OS browser command; `camp open --print` only prints it on headless hosts. `CAMP_PUBLIC_ORIGIN` takes precedence for the browser address; wildcard bind addresses map to loopback. Pass the same explicit address/TLS options used for startup when they are not in the process environment.

Starting `camp` prints the browser address, data location and private setup-token file path. The token itself is never printed or placed in a URL. Opening the browser is explicit and no service is enabled. After creating the team, use **Set Up Agent Work…** in an empty Room or **Help → Getting Ready** to configure a model and connect a Runner. Open Workspace when Agent work is available. Configure model settings in the browser; no model key belongs in shell arguments or Runner configuration.

Extract the matching `camp-server-linux-amd64.tar.gz`, `camp-server-darwin-arm64.tar.gz` (Apple Silicon) or `camp-server-darwin-amd64.tar.gz` (Intel Mac), then run its `camp`. Source developers use `make build` and `dist/camp`. Keep the extracted installation together and store team data outside it. The published Linux image contains the same Linux Server binary and dependency licenses. It needs a persistent `/data` mount and explicit port/TLS configuration; it does not include a Runner. For a binary deployment with remote access, provide TLS:

```sh
CAMP_PUBLIC_ORIGIN=https://camp.example.com:3443 \
  ./camp serve --addr 0.0.0.0:3443 --data-dir /absolute/path/camp-data \
  --tls-cert /private/server.crt --tls-key /private/server.key \
  --allowed-hosts camp.example.com
```

For this direct listener, open `https://camp.example.com:3443` and give Runner that same origin. The explicit port is part of Host/origin validation. The CLI defaults to `127.0.0.1:3001`; the image/example uses `3443`. Neither makes external port 443 implicit. To expose `https://camp.example.com` instead, explicitly map external 443 to the HTTPS listener (for example Docker `-p 443:3443`), or configure an HTTPS reverse proxy preserving the original Host and TLS at Camp, and set that external origin.

Read `camp-data/team-setup.token` privately and enter it in browser setup. Create the administrator, configure the model in Settings and invite members. Model configuration is independent of observed connectivity and native execution.

Loopback HTTP is available for development. Remote machine APIs require TLS at Camp, even behind a reverse proxy; preserve Host when proxying to that HTTPS listener. Forwarded headers do not redefine trust. `CAMP_PUBLIC_ORIGIN` fixes browser origin/cookie policy. Runner `--ca-file` adds private CA trust while retaining certificate verification. See [configuration](dsh.md#configuration-and-budgets) for private file selection and [API](api.md#boundary-and-authentication) for origins.

## Connect a Runner

Open **Runners → Connect Runner**, choose the execution platform, download its installer and checksum, and create a one-use connection code. Ownership comes from that authenticated member; registration alone grants no other Agent access. The UI shows both installer download and setup runtime transfer, with an offline package available on demand.

```sh
sha256sum -c camp-runner-linux-amd64.tar.gz.sha256
tar -xzf camp-runner-linux-amd64.tar.gz
cd camp-runner-linux-amd64
./camp runner setup
```

On Mac, verify with `shasum -a 256 -c camp-runner-darwin-arm64.tar.gz.sha256`, extract that archive and run the same `./camp runner setup` command as the unprivileged operator. A complete published Server/Homebrew binary also supports `camp runner setup` using the embedded platform runtime pin.

Interactive setup asks for Server URL, machine name and private storage, then reads the code with terminal echo disabled. It reuses an existing registration without another code. Follow the printed absolute foreground command. Setup does not start a service.

For automation, supply all connection fields and a private code file; explicit `--code-file -` reads one code from stdin. Codes are never command-line values:

```sh
./camp runner setup --server https://camp.example.com:3443 --name studio-linux \
  --data-dir /private/camp-runner --code-file /private/connect-code
./camp runner run --data-dir /private/camp-runner
./camp runner status --data-dir /private/camp-runner
./camp runner status --data-dir /private/camp-runner --json
```

`runner status` provides a concise local view; scripts select `--json`. Configured workspace, recorded package verification, observed execution and service installation/running/login state are separate facts. Ordinary status checks the identity-bound installation receipt and manifest identity, without hashing every runtime payload again. Setup and `run` retain complete runtime verification. Older packages without complete provenance remain unknown rather than acquiring a guessed source/version.

Readiness is `recorded` when its Runner/storage/configuration binding matches but no fresh execution observation confirms it. It is `current` only when a recent execution observation agrees with that fingerprint; legacy records or changed identities, settings or runtimes remain `historical`. Historical checks never establish a currently running or execution-ready Runner. Startup records a new disconnected boot before its native self-test, so an earlier successful boot cannot stand in for that check.

For a new Runner, setup checks the supported platform, execution account and basic host prerequisites before reading the connection code or registering. It then saves registration, downloads the compiled-in runtime version/digest/size from GitHub Releases, validates archive/files/links, loads the fixed image on Linux and performs isolated file/write/export/cleanup self-tests. It uses no model call. Public downloads use a separate client with no Camp credential or private Server CA configuration, allowing only HTTPS redirects within GitHub's release services. Failures identify a controlled DNS, TLS, connection, timeout, cancellation, redirect or interrupted-transfer class without exposing signed URLs or transport credentials. Setup announces cache checks, transfer/copy, archive verification, extraction, file validation, image preparation where required, and the model-free self-test before each phase starts. Longer phases report bounded activity, processed bytes or entries and elapsed time; phase completion records its own duration. CLI and browser sizes use MiB, separating compressed transfer from unpacked file bytes. Download completion does not mean setup is complete. A verified installed cache skips transfer/extraction; complete saved downloads are verified before reuse, and partial transfers resume without replacing registration. Runtime extraction stages privately and publishes its verified cache atomically. Changed digests and unverified native files cannot become executable dependencies. `run` checks the installation but never installs or upgrades it.

Extraction keeps streaming bounds and at most eight file I/O operations. Every staged file and directory is synchronized. On Darwin, these per-entry `fsync` calls are followed by one full device-cache flush after all admitted work closes, using Go's `File.Sync` behavior. This batches the drive-wide [Apple `F_FULLFSYNC` barrier](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/fcntl.2.html) at the private staging boundary. Full manifest/hash/link verification, atomic activation and the separate parent-directory full synchronization remain required. A failed barrier or cancellation cannot activate staging; registration and recovery data remain intact. Each setup still hashes installed contents without timestamp-based reuse.

For an explicitly staged Server mirror, add `--runtime-source server` to setup. This choice persists across setup retries; `--runtime-source github` selects the public source again. Neither source silently falls back to another version or host. A development installer without a public version uses its enrolled Server. Offline setup always prefers its adjacent matching archive, independently of the saved download source.

Failure retains registration. Fix the reported issue and repeat setup with the same data directory to reuse the identity and verified cache. Explicit setup can quarantine/repair a damaged cache while preserving journal and sessions. A revoked identity needs a new code and directory; it is never silently replaced. `run` can connect with execution unavailable and report Needs attention. Status separates connection observations and their freshness from the last execution check.

Use the same execution account and absolute private directory for setup, foreground operation and services: privileged on Linux, unprivileged on Mac. A host failure before enrollment creates no Runner identity. If an earlier installation registered under another account, stop it and inspect its saved state under that account; do not change ownership of its journal or silently enroll a replacement. If replacement is intended, explicitly revoke the old Runner in Camp and use a new code and separate root-owned directory.

Keep the installer at a stable absolute path; runtime cache and private data have separate lifetimes. For offline runtime installation, verify/extract `camp-runner-offline-linux-amd64.tar.gz`, (or `camp-runner-offline-darwin-arm64.tar.gz` on Mac), then run the same setup command. It detects the adjacent exact archive and validates it identically. Registration and work still need Server connectivity. The smaller installer moves runtime transfer to setup; it does not remove total download or disk cost.

### Optional Mac LayerFS checkpoints

Native-local is the recommended Mac default. For complete working-tree checkpoints, history and forks, use a matching worker-enabled Mac runtime and its separately checksummed `camp-layerfs-worker-linux-arm64-<SHA256>.tar.gz` artifact. Check that exact release's evidence for availability and qualified engines; local candidate packaging does not establish public distribution. The option requires a running native ARM64 rootful Docker engine, such as the qualified OrbStack engine. Store data stays in Linux-local volumes; no Mac folder is mounted as the Store. Host FUSE, a separate Runner inside Linux and model keys on Runner are unnecessary. The [default decision](layerfs-worker.md#default-and-deployment-decision) explains the capability/cost tradeoff; [Linux environment provisioning](layerfs-worker.md#linux-environment-provisioning) distinguishes a selected engine from a managed-VM feature.

Stop the Runner before selecting a backend. Keep its existing private data directory and registration. For OrbStack, for example:

```sh
./camp runner setup --data-dir /absolute/private/runner \
  --workspace-backend layerfs-worker \
  --docker-socket "$HOME/.orbstack/run/docker.sock" \
  --docker-binary /usr/local/bin/docker \
  --worker-image /absolute/downloads/camp-layerfs-worker-linux-arm64-SHA256.tar.gz
```

Setup verifies the fixed archive and actual ARM64 image, saves the absolute Docker invocation path and runs native isolation plus checkpoint/restore self-tests. Preserve a Docker entry symlink's name: OrbStack dispatches its multicall executable using that name. Omit `--worker-image` when the matching image is already present. Omit `--workspace-backend` during later setup to retain the saved choice; choose `native-local` explicitly to return to that backend. Neither selection resets identity, journal or captures. Runtime/Store fingerprint changes can invalidate session resume eligibility while retaining session data. Setup never starts a VM or service implicitly.

The complete checkpoint includes `.git`, ignored dependencies, supported permissions, directories and link topology. Server publication remains a separately filtered regular-file archive. The [worker contract](layerfs-worker.md) defines unsupported metadata/files, APFS name conflicts and performance/recovery boundaries. A selected worker's failure blocks required publication and retains native work; it does not silently switch backends. Checkpoints use a Disposable Store and are not durable Server delivery.

Inspect retained metadata without starting a worker, then stop the Runner before observing or restoring an operation:

```sh
./camp runner checkpoint status --data-dir /absolute/private/runner
./camp runner checkpoint observe --data-dir /absolute/private/runner --operation OPERATION_ID
./camp runner checkpoint restore --data-dir /absolute/private/runner --operation OPERATION_ID --parent /absolute/private/restores
```

The restore parent must exist, belong to the operator and have mode 700; restoration creates a new child and never overwrites an existing tree. `restore --from-native` explicitly restores retained native bytes when the worker is unavailable and reports that no current worker verification was performed. After Store loss or an incompatible worker upgrade, `reconstruct --operation OPERATION_ID` creates a new Store epoch and new operation, verifies readback, and selects it while retaining old captures/uncertain receipts. If selection was interrupted, use `observe-reconstruction --recovery RECOVERY_ID`. These actions neither replay tools/models nor publish to Server. Status reports its last recorded engine/SDK/image identities as historical observations, not current readiness.

Back up the whole stopped Runner directory, including captures and operation receipts. Relative capture references support relocation of that backup; a Linux Disposable Store is still separate and can require explicit reconstruction. Keep the previous runtime and backup while upgrading. Existing absolute-only experimental receipts that escape the restored home require explicit inspection rather than guessed paths.

### Inspect Mac checkpoint storage

Inspect the owning Runner’s private directory. A running Runner permits a read-only live overview; stop it and its native jobs for a stable cleanup preview:

```sh
./camp runner checkpoint storage --data-dir /absolute/private/runner
./camp runner checkpoint storage --data-dir /absolute/private/runner --json
```

The ordinary Mac runtime includes this offline inspector; a worker, Docker and model credentials are unnecessary. It reports retained local captures, native recovery entries, logical bytes and observed allocated blocks. Linux Store and VM storage remain explicitly unobserved. APFS clones and hardlinks make these observations unsuitable as a reclaimable-space estimate.

The [storage lifecycle contract](layerfs-worker.md#storage-inspection-and-retention-preview) protects all referenced history, pending operations, reconstruction lineage and native recovery entries. Inspection never removes data, starts a worker or makes a model request. Incomplete metadata produces a partial report and a nonzero exit; `--json` still returns that report. A live overview disables cleanup candidates.

Native Mac Runners sample retained storage every five minutes and report advisory warnings in Runners and `runner status`. The default soft budget is 10 GiB retained logical bytes, with a warning near 80%; the free-volume threshold is 2 GiB. Quarantine bytes count toward usage. Partial/unavailable observations remain explicit. Warnings never stop Agent work or delete data; this is not a hard disk quota.

Stop the Runner and its jobs before changing its host-owned policy or cleaning up. Keep a stopped backup, inspect first, then use exact plan IDs:

```sh
./camp runner checkpoint budget --data-dir /absolute/private/runner --retained-budget 10GiB --min-free 2GiB
./camp runner checkpoint cleanup plan --data-dir /absolute/private/runner
./camp runner checkpoint cleanup apply --data-dir /absolute/private/runner --plan PLAN_ID
./camp runner checkpoint cleanup status --data-dir /absolute/private/runner --plan PLAN_ID
./camp runner checkpoint cleanup plan --data-dir /absolute/private/runner --action restore --batch BATCH_ID
```

Sizes accept integer bytes or B/KiB/MiB/GiB/TiB; zero disables the corresponding threshold. `budget` without size flags shows the current policy. The quarantine plan lists only eligible unreferenced sealed captures and returns its batch ID. Applying it atomically moves those captures into private quarantine without freeing space. Apply the separate restore plan’s ID to return the exact bytes without overwriting work. Interrupted moves resume with their original plan ID; `cleanup cancel --plan PLAN_ID` releases a quarantine/restore operation and preserves its moved subset for a fresh restore plan.

Only `cleanup plan --action purge --batch BATCH_ID`, followed by `cleanup apply --plan PURGE_PLAN_ID --confirm-permanent`, permanently removes that quarantine batch. Permanent purge cannot be undone; an interrupted purge must resume with its original ID. A changed journal, reference graph or retained bytes rejects a stale plan. Referenced history has no expiration policy, and no background cleanup runs.

## Choose operation mode

### Mac Server background operation

Foreground `camp` remains available. To manage a Mac Server separately from its Runner:

```sh
camp service install --data-dir /private/camp --addr 127.0.0.1:3001
camp service start --data-dir /private/camp
camp service status --data-dir /private/camp --json
camp service enable-login --data-dir /private/camp
```

Installation saves the resolved listener, TLS paths, import policy and selected private environment-file path without copying model credentials. Configure models in Settings or the private Server environment file; an interactive shell's model variables are not a persistent service configuration. The managed job uses a restricted environment and the same Server startup and data-directory lock as foreground execution. Installation starts nothing; login startup is a separate choice.

Use `stop`, `disable-login` and `remove` with the same directory. Removal preserves team data. A failure remains stopped until explicitly started. Stop before reinstalling from an upgraded package or relocating a stopped backup; reinstall records the new absolute executable/data paths. Server and Runner services have distinct owned labels. Service status distinguishes installed, loaded, running and login-enabled states; an uncertain observation is not a confirmed stop.

Mac Server and Runner services retain private logs under their respective data directories. Each output stream retains at most three 10 MiB payload files, including the current file, plus a stable private coordination file. A second opener cannot trim or rotate the active stream; coordination files remain in place across rotations. Rotation does not expire team data or checkpoint history. Existing Runner service installations adopt bounded logging when explicitly reinstalled from the new package.

### Runner background operation

Foreground `run` is enough. On systemd hosts an operator can separately choose:

```sh
./camp runner service install --data-dir /private/camp-runner
./camp runner service start --data-dir /private/camp-runner
./camp runner service enable-boot --data-dir /private/camp-runner
```

`install` writes/reloads only the managed unit; `start` runs now; `enable-boot` opts into boot startup. `stop`, `status`, `disable-boot` and `remove` are separate actions. Remove stops/disables the managed unit while preserving data. Camp never elevates itself or changes an unrelated service. Revoked credentials or permanent protocol rejection exit with status 78, which the managed service does not restart.

On Mac, the same `service install`, `start`, `stop`, `status` and `remove` commands manage a private launchd job. `enable-login` and `disable-login` separately opt into or out of login startup. Installation starts nothing. A stopped or failed process remains stopped until explicitly started; network reconnection is owned by the running daemon. Removal preserves identity, journal and resource data.

When stopped, repeat setup with `--tool-root /absolute/tool/version` to replace saved native read/execute grants, or `--clear-tool-roots` to revoke them. Omission retains existing grants. Use narrow canonical installations, such as a specific Homebrew Cellar version; home, credential and Runner storage trees are refused. A grant does not authorize tool credentials, signing services, GUI automation or network. See [tool and lifecycle boundaries](native-runner.md#operator-setup-and-lifecycle).

For retained qualification of an operator's Apple Silicon Mac and approved toolchain, use the [local Mac acceptance command](native-runner.md#local-mac-and-toolchain-acceptance) from a source checkout. It creates fresh test storage and a private report without loading an enrolled Runner. Installed package setup continues to perform its own model-free readiness check.

Back in Camp, the Runner's Overview shows its connection, execution availability and native verification. To run an optional sample, choose **Verify Runner…**, select a Room and choose **Run Sample**. It creates and shares an owned Agent and requests model-backed file work in that Room. An ordinary native Run with a confirmed successful result also provides verification evidence. Configure Agent targets, grants and personal/team defaults in Agents/Runners for routine messages.

An operator can add `--source notes=/absolute/notes` during initial setup. Inspect the local allowlisted settings without exposing enrollment credentials:

```sh
camp runner config show --data-dir /private/camp-runner
camp runner config show --data-dir /private/camp-runner --json
```

These local views include authorized source paths and tool grants; browser Runner views contain source aliases and reported capabilities instead. Repeated setup reuses the saved Server, name and executor, without reading another connection code. Stop the Runner before explicitly replacing its complete source map or revoking every alias:

```sh
camp runner setup --data-dir /private/camp-runner --replace-sources \
  --source notes=/absolute/notes --source project=/absolute/project
camp runner setup --data-dir /private/camp-runner --clear-sources
```

Omitting source flags retains the saved map. `--replace-sources` requires at least one `--source`; `--clear-sources` cannot be combined with either. Replacements resolve existing absolute directories and refuse private Runner storage or its ancestors. The stopped-owner lock and registration checks preserve identity, credentials, journal and unrelated settings; no manual credential-file edit is required. Changed authority makes older checks historical until qualified again. Library selects an alias, captures a new Room snapshot and never writes back to that directory. Previously captured immutable files remain retained after an alias changes. Quiesce host edits when capture must be consistent; see [source-import boundaries](architecture.md#file-and-publication-ownership).

## Data, upgrades and backup

Check the exact release's [upgrade qualification](releasing.md#upgrade-qualification) before changing an installation. Acceptance names its tested Server/Runner baseline and platform; a passing Server data upgrade does not establish Mac worker-image upgrade compatibility.

Gracefully stop Server, then back up its **whole** data directory with permissions: SQLite, Git resources, private configuration and immutable model revisions belong together. Separately stop/back up each Runner's configuration, journal and native sessions when those must be retained. Backups contain credentials. LayerFS Stores are disposable and cannot replace the Git/SQLite backup.

If the selected `CAMP_ENV_FILE` or `--env-file` is outside Server data, back it up separately with its private permissions. Restore that file or explicitly rebind its path before reinstalling or starting the service. Service installation records the selected path; it never copies model secrets into service settings.

Restore into an empty stopped directory using the matching release. Check Library history, review/delivery versions and Runner state before normal use. Never run two Servers on one data directory or two Runners on one journal. The Server's `runs/` ownership directory and its `.lock` must not be symbolic links. Valid queued work can resume through reconciliation; a broken model stream is interrupted. Runner restart cleans uncertain execution and can upload only completely retained output. It never replays an incomplete prompt.

If startup reports a misplaced legacy Runner journal, stop that Runner and back up both the reported and destination journal files. Move any destination database/WAL aside first, then restore the exact reported database and any matching WAL together to the literal `journal.sqlite` and `journal.sqlite-wal` paths in its data directory. Move the misplaced files aside after recovery. Restart and confirm retained operation receipts before resuming work.

Upgrade with a stopped backup and previous release retained. Verify the new release, repeat Runner setup against the same data, then start explicitly. Reinstall an existing service from the new release to update its launcher path. Existing Team data uses append-only migrations; schema downgrade requires the matching backup. The Markdown-only schema removes retired derived document snapshots. Uploaded originals, file versions and ordinary references remain intact; older document APIs and parsed-location links are removed. Unsupported pre-Team development databases require a separate directory, not deletion or an invented compatibility migration. Never clear data on failure.

Use Server and Runner from the same release for the supported installation path. Protocol compatibility is an explicit handshake version: incompatible Runners stop with status 78 and do not replay work. Distribution-only changes do not bump that protocol. A protocol match is not a general cross-version data-upgrade guarantee; check the named baseline, release evidence and migration notes before upgrading.

## Stage a package mirror

Published Servers advertise fixed GitHub downloads without a local package directory. To provide an optional mirror, stage that release's archives/checksums under the configured Server data directory's `packages/`. Copy to temporary names on the same filesystem, verify, then rename atomically; publish `runner-release.json` **last**. A published Server accepts only its compiled-in descriptor for installer downloads; an older/different staged descriptor cannot redirect the UI. Retain old digest-addressed runtimes while their installers remain in use. Never change bytes under a digest. Staging does not execute or update any existing Runner.

Default installer metadata requires its runtime also staged at the declared size. Offline availability is independent. Installer/offline downloads use browser authentication; exact runtime downloads use enabled Runner credentials and reject browser cookies. Host/TLS policy, Range handling and idle transfer bounds apply.

## Build and publish a release

Maintainers use [Releasing](releasing.md) for package assembly, reviewed-main publication, public verification and the tap/quick-start update. Installing or staging packages does not publish a release.

## Release evidence

Read the exact release's acceptance and distribution reports before selecting an optional backend or upgrading. Source, browser, fixture, native isolation, public installation and paid-provider results establish separate guarantees; a report for another source/runtime does not automatically apply. [Releasing](releasing.md#release-evidence) owns how maintainers retain and sanitize that evidence.

## Stopped Server storage

`camp storage` owns offline Server inspection and orphan maintenance. Stop the Server and wait for it to release its data-directory lock. Select the directory explicitly; these commands do not read model configuration, start a service, migrate or repair the selected database. Use the matching current Server version. Older/future schemas, broken references, an active owner and incomplete/link-containing inventories refuse maintenance.

```sh
camp storage inspect --data-dir /private/camp
camp storage verify --data-dir /private/camp
camp storage plan --data-dir /private/camp --limit 50
camp storage apply --data-dir /private/camp --plan PLAN_ID
camp storage status --data-dir /private/camp --plan PLAN_ID
camp storage restore --data-dir /private/camp --plan PLAN_ID
```

Inspection reads a stable private temporary copy of SQLite and any committed WAL, then deletes that copy. It does not checkpoint the original. Reports contain counts, relative object paths, a Server identity and reference digest, without credentials or original contents. `verify` additionally checks retained Git snapshot references and object integrity. It verifies the stopped bytes; it does not establish native/model success or make source-directory capture atomic.

The retention policy is explicit:

| Data | Lifetime |
| --- | --- |
| Registered Resource trees and all retained versions, uploaded originals, messages/task inputs, drafts, review/publication history, receipts and private settings | Protected; maintenance never expires or rewrites them |
| Pending or active transfer/preparation directories, including source-import reservations | Protected until every Attempt and source import sharing the directory is terminal |
| Unregistered Resource directories and unknown/terminal transfer copies | Eligible only for an exact stopped quarantine plan |
| Runner identity/journal/session/checkpoint data | A separate Runner owner; use the existing `runner checkpoint storage` and cleanup commands |
| Maintenance plans, receipts and quarantined bytes | Retained until an explicit action; quarantine has no expiry |

The running Server also checks every owner of a transfer directory before collection. It retains the directory while an owner is active or within the one-minute completion grace period, and skips directories without a known owner or completion time.

Plans bind the Server's persistent identity, reference snapshot, exact relative paths, file modes and hashes. Applying checks current references and unchanged bytes before mutation, journals intent, renames complete objects and syncs both parents. Exact retry reconciles a lost result. `cancel` restores a partial quarantine; restore never overwrites a path. A changed reference snapshot requires restoring/cancelling any partial quarantine and creating a new plan. An object that becomes referenced or active remains protected even if an old plan named it.

Quarantine retains bytes and does not reclaim space. Permanent removal is separate:

```sh
camp storage purge --data-dir /private/camp --plan PLAN_ID --confirm-permanent
```

A dispatched purge cannot be cancelled or restored. Repeating its exact ID reconciles missing expected files after an interruption; extra or changed files stop it without deleting those bytes. Receipts record the accepted operation, not perpetual filesystem health. Logical bytes are not a promise of physical disk space reclaimed.

Inspection is bounded to 100,000 entries, depth 64 and a 1 GiB database/WAL copy. A plan contains at most 50 objects, 512 MiB of payload, 10,000 entries per object and 32 MiB of manifest metadata. An exceeded budget is an explicit refusal, not a healthy zero or authority to remove data. There is no automatic age-based expiration or hard lifetime quota.

For a restore drill, keep a complete stopped copy, including Git, SQLite/WAL, private settings and `.storage-maintenance`. Restore to a **new** private directory without overwriting the original, then run `camp storage verify` there before starting it. The persistent Server identity and relative maintenance records permit quarantine recovery after relocation. Keep Server backups and Runner backups separate; this tool cannot reconstruct a missing Runner journal or replay an uncertain request.

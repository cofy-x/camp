# Build, verify and publish Camp

This guide owns release assembly, publication gates and evidence. [Installation](install.md) owns operator setup, mirrors, upgrades and backup; [CONTRIBUTING](../CONTRIBUTING.md) owns development commands.

## Release pipeline

The [Release workflow](../.github/workflows/release.yml) is authoritative for jobs and artifact allowlists:

1. Bind a fixed, unused version to the exact reviewed `main` commit. Require completed and successful Source, Browser and Fixture gates from the latest push CI for that commit. Those gates enforce the applicable scope, including documentation-only changes. Release mode runs complete Linux source, portable Mac source, browser and fixture regression. The release jobs below independently qualify the native runtimes and exact packages before publication.
2. Build/qualify the optional checkpoint image on native Linux ARM64. The Mac builder imports its fixed descriptor and builds the native Runner; it does not run that Linux worker.
3. Combine matching platform contributions on the privileged Linux builder. Build Linux packages and Server catalogs; verify native recovery, online/offline installation and the Server image.
4. Verify the exact Server archives on Apple Silicon/Intel Mac and native Runner packages on macOS 15/26 ARM64 before publication.
5. Publish only reviewed assets to GitHub Releases/GHCR. Pull requests do not publish releases.
6. On fresh hosts, verify anonymous public Linux/Mac installation, the named Linux Runner upgrade, tagged Go installation on all Server platforms and anonymous GHCR pull. Apple Silicon Go verification also exercises native Runner setup/execution and launchd lifecycle. Append actual distribution reports, including failures.

A prerelease whose public verification failed is not completed acceptance. GHCR package visibility is separate from repository visibility; ensure the package permits anonymous pulls using [GitHub's visibility controls](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility).

## Dispatch and rehearsal

Replace `vX.Y.Z` with a new, unused release tag. Dispatch publication only after the selected main commit's CI passes and publication is authorized:

```sh
VERSION=vX.Y.Z
gh workflow run release.yml --repo cofy-x/camp --ref main -f version="$VERSION"
```

A trusted development branch can rehearse the package pipeline:

```sh
VERSION=vX.Y.Z
gh workflow run release.yml --repo cofy-x/camp --ref your-branch \
  -f version="$VERSION" -f validate-only=true
```

Validation-only mode has read-only permissions, retains artifacts and creates no tag, Release or registry image. It grants neither main CI nor public distribution acceptance. Inspect its exact source and outcomes before proceeding. Failed or uncertain publication is reconciled against retained identities; never move a tag, replace asset bytes or relabel a private candidate as a public build.

For local packaging use [contribution commands](../CONTRIBUTING.md#build) and [worker tooling](../tools/layerfs-worker/README.md#source-builds-and-qualification). Unversioned `make build package-runner smoke-bundle` builds the host Server and Runner and verifies online/offline native installation on Linux amd64 or ARM64 Mac. `make package-daemon` additionally assembles the Linux Server distribution and runs only on Linux amd64. `make build-server-image` builds a development image; the `release` Docker target consumes the verified Server bundle. Local builds do not publish or assemble another platform's native runtime by implication.

Linux release builders and public-installation hosts share the [CI dependency installation policy](../CONTRIBUTING.md#checks); FUSE device preparation and native/package qualification still execute on the actual host. Browser image qualification covers the browser graph only.

## Artifacts and provenance

| Artifact | Purpose |
| --- | --- |
| `camp-server-{linux-amd64,darwin-arm64,darwin-amd64}.tar.gz` | Complete Server, embedded Dashboard and licenses |
| `camp-runner-{linux-amd64,darwin-arm64}.tar.gz` | Small installer with fixed runtime identity |
| `camp-runtime-<platform>-<sha256>.tar.gz` | Digest-addressed runtime. Its archive receipt supplies the hash and byte counts used by the online installer pin and offline catalog. |
| `camp-runner-offline-<platform>.tar.gz` | Installer plus the identical runtime |
| `camp-layerfs-worker-linux-arm64-<sha256>.tar.gz` | Separate optional checkpoint image |
| `checkpoint-worker-release.json` | Worker/source descriptor |
| `runner-release.json`, `server-release.json`, `release.json`, checksums | Source, version, protocol, platform and artifact identities |

Each native builder emits a schema-2 `runner-release-<platform>.json`. Contributions must agree on source/version/protocol before combining `runners`; the published `release.json` also uses schema 2. Server embeds the complete catalog. Runtime packaging precedes installer hashing; the final catalog hashes Server afterward, avoiding a circular self-hash. `servers` lists supported Server artifacts; `server` selects the Linux container/harness artifact. Public verification checks the published protocol, Linux Server selection and all supported archive entries against the role descriptors before downloading any archive. Staging and public readback use the same descriptor checks and verify the transferred bytes against their checksums.

Every runtime has a file/link manifest and licenses. Installation verifies the fixed installer pin and checksum sidecar against the same manifest bytes before decoding them and checking the listed files. Runner packaging checks that the staged DSH and provider versions match the runtime pins before assembling the archive. Linux includes its fixed LayerFS image. A worker-enabled Mac runtime includes its controller/pin, with no Linux addon, daemon, image or Rust compiler; the optional image is downloaded separately and never loaded for native-local setup. Only foreign-platform node-pty prebuilds are excluded and recorded.

Archives normalize file order/metadata/ownership, and the helper omits Git build metadata. Actual file hashes determine runtime identity; the catalog independently retains exact release source/version. Dirty source is refused. Checksums establish integrity through a trusted release channel, not a publisher signature.

After public verification, update the maintained [tap formula](../Formula/camp.rb) from the generated `camp.rb` asset and update the fixed-version examples in [README](../README.md#get-started) and [installation](install.md#go-installation) together in a reviewed PR. Mac CI checks the fixed public tap with its matching release-source driver, independently of later API changes. Homebrew installs Server/Git without enabling a service.

Exact-package [Mac worker qualification](../tools/layerfs-worker/README.md#exact-package-qualification) records the selected engine, package/runtime/image identities, named upgrade baseline and recovery scenarios. A supplied `mac-worker-qualification.json` must match those inputs and the qualification driver before collection; failed, partial or mismatched evidence is rejected. Without a matching report, Mac worker qualification remains pending while native-local acceptance stays independent. Linux ARM64 image proof does not establish actual Mac hybrid support.

## Upgrade qualification

The [fixed baselines](../scripts/upgrade.mjs) are the oldest supported `v0.1.0-alpha.2`, the task-input protocol transition baseline `v0.1.0-alpha.8`, and the previous public release `v0.1.0-alpha.16`. `scripts/smoke-upgrade.mjs` installs all three actual Server packages and verifies authentication, discussion, exact file versions, private drafts, history and replay of original write receipts after upgrade on Linux and both Mac Server architectures. Each baseline retains its own report, and release evidence requires all three. These checks need Git/Go/public downloads and no model call.

`scripts/smoke-bundle.mjs upgrade` retains the older alpha.2 Linux Runner acceptance; `github-upgrade` repeats it against public downloads. `transition-upgrade` installs the actual alpha.8 Runner on Linux and native ARM64 Mac hosts, requires its legacy task-input capability, and verifies that a protocol-1 task stays queued without consuming a turn/Attempt/fence on that Runner. `previous-upgrade` installs the actual alpha.16 Runner, requires task-input protocol 1, and stops it before queueing the same protocol-1 work; its report explicitly records offline queueing rather than unsupported capability. Both cases upgrade the installation and complete the queued task with the private bounded-history tool.

Each full Runner case completes legacy collaboration first. A private loopback proxy drops the old Runner’s completion replies after the Server commits the legacy outcome. The old journal retains that unacknowledged completion; upgrading preserves its exact stopped bytes, then reconnecting acknowledges the same completion ID without another execution. Identity, credentials, storage/registration IDs and source-import receipts also remain intact. Native work, checks, review/delivery and backup/restore follow. Each case requires exactly five deterministic local provider requests without paid calls, and the release collectors require separate transition/previous reports on Linux and both ARM64 Mac hosts. These checks do not establish cross-version upgrades of in-flight checkpoint worker images. Exact-package Mac worker qualification can still select its own named baseline; it does not replace the fixed public baseline gates.

`make smoke-bundle` exercises the explicit mirror/offline paths; `github` and `github-offline` require public assets. These tests relocate packages, remove host Node from Runner PATH and use deterministic providers. Package launchd lifecycle is separate from login startup, which the harness does not test; Linux systemd unit tests use a controlled substitute. Follow [mirror staging](install.md#stage-a-package-mirror) without changing existing Runner installations.

Runner acceptance reports retain total setup time and sanitized per-phase durations under `timings.setupPhases`. Transfer, extraction, integrity validation, host preparation and self-test remain separate observations; cached setup does not stand in for a fresh download.

Validation-only runs also collect Linux and both Mac host reports through the same package/source checks as publication. The `candidate-acceptance` artifact records the exact fixed candidate and retains its distinction from public distribution evidence.

## Release evidence

Small verification reports have a five-minute upload step budget, separate from native execution and large package transfers. A missing, timed-out or failed required report blocks qualification. After the artifact service recovers, retry only failed jobs against the same fixed packages.

Retain sanitized evidence for the release's supported lifetime; temporary CI links alone are insufficient. Record source and test-driver modifications, artifact/runtime identities, actual host/engine, commands, outcomes, failures, skips and untested scope. Source, browser, fixture, native isolation, public installation and paid-provider results establish separate guarantees. A changed recheck driver does not change package provenance or replace an earlier failed outcome.

Keep raw logs, screenshots, credentials and provider ledgers private. Current guides contain contracts/procedures; fixed-version Release assets contain dated results. Report cached acquisition, powered-off VM startup and physical-host boot separately. Distinguish assigned memory, sampled guest usage, process RSS, charged cache and disk allocation; missing/unsupported samples are not zero-cost successes. Paid-provider checks require the [separate finite authorization](dsh.md#real-provider-verification).

The relocated Mac Server package gate exercises launchd, Markdown and opaque attachment preservation across restart, and allowlisted directory import without a Node or parser runtime. The same archive runs on ARM64 macOS 15 and 26; Intel Mac qualifies Server only. Service removal must confirm absent ownership and unchanged private team data before fixture disposal. Failed or uncertain cleanup retains its fixture and executable. Tagged Go and matching Homebrew contracts reuse this model-free service check; physical sleep and login startup remain untested. Runner isolation and runtime acceptance remain separate. Update public support statements only for releases carrying those exact results.

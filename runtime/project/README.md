# Project package manager

Run `make runtime` to install the [pinned pnpm](package.json) in this independent workspace. The Runner resolves its platform executable from this directory and checks the selected Node and pnpm versions against the [project profile](../../apps/server/internal/projectenv/profile.go).

[Dependency preparation](../../apps/server/internal/projectenv/environment.go) copies the frozen source into private staging and installs with a frozen lockfile, disabled lifecycle scripts and disabled pnpm hooks. Linux runs the installer inside Bubblewrap with network access. Mac uses a supervised Seatbelt process with a temporary HTTPS package broker. Installation receives no model credentials or host package manager configuration.

A successful installation publishes a cache entry. The Runner copies its dependencies into a private execution workspace. Commands and [configured checks](../../apps/server/internal/nativeexecutor/checks.go) run there without network access. Publication excludes managed dependencies. Failed preparation cannot authorize a partial cache entry.

The Linux lifecycle test uses a local workspace dependency and verifies frozen installation, cache reuse, script suppression and failure handling.

```sh
CAMP_PROJECT_ENV_TEST=1 go test ./apps/server/internal/projectenv -run TestPinnedPnpmLifecycle
```

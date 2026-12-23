# Developing Camp

Use Go 1.27.3, Node 24.22.3, pnpm 12.11.2 and Git. Work from the repository root. If you use fnm, `fnm use --install-if-missing` selects the pinned Node version for this shell. Run `corepack enable pnpm` once for that Node installation.

- `make install` installs frontend and Go dependencies.
- `make dev` starts Go on loopback port 3001 and Vite on 5173. Set `DATA_DIR`, `PORT` and `WEB_PORT` for an independent instance. The default development data directory is `.data/dev`. Restart after Go changes.
- `make build` embeds the Dashboard in `dist/camp`. `make docker` builds a local Server image.
- `make runtime` prepares a [native Runner](docs/native-runner.md). This is optional for Server and UI development.
- `make generate` updates sqlc code after changing queries or adding migrations. SQL lives under `apps/server/internal/storage`.

Keep configuration and generated files private. The Server reads an ignored mode-600 `.env` or an explicit `--env-file`. Other processes do not need provider keys.

[Local testing](docs/testing.md) describes individual scenarios, prerequisites and optional end-to-end checks. Use the smallest useful selection while iterating. The manual GitHub workflow uses the same commands.

Use gofmt and Prettier for changed source. Keep architecture notes alongside the behavior they explain. [Documentation](docs/README.md) maps the product and runtime boundaries.

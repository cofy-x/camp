GO ?= go
PNPM ?= pnpm
DATA_DIR ?= $(CURDIR)/.data/dev
RUNNER_DIR ?= $(CURDIR)/.data/runner
GO_PACKAGES ?= ./...
GO_ARGS ?=
UI_ARGS ?= --project=chromium
DSH := $(CURDIR)/packages/dsh-tools
LAYERFS := $(if $(filter Linux,$(shell uname -s)),$(CURDIR)/runtime/layerfs)

.PHONY: help install dev build runtime runner docker generate test test-ui test-integration test-native test-smoke test-real test-real-work verify
help:
	@echo 'make install | dev | build | runtime | runner | docker | generate'
	@echo 'make test | test-smoke | test-ui | test-integration | test-native | test-real | test-real-work | verify'

install:
	$(PNPM) install --frozen-lockfile
	$(GO) mod download

dev:
	DATA_DIR="$(DATA_DIR)" $(PNPM) run dev

build:
	$(PNPM) --filter ./apps/dashboard build --outDir ../server/internal/webui/dist --emptyOutDir
	CGO_ENABLED=0 $(GO) build -trimpath -tags production -o dist/camp ./apps/server/cmd/server

runtime:
	$(PNPM) --dir runtime/project install --frozen-lockfile --ignore-scripts
	$(PNPM) --dir packages/dsh-tools install --frozen-lockfile
	$(PNPM) --dir packages/dsh-tools run build
	CGO_ENABLED=0 $(GO) build -trimpath -o dist/camp-sandbox ./apps/server/cmd/camp-sandbox
ifeq ($(shell uname -s),Linux)
	bash runtime/layerfs/install.sh
endif

runner:
	./dist/camp runner run --data-dir "$(RUNNER_DIR)"

docker:
	docker build --target server -t camp-server:local .

generate:
	$(GO) run github.com/sqlc-dev/sqlc/cmd/sqlc@v1.31.1 generate

test:
	$(GO) test $(GO_PACKAGES) $(GO_ARGS)
	$(PNPM) test

test-ui: build
	$(PNPM) run test:e2e $(UI_ARGS)

test-integration:
	node tests/integration/remote.mjs test $(REMOTE_ARGS)

test-native:
	$(PNPM) --dir packages/dsh-tools run test
	CAMP_TEST_DSH_RUNTIME="$(DSH)" CAMP_TEST_LAYERFS_RUNTIME="$(LAYERFS)" CAMP_TEST_SANDBOX_HELPER="$(CURDIR)/dist/camp-sandbox" CAMP_PROJECT_ENV_TEST=1 \
	  $(GO) test -count=1 ./apps/server/internal/layerfs ./apps/server/internal/nativeexecutor ./apps/server/internal/remoteruns ./apps/server/internal/projectenv $(GO_ARGS)

test-smoke: build
	node tests/integration/smoke-production.mjs

test-real-work:
	node tests/live/verify-remote-real.mjs --allow-one-real-work --local

test-real:
ifeq ($(strip $(ORIGIN)$(ACCESS_JSON)$(RUNNER_ID)),)
	node tests/live/verify-remote-real.mjs --allow-two-real-runs --local
else
	node tests/live/verify-remote-real.mjs --allow-two-real-runs "$(ORIGIN)" "$(ACCESS_JSON)" "$(RUNNER_ID)"
endif

verify: test test-smoke test-ui test-integration test-native
	$(PNPM) run typecheck

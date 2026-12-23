# syntax=docker/dockerfile:1
FROM node:24.22.3-bookworm-slim AS dashboard
WORKDIR /src
RUN npm install --global pnpm@12.11.2
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/dashboard/package.json apps/dashboard/package.json
COPY packages/platinum/package.json packages/platinum/package.json
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY apps/dashboard apps/dashboard
COPY packages/platinum packages/platinum
COPY runtime/project/package.json runtime/project/package.json
COPY tsconfig.json ./
RUN pnpm --filter ./apps/dashboard build

FROM golang:1.27.3-bookworm AS build
ARG VERSION=dev
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY apps/server apps/server
COPY --from=dashboard /src/apps/dashboard/dist apps/server/internal/webui/dist
RUN CGO_ENABLED=0 go build -trimpath -tags production -ldflags "-X main.version=${VERSION}" -o /out/camp ./apps/server/cmd/server

FROM debian:bookworm-slim AS server-base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git && rm -rf /var/lib/apt/lists/*
ENTRYPOINT ["camp"]
CMD ["serve", "--addr", "0.0.0.0:3443", "--data-dir", "/data"]

FROM node:24.22.3-bookworm-slim AS remote-test
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git openssl && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/camp /usr/local/bin/camp
COPY tests/integration/daemon-entry.mjs tests/integration/harness.mjs /opt/camp-remote/
COPY tests/integration/sources /opt/camp-remote/sources
ENTRYPOINT ["node", "/opt/camp-remote/harness.mjs"]
CMD ["serve"]

FROM server-base AS server
COPY --from=build /out/camp /usr/local/bin/camp
COPY LICENSE /usr/share/licenses/camp/LICENSE

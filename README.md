# Camp

Camp is a self-hosted browser desktop for a trusted team and its AI Agents. A single Server stores conversations, work items and file history. Members join in a browser. Connected Runners execute the work that members authorize.

Use Rooms and Threads to discuss a task, give Agents access to selected files, edit privately and publish shared versions. Human review and delivery refer to an exact saved version.

Camp is an experimental source project. Build the Server and its Runners from the same commit. Expect breaking changes and use separate data directories when trying a new baseline.

## Start from source

Use Git, make, Go 1.27.3, Node 24.22.3 and pnpm 12.11.2. From the repository root, run

```sh
make install
make build
./dist/camp serve --addr 127.0.0.1:3001 --data-dir "$PWD/.data/server"
```

Open [Camp on localhost](http://127.0.0.1:3001). The terminal names a private setup-token file. Read it locally and enter the token in the browser to create the first administrator and team.

For a local Docker image, use `make docker`. The [Docker guide](docs/install.md#docker-server) covers persistent storage, a Linux loopback example and remote access with TLS.

## Connect a Runner

Configure a model in Settings and open **Runners → Connect Runner**. Build the [native runtime](docs/native-runner.md) on the execution machine, then pair it using the one-time code. Model credentials stay on the Server.

| Component | Hosts |
| --- | --- |
| Server | Linux amd64 or macOS on Apple Silicon or Intel |
| Linux Runner | Ubuntu 24.04 amd64 with local Docker Engine, LayerFS 2 and Bubblewrap |
| Mac Runner | macOS 15+ on Apple Silicon with Seatbelt and a native workspace |

See the [installation guide](docs/install.md) for prerequisites, pairing, service management and backup.

## More information

- [Team workflow](docs/workflow.md) covers discussion, Agent work, shared files and human review.
- [Documentation](docs/README.md) maps product and runtime behavior.
- [Contributing](CONTRIBUTING.md) describes local development and checks.
- [Security](SECURITY.md) describes trust boundaries and private vulnerability reporting.

## License

Camp uses the [MIT License](LICENSE). Dependencies and [typefaces](packages/platinum/src/fonts/README.md) retain their own licenses and notices.

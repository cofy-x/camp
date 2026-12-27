# Camp

Camp is a self-hosted desktop for managing multiple AI jobs on your own machines. The Server keeps your work, conversations and file history. Connected Runners execute the work you authorize. Leave them running and close the browser while they work.

The Camp window brings together decisions, running work and recent results, with Runner status at the bottom. Type a goal and press Enter to review it in Work. Use the campfire button or **Desktop** in the Control Strip to return without closing your windows.

- **Work** lets you track a goal yourself or delegate it to an Agent with explicit limits. Check progress, add context or stop work. [Schedule repeated runs](docs/workflow.md#scheduled-ai-work) with one Agent and a finite allowance.
- **Inbox** collects questions, reviews and recoverable problems. Answer in context and continue to the next decision.
- **Files** keeps original sources, private drafts and published versions. Attach a saved version to a work item and reopen it later, even after the shared file changes.

Ask an Agent in Discussion for a direct reply. Create Work when you want a goal, follow-up, handoffs or a result to review. Open the same Work from Inbox to answer a question or stop execution.

Use Settings for model connections, Agents and Runners. You can use Camp on your own or invite trusted teammates. Read the [daily workflow](docs/workflow.md) for a first project.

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

Start in **Settings → Getting Ready**. Configure a model and use **Settings → Runners… → Connect Runner**. Build the [native runtime](docs/native-runner.md) on the execution machine, then pair it using the one-time code. Model credentials stay on the Server.

| Component | Hosts |
| --- | --- |
| Server | Linux amd64 or macOS on Apple Silicon or Intel |
| Linux Runner | Ubuntu 24.04 amd64 with local Docker Engine, LayerFS 2 and Bubblewrap |
| Mac Runner | macOS 15+ on Apple Silicon with Seatbelt and a native workspace |

See the [installation guide](docs/install.md) for prerequisites, pairing, service management and backup.

## More information

- [Daily workflow](docs/workflow.md) covers discussion, Agent work, shared files and human review.
- [Work and Run](docs/decisions/work-and-run.md) explains the design for personal use and recovery.
- [Documentation](docs/README.md) maps product and runtime behavior.
- [Contributing](CONTRIBUTING.md) describes local development and checks.
- [Security](SECURITY.md) describes trust boundaries and private vulnerability reporting.

## License

Camp uses the [MIT License](LICENSE). Dependencies and [typefaces](packages/platinum/src/fonts/README.md) retain their own licenses and notices.

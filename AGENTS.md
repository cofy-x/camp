# Working on Camp

- Read the affected code and its callers. Keep implementation and documentation in English.
- Work in the Camp checkout. Shared dependency repositories are read-only references. Pin shipped dependencies locally.
- Keep provider credentials on the Server in private configuration. Do not expose secrets to the frontend, tools, logs, tests or Git.
- Retain user work, immutable originals, Runner identity and execution journals. Use append-only database migrations and regenerate sqlc after SQL changes.
- Keep authorization, frozen input versions, cancellation and recovery explicit. A checkpoint, publication, human approval and delivery are separate operations. Never replay an uncertain side effect.
- Prefer deleting obsolete paths over maintaining multiple implementations. Keep useful regression cases with their owners.
- Use the local commands in [CONTRIBUTING.md](CONTRIBUTING.md) as needed. Report actual checks and gaps. Live provider and external writes require explicit authorization.

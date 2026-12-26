# Camp documentation

Start with the guide for the work you are doing. Each contract has one owner; related guides link to it instead of keeping another copy of its rules.

## Use and operate Camp

| Guide | Owns |
| --- | --- |
| [Product overview](../README.md) | Product scope and quick start |
| [Daily workflow](workflow.md) | Work, Inbox, Files, Agent setup, review and delivery |
| [GitHub integration](github.md) | Repository observations, authorized source delivery, exact-head CI and receipt recovery |
| [Feishu observations](feishu.md) | Encrypted chat webhooks, external sender identities, source scope and intake recovery |
| [Installation](install.md) | Local builds, Docker deployment, configuration, backup and stopped storage maintenance |
| [Security](../SECURITY.md) | Trust model and private vulnerability reporting |

## Develop and maintain Camp

Read [AGENTS.md](../AGENTS.md) and [CONTRIBUTING.md](../CONTRIBUTING.md), then the contract for the area being changed.

| Contract | Owns |
| --- | --- |
| [Work and Run decision](decisions/work-and-run.md) | Personal workflow, retained execution boundaries and reasons to reconsider them |
| [Architecture](architecture.md) | Module/state ownership, durable authority and current implementation limits |
| [Local testing](testing.md) | Reproducible scenarios and explicit live checks |
| [Lifecycle map](lifecycles.md) | State owners and interactions across business workflows, execution and browser recovery |
| [API](api.md) | Authentication, wire types, request bounds and transactional preconditions |
| [Design](design.md) | Product principles, attention cost, desktop interactions, visual style and UI review |
| [Performance](performance.md) | Responsive reads/rendering, bounded history and streamed writes, regression owners and measurement |
| [Execution](dsh.md) | DSH integration, model configuration/budgets and explicit provider acceptance |
| [Native Runner](native-runner.md) | Workspace, sandbox, process ownership and native platform acceptance |

[Camp tools](../packages/dsh-tools/README.md), [Linux images](../runtime/layerfs), [project preparation](../runtime/project/README.md) and the [sandbox helper](../apps/server/internal/sandboxexec/README.md) describe the components used by a native Runner.

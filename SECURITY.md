# Security

Each Camp Server serves one trusted team. Members can see shared Room content. Review [team permissions](docs/architecture.md#team-and-authority) and [implementation limits](docs/architecture.md#current-implementation-limits) before inviting people.

## Deployment boundaries

- Build from a trusted checkout. The Runner saves absolute paths to that checkout and its Node executable. Anyone able to change those files can affect subsequent execution. Protect them with the same care as the operating account.
- Bind local development to loopback. Use [TLS at Camp](docs/install.md#remote-access) for remote access, including connections from a separate Runner host.
- Store model credentials on Server through Settings or a private, ignored mode-600 environment file. Protect Server data, Runner directories and backups. Keep one-time setup and connection codes private.
- Linux execution requires a trusted privileged host operator. Keep Docker control and filesystem privileges with the Runner and the storage service. Mac execution uses a regular account. Grant only the specific sources and tools needed. See [native execution](docs/native-runner.md).

## Report a vulnerability

Use **Report a vulnerability** in the repository’s [Security tab](https://github.com/cofy-x/camp/security) when private reporting is available. Otherwise [request a private channel](https://github.com/cofy-x/camp/issues/new) without posting vulnerability details.

Privately include the Git commit, platform, reproduction steps, observed impact and redacted evidence. Omit credentials, connection codes, team files, journals and raw logs. Security fixes target `main`.

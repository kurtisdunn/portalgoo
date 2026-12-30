# Security policy

## Reporting a problem

Please report it privately through [GitHub's security advisories](https://github.com/kurtisdunn/portalgoo/security/advisories/new), not in a public issue. Say what you found, how to reproduce it, and the version (Settings > About). You'll get an answer before anything is published, and credit in the advisory if you'd like it.

## Supported versions

Until 1.0, only the latest release gets security fixes.

One exception to know about: the agent's legacy macOS build (10.13 to 12) is compiled with Go 1.20, the last Go that runs there. Go no longer fixes it, so use the current build on macOS 13 and later.

## How Portalgoo protects what it holds

See [docs/security.md](docs/security.md).

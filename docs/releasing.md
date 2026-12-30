# Releasing

How a Portalgoo release is made: the version, the changelog, the workflows that build it, and the signature on the downloads. For maintainers; people installing Portalgoo want [Install](install.md) and [Host agent](agent.md).

## What a release is

One version for the whole project, in `apps/web/package.json` (the app shows it on Settings > About) and `agent/VERSION` (the agent reports it). A release is a `v<version>` tag, and pushing the tag builds and publishes:

| What | Where |
|---|---|
| The `portalgoo` and `portalgoo-agent` images for `linux/amd64` and `linux/arm64`, tagged `<version>`, `<major>.<minor>` and `latest` | `ghcr.io/kurtisdunn` |
| `portalgoo-agent-<version>-linux-amd64.tar.gz`, `-linux-arm64`, `-linux-armv7` | Attached to the release |
| `portalgoo-agent-<version>-macos.tar.gz`, with the Apple silicon, Intel and legacy (10.13 to 12) builds | Attached to the release |
| `portalgoo-agent-<version>-windows-amd64.zip` and `-windows-arm64.zip`, each with `install.ps1` | Attached to the release |
| `SHA256SUMS` and `SHA256SUMS.minisig` | Attached to the release |
| The notes: that version's section of `CHANGELOG.md`, and how to install and check the downloads | The release page |

A version with a suffix, like `0.6.0-rc.1`, is published as a pre-release and only gets its own image tag, never `latest`.

Versions follow semantic versioning. Until 1.0, a minor version may change the config or the agent protocol; its changelog entry then says what to do.

## Making one

1. As you go, write each change under `## [Unreleased]` in `CHANGELOG.md`, in the sections of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/): Added, Changed, Fixed, Removed, Security. Write for the people running Portalgoo: what they'll notice, and anything they have to do.
2. With a clean tree on `main` and CI green, run:

   ```bash
   scripts/version.sh 0.6.0
   ```

   It sets the version in both places and turns Unreleased into `## [0.6.0] - <today>`, leaving an empty Unreleased above it. It refuses a dirty tree, an empty Unreleased or a version that's already tagged.
3. Check the diff, then commit, tag and push. The script prints the commands:

   ```bash
   git commit -am 'Release 0.6.0' && git tag -a v0.6.0 -m 'Portalgoo 0.6.0' && git push && git push origin v0.6.0
   ```

4. Watch the Release workflow under the repo's Actions. When it's done, the release page has the notes and the downloads.

`scripts/release-notes.sh 0.6.0` prints a version's notes, to check them before tagging.

## The workflows

Both live in `.github/workflows/` and run on GitHub's own runners. Nothing runs on anyone's machine at home, so a pull request from a stranger is safe to test.

| Workflow | When | Jobs |
|---|---|---|
| `ci.yaml` | Every pull request, and `main` | `scripts/ci.sh` (typecheck, lint, unit tests, generated files), the agent's Go tests, `govulncheck` and its Go 1.20 build, the database suites on SQLite, Postgres 17 and MySQL 8.4, and the image built and started |
| `release.yaml` | A pushed `v*` tag | Check the version, build the agents and the images, then sum, sign and publish |

Run `release.yaml` by hand (Actions > Release > Run workflow) to rehearse one: everything is built and signed, and nothing is pushed or published.

One secret, under the repo's Settings > Secrets and variables > Actions: `MINISIGN_KEY`, the minisign secret key (below). The registry and the release use the workflow's own token.

The first time an image is published, GitHub makes its package private. Open it from the owner's Packages page and change its visibility to public.

## Signing

`SHA256SUMS` is signed with [minisign](https://jedisct1.github.io/minisign/), so anyone can check a download came from this project. The public key is `minisign.pub` at the top of the repo; the release workflow checks its own signature against it before publishing.

Making the key pair, once:

```bash
minisign -G -E -W -p minisign.pub -s portalgoo.key   # -W: no password, since CI signs without anyone typing one
```

`-E` matters with minisign 2.0 and later: without it they make a post-quantum key that the minisign 0.x most people have (Ubuntu's, Debian's, the runner's) can't read. Commit `minisign.pub`. Put the whole of `portalgoo.key` in the `MINISIGN_KEY` secret, keep a copy somewhere offline (a password manager), and delete the file. Anyone with the secret key can sign as Portalgoo, so it never goes in the repo.

Checking a download, as the release notes and the README say:

```bash
minisign -Vm SHA256SUMS -p minisign.pub
sha256sum -c SHA256SUMS --ignore-missing     # macOS: shasum -a 256 -c SHA256SUMS --ignore-missing
```

To replace the key, make a new pair, commit the new `minisign.pub` with a changelog entry under Security, and update the secret. Older releases stay checkable with the older key from git history.

## Building by hand

The same pieces build locally:

```bash
scripts/release.sh                                  # the image, tagged <version>, <version>-<sha> and latest
REGISTRY=registry.example.com/owner scripts/release.sh --push
cd agent && ./build.sh && ./package.sh              # every agent build, archives and SHA256SUMS in agent/bin/release
```

`agent/build.sh` needs a Mac for the macOS builds; `TARGETS=linux` or `TARGETS=darwin` builds one side only, and `package.sh` takes the same.

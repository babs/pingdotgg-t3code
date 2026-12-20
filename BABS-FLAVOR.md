# babs-flavor

**Unofficial.** A personal branch of the T3 Code source code, not affiliated with, endorsed by, or maintained by T3 Tools, Inc. The official project is [pingdotgg/t3code](https://github.com/pingdotgg/t3code). See [TRADEMARK.md](TRADEMARK.md): no builds are published here; build it for yourself.

The branch is an upstream release tag (`v0.1.17`) plus the commits below, rebased onto each new tag.

| Change                                                                                             | Upstream                                                                   |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Claude sessions resume across Claude homes that share one `projects/` store                        | [#14340](https://github.com/pingdotgg/t3code/pull/14340) (closed)          |
| Middle-click or Ctrl/Cmd-click a sidebar thread title opens it in a new tab                        | [#46044](https://github.com/pingdotgg/t3code/pull/46044)                   |
| Same for thread toasts (actions and descriptions), sidebar search, and command palette             | [#46044](https://github.com/pingdotgg/t3code/pull/46044)                   |
| Hovering a quote highlights the quoted passage, without scrolling                                  | [Discussion #53876](https://github.com/pingdotgg/t3code/discussions/53876) |
| Passages a draft quotes stay softly tinted; chips highlight and preview notes on hover             | [Discussion #53876](https://github.com/pingdotgg/t3code/discussions/53876) |
| Double-click a word in a reply, or double-click and drag, cites it at once                         | [Discussion #53876](https://github.com/pingdotgg/t3code/discussions/53876) |
| Sent citations are underlined in place and preview their notes on passage hover                    | local                                                                      |
| Suppress low-memory warnings while host RAM is free and agents sit far below their limit           | [#53731](https://github.com/pingdotgg/t3code/pull/53731)                   |
| Top-bar compact `F`/`B` (Fancy/Boring) click-anywhere toggle, sort menu, and env filter            | local (env filter synced with upstream `#25069`)                           |
| Prevent text selection in menu popups and items (fixes Shift+click selection glitches)             | local                                                                      |
| Detach the right workspace panel into its own window on web and desktop                            | local                                                                      |
| Expose scheduled task `gateScript` in MCP `schedule_task` (full-access) and `list_scheduled_tasks` | [Discussion #54011](https://github.com/pingdotgg/t3code/discussions/54011) |

Patches target the web client and server (the desktop AppImage bundles both; the mobile app is unchanged).

## Build

Linux x64 or arm64. By default the script builds inside an Ubuntu 24.04 Docker container (`babs-flavor.Dockerfile`) to stay under upstream's glibc 2.39 ceiling and keep build caches under `~/.cache/babs-flavor-docker`:

```sh
./babs-flavor-build.sh 0.1.17                  # CLI archive (default)
./babs-flavor-build.sh --desktop 0.1.17        # desktop AppImage
./babs-flavor-build.sh --cli --desktop 0.1.17  # both in one run
```

Outputs in `~/.cache/babs-flavor` (or `[output dir]`), stamped as `<version>+babs-flavor.<shortsha>` (SemVer build metadata, so `<version>` upstream is not seen as newer) and smoke-tested after packaging:

- `t3-<version>+babs-flavor.<shortsha>-linux-<arch>.tar.gz` (CLI)
- `T3-Code-<version>+babs-flavor.<shortsha>-<x86_64|arm64>.AppImage` (desktop)

Pass `--no-docker` to build directly on the host (requires `vp`, Rust 1.95+, `patchelf` for CLI, plus `libsecret-1-dev`, ImageMagick, and `xvfb-run` for `--desktop`).

## Install

Extract the CLI archive into its own directory, outside `~/.t3/runtime/versions` (`t3 update` prunes it), and start the server from there. Your official install stays as the rollback.

```sh
mkdir -p ~/.local/share/babs-flavor/0.1.17
tar -xzf ~/.cache/babs-flavor/t3-0.1.17+babs-flavor.<shortsha>-linux-x64.tar.gz \
  --strip-components=1 -C ~/.local/share/babs-flavor/0.1.17
~/.local/share/babs-flavor/0.1.17/t3 serve
```

For the desktop build, run the delivered AppImage directly:

```sh
~/.cache/babs-flavor/T3-Code-0.1.17+babs-flavor.<shortsha>-x86_64.AppImage
```

Back up `~/.t3/userdata/statev2.sqlite` before the first start on a new version: a newer server may migrate it.

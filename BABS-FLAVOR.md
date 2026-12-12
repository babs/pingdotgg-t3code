# babs-flavor

**Unofficial.** A personal branch of the T3 Code source code, not affiliated with, endorsed by, or maintained by T3 Tools, Inc. The official project is [pingdotgg/t3code](https://github.com/pingdotgg/t3code). See [TRADEMARK.md](TRADEMARK.md): no builds are published here; build it for yourself.

The branch is an upstream release tag plus the commits below, rebased onto each new tag.

| Change                                                                      | Upstream                                                                   |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Claude sessions resume across Claude homes that share one `projects/` store | [#14340](https://github.com/pingdotgg/t3code/pull/14340) (closed)          |
| Middle-click or Ctrl/Cmd-click a sidebar thread title opens it in a new tab | [#46044](https://github.com/pingdotgg/t3code/pull/46044)                   |
| Same for thread toasts (finished, needs input, failed, usage limit)         | [#46044](https://github.com/pingdotgg/t3code/pull/46044)                   |
| Hovering a quote highlights the quoted passage, without scrolling           | [Discussion #53876](https://github.com/pingdotgg/t3code/discussions/53876) |
| Passages a draft quotes stay softly tinted                                  | [Discussion #53876](https://github.com/pingdotgg/t3code/discussions/53876) |
| Double-click a word in a reply, or double-click and drag, cites it at once  | [Discussion #53876](https://github.com/pingdotgg/t3code/discussions/53876) |
| CLIProxyAPI `retry-after` cooldowns are recognized                          | [#53987](https://github.com/pingdotgg/t3code/pull/53987)                   |

Web client and server only. The desktop and mobile apps are unchanged.

## Build

Linux x64 or arm64, with `vp` (the repo's vite-plus toolchain), Rust 1.95+ and `patchelf`:

```sh
./babs-flavor-build.sh 0.1.16            # version = the tag the branch sits on
```

It writes `~/.cache/babs-flavor/t3-<version>-linux-<arch>.tar.gz` and smoke-tests it.

## Install

Extract the archive into its own directory, outside `~/.t3/runtime/versions` (`t3 update` prunes it), and start the server from there. Your official install stays as the rollback.

```sh
mkdir -p ~/.local/share/babs-flavor/0.1.16
tar -xzf ~/.cache/babs-flavor/t3-0.1.16-linux-x64.tar.gz -C ~/.local/share/babs-flavor/0.1.16
~/.local/share/babs-flavor/0.1.16/t3 serve
```

Back up `~/.t3/userdata/statev2.sqlite` before the first start on a new version: a newer server may migrate it.

#!/usr/bin/env bash
# Build the t3 CLI archive from this branch for this Linux machine.
# Usage: ./babs-flavor-build.sh <version> [output dir]   (version: the upstream tag the branch sits on, e.g. 0.1.16)
# Needs: vp (vite-plus), cargo with rustc 1.95+, patchelf. Output: <output dir, default ~/.cache/babs-flavor>/t3-<version>-linux-<arch>.tar.gz
set -euo pipefail

version="${1:?usage: $0 <version> [output dir]}"
out="$(readlink -m "${2:-$HOME/.cache/babs-flavor}")"
cd "$(dirname "$(readlink -f "$0")")"

case "$(uname -m)" in
  x86_64) arch=x64 target=x86_64-unknown-linux-gnu ;;
  aarch64) arch=arm64 target=aarch64-unknown-linux-gnu ;;
  *) echo "unsupported machine: $(uname -m)" >&2; exit 1 ;;
esac
for tool in vp cargo patchelf; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 1; }
done
git diff --quiet || { echo "working tree has changes; commit or stash them first" >&2; exit 1; }

# build-exe refuses any other Node than the one the root package.json pins.
node_version="$(sed -n 's/^ *"node": "\([0-9.]*\)".*/\1/p' package.json | head -1)"
run_node() { vp env exec --node "$node_version" node "$@"; }

work="$(mktemp -d -t babs-flavor.XXXXXX)"
# The version bump and the install rewrite tracked files; put them back however the build ends.
trap 'git checkout -q -- ":(glob)**/package.json" pnpm-lock.yaml; rm -rf "$work"' EXIT

vp i
run_node scripts/update-release-package-versions.ts "$version"

cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml --target "$target"
mkdir -p "$work/monitor/linux-$arch"
cp "native/resource-monitor/target/$target/release/t3-resource-monitor" "$work/monitor/linux-$arch/"

T3CODE_TELEMETRY_CHANNEL=dev vp run build:desktop:bundle
run_node apps/server/scripts/cli.ts build-exe

mkdir -p "$out"
run_node scripts/build-cli-archive.ts --platform linux --arch "$arch" --version "$version" \
  --resource-monitor-dir "$work/monitor" --output-dir "$out"
archive="$out/t3-$version-linux-$arch.tar.gz"
run_node scripts/smoke-cli-archive.ts --archive "$archive" --expect-version "$version"
echo "built $archive"

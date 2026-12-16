#!/usr/bin/env bash
# Build babs-flavor Linux artifacts (CLI archive and/or desktop AppImage).
# Runs inside an Ubuntu 24.04 Docker container by default to match upstream's glibc 2.39 ceiling.
# Usage: ./babs-flavor-build.sh [--cli] [--desktop] [--no-docker] <version> [output dir]
set -euo pipefail

readonly DEFAULT_OUT_DIR="${HOME}/.cache/babs-flavor"
readonly DEFAULT_DOCKER_CACHE_DIR="${XDG_CACHE_HOME:-${HOME}/.cache}/babs-flavor-docker"
readonly DOCKER_IMAGE="babs-flavor-builder:ubuntu24.04"
readonly RUST_VERSION="${BABS_FLAVOR_RUST_VERSION:-1.99.1}"

usage() {
  cat >&2 <<'EOF'
Usage: ./babs-flavor-build.sh [--cli] [--desktop] [--no-docker] <version> [output dir]

Options:
  --cli         Build the Linux CLI tarball (default when neither --cli nor --desktop is set)
  --desktop     Build the Linux desktop AppImage
  --no-docker   Build directly on the host instead of inside the Ubuntu 24.04 Docker builder
  -h, --help    Show this help

Examples:
  ./babs-flavor-build.sh 0.1.16
  ./babs-flavor-build.sh --desktop 0.1.16
  ./babs-flavor-build.sh --cli --desktop 0.1.16 /tmp/out

Version format:
  <version> is stamped as <version>+babs-flavor.<shortsha> unless it already contains "+".
EOF
}

die() {
  echo "error: $*" >&2
  exit 1
}

cleanup_build_ctx=""
cleanup_work=""
cleanup_repo=""
cleanup_manifest_backup=""

cleanup() {
  if [[ -n "$cleanup_manifest_backup" && -f "$cleanup_manifest_backup" && -n "$cleanup_repo" ]]; then
    tar -xf "$cleanup_manifest_backup" -C "$cleanup_repo"
  fi
  if [[ -n "$cleanup_work" && -d "$cleanup_work" ]]; then
    rm -rf "${cleanup_work:?}"
  fi
  if [[ -n "$cleanup_build_ctx" && -d "$cleanup_build_ctx" ]]; then
    rm -rf "${cleanup_build_ctx:?}"
  fi
}
trap cleanup EXIT

build_cli=false
build_desktop=false
use_docker=true
in_container=false
positional=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --cli) build_cli=true ;;
    --desktop) build_desktop=true ;;
    --no-docker) use_docker=false ;;
    --in-container) in_container=true; use_docker=false ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      positional+=("$@")
      break
      ;;
    -*)
      echo "error: unknown option: $1" >&2
      usage
      exit 2
      ;;
    *)
      positional+=("$1")
      ;;
  esac
  shift
done

if [[ ${#positional[@]} -lt 1 || ${#positional[@]} -gt 2 ]]; then
  usage
  exit 2
fi

if [[ "$build_cli" == false && "$build_desktop" == false ]]; then
  build_cli=true
fi

version="${positional[0]}"
out="$(readlink -m "${positional[1]:-${DEFAULT_OUT_DIR}}")"
script_dir="$(dirname "$(readlink -f "$0")")"
readonly version out script_dir

if [[ "$in_container" == false ]]; then
  cd "$script_dir"
fi

case "$(uname -m)" in
  x86_64)
    readonly arch="x64"
    readonly appimage_arch="x86_64"
    readonly rust_target="x86_64-unknown-linux-gnu"
    ;;
  aarch64)
    readonly arch="arm64"
    readonly appimage_arch="arm64"
    readonly rust_target="aarch64-unknown-linux-gnu"
    ;;
  *) die "unsupported machine: $(uname -m)" ;;
esac

read_node_version() {
  local node_ver
  node_ver="$(sed -n 's/^ *"node": "\([0-9.]*\)".*/\1/p' package.json | head -1)"
  [[ -n "$node_ver" ]] || die "could not read engines.node from package.json"
  printf '%s\n' "$node_ver"
}

read_vp_version() {
  local vp_ver
  vp_ver="$(sed -nE 's/^  vite-plus: ([0-9][^ ]*)$/\1/p' pnpm-workspace.yaml | head -1)"
  [[ -n "$vp_ver" ]] || die "could not read vite-plus version from pnpm-workspace.yaml"
  printf '%s\n' "$vp_ver"
}

resolve_build_version() {
  local raw="$1"
  if [[ "$raw" == *+* ]]; then
    printf '%s\n' "$raw"
    return
  fi
  local short_sha
  short_sha="$(git rev-parse --short=7 HEAD)"
  [[ -n "$short_sha" ]] || die "could not resolve git short SHA"
  printf '%s+babs-flavor.%s\n' "$raw" "$short_sha"
}

run_in_docker() {
  command -v docker >/dev/null || die "missing tool: docker (or pass --no-docker)"
  command -v git >/dev/null || die "missing tool: git"

  # Docker clones HEAD, so fail if tracked app/server sources have uncommitted edits.
  if ! git diff --quiet -- . ':!babs-flavor-build.sh' ':!babs-flavor.Dockerfile' ':!BABS-FLAVOR.md' \
    || ! git diff --cached --quiet -- . ':!babs-flavor-build.sh' ':!babs-flavor.Dockerfile' ':!BABS-FLAVOR.md'; then
    die "working tree has uncommitted changes; commit or stash them first"
  fi

  local node_version vp_version commit_hash build_version build_timestamp git_common_dir
  node_version="$(read_node_version)"
  vp_version="$(read_vp_version)"
  commit_hash="$(git rev-parse --short=12 HEAD)"
  build_version="$(resolve_build_version "$version")"
  build_timestamp="$(date -u +%Y-%m-%dT%H:%M:%S+00:00)"
  git_common_dir="$(git rev-parse --path-format=absolute --git-common-dir)"

  local dockerfile="${script_dir}/babs-flavor.Dockerfile"
  [[ -f "$dockerfile" ]] || die "missing Dockerfile: ${dockerfile}"

  cleanup_build_ctx="$(mktemp -d -t babs-flavor-docker-ctx.XXXXXX)"

  docker build \
    -f "$dockerfile" \
    -t "$DOCKER_IMAGE" \
    --build-arg "RUST_VERSION=${RUST_VERSION}" \
    --build-arg "VP_VERSION=${vp_version}" \
    --build-arg "NODE_VERSION=${node_version}" \
    --build-arg "BUILD_TIMESTAMP=${build_timestamp}" \
    --build-arg "COMMIT_HASH=${commit_hash}" \
    --build-arg "VERSION=${build_version}" \
    "$cleanup_build_ctx"

  mkdir -p "$out" "$DEFAULT_DOCKER_CACHE_DIR"

  local docker_args=(
    run --rm
    --user "$(id -u):$(id -g)"
    --shm-size=1g
    -e "HOME=/cache/home"
    -e "XDG_CACHE_HOME=/cache/xdg-cache"
    -e "XDG_DATA_HOME=/cache/xdg-data"
    -e "XDG_CONFIG_HOME=/cache/xdg-config"
    -e "CARGO_HOME=/cache/cargo"
    -e "VP_HOME=/cache/vite-plus"
    -e "pnpm_config_store_dir=/cache/pnpm-store"
    -e "pnpm_config_cache_dir=/cache/pnpm-cache"
    -e "ELECTRON_CACHE=/cache/electron"
    -e "ELECTRON_BUILDER_CACHE=/cache/electron-builder"
    -e "BABS_FLAVOR_HOST_OUT=${out}"
    -v "${script_dir}:/src:ro"
    -v "${DEFAULT_DOCKER_CACHE_DIR}:/cache"
    -v "${out}:/out"
  )

  # Worktrees store their gitdir inside the main repo's .git; mount it read-only at the same path.
  if [[ "$git_common_dir" != "${script_dir}/.git" ]]; then
    docker_args+=(-v "${git_common_dir}:${git_common_dir}:ro")
  fi

  local container_cmd=(bash /src/babs-flavor-build.sh --in-container)
  if [[ "$build_cli" == true ]]; then container_cmd+=(--cli); fi
  if [[ "$build_desktop" == true ]]; then container_cmd+=(--desktop); fi
  container_cmd+=("$build_version" /out)

  docker "${docker_args[@]}" "$DOCKER_IMAGE" "${container_cmd[@]}"
}

seed_container_vp_home() {
  local seed_dir="/opt/vite-plus-seed"
  local seed_ver="" current_ver=""
  if [[ -f "${seed_dir}/.seed-version" ]]; then
    seed_ver="$(cat "${seed_dir}/.seed-version")"
  fi
  if [[ -f "${VP_HOME}/.seed-version" ]]; then
    current_ver="$(cat "${VP_HOME}/.seed-version")"
  fi

  if [[ ! -x "${VP_HOME}/bin/vp" || "$seed_ver" != "$current_ver" ]]; then
    rm -rf "${VP_HOME:?}"
    mkdir -p "$VP_HOME"
    cp -a "${seed_dir}/." "${VP_HOME}/"
    local link target_link
    while IFS= read -r -d '' link; do
      target_link="$(readlink "$link")"
      if [[ "$target_link" == "${seed_dir}"/* ]]; then
        ln -sfn "${VP_HOME}${target_link#"${seed_dir}"}" "$link"
      fi
    done < <(find "$VP_HOME" -maxdepth 2 -type l -print0)
  fi
  export PATH="${VP_HOME}/bin:/opt/cargo/bin:${PATH}"
}

run_build() {
  local work repo_dir
  if [[ "$in_container" == true ]]; then
    work="$(mktemp -d /work/run.XXXXXX)"
    mkdir -p "${work}/tmp"
    export TMPDIR="${work}/tmp"
  else
    work="$(mktemp -d -t babs-flavor.XXXXXX)"
  fi
  cleanup_work="$work"

  if [[ "$in_container" == true ]]; then
    mkdir -p /cache/home /cache/xdg-cache /cache/xdg-data /cache/xdg-config \
      /cache/cargo /cache/pnpm-store /cache/pnpm-cache \
      /cache/electron /cache/electron-builder /cache/rust-target
    seed_container_vp_home

    repo_dir="${work}/repo"
    git -c safe.directory='*' clone --shared --no-checkout /src "$repo_dir"
    git -C "$repo_dir" sparse-checkout set --no-cone '/*' '!/.repos/'
    git -C "$repo_dir" checkout --detach HEAD
    cd "$repo_dir"

    # Reuse Cargo release artifacts across container runs.
    local crate
    for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
      mkdir -p "/cache/rust-target/${crate}"
      ln -sfn "/cache/rust-target/${crate}" "native/${crate}/target"
    done
  else
    repo_dir="$script_dir"
    cleanup_repo="$repo_dir"
    cd "$repo_dir"
    if ! git diff --quiet || ! git diff --cached --quiet; then
      die "working tree has changes; commit or stash them first"
    fi

    # Back up tracked manifests rewritten by vp i / version bump and restore on EXIT.
    cleanup_manifest_backup="${work}/manifests.tar"
    git ls-files -z -- ':(glob)**/package.json' pnpm-lock.yaml \
      | tar --null -T - -cf "$cleanup_manifest_backup"
  fi

  local required_tools=(vp cargo)
  if [[ "$build_cli" == true ]]; then
    required_tools+=(patchelf)
  fi
  if [[ "$build_desktop" == true ]]; then
    required_tools+=(cc make pkg-config xvfb-run)
  fi
  local tool
  for tool in "${required_tools[@]}"; do
    command -v "$tool" >/dev/null || die "missing tool: ${tool}"
  done
  if [[ "$build_desktop" == true ]]; then
    pkg-config --exists libsecret-1 || die "missing library: libsecret-1-dev"
    if ! command -v magick >/dev/null && ! command -v convert >/dev/null; then
      die "missing tool: imagemagick (magick or convert)"
    fi
  fi

  # build-exe refuses any other Node than the one the root package.json pins.
  local node_version build_version
  node_version="$(read_node_version)"
  build_version="$(resolve_build_version "$version")"
  run_node() { vp env exec --node "$node_version" node "$@"; }

  vp i
  run_node scripts/update-release-package-versions.ts "$build_version"

  APP_VERSION="$build_version" T3CODE_TELEMETRY_CHANNEL=dev vp run build:desktop:bundle
  mkdir -p "$out"

  local reuse_monitor=false
  if [[ "$build_cli" == true ]]; then
    cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml --target "$rust_target"
    mkdir -p "${work}/monitor/linux-${arch}"
    cp "native/resource-monitor/target/${rust_target}/release/t3-resource-monitor" "${work}/monitor/linux-${arch}/"
    reuse_monitor=true

    APP_VERSION="$build_version" run_node apps/server/scripts/cli.ts build-exe
    run_node scripts/build-cli-archive.ts --platform linux --arch "$arch" --version "$build_version" \
      --resource-monitor-dir "${work}/monitor" --output-dir "$out"

    local archive="${out}/t3-${build_version}-linux-${arch}.tar.gz"
    run_node scripts/smoke-cli-archive.ts --archive "$archive" --expect-version "$build_version"
    echo "built ${BABS_FLAVOR_HOST_OUT:-${out}}/$(basename "$archive")"
  fi

  if [[ "$build_desktop" == true ]]; then
    local desktop_stage_out="${work}/desktop-out"
    mkdir -p "$desktop_stage_out"

    T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR="$reuse_monitor" \
      run_node scripts/build-desktop-artifact.ts \
        --platform linux \
        --target AppImage \
        --arch "$arch" \
        --build-version "$build_version" \
        --output-dir "$desktop_stage_out" \
        --skip-build

    local appimages=()
    local f
    for f in "${desktop_stage_out}"/*.AppImage; do
      if [[ -f "$f" ]]; then
        appimages+=("$f")
      fi
    done
    if [[ ${#appimages[@]} -ne 1 ]]; then
      die "expected 1 AppImage in ${desktop_stage_out}, found ${#appimages[@]}"
    fi

    # electron-builder strips SemVer +build metadata from artifactName, so stamp the delivered name here.
    local appimage_name appimage_out
    appimage_name="T3-Code-${build_version}-${appimage_arch}.AppImage"
    appimage_out="${out}/${appimage_name}"
    cp "${appimages[0]}" "$appimage_out"
    chmod +x "$appimage_out"

    mkdir -p "${work}/appimage-extract"
    (cd "${work}/appimage-extract" && "$appimage_out" --appimage-extract >/dev/null)
    env -u ELECTRON_RUN_AS_NODE xvfb-run -a vp env exec --node "$node_version" node scripts/smoke-desktop-app.ts \
      --executable "${work}/appimage-extract/squashfs-root/t3code" \
      --artifacts-dir "${work}/desktop-launch-check"

    echo "built ${BABS_FLAVOR_HOST_OUT:-${out}}/${appimage_name}"
  fi
}

if [[ "$use_docker" == true ]]; then
  run_in_docker
else
  run_build
fi

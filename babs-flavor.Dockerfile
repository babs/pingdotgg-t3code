# syntax=docker/dockerfile:1
FROM ubuntu:24.04

ARG RUST_VERSION="1.99.1"
ARG VP_VERSION="1.9.0"
ARG NODE_VERSION="26.14.0"

ENV DEBIAN_FRONTEND=noninteractive \
    RUSTUP_HOME=/opt/rustup \
    CARGO_HOME=/opt/cargo \
    VP_HOME=/opt/vite-plus-seed \
    PATH="/opt/cargo/bin:/opt/vite-plus-seed/bin:${PATH}"

RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential \
      ca-certificates \
      curl \
      git \
      imagemagick \
      libasound2t64 \
      libatomic1 \
      libgbm1 \
      libgtk-3-0t64 \
      libnss3 \
      libsecret-1-dev \
      libxss1 \
      libxtst6 \
      patchelf \
      pkg-config \
      python3 \
      xvfb \
      xz-utils \
    && rm -rf /var/lib/apt/lists/*

# Install Rust in /opt/rustup so any runtime UID can use it read-only.
RUN curl -fsSL https://sh.rustup.rs \
      | sh -s -- -y --no-modify-path --profile minimal --default-toolchain "${RUST_VERSION}" \
    && rustc --version \
    && cargo --version \
    && chmod -R a+rX /opt/rustup /opt/cargo

# Seed Vite+ and the pinned Node runtime; the build script copies this once into the writable cache.
RUN VP_NODE_MANAGER=yes VP_VERSION="${VP_VERSION}" VP_HOME=/opt/vite-plus-seed \
      bash -c 'curl -fsSL https://vite.plus | bash' \
    && /opt/vite-plus-seed/bin/vp env use "${NODE_VERSION}" \
    && printf '%s-%s\n' "${VP_VERSION}" "${NODE_VERSION}" > /opt/vite-plus-seed/.seed-version \
    && chmod -R a+rX /opt/vite-plus-seed

RUN mkdir -p /cache /work /out && chmod 1777 /cache /work /out

ARG BUILD_TIMESTAMP="1970-01-01T00:00:00+00:00"
ARG COMMIT_HASH="00000000-dirty"
ARG PROJECT_URL="https://github.com/babs/pingdotgg-t3code"
ARG VERSION="v0.0.0"

LABEL org.opencontainers.image.source=${PROJECT_URL}
LABEL org.opencontainers.image.created=${BUILD_TIMESTAMP}
LABEL org.opencontainers.image.version=${VERSION}
LABEL org.opencontainers.image.revision=${COMMIT_HASH}

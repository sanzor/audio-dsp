# syntax=docker/dockerfile:1
# Pinned to bookworm to match the runtime stage below: the binary and the
# toolchain copied into the runtime are linked against the builder's glibc.
# Unpinned `rust:slim` follows Debian stable (trixie) and the binary then
# fails on bookworm with "GLIBC_2.39 not found".
FROM rust:slim-bookworm AS builder
WORKDIR /app

# Install system dependencies required for compilation
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config libasound2-dev alsa-utils libssl-dev libudev-dev \
    libx11-dev libxcb1-dev libxrandr-dev libxi-dev build-essential \
 && rm -rf /var/lib/apt/lists/*

# Ensure pkg-config can find system .pc files
ENV PKG_CONFIG_PATH=/usr/lib/x86_64-linux-gnu/pkgconfig
ENV PKG_CONFIG_LIBDIR=/usr/lib/x86_64-linux-gnu/pkgconfig

# (Optional sanity check — you can remove this later)
RUN find /usr -name alsa.pc && pkg-config --exists alsa && echo "✅ ALSA found" || (echo "❌ ALSA missing" && exit 1)

# Enforce Rust toolchain from your pinned file
COPY backend/rust-toolchain.toml ./
RUN RUST_VERSION=$(grep channel rust-toolchain.toml | cut -d '"' -f2) && \
    rustup toolchain install "$RUST_VERSION" && \
    rustup default "$RUST_VERSION" && \
    rustc --version

# Build context is the repo root (see /.dockerignore, an allowlist).
# Copy the full workspace (no caching layers)
COPY backend/ .
# `sqlx::migrate!("../../database/audio_db/migrations")` in api/src/main.rs
# embeds the migrations at compile time, relative to /app/api.
COPY database/audio_db/migrations /database/audio_db/migrations

# Build your main crate
RUN cargo build --release -p api

# --- Runtime stage ---
FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates build-essential && rm -rf /var/lib/apt/lists/*

# The API process compiles creator-submitted Rust source to wasm32-unknown-unknown
# in-process (see backend/api/src/transform_drafts/processor/build_job.rs). This reuses the
# builder stage's already-installed pinned toolchain instead of re-downloading it.
# v1 tradeoff: compiles run in the same container as the API (no separate
# resource-capped/network-isolated compiler service yet) — see agents/architecture.md.
COPY --from=builder /usr/local/rustup /usr/local/rustup
COPY --from=builder /usr/local/cargo /usr/local/cargo
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN rustup target add wasm32-unknown-unknown

# Ship the transform SDK crate and pre-build it once so the first real compile
# job already hits a warm shared target dir. Builder's `cargo build -p api`
# above already pulled serde/serde_json/once_cell into CARGO_HOME's registry
# cache (transform-sdk's deps mirror api's), so this needs no network.
# These set the `transforms` config section (backend/api/src/config/transforms_config.rs)
# to this image's layout; `__` separates nesting levels.
COPY --from=builder /app/transform-sdk /opt/transform-sdk
ENV APP__TRANSFORMS__BUILD__SDK_PATH=/opt/transform-sdk
ENV APP__TRANSFORMS__BUILD__CARGO_TARGET_DIR=/opt/transform-sdk/target
RUN cd /opt/transform-sdk && \
    CARGO_TARGET_DIR=/opt/transform-sdk/target cargo build --release --target wasm32-unknown-unknown --offline
ENV APP__TRANSFORMS__BUILD__BUILD_WORKDIR=/tmp/audio-dsp-builds

# Creator source is attacker-controlled and rustc reads files at compile
# time, so cargo runs as its own unprivileged user (see build_job_config.rs).
# The API stays root so it can switch to that uid. A different uid can't read
# /proc/1/environ (the API's secrets) or anything the API keeps private.
# The compile user gets its own CARGO_HOME (a copy of the pre-fetched
# registry) and owns the shared target dir. The toolchain in RUSTUP_HOME and
# the SDK source stay root-owned and read-only to it.
# An existing `transform-cargo-target` volume from before this change is
# root-owned and must be recreated (docker volume rm).
ARG TRANSFORM_COMPILE_UID=10001
RUN groupadd --system --gid ${TRANSFORM_COMPILE_UID} transform-builder && \
    useradd --system --uid ${TRANSFORM_COMPILE_UID} --gid ${TRANSFORM_COMPILE_UID} \
      --no-create-home --shell /usr/sbin/nologin transform-builder && \
    mkdir -p /opt/transform-cargo-home && \
    cp -r /usr/local/cargo/registry /opt/transform-cargo-home/registry && \
    chown -R transform-builder:transform-builder /opt/transform-cargo-home /opt/transform-sdk/target
ENV APP__TRANSFORMS__BUILD__CARGO_HOME=/opt/transform-cargo-home
ENV APP__TRANSFORMS__COMPILE_USER__UID=${TRANSFORM_COMPILE_UID}
ENV APP__TRANSFORMS__COMPILE_USER__GID=${TRANSFORM_COMPILE_UID}

WORKDIR /app
COPY --from=builder /app/target/release/api /usr/local/bin/app
COPY backend/api/config /app/config
ENV APP_CONFIG_PATH=/app

EXPOSE 3080
ENTRYPOINT ["app"]

FROM mirror.gcr.io/library/rust:1-bookworm@sha256:e8e9a26557403bec5a37ba8b0c3f57ec0992f984ade7dee820071ab418a86b85 AS wasm
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
RUN rustup target add wasm32-unknown-unknown \
  && cargo install wasm-bindgen-cli --locked --version "$(sed -n 's/^wasm-bindgen = "=\(.*\)"/\1/p' Cargo.toml)"
COPY apps/api apps/api
COPY apps/copilot apps/copilot
COPY packages packages
RUN bash packages/wasm/scripts/build.sh

FROM mirror.gcr.io/library/node:26.15.0-bookworm@sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255 AS web
WORKDIR /build
RUN npm install --global --no-fund --no-audit pnpm@10.33.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/wasm/package.json packages/wasm/
RUN pnpm --filter @habits/web... install --frozen-lockfile --ignore-scripts
COPY tsconfig.json ./
COPY apps/web apps/web
COPY packages/contracts/tsconfig.json packages/contracts/
COPY packages/contracts/ts packages/contracts/ts
COPY packages/wasm/tsconfig.json packages/wasm/
COPY packages/wasm/ts packages/wasm/ts
COPY --from=wasm /build/packages/wasm/pkg packages/wasm/pkg
RUN HABITS_SERVER=1 pnpm --filter @habits/web build && chmod -R a+rX apps/web/dist

FROM mirror.gcr.io/library/rust:1-bookworm@sha256:e8e9a26557403bec5a37ba8b0c3f57ec0992f984ade7dee820071ab418a86b85 AS api
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY apps/api apps/api
COPY apps/copilot apps/copilot
COPY packages packages
RUN cargo build --locked --release --no-default-features -p habits-api -p habits-database --bin server --bin migrate --bin opaque-setup

FROM mirror.gcr.io/library/debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c
WORKDIR /app
COPY --chmod=0444 LICENSE ./
COPY --from=api --chmod=0555 /build/target/release/server /build/target/release/migrate /build/target/release/opaque-setup /usr/local/bin/
COPY --from=web /build/apps/web/dist web
ENV ENVIRONMENT=production HOST=0.0.0.0 PORT=3000 WEB_ROOT=/app/web
USER 65532:65532
EXPOSE 3000
CMD ["server"]

# Dependency Review

Run `make audit` when changing the lockfiles. It checks both Cargo workspaces against [`deny.toml`](../deny.toml) and runs `pnpm audit --prod`. The Security workflow runs the same checks weekly. Run `pnpm audit` to include development tools. New versions follow the [seven-day cooldown](./dependency-updates.md). Review the results again when RSAuth, Tauri, Bruno or markdownlint updates. The F7 review found no production JavaScript or native Rust vulnerability advisories.

## Hosted Rust

- `crypto-bigint` 0.5.5 (RUSTSEC-2026-0387) comes through OPAQUE. [RSAuth's provider decision](https://github.com/atb00ker/rsauth/blob/a9a58dbf7df49645a9029dc4f34cbd503c69746e/docs/adr/011-opaque-password-authentication.md) explains why its Ristretto-only configuration does not use the affected arithmetic.
- `curve25519-dalek` 4.1.3 (RUSTSEC-2026-0620) is also in the provider stack. Its affected AVX-512 backend requires nightly Rust. The image and CI use stable Rust. Keep the provider and client compatible and move to patched major versions through RSAuth.

Both advisories are accepted in `deny.toml` with a reason and a review date of 2027-03-20. Unmaintained crates fail the audit only as direct dependencies. In the native workspace, `chrono`, `zbus_names`, `zvariant` and `zvariant_derive` arrive through Tauri. Track supported replacements there.

## Development Tools

Bruno's request library uses a scoped update to `ws` 8.23.0. The following advisories remain in development dependencies. The current parent tools constrain the patched versions outside their supported ranges. Use trusted collections and repository files only and update the parent packages when compatible releases land.

| Tool | Dependency | Advisory |
| --- | --- | --- |
| Bruno CLI | uuid | GHSA-w5hq-g745-h8pq |
| Bruno CLI | @faker-js/faker | GHSA-qxc2-j82w-r537 |
| Bruno CLI | csv-parse | GHSA-8cw4-87c7-c6xx |
| Bruno CLI | minimatch | GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 |
| Bruno CLI | glob | GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g |
| Bruno CLI | css-what | GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff |
| markdownlint-cli | katex | GHSA-238p-pmpm-9mq7 |

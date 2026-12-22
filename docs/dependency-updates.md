# Dependency Updates

Routine dependency updates wait at least seven full days after the upstream release, so a compromised or broken release is likely pulled before it reaches a lock file. A verified Critical CVE fix skips the wait. The shared procedure is the [DotMCP dependency updates skill](https://github.com/atb00ker/dotmcp/blob/main/development/skills/dependency-updates/SKILL.md).

## Where the Cooldown Lives

| Tool | Setting | Covers |
| --- | --- | --- |
| Dependabot | `cooldown: default-days: 7` on every ecosystem in [`.github/dependabot.yml`](../.github/dependabot.yml) | npm, both Cargo workspaces, GitHub Actions, the API image and the Compose image |
| pnpm | `minimumReleaseAge: 10080` (minutes) in [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) | `pnpm install`, `pnpm update`, `make update` and `make update-latest` |
| Cargo | No setting on stable Cargo | `cargo update` in `make update` and `make update-latest` resolves the newest release, so check the merge rule below by hand |

## Merging a Routine Update

1. Find the upstream publication time of each new version, including versions that appear only in a lock file. For a grouped PR, the newest version sets the date. The PR's creation date does not count.
2. Keep the PR open until that version is seven full days old. Note the next eligible date on the PR when it is known.
3. Read the release notes and the manifest and lock file diff. Run `make check` and, for any Rust or npm change, `make audit`. Investigate unexpected new packages, integrity changes and failing checks before merging.

After a local `make update`, look up the publication time of every crate version that changed in `Cargo.lock` (crates.io lists it on each version page). Revert any crate younger than seven days with `cargo update -p <crate> --precise <older version>`.

## Expediting a Critical Fix

A fix skips the wait only when the advisory is rated Critical and the repository uses an affected version.

1. Link the official advisory (GitHub Security Advisory, RustSec or the vendor's notice) in the PR. Record the affected range, the fixed version and how the vulnerable path was checked.
2. Update only the affected package to the smallest fixed version. Leave unrelated upgrades on the routine schedule.
3. Dependabot security updates ignore the cooldown, so their PRs arrive at once. For a local pnpm update, add the package to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` for that one update and remove the entry in the same PR. Cargo needs no exception.
4. Run `make check` and `make audit`. Name any check that could not run in the PR.

## Verifying the Policy

- `pnpm add <package>@<version>` with a version younger than seven days fails with a minimum release age error; an older version installs.
- Dependabot's version update PRs show no release younger than seven days; its security update PRs show the fixed release at once.
- The weekly Security workflow (`cargo deny`, `pnpm audit --prod`) reports advisories that land after a merge, which starts the Critical path above.

## Accepted Advisories

Run `make audit` when changing the lockfiles. It checks both Cargo workspaces against [`deny.toml`](../deny.toml) and runs `pnpm audit --prod`. The Security workflow runs the same checks weekly. Run `pnpm audit` to include development tools. Review the results again when RSAuth, Tauri, Bruno or markdownlint updates. The F7 review found no production JavaScript or native Rust vulnerability advisories.

### Hosted Rust

- `crypto-bigint` 0.5.5 (RUSTSEC-2026-0387) comes through OPAQUE. [RSAuth's provider decision](https://github.com/atb00ker/rsauth/blob/a9a58dbf7df49645a9029dc4f34cbd503c69746e/docs/adr/011-opaque-password-authentication.md) explains why its Ristretto-only configuration does not use the affected arithmetic.
- `curve25519-dalek` 4.1.3 (RUSTSEC-2026-0620) is also in the provider stack. Its affected AVX-512 backend requires nightly Rust. The image and CI use stable Rust. Keep the provider and client compatible and move to patched major versions through RSAuth.

Both advisories are accepted in `deny.toml` with a reason and a review date of 2027-03-20. Unmaintained crates fail the audit only as direct dependencies. In the native workspace, `chrono`, `zbus_names`, `zvariant` and `zvariant_derive` arrive through Tauri. Track supported replacements there.

### Development Tools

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

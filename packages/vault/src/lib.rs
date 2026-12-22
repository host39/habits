//! RSAuth's vault bindings, built here because `@rsauth/vault` installs from git without its
//! WebAssembly module (`packages/wasm/scripts/build.sh`). Habits has no cryptography of its own.

pub use rsauth_vault_wasm::*;

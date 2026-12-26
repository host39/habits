//! Copilot loads this module on the device. Only tool results leave the module.
#[cfg(target_arch = "wasm32")]
mod plugin;
#[cfg(any(test, target_arch = "wasm32"))]
mod records;

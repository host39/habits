# The Tauri apps (`apps/dap`, `apps/apk`, `apps/ios`) and `packages/native` are their own
# Cargo workspace (`packages/native/README.md`): the root targets never build them, since they need
# WebKitGTK, the Android NDK, or Xcode. `scripts/create-project.mjs --no-native` removes this file.

.PHONY: desktop apk native-check dev-desktop desktop-window

NATIVE := packages/native
ANDROID_TARGETS ?= aarch64

desktop: wasm
	HABITS_NATIVE=1 pnpm --filter @habits/web build
	pnpm --filter @habits/dap tauri build

# `tauri android init` writes the Android Studio project to `apps/apk/gen/android` the first time;
# commit it once you change it (permissions, Kotlin plugins, signing).
apk: wasm
	HABITS_NATIVE=1 pnpm --filter @habits/web build
	test -d apps/apk/gen/android || pnpm --filter @habits/apk tauri android init --ci
	pnpm --filter @habits/apk tauri android build --debug --apk --target $(ANDROID_TARGETS)

native-check:
	mkdir -p apps/web/dist
	cargo fmt --manifest-path $(NATIVE)/Cargo.toml --all -- --check
	cargo clippy --manifest-path $(NATIVE)/Cargo.toml --workspace --all-targets -- -D warnings
	cargo test --manifest-path $(NATIVE)/Cargo.toml --workspace

dev-desktop: wasm
	$(MAKE) --no-print-directory -j 2 dev-web desktop-window

desktop-window:
	pnpm --filter @habits/dap tauri dev

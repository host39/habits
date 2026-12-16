//! Habits for Android (`apps/apk/README.md`): the web app in a Tauri 2 web view, with the shared
//! commands and setup from `packages/native`.

use habits_native::commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    habits_native::logging();
    let result = tauri::Builder::default()
        .setup(|app| {
            habits_native::show(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![commands::app_info])
        .run(tauri::generate_context!());
    if let Err(error) = result {
        tracing::error!(error = %error, "native.app.failed");
        std::process::exit(1);
    }
}

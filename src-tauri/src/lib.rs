mod model;
use model::{
    DeviceStatus, FailureStage, LightingRequest, SyncError, SyncResult, TopKeymapRequest,
    TopMapping,
};
mod commands;
#[cfg(windows)]
mod device;
mod macro_codec;
mod protocol;
mod session;
mod transport;

mod keymap_recovery;
mod lighting;
mod macro_plan;
mod macro_sync;
#[cfg(test)]
mod macro_transaction;
mod macro_transport;
mod profile_export;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));
    builder
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !commands::WRITES.close() {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_device_status,
            commands::apply_lighting,
            commands::replace_top_keymap,
            commands::sync_macros,
            profile_export::export_profile
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Keyboard Hub");
}

#[cfg(not(windows))]
mod device {
    use super::{commands::Operation, DeviceStatus, SyncError, SyncResult};
    use std::time::Instant;
    pub(super) fn write(_: u32, _: Operation, _: Instant) -> Result<SyncResult, SyncError> {
        Err(SyncError::not_sent("当前平台不支持设备同步"))
    }
    pub fn find_keyboard() -> DeviceStatus {
        DeviceStatus::unavailable("当前版本仅支持 Windows USB 设备枚举")
    }
}

#[cfg(all(test, windows))]
mod device_hardware_tests;

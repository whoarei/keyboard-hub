mod model;
use model::{
    DeviceStatus, FailureStage, LightingRequest, SyncError, SyncResult, TopKeymapRequest,
    TopMapping,
};
mod backend;
mod commands;
#[cfg(test)]
mod contract_tests;
#[cfg(windows)]
mod device;
mod macro_codec;
mod protocol;
mod session;
#[cfg(test)]
mod simulated;
mod transport;

mod keymap_recovery;
mod lighting;
mod macro_plan;
mod macro_sync;
#[cfg(test)]
mod macro_transaction;
mod macro_transport;
mod profile_export;
#[cfg(windows)]
mod updates;

fn configure<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    driver: impl backend::Backend,
) -> tauri::Builder<R> {
    #[cfg(windows)]
    let builder = builder.manage(updates::Updates::default());
    builder
        .manage(commands::Service::new(driver))
        .invoke_handler(tauri::generate_handler![
            commands::get_device_status,
            commands::apply_lighting,
            commands::replace_top_keymap,
            commands::sync_macros,
            profile_export::export_profile,
            #[cfg(windows)]
            updates::check_for_update,
            #[cfg(windows)]
            updates::restore_update,
            #[cfg(windows)]
            updates::download_update,
            #[cfg(windows)]
            updates::cancel_update,
            #[cfg(windows)]
            updates::install_update,
            #[cfg(windows)]
            updates::open_update_page
        ])
}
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
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    configure(builder, device::native())
        .on_window_event(|window, event| {
            use tauri::Manager;
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !window.state::<commands::Service>().gate.close() {
                    api.prevent_close();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("failed to start Keyboard Hub");
}

#[cfg(not(windows))]
mod device {
    use super::{commands::Operation, DeviceStatus, SyncError, SyncResult};
    use std::time::Instant;
    struct Unsupported;
    pub(super) fn native() -> impl crate::backend::Backend {
        Unsupported
    }
    impl crate::backend::Backend for Unsupported {
        fn write(&self, _: u32, _: Operation, _: Instant) -> Result<SyncResult, SyncError> {
            Err(SyncError::not_sent("当前平台不支持设备同步"))
        }
        fn status(&self) -> DeviceStatus {
            DeviceStatus::unavailable("当前版本仅支持 Windows USB 设备枚举")
        }
    }
}

#[cfg(all(test, windows))]
mod device_hardware_tests;

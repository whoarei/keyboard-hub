use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU8, Ordering};
use std::time::{Duration, Instant};

static LIGHTING_LOCK: Mutex<()> = Mutex::new(());
// Keep the window open while the worker actually owns a macro write, even if
// the frontend has timed out. Forced process termination can still interrupt it.
const APP_IDLE: u8 = 0;
const MACRO_WRITING: u8 = 1;
const APP_CLOSING: u8 = 2;
static MACRO_WRITE_STATE: AtomicU8 = AtomicU8::new(APP_IDLE);

fn try_begin_macro(state: &AtomicU8) -> bool {
    state.compare_exchange(APP_IDLE, MACRO_WRITING, Ordering::AcqRel, Ordering::Acquire).is_ok()
}

fn try_begin_close(state: &AtomicU8) -> bool {
    match state.compare_exchange(APP_IDLE, APP_CLOSING, Ordering::AcqRel, Ordering::Acquire) {
        Ok(_) | Err(APP_CLOSING) => true,
        Err(_) => false,
    }
}

struct MacroWriteGuard;
impl Drop for MacroWriteGuard {
    fn drop(&mut self) {
        MACRO_WRITE_STATE.store(APP_IDLE, Ordering::Release);
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LightingRequest {
    mode: String,
    brightness: u8,
    speed: u8,
    red: u8,
    green: u8,
    blue: u8,
    random_color: bool,
    direction: u8,
}

#[derive(Debug, Serialize)]
pub struct LightingResult {
    applied: bool,
    readback_verified: bool,
    message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopMapping {
    key_index: u8,
    usage: u8,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopKeymapRequest {
    mappings: Vec<TopMapping>,
}

#[tauri::command]
async fn replace_top_keymap(request: TopKeymapRequest) -> Result<LightingResult, String> {
    keymap_recovery::validate(&request.mappings)?;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let deadline = Instant::now() + Duration::from_secs(8);
    std::thread::spawn(move || {
        let _lock = match LIGHTING_LOCK.try_lock() {
            Ok(lock) => lock,
            Err(_) => {
                let _ = tx.send(Err("另一个设备同步正在进行".to_string()));
                return;
            }
        };
        let _ = tx.send(device::replace_top_keymap(request, deadline));
    });
    tauri::async_runtime::spawn_blocking(move || match rx.recv_timeout(Duration::from_secs(9)) {
        Ok(result) => result,
        Err(_) => Err("Top 层同步超时或线程异常；设备状态未知，请检查键盘".to_string()),
    })
    .await
    .map_err(|_| "Top 层同步任务异常；设备状态未知".to_string())?
}

#[tauri::command]
async fn sync_macros(request: macro_plan::MacroPlanRequest) -> Result<LightingResult, String> {
    // Construct and validate both entire tables from the same immutable snapshot
    // before opening the device or starting either transaction.
    let prepared = macro_plan::prepare(&request)?;
    if !try_begin_macro(&MACRO_WRITE_STATE) {
        return Err("程序正在关闭或另一个宏同步仍在进行".to_string());
    }
    let active = MacroWriteGuard;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let deadline = Instant::now() + Duration::from_secs(15);
    std::thread::spawn(move || {
        let _active = active;
        let _lock = match LIGHTING_LOCK.try_lock() {
            Ok(lock) => lock,
            Err(_) => {
                let _ = tx.send(Err("另一个设备同步正在进行".to_string()));
                return;
            }
        };
        let _ = tx.send(device::sync_macro_plan(prepared, deadline));
    });
    tauri::async_runtime::spawn_blocking(move || match rx.recv_timeout(Duration::from_secs(16)) {
        Ok(result) => result,
        Err(_) => Err("宏同步超时或线程异常；宏表和基础层状态未知，后台操作可能仍在进行，请勿重试，等待操作结束后再关闭程序".to_string()),
    }).await.map_err(|_| "宏同步任务异常；设备状态未知".to_string())?
}

#[tauri::command]
async fn apply_lighting(request: LightingRequest) -> Result<LightingResult, String> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let deadline = Instant::now() + Duration::from_secs(4);
    std::thread::spawn(move || {
        let _lock = match LIGHTING_LOCK.try_lock() {
            Ok(lock) => lock,
            Err(_) => {
                let _ = tx.send(Err("另一个灯效同步正在进行".to_string()));
                return;
            }
        };
        let result = device::apply_lighting(request, deadline);
        let _ = tx.send(result);
    });
    tauri::async_runtime::spawn_blocking(move || match rx.recv_timeout(Duration::from_secs(5)) {
        Ok(result) => result,
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
            Err("灯效同步超时；设备状态未知，请等待设备恢复并重新检测，勿重复发送".to_string())
        }
        Err(_) => Err("灯效同步线程异常；设备状态未知".to_string()),
    })
    .await
    .map_err(|_| "灯效同步任务异常；设备状态未知".to_string())?
}

mod protocol;

mod macro_codec;

#[cfg(test)]
mod macro_transaction;

mod macro_plan;

mod macro_transport;

mod macro_sync;

mod lighting;

mod keymap_recovery;

mod profile_export;

/// Information obtained from HID descriptors only. No feature report is sent.
#[derive(Debug, Clone, Serialize)]
pub struct DeviceStatus {
    connected: bool,
    vendor_id: String,
    product_id: String,
    manufacturer: Option<String>,
    product: Option<String>,
    version: Option<String>,
    interface: Option<String>,
    usage_page: Option<u16>,
    usage: Option<u16>,
    feature_report_length: Option<u16>,
    message: String,
}

impl DeviceStatus {
    fn unavailable(message: impl Into<String>) -> Self {
        Self {
            connected: false,
            vendor_id: "05AC".into(),
            product_id: "024F".into(),
            manufacturer: None,
            product: None,
            version: None,
            interface: None,
            usage_page: None,
            usage: None,
            feature_report_length: None,
            message: message.into(),
        }
    }
}

#[tauri::command]
fn get_device_status() -> DeviceStatus {
    device::find_keyboard()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Claim closing atomically against starting a macro write, so
                // a write cannot start after an allowed close request.
                if !try_begin_close(&MACRO_WRITE_STATE) { api.prevent_close(); }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_device_status,
            apply_lighting,
            replace_top_keymap,
            sync_macros,
            profile_export::export_profile
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Keyboard Hub");
}

#[cfg(test)]
mod close_guard_tests {
    use super::*;
    #[test]
    fn closing_and_starting_a_macro_cannot_both_win() {
        use std::sync::{Arc, Barrier};
        for _ in 0..128 {
            let state = Arc::new(AtomicU8::new(APP_IDLE));
            let barrier = Arc::new(Barrier::new(2));
            let other_state = state.clone();
            let other_barrier = barrier.clone();
            let worker = std::thread::spawn(move || {
                other_barrier.wait();
                try_begin_macro(&other_state)
            });
            barrier.wait();
            let closing = try_begin_close(&state);
            let writing = worker.join().unwrap();
            assert_ne!(closing, writing);
        }
    }
}

#[cfg(not(windows))]
mod device {
    use super::{DeviceStatus, LightingRequest, LightingResult, TopKeymapRequest};
    use std::time::Instant;
    pub fn replace_top_keymap(_: TopKeymapRequest, _: Instant) -> Result<LightingResult, String> {
        Err("当前平台不支持按键同步".into())
    }
    pub fn sync_macro_plan(_: crate::macro_plan::PreparedMacroPlan, _: Instant) -> Result<LightingResult, String> {
        Err("当前平台不支持宏同步".into())
    }
    pub fn apply_lighting(_: LightingRequest, _: Instant) -> Result<LightingResult, String> {
        Err("当前平台不支持设备灯效同步".into())
    }
    pub fn find_keyboard() -> DeviceStatus {
        DeviceStatus::unavailable("当前版本仅支持 Windows USB 设备枚举")
    }
}

#[cfg(windows)]
mod device {
    use super::{DeviceStatus, LightingRequest, LightingResult, TopKeymapRequest};
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::{null, null_mut};
    use std::time::Instant;

    type Handle = *mut c_void;
    const INVALID_HANDLE: Handle = -1isize as Handle;
    const DIGCF_PRESENT: u32 = 2;
    const DIGCF_DEVICEINTERFACE: u32 = 0x10;
    const OPEN_EXISTING: u32 = 3;
    const FILE_SHARE_READ_WRITE: u32 = 3;
    const VID: u16 = 0x05ac;
    const PID: u16 = 0x024f;

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }
    #[repr(C)]
    struct InterfaceData {
        size: u32,
        class_guid: Guid,
        flags: u32,
        reserved: usize,
    }
    #[repr(C)]
    struct Attributes {
        size: u32,
        vendor_id: u16,
        product_id: u16,
        version_number: u16,
    }
    #[repr(C)]
    struct HidCaps {
        usage: u16,
        usage_page: u16,
        input_length: u16,
        output_length: u16,
        feature_length: u16,
        reserved: [u16; 17],
        number_link_collection_nodes: u16,
        number_input_button_caps: u16,
        number_input_value_caps: u16,
        number_input_data_indices: u16,
        number_output_button_caps: u16,
        number_output_value_caps: u16,
        number_output_data_indices: u16,
        number_feature_button_caps: u16,
        number_feature_value_caps: u16,
        number_feature_data_indices: u16,
    }
    #[link(name = "hid")]
    extern "system" {
        fn HidD_SetFeature(handle: Handle, buffer: *mut c_void, len: u32) -> u8;
        fn HidD_GetHidGuid(guid: *mut Guid);
        fn HidD_GetAttributes(handle: Handle, attributes: *mut Attributes) -> u8;
        fn HidD_GetPreparsedData(handle: Handle, data: *mut *mut c_void) -> u8;
        fn HidD_FreePreparsedData(data: *mut c_void) -> u8;
        fn HidD_GetManufacturerString(handle: Handle, buffer: *mut c_void, len: u32) -> u8;
        fn HidD_GetProductString(handle: Handle, buffer: *mut c_void, len: u32) -> u8;
        fn HidP_GetCaps(data: *mut c_void, caps: *mut HidCaps) -> i32;
    }
    #[link(name = "setupapi")]
    extern "system" {
        fn SetupDiGetClassDevsW(
            guid: *const Guid,
            enumerator: *const u16,
            parent: Handle,
            flags: u32,
        ) -> Handle;
        fn SetupDiEnumDeviceInterfaces(
            set: Handle,
            device: *const c_void,
            guid: *const Guid,
            index: u32,
            data: *mut InterfaceData,
        ) -> i32;
        fn SetupDiGetDeviceInterfaceDetailW(
            set: Handle,
            data: *const InterfaceData,
            detail: *mut c_void,
            size: u32,
            required: *mut u32,
            device_info: *mut c_void,
        ) -> i32;
        fn SetupDiDestroyDeviceInfoList(set: Handle) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateFileW(
            path: *const u16,
            access: u32,
            share: u32,
            security: *const c_void,
            creation: u32,
            flags: u32,
            template: Handle,
        ) -> Handle;
        fn CloseHandle(handle: Handle) -> i32;
        fn CreateMutexW(attributes: *const c_void, initial_owner: i32, name: *const u16) -> Handle;
        fn ReleaseMutex(handle: Handle) -> i32;
        fn CreateEventW(
            attributes: *const c_void,
            manual_reset: i32,
            initial_state: i32,
            name: *const u16,
        ) -> Handle;
        fn DeviceIoControl(
            handle: Handle,
            code: u32,
            input: *mut c_void,
            input_len: u32,
            output: *mut c_void,
            output_len: u32,
            returned: *mut u32,
            overlapped: *mut Overlapped,
        ) -> i32;
        fn GetOverlappedResult(
            handle: Handle,
            overlapped: *mut Overlapped,
            returned: *mut u32,
            wait: i32,
        ) -> i32;
        fn CancelIoEx(handle: Handle, overlapped: *mut Overlapped) -> i32;
        fn WaitForSingleObject(handle: Handle, millis: u32) -> u32;
        fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
        fn Process32FirstW(snapshot: Handle, entry: *mut ProcessEntry) -> i32;
        fn Process32NextW(snapshot: Handle, entry: *mut ProcessEntry) -> i32;
    }
    #[repr(C)]
    struct Overlapped {
        internal: usize,
        internal_high: usize,
        offset: u32,
        offset_high: u32,
        event: Handle,
    }
    #[repr(C)]
    struct ProcessEntry {
        size: u32,
        usage: u32,
        process_id: u32,
        heap_id: usize,
        module_id: u32,
        threads: u32,
        parent_id: u32,
        priority: i32,
        flags: u32,
        exe: [u16; 260],
    }

    // The in-process Rust mutex alone cannot protect a transaction from another
    // Keystudio process. `Local\` makes this mutex shared across processes in
    // the current Windows logon session, without requiring global privileges.
    const DEVICE_MUTEX: &str = "Local\\Keystudio.GK600FS.05AC024F.Transaction.v1";

    struct SessionMutex(Handle);
    impl Drop for SessionMutex {
        fn drop(&mut self) {
            unsafe {
                ReleaseMutex(self.0);
                CloseHandle(self.0);
            }
        }
    }

    fn try_acquire_named_mutex(name: &str) -> Result<SessionMutex, String> {
        let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let handle = CreateMutexW(null(), 0, wide.as_ptr());
            if handle.is_null() {
                return Err(format!(
                    "无法创建设备同步锁：{}",
                    std::io::Error::last_os_error()
                ));
            }
            match WaitForSingleObject(handle, 0) {
                0 => Ok(SessionMutex(handle)), // WAIT_OBJECT_0
                0x80 => {
                    // WAIT_ABANDONED: ownership was granted, but prior state is unknown.
                    ReleaseMutex(handle);
                    CloseHandle(handle);
                    Err("上一次设备同步意外中断，设备状态未知，请检查键盘后重试".into())
                }
                0x102 => {
                    // WAIT_TIMEOUT
                    CloseHandle(handle);
                    Err("另一个 Keyboard Hub 正在同步键盘，请等待完成后重试".into())
                }
                _ => {
                    let error = std::io::Error::last_os_error();
                    CloseHandle(handle);
                    Err(format!("无法获取设备同步锁：{error}"))
                }
            }
        }
    }
    fn original_driver_running() -> Result<bool, String> {
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(2, 0);
            if snapshot == INVALID_HANDLE {
                return Err("无法检查原配置程序是否仍在运行".into());
            }
            let _snapshot = DeviceHandle(snapshot);
            let mut entry: ProcessEntry = zeroed();
            entry.size = size_of::<ProcessEntry>() as u32;
            if Process32FirstW(snapshot, &mut entry) == 0 {
                return Err("无法检查原配置程序是否仍在运行".into());
            }
            loop {
                let length = entry
                    .exe
                    .iter()
                    .position(|c| *c == 0)
                    .unwrap_or(entry.exe.len());
                if String::from_utf16_lossy(&entry.exe[..length])
                    .eq_ignore_ascii_case("DeviceDriver.exe")
                {
                    return Ok(true);
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
            Ok(false)
        }
    }
    struct HidTransport {
        handle: DeviceHandle,
        deadline: Instant,
    }
    impl crate::lighting::Transport for HidTransport {
        fn set(&mut self, report: &mut [u8; 65]) -> Result<(), String> {
            if unsafe { HidD_SetFeature(self.handle.0, report.as_mut_ptr().cast(), 65) } == 0 {
                Err(std::io::Error::last_os_error().to_string())
            } else {
                Ok(())
            }
        }
        fn get(&mut self, report: &mut [u8; 65]) -> Result<(), String> {
            // Original program sends the full request as both input and output using
            // overlapped IOCTL_HID_GET_FEATURE. HidD_GetFeature loses request context.
            unsafe {
                let event = CreateEventW(null(), 1, 0, null());
                if event.is_null() {
                    return Err(std::io::Error::last_os_error().to_string());
                }
                let _event = DeviceHandle(event);
                let mut overlapped: Overlapped = zeroed();
                overlapped.event = event;
                let mut returned = 0u32;
                let ptr = report.as_mut_ptr().cast();
                let ok = DeviceIoControl(
                    self.handle.0,
                    0x000b0192,
                    ptr,
                    65,
                    ptr,
                    65,
                    &mut returned,
                    &mut overlapped,
                );
                if ok == 0 && std::io::Error::last_os_error().raw_os_error() != Some(997) {
                    return Err(std::io::Error::last_os_error().to_string());
                }
                let wait_ms = self
                    .deadline
                    .saturating_duration_since(Instant::now())
                    .as_millis()
                    .min(u32::MAX as u128) as u32;
                let wait_result = WaitForSingleObject(event, wait_ms);
                if wait_result != 0 {
                    // Drain cancellation before the stack buffer/OVERLAPPED can be freed.
                    CancelIoEx(self.handle.0, &mut overlapped);
                    GetOverlappedResult(self.handle.0, &mut overlapped, &mut returned, 1);
                    return Err(if wait_result == 0x102 {
                        "设备应答超时".into()
                    } else {
                        std::io::Error::last_os_error().to_string()
                    });
                }
                if GetOverlappedResult(self.handle.0, &mut overlapped, &mut returned, 0) == 0 {
                    return Err(std::io::Error::last_os_error().to_string());
                }
                if returned != 64 {
                    return Err(format!("设备应答长度异常：{returned}（预期 64）"));
                }
                Ok(())
            }
        }
    }
    pub fn apply_lighting(
        request: LightingRequest,
        deadline: Instant,
    ) -> Result<LightingResult, String> {
        let _session_lock = try_acquire_named_mutex(DEVICE_MUTEX)?;
        if original_driver_running()? {
            return Err("请先完全退出原键盘配置程序，以免同时修改设备".into());
        }
        let (_, handle) = open_keyboard().map_err(|e| e.message)?;
        crate::lighting::run(&mut HidTransport { handle, deadline }, &request, deadline)
    }

    pub fn replace_top_keymap(
        request: TopKeymapRequest,
        deadline: Instant,
    ) -> Result<LightingResult, String> {
        crate::keymap_recovery::validate(&request.mappings)?;
        let _session_lock = try_acquire_named_mutex(DEVICE_MUTEX)?;
        if original_driver_running()? {
            return Err("请先完全退出原键盘配置程序，以免同时修改设备".into());
        }
        let (_, handle) = open_keyboard().map_err(|e| e.message)?;
        crate::keymap_recovery::replace_top(
            &mut HidTransport { handle, deadline },
            &request.mappings,
            deadline,
        )?;
        Ok(LightingResult {
            applied: true,
            readback_verified: false,
            message: "Top 层已整体替换，设备应答和校验通过；未读回验证".into(),
        })
    }

    pub fn sync_macro_plan(
        prepared: crate::macro_plan::PreparedMacroPlan,
        deadline: Instant,
    ) -> Result<LightingResult, String> {
        // Both transactions must share the same lock and HID handle. The
        // original driver doesn't participate in our named mutex.
        let _session_lock = try_acquire_named_mutex(DEVICE_MUTEX)?;
        if original_driver_running()? {
            return Err("请先完全退出原键盘配置程序，以免同时修改设备".into());
        }
        let (_, handle) = open_keyboard().map_err(|e| e.message)?;
        crate::macro_sync::run(&mut HidTransport { handle, deadline }, &prepared, deadline)?;
        Ok(LightingResult {
            applied: true,
            readback_verified: false,
            message: "宏表和基础层命令已获设备确认；未读回验证".into(),
        })
    }

    struct DeviceList(Handle);
    impl Drop for DeviceList {
        fn drop(&mut self) {
            unsafe {
                SetupDiDestroyDeviceInfoList(self.0);
            }
        }
    }
    struct DeviceHandle(Handle);
    impl Drop for DeviceHandle {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
    struct Preparsed(*mut c_void);
    impl Drop for Preparsed {
        fn drop(&mut self) {
            unsafe {
                HidD_FreePreparsedData(self.0);
            }
        }
    }

    fn read_string(
        handle: Handle,
        get: unsafe extern "system" fn(Handle, *mut c_void, u32) -> u8,
    ) -> Option<String> {
        let mut chars = [0u16; 128];
        // SAFETY: buffer is writable for the specified size; handle is open while called.
        if unsafe { get(handle, chars.as_mut_ptr().cast(), (chars.len() * 2) as u32) } == 0 {
            return None;
        }
        let end = chars.iter().position(|c| *c == 0).unwrap_or(chars.len());
        let text = String::from_utf16_lossy(&chars[..end]);
        if text.is_empty() {
            None
        } else {
            Some(text)
        }
    }

    pub fn find_keyboard() -> DeviceStatus {
        match open_keyboard() {
            Ok((status, _handle)) => status,
            Err(status) => status,
        }
    }

    fn open_keyboard() -> Result<(DeviceStatus, DeviceHandle), DeviceStatus> {
        // The Windows APIs below inspect descriptors and strings only. No report is sent.
        unsafe {
            let mut guid: Guid = zeroed();
            HidD_GetHidGuid(&mut guid);
            let set = SetupDiGetClassDevsW(
                &guid,
                null(),
                null_mut(),
                DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
            );
            if set == INVALID_HANDLE {
                return Err(DeviceStatus::unavailable(
                    "无法枚举 HID 设备，请检查系统权限",
                ));
            }
            let _list = DeviceList(set);
            let mut matched_but_inaccessible = false;
            for index in 0..4096u32 {
                let mut info: InterfaceData = zeroed();
                info.size = size_of::<InterfaceData>() as u32;
                if SetupDiEnumDeviceInterfaces(set, null(), &guid, index, &mut info) == 0 {
                    break;
                }
                let mut required = 0u32;
                SetupDiGetDeviceInterfaceDetailW(
                    set,
                    &info,
                    null_mut(),
                    0,
                    &mut required,
                    null_mut(),
                );
                if !(6..=65536).contains(&required) {
                    continue;
                }
                // Vec<u64> keeps detail structure aligned on 32- and 64-bit Windows.
                let mut detail = vec![0u64; (required as usize + 7) / 8];
                let ptr = detail.as_mut_ptr().cast::<u8>();
                ptr.cast::<u32>()
                    .write(if size_of::<usize>() == 8 { 8 } else { 6 });
                if SetupDiGetDeviceInterfaceDetailW(
                    set,
                    &info,
                    ptr.cast(),
                    required,
                    &mut required,
                    null_mut(),
                ) == 0
                {
                    continue;
                }
                let max_chars = (required as usize - 4) / 2;
                let chars = std::slice::from_raw_parts(ptr.add(4).cast::<u16>(), max_chars);
                let len = chars.iter().position(|c| *c == 0).unwrap_or(chars.len());
                let path = String::from_utf16_lossy(&chars[..len]);
                if !path.to_ascii_lowercase().contains("vid_05ac&pid_024f") {
                    continue;
                }
                let mut path_utf16: Vec<u16> = path.encode_utf16().collect();
                path_utf16.push(0);
                let handle = CreateFileW(
                    path_utf16.as_ptr(),
                    0,
                    FILE_SHARE_READ_WRITE,
                    null(),
                    OPEN_EXISTING,
                    0x40000000,
                    null_mut(),
                );
                if handle == INVALID_HANDLE {
                    matched_but_inaccessible = true;
                    continue;
                }
                let _handle = DeviceHandle(handle);
                let mut attr: Attributes = zeroed();
                attr.size = size_of::<Attributes>() as u32;
                if HidD_GetAttributes(handle, &mut attr) == 0
                    || attr.vendor_id != VID
                    || attr.product_id != PID
                {
                    continue;
                }
                let mut data = null_mut();
                if HidD_GetPreparsedData(handle, &mut data) == 0 || data.is_null() {
                    continue;
                }
                let _data = Preparsed(data);
                let mut caps: HidCaps = zeroed();
                // HIDP_STATUS_SUCCESS is 0x00110000.
                if HidP_GetCaps(data, &mut caps) != 0x00110000 {
                    continue;
                }
                if caps.usage_page != 0xff13
                    || caps.usage != 1
                    || caps.feature_length != 65
                    || attr.version_number != 0x0117
                    || !path.to_ascii_lowercase().contains("&mi_02")
                {
                    continue;
                }
                let manufacturer = read_string(handle, HidD_GetManufacturerString);
                let product = read_string(handle, HidD_GetProductString);
                if manufacturer.as_deref() != Some("SOAI")
                    || product.as_deref() != Some("Gaming Keyboard")
                {
                    continue;
                }
                return Ok((
                    DeviceStatus {
                        connected: true,
                        vendor_id: format!("{:04X}", attr.vendor_id),
                        product_id: format!("{:04X}", attr.product_id),
                        manufacturer,
                        product,
                        version: Some(format!("{:04X}", attr.version_number)),
                        interface: path
                            .to_ascii_lowercase()
                            .split(['&', '#'])
                            .find(|part| part.starts_with("mi_"))
                            .map(str::to_ascii_uppercase),
                        usage_page: Some(caps.usage_page),
                        usage: Some(caps.usage),
                        feature_report_length: Some(caps.feature_length),
                        message: "已识别配置接口".into(),
                    },
                    _handle,
                ));
            }
            Err(DeviceStatus::unavailable(if matched_but_inaccessible {
                "检测到目标设备，但无法读取 HID 接口"
            } else {
                "未检测到 GK600FS，请检查 USB 连接"
            }))
        }
    }

    #[cfg(test)]
    mod mutex_tests {
        use super::try_acquire_named_mutex;
        use std::process::Command;

        // Runs the same test in a second process: it must fail immediately
        // while the first process owns the named lock and succeed after release.
        // No keyboard access or report is involved.
        #[test]
        fn named_mutex_serializes_across_processes() {
            const NAME_ENV: &str = "KEYSTUDIO_TEST_MUTEX_NAME";
            const EXPECT_ENV: &str = "KEYSTUDIO_TEST_MUTEX_EXPECT";
            if let Ok(name) = std::env::var(NAME_ENV) {
                let guard = try_acquire_named_mutex(&name);
                match std::env::var(EXPECT_ENV).as_deref() {
                    Ok("busy") => assert!(guard
                        .err()
                        .expect("child must not acquire owned mutex")
                        .contains("另一个 Keyboard Hub")),
                    Ok("available") => assert!(guard.is_ok()),
                    _ => panic!("missing child expectation"),
                }
                return;
            }
            let name = format!("Local\\Keystudio.Test.Transaction.{}", std::process::id());
            let owner = try_acquire_named_mutex(&name).expect("parent must own mutex");
            let run_child = |expect: &str| {
                let output = Command::new(std::env::current_exe().unwrap())
                    .args([
                        "--exact",
                        "device::mutex_tests::named_mutex_serializes_across_processes",
                        "--nocapture",
                    ])
                    .env(NAME_ENV, &name)
                    .env(EXPECT_ENV, expect)
                    .output()
                    .expect("spawn child test");
                assert!(
                    output.status.success(),
                    "child failed: {}",
                    String::from_utf8_lossy(&output.stderr)
                );
                assert!(
                    String::from_utf8_lossy(&output.stdout).contains("running 1 test"),
                    "child did not run the mutex test"
                );
            };
            run_child("busy");
            drop(owner);
            run_child("available");
        }
    }
}

#[cfg(all(test, windows))]
mod device_hardware_tests {
    use super::device;

    // Explicitly opt-in: sends the exact observed wave/brightness/color baseline.
    // This changes device state and must never run in the ordinary test suite.
    #[test]
    #[ignore = "writes a known baseline to the connected keyboard"]
    fn write_observed_baseline_lighting() {
        let request = super::LightingRequest {
            mode: "wave".into(),
            brightness: 15,
            speed: 10,
            red: 255,
            green: 0,
            blue: 0,
            random_color: true,
            direction: 0,
        };
        let result = device::apply_lighting(
            request,
            std::time::Instant::now() + std::time::Duration::from_secs(4),
        );
        eprintln!("HID baseline apply result: {result:#?}");
        let result = result.expect("baseline Feature exchange should succeed");
        assert!(result.applied);
        assert!(!result.readback_verified);
    }

    // Explicitly opt-in: exercises brightness 15 -> 7 -> 15 using the observed
    // wave baseline. It always attempts restoration after the intermediate step.
    #[test]
    #[ignore = "writes and restores lighting on the connected keyboard"]
    fn brightness_baseline_roundtrip() {
        fn send(brightness: u8) -> Result<super::LightingResult, String> {
            let request = super::LightingRequest {
                mode: "wave".into(),
                brightness,
                speed: 10,
                red: 255,
                green: 0,
                blue: 0,
                random_color: true,
                direction: 0,
            };
            device::apply_lighting(
                request,
                std::time::Instant::now() + std::time::Duration::from_secs(4),
            )
        }
        let start = send(15);
        eprintln!("initial brightness 15: {start:#?}");
        assert!(
            start.is_ok(),
            "initial baseline did not pass; no intermediate write attempted"
        );
        let intermediate = send(7);
        eprintln!("intermediate brightness 7: {intermediate:#?}");
        let restore = send(15);
        eprintln!("restore brightness 15: {restore:#?}");
        assert!(
            restore.is_ok(),
            "restoration failed; device state is unknown"
        );
        assert!(
            intermediate.is_ok(),
            "intermediate write failed; restore was attempted"
        );
    }

    // Opt-in only: reads HID metadata for a physically connected target, and sends no report.
    #[test]
    #[ignore = "requires a connected GK600FS and OS access to HID metadata"]
    fn connected_gk600fs_has_matching_configuration_interface() {
        let status = device::find_keyboard();
        eprintln!("HID metadata: {status:#?}");
        assert!(
            status.connected,
            "target device unavailable: {}",
            status.message
        );
        assert_eq!(status.vendor_id, "05AC");
        assert_eq!(status.product_id, "024F");
        assert_eq!(status.usage_page, Some(0xFF13));
        assert_eq!(status.usage, Some(1));
        assert_eq!(status.feature_report_length, Some(65));
        assert_eq!(status.product.as_deref(), Some("Gaming Keyboard"));
        assert_eq!(status.manufacturer.as_deref(), Some("SOAI"));
    }
}

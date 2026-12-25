//! Windows HID discovery and selection. The public status never contains a device path.
mod ffi;
mod locking;
mod transport;
use super::{DeviceStatus, SyncError, SyncResult};
use crate::commands::Operation;
use ffi::*;
use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::ptr::{null, null_mut};
use std::time::Instant;
use transport::HidTransport;

type Keyboard = crate::session::Connection<OwnedHandle>;
static CONNECTION: std::sync::Mutex<Keyboard> = std::sync::Mutex::new(Keyboard::new());

pub(super) fn write(
    connection_id: u32,
    operation: Operation,
    deadline: Instant,
) -> Result<SyncResult, SyncError> {
    let _session_lock = locking::acquire().map_err(SyncError::not_sent)?;
    let mut keyboard = CONNECTION
        .lock()
        .map_err(|_| SyncError::not_sent("设备会话异常，请重启程序"))?;
    refresh(&mut keyboard).map_err(|status| SyncError::not_sent(status.message))?;
    let handle = keyboard
        .reviewed_handle(connection_id)
        .map_err(SyncError::not_sent)?;
    let result = operation.execute(&mut HidTransport { handle, deadline }, deadline);
    if result.is_err() {
        keyboard.disconnect();
    }
    result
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
    match CONNECTION.try_lock() {
        Ok(mut keyboard) => refresh(&mut keyboard).unwrap_or_else(|e| *e),
        Err(_) => DeviceStatus::unavailable("设备正在使用中，请稍后重试"),
    }
}

fn refresh(keyboard: &mut Keyboard) -> Result<DeviceStatus, Box<DeviceStatus>> {
    match open_keyboard() {
        Ok((mut status, path, handle)) => {
            let id = keyboard.observe(path, handle, |old| {
                // Revalidate the retained handle, never send through the new probe.
                unsafe {
                    let mut attr: Attributes = zeroed();
                    attr.size = size_of::<Attributes>() as u32;
                    HidD_GetAttributes(old.as_raw_handle(), &mut attr) != 0
                        && attr.vendor_id == VID
                        && attr.product_id == PID
                        && attr.version_number == 0x0117
                }
            });
            status.connection_id = Some(id);
            Ok(status)
        }
        Err(err) => {
            keyboard.disconnect();
            Err(err)
        }
    }
}

fn open_keyboard() -> Result<(DeviceStatus, String, OwnedHandle), Box<DeviceStatus>> {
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
            return Err(Box::new(DeviceStatus::unavailable(
                "无法枚举 HID 设备，请检查系统权限",
            )));
        }
        let _list = DeviceList(set);
        let mut matched_but_inaccessible = false;
        let mut candidate = None;
        for index in 0..4096u32 {
            let mut info: InterfaceData = zeroed();
            info.size = size_of::<InterfaceData>() as u32;
            if SetupDiEnumDeviceInterfaces(set, null(), &guid, index, &mut info) == 0 {
                if std::io::Error::last_os_error().raw_os_error() != Some(259) {
                    // ERROR_NO_MORE_ITEMS
                    return Err(Box::new(DeviceStatus::unavailable(
                        "设备枚举中断，请重新检测",
                    )));
                }
                break;
            }
            let mut required = 0u32;
            SetupDiGetDeviceInterfaceDetailW(set, &info, null_mut(), 0, &mut required, null_mut());
            if !(6..=65536).contains(&required) {
                continue;
            }
            // Vec<u64> keeps detail structure aligned on 32- and 64-bit Windows.
            let mut detail = vec![0u64; (required as usize).div_ceil(8)];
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
            let owned = OwnedHandle::from_raw_handle(handle);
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
            if candidate.is_some() {
                return Err(Box::new(DeviceStatus::unavailable(
                    "检测到多把匹配的键盘，请只连接要配置的一把",
                )));
            }
            candidate = Some((
                DeviceStatus {
                    connection_id: None,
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
                path,
                owned,
            ));
        }
        candidate.ok_or_else(|| {
            Box::new(DeviceStatus::unavailable(if matched_but_inaccessible {
                "检测到目标设备，但无法读取 HID 接口"
            } else {
                "未检测到 GK600FS，请检查 USB 连接"
            }))
        })
    }
}

//! An exchange is tied to the previously reviewed open device handle.
use super::{ffi::*, DeviceHandle};
use std::mem::zeroed;
use std::os::windows::io::{AsRawHandle, OwnedHandle};
use std::ptr::null;
use std::time::Instant;
pub(super) struct HidTransport<'a> {
    pub(super) handle: &'a OwnedHandle,
    pub(super) deadline: Instant,
}
impl crate::transport::Transport for HidTransport<'_> {
    fn set(&mut self, report: &mut [u8; 65]) -> Result<(), String> {
        if unsafe { HidD_SetFeature(self.handle.as_raw_handle(), report.as_mut_ptr().cast(), 65) }
            == 0
        {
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
                self.handle.as_raw_handle(),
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
                CancelIoEx(self.handle.as_raw_handle(), &mut overlapped);
                GetOverlappedResult(
                    self.handle.as_raw_handle(),
                    &mut overlapped,
                    &mut returned,
                    1,
                );
                return Err(if wait_result == 0x102 {
                    "设备应答超时".into()
                } else {
                    std::io::Error::last_os_error().to_string()
                });
            }
            if GetOverlappedResult(
                self.handle.as_raw_handle(),
                &mut overlapped,
                &mut returned,
                0,
            ) == 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            if returned != 64 {
                return Err(format!("设备应答长度异常：{returned}（预期 64）"));
            }
            Ok(())
        }
    }
}

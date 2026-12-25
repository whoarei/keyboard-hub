//! Windows ABI declarations used only by the HID backend.
use std::ffi::c_void;
pub(super) type Handle = *mut c_void;
pub(super) const INVALID_HANDLE: Handle = -1isize as Handle;
pub(super) const DIGCF_PRESENT: u32 = 2;
pub(super) const DIGCF_DEVICEINTERFACE: u32 = 0x10;
pub(super) const OPEN_EXISTING: u32 = 3;
pub(super) const FILE_SHARE_READ_WRITE: u32 = 3;
pub(super) const VID: u16 = 0x05ac;
pub(super) const PID: u16 = 0x024f;

#[repr(C)]
pub(super) struct Guid {
    pub(super) data1: u32,
    pub(super) data2: u16,
    pub(super) data3: u16,
    pub(super) data4: [u8; 8],
}
#[repr(C)]
pub(super) struct InterfaceData {
    pub(super) size: u32,
    pub(super) class_guid: Guid,
    pub(super) flags: u32,
    pub(super) reserved: usize,
}
#[repr(C)]
pub(super) struct Attributes {
    pub(super) size: u32,
    pub(super) vendor_id: u16,
    pub(super) product_id: u16,
    pub(super) version_number: u16,
}
#[repr(C)]
pub(super) struct HidCaps {
    pub(super) usage: u16,
    pub(super) usage_page: u16,
    pub(super) input_length: u16,
    pub(super) output_length: u16,
    pub(super) feature_length: u16,
    pub(super) reserved: [u16; 17],
    pub(super) number_link_collection_nodes: u16,
    pub(super) number_input_button_caps: u16,
    pub(super) number_input_value_caps: u16,
    pub(super) number_input_data_indices: u16,
    pub(super) number_output_button_caps: u16,
    pub(super) number_output_value_caps: u16,
    pub(super) number_output_data_indices: u16,
    pub(super) number_feature_button_caps: u16,
    pub(super) number_feature_value_caps: u16,
    pub(super) number_feature_data_indices: u16,
}
#[link(name = "hid")]
extern "system" {
    pub(super) fn HidD_SetFeature(handle: Handle, buffer: *mut c_void, len: u32) -> u8;
    pub(super) fn HidD_GetHidGuid(guid: *mut Guid);
    pub(super) fn HidD_GetAttributes(handle: Handle, attributes: *mut Attributes) -> u8;
    pub(super) fn HidD_GetPreparsedData(handle: Handle, data: *mut *mut c_void) -> u8;
    pub(super) fn HidD_FreePreparsedData(data: *mut c_void) -> u8;
    pub(super) fn HidD_GetManufacturerString(handle: Handle, buffer: *mut c_void, len: u32) -> u8;
    pub(super) fn HidD_GetProductString(handle: Handle, buffer: *mut c_void, len: u32) -> u8;
    pub(super) fn HidP_GetCaps(data: *mut c_void, caps: *mut HidCaps) -> i32;
}
#[link(name = "setupapi")]
extern "system" {
    pub(super) fn SetupDiGetClassDevsW(
        guid: *const Guid,
        enumerator: *const u16,
        parent: Handle,
        flags: u32,
    ) -> Handle;
    pub(super) fn SetupDiEnumDeviceInterfaces(
        set: Handle,
        device: *const c_void,
        guid: *const Guid,
        index: u32,
        data: *mut InterfaceData,
    ) -> i32;
    pub(super) fn SetupDiGetDeviceInterfaceDetailW(
        set: Handle,
        data: *const InterfaceData,
        detail: *mut c_void,
        size: u32,
        required: *mut u32,
        device_info: *mut c_void,
    ) -> i32;
    pub(super) fn SetupDiDestroyDeviceInfoList(set: Handle) -> i32;
}
#[link(name = "kernel32")]
extern "system" {
    pub(super) fn CreateFileW(
        path: *const u16,
        access: u32,
        share: u32,
        security: *const c_void,
        creation: u32,
        flags: u32,
        template: Handle,
    ) -> Handle;
    pub(super) fn CloseHandle(handle: Handle) -> i32;
    pub(super) fn CreateMutexW(
        attributes: *const c_void,
        initial_owner: i32,
        name: *const u16,
    ) -> Handle;
    pub(super) fn ReleaseMutex(handle: Handle) -> i32;
    pub(super) fn CreateEventW(
        attributes: *const c_void,
        manual_reset: i32,
        initial_state: i32,
        name: *const u16,
    ) -> Handle;
    pub(super) fn DeviceIoControl(
        handle: Handle,
        code: u32,
        input: *mut c_void,
        input_len: u32,
        output: *mut c_void,
        output_len: u32,
        returned: *mut u32,
        overlapped: *mut Overlapped,
    ) -> i32;
    pub(super) fn GetOverlappedResult(
        handle: Handle,
        overlapped: *mut Overlapped,
        returned: *mut u32,
        wait: i32,
    ) -> i32;
    pub(super) fn CancelIoEx(handle: Handle, overlapped: *mut Overlapped) -> i32;
    pub(super) fn WaitForSingleObject(handle: Handle, millis: u32) -> u32;
    pub(super) fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
    pub(super) fn Process32FirstW(snapshot: Handle, entry: *mut ProcessEntry) -> i32;
    pub(super) fn Process32NextW(snapshot: Handle, entry: *mut ProcessEntry) -> i32;
}
#[repr(C)]
pub(super) struct Overlapped {
    pub(super) internal: usize,
    pub(super) internal_high: usize,
    pub(super) offset: u32,
    pub(super) offset_high: u32,
    pub(super) event: Handle,
}
#[repr(C)]
pub(super) struct ProcessEntry {
    pub(super) size: u32,
    pub(super) usage: u32,
    pub(super) process_id: u32,
    pub(super) heap_id: usize,
    pub(super) module_id: u32,
    pub(super) threads: u32,
    pub(super) parent_id: u32,
    pub(super) priority: i32,
    pub(super) flags: u32,
    pub(super) exe: [u16; 260],
}

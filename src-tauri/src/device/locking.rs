use super::{ffi::*, DeviceHandle};
use std::mem::{size_of, zeroed};
use std::ptr::null;
// The in-process Rust mutex alone cannot protect a transaction from another
// Keyboard Hub process. Keep the legacy mutex name for compatibility.
// `Local\` makes this mutex shared across processes in
// the current Windows logon session, without requiring global privileges.
const DEVICE_MUTEX: &str = "Local\\Keystudio.GK600FS.05AC024F.Transaction.v1";

pub(super) struct SessionMutex(Handle);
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

pub(super) fn acquire() -> Result<SessionMutex, String> {
    let lock = try_acquire_named_mutex(DEVICE_MUTEX)?;
    if original_driver_running()? {
        return Err("请先完全退出原键盘配置程序，以免同时修改设备".into());
    }
    Ok(lock)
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
                    "device::locking::mutex_tests::named_mutex_serializes_across_processes",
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

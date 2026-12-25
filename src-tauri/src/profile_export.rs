//! Export a local profile through an operating-system save dialog.
//! The renderer supplies only a suggested name and content, never a path.

#[tauri::command]
pub async fn export_profile<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    name: String,
    contents: String,
) -> Result<Option<String>, String> {
    if contents.len() > 16 * 1024 * 1024 {
        return Err("方案文件超过 16 MiB，无法导出".into());
    }
    #[cfg(windows)]
    {
        let owner = window.hwnd().map_err(|e| format!("无法取得窗口：{e}"))?.0 as isize;
        tauri::async_runtime::spawn_blocking(move || windows::save(owner, &name, &contents))
            .await
            .map_err(|e| format!("导出任务异常：{e}"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (window, name, contents);
        Err("当前平台暂不支持选择保存位置".into())
    }
}

fn suggested_filename(name: &str) -> String {
    let value: String = name
        .chars()
        .take(100)
        .map(|c| {
            if c.is_control() || "\\/:*?\"<>|".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let value = value.trim_end_matches([' ', '.']);
    let value = if value.is_empty() { "方案" } else { value };
    let stem = value
        .split('.')
        .next()
        .unwrap_or(value)
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'));
    format!("{}{value}.json", if reserved { "_" } else { "" })
}

#[cfg(windows)]
mod windows {
    use super::suggested_filename;
    use std::ffi::{c_void, OsString};
    use std::io::Write;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::path::Path;
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicU64, Ordering};

    #[repr(C)]
    struct OpenFileNameW {
        size: u32,
        owner: *mut c_void,
        instance: *mut c_void,
        filter: *const u16,
        custom_filter: *mut u16,
        max_custom_filter: u32,
        filter_index: u32,
        file: *mut u16,
        max_file: u32,
        file_title: *mut u16,
        max_file_title: u32,
        initial_dir: *const u16,
        title: *const u16,
        flags: u32,
        file_offset: u16,
        extension_offset: u16,
        default_ext: *const u16,
        custom_data: isize,
        hook: *mut c_void,
        template_name: *const u16,
        reserved: *mut c_void,
        reserved_dword: u32,
        flags_ex: u32,
    }
    #[link(name = "comdlg32")]
    extern "system" {
        fn GetSaveFileNameW(options: *mut OpenFileNameW) -> i32;
        fn CommDlgExtendedError() -> u32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    pub fn save(owner: isize, name: &str, contents: &str) -> Result<Option<String>, String> {
        let mut filename = vec![0u16; 32768];
        let suggested = wide(&suggested_filename(name));
        filename[..suggested.len()].copy_from_slice(&suggested);
        let filter: Vec<u16> = "JSON 文件\0*.json\0所有文件\0*.*\0\0"
            .encode_utf16()
            .collect();
        let title = wide("导出配置方案");
        let ext = wide("json");
        let mut ofn = OpenFileNameW {
            size: std::mem::size_of::<OpenFileNameW>() as u32,
            owner: owner as *mut c_void,
            instance: null_mut(),
            filter: filter.as_ptr(),
            custom_filter: null_mut(),
            max_custom_filter: 0,
            filter_index: 1,
            file: filename.as_mut_ptr(),
            max_file: filename.len() as u32,
            file_title: null_mut(),
            max_file_title: 0,
            initial_dir: null(),
            title: title.as_ptr(),
            // Overwrite prompt, hide read-only, don't change cwd, path must exist, Explorer style.
            flags: 0x2 | 0x4 | 0x8 | 0x800 | 0x80000,
            file_offset: 0,
            extension_offset: 0,
            default_ext: ext.as_ptr(),
            custom_data: 0,
            hook: null_mut(),
            template_name: null(),
            reserved: null_mut(),
            reserved_dword: 0,
            flags_ex: 0,
        };
        if unsafe { GetSaveFileNameW(&mut ofn) } == 0 {
            let error = unsafe { CommDlgExtendedError() };
            return if error == 0 {
                Ok(None)
            } else {
                Err(format!("无法打开保存对话框（{error:#x}）"))
            };
        }
        let end = filename
            .iter()
            .position(|c| *c == 0)
            .ok_or("保存路径无效")?;
        let path = std::path::PathBuf::from(OsString::from_wide(&filename[..end]));
        write_atomically(&path, contents.as_bytes())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }

    fn write_atomically(path: &Path, contents: &[u8]) -> Result<(), String> {
        let dir = path.parent().ok_or("保存路径无效")?;
        let (temporary, mut file) = (0..100)
            .find_map(|_| {
                let n = COUNTER.fetch_add(1, Ordering::Relaxed);
                let candidate = dir.join(format!(".keystudio-{}-{n}.tmp", std::process::id()));
                match std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&candidate)
                {
                    Ok(file) => Some(Ok((candidate, file))),
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => None,
                    Err(e) => Some(Err(e)),
                }
            })
            .ok_or("无法创建临时文件")?
            .map_err(|e| format!("无法创建临时文件：{e}"))?;
        let result = (|| {
            file.write_all(contents)
                .and_then(|_| file.sync_all())
                .map_err(|e| format!("写入失败：{e}"))?;
            drop(file);
            let from: Vec<u16> = temporary.as_os_str().encode_wide().chain([0]).collect();
            let to: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
            // The dialog already asked the user before replacing an existing file.
            if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0x1 | 0x8) } == 0 {
                return Err(format!("保存失败：{}", std::io::Error::last_os_error()));
            }
            Ok(())
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&temporary);
        }
        result
    }

    #[cfg(test)]
    mod tests {
        use super::write_atomically;
        #[test]
        fn writes_and_replaces_unicode_path_and_preserves_old_on_error() {
            let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join(format!("keystudio-export-test-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let path = dir.join("重启测试.json");
            std::fs::write(&path, b"old").unwrap();
            write_atomically(&path, "{\"配置\":true}".as_bytes()).unwrap();
            assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"配置\":true}");
            let new_path = dir.join("新的方案.json");
            write_atomically(&new_path, b"new").unwrap();
            assert_eq!(std::fs::read(&new_path).unwrap(), b"new");
            let original = std::fs::metadata(&path).unwrap().permissions();
            let mut permissions = original.clone();
            permissions.set_readonly(true);
            std::fs::set_permissions(&path, permissions).unwrap();
            assert!(write_atomically(&path, b"replacement").is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"配置\":true}");
            std::fs::set_permissions(&path, original).unwrap();
            let missing = dir.join("missing").join("profile.json");
            assert!(write_atomically(&missing, b"no").is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"配置\":true}");
            assert_eq!(
                std::fs::read_dir(&dir).unwrap().count(),
                2,
                "temporary files should be cleaned up"
            );
            std::fs::remove_file(&new_path).unwrap();
            std::fs::remove_file(&path).unwrap();
            std::fs::remove_dir(&dir).unwrap();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::suggested_filename;
    #[test]
    fn filename_is_valid_and_preserves_chinese() {
        assert_eq!(suggested_filename("重启测试"), "重启测试.json");
        assert_eq!(suggested_filename("CON"), "_CON.json");
        assert_eq!(suggested_filename("com1.txt"), "_com1.txt.json");
        assert_eq!(suggested_filename("a/b:. "), "a_b_.json");
        assert_eq!(suggested_filename("... "), "方案.json");
    }
}

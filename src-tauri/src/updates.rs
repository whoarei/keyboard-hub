//! The webview can request an action on a version, never supply an installer,
//! URL, signature or command line. Only this module handles installer bytes.
use crate::commands::Service;
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, AppHandle, Manager, Runtime, State};
use tauri_plugin_updater::{Error, Update, Updater, UpdaterExt};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

const RELEASES: &str = "https://github.com/whoarei/keyboard-hub/releases";
const FILE: &str = "Keyboard-Hub-windows-x64-setup.exe";
const MAX_SIZE: u64 = 100 * 1024 * 1024;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Default)]
pub(crate) struct Updates {
    candidate: AsyncMutex<Option<Package>>,
    cancel: Mutex<Option<oneshot::Sender<()>>>,
}

struct Package {
    update: Update,
    bytes: Option<Vec<u8>>,
}

#[derive(Serialize)]
pub(crate) struct Details {
    version: String,
    notes: String,
    size: u64,
    ready: bool,
}

#[derive(Serialize)]
pub(crate) struct Progress {
    downloaded: u64,
    total: u64,
}

fn updater<R: Runtime>(app: &AppHandle<R>) -> Result<Updater> {
    app.updater_builder()
        .timeout(Duration::from_secs(15))
        .configure_client(|client| {
            client
                .https_only(true)
                .connect_timeout(Duration::from_secs(10))
        })
        .version_comparator(|current, next| {
            next.version.pre.is_empty() && next.version.build.is_empty() && next.version > current
        })
        .restart_after_install(true)
        .build()
        .map_err(|_| "config")
}

fn details(update: &Update) -> Result<Details> {
    let version = &update.version;
    let size = update.raw_json["size"].as_u64().ok_or("manifest")?;
    if update.download_url.as_str() != format!("{RELEASES}/download/v{version}/{FILE}")
        || update.signature.is_empty()
        || !(1..=MAX_SIZE).contains(&size)
    {
        return Err("manifest");
    }
    Ok(Details {
        version: version.clone(),
        notes: update
            .body
            .as_deref()
            .unwrap_or_default()
            .chars()
            .take(8000)
            .collect(),
        size,
        ready: false,
    })
}

fn cache_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join("updates"))
        .map_err(|_| "storage")
}

fn cache(dir: &Path, update: &Update, bytes: &[u8]) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    fs::write(dir.join("setup.bin"), bytes)?;
    fs::write(dir.join("latest.json"), update.raw_json.to_string())
}

fn clear_cache(dir: &Path) {
    let _ = fs::remove_file(dir.join("latest.json"));
    let _ = fs::remove_file(dir.join("setup.bin"));
}

fn restore(dir: &Path, updater: &Updater) -> Option<Package> {
    let manifest = dir.join("latest.json");
    let file = dir.join("setup.bin");
    if fs::metadata(&manifest).ok()?.len() > 256 * 1024 {
        return None;
    }
    let json = serde_json::from_slice(&fs::read(manifest).ok()?).ok()?;
    // Local files are untrusted. Re-check the version, origin and signature.
    let update = updater.restore_update(json).ok()??;
    if details(&update).ok()?.size != fs::metadata(&file).ok()?.len() {
        return None;
    }
    let bytes = fs::read(file).ok()?;
    update.verify(&bytes).ok()?;
    Some(Package {
        update,
        bytes: Some(bytes),
    })
}

#[tauri::command]
pub(crate) async fn restore_update<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Updates>,
) -> Result<Option<Details>> {
    let mut slot = state.candidate.try_lock().map_err(|_| "busy")?;
    let dir = cache_dir(&app)?;
    *slot = restore(&dir, &updater(&app)?);
    if slot.is_none() {
        // Stale, incomplete or no longer newer than the installed build.
        clear_cache(&dir);
    }
    slot.as_ref()
        .map(|p| {
            let mut info = details(&p.update)?;
            info.ready = true;
            Ok(info)
        })
        .transpose()
}

#[tauri::command]
pub(crate) async fn check_for_update<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Updates>,
) -> Result<Option<Details>> {
    let mut slot = state.candidate.try_lock().map_err(|_| "busy")?;
    let latest = updater(&app)?.check().await.map_err(|_| "check")?;
    select_release(&mut slot, latest, &cache_dir(&app)?)
}

fn select_release(
    slot: &mut Option<Package>,
    latest: Option<Update>,
    dir: &Path,
) -> Result<Option<Details>> {
    let Some(mut update) = latest else {
        clear_cache(dir);
        *slot = None;
        return Ok(None);
    };
    let mut info = details(&update)?;
    if slot.as_ref().is_some_and(|saved| {
        saved.update.signature == update.signature
            && saved.update.version == update.version
            && saved
                .bytes
                .as_ref()
                .is_some_and(|bytes| bytes.len() as u64 == info.size)
    }) {
        info.ready = true;
        return Ok(Some(info));
    }
    clear_cache(dir);
    update.timeout = Some(Duration::from_secs(180));
    *slot = Some(Package {
        update,
        bytes: None,
    });
    Ok(Some(info))
}

fn candidate<'a>(slot: &'a mut Option<Package>, version: &str) -> Result<&'a mut Package> {
    slot.as_mut()
        .filter(|p| p.update.version == version)
        .ok_or("stale")
}

fn download_error(err: Error) -> &'static str {
    match err {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::MissingSignedVersion
        | Error::SignedVersionMismatch { .. } => "signature",
        _ => "network",
    }
}

#[tauri::command]
pub(crate) async fn download_update<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Updates>,
    version: String,
    progress: Channel<Progress>,
) -> Result<bool> {
    let mut slot = state.candidate.try_lock().map_err(|_| "busy")?;
    let package = candidate(&mut slot, &version)?;
    let update = &package.update;
    let size = details(update)?.size;
    let bytes = transfer(&state, update, size, progress).await?;
    // A full disk should not prevent installing a verified in-memory copy.
    let cached = cache_dir(&app).is_ok_and(|dir| cache(&dir, update, &bytes).is_ok());
    package.bytes = Some(bytes);
    Ok(cached)
}

async fn transfer(
    state: &Updates,
    update: &Update,
    size: u64,
    progress: Channel<Progress>,
) -> Result<Vec<u8>> {
    let (cancel, cancelled) = oneshot::channel();
    *state.cancel.lock().unwrap() = Some(cancel);
    let mut downloaded = 0;
    let mut last = Instant::now();
    let result = tokio::select! {
        biased;
        _ = cancelled => Err("cancelled"),
        bytes = update.download(|len, _| {
            downloaded += len as u64;
            if last.elapsed() >= Duration::from_millis(100) || downloaded >= size {
                let _ = progress.send(Progress { downloaded, total: size });
                last = Instant::now();
            }
        }, || {}) => bytes.map_err(download_error),
    };
    state.cancel.lock().unwrap().take();
    let bytes = result?;
    if bytes.len() as u64 != size {
        return Err("size");
    }
    Ok(bytes)
}

#[tauri::command]
pub(crate) fn cancel_update(state: State<'_, Updates>) {
    if let Some(cancel) = state.cancel.lock().unwrap().take() {
        let _ = cancel.send(());
    }
}

#[tauri::command]
pub(crate) async fn install_update(
    state: State<'_, Updates>,
    service: State<'_, Service>,
    version: String,
) -> Result<()> {
    let mut slot = state.candidate.try_lock().map_err(|_| "busy")?;
    let package = candidate(&mut slot, &version)?;
    let bytes = package.bytes.as_ref().ok_or("stale")?;
    // The same exclusive guard also prevents a system close and a new HID
    // write. A launch error releases it. Success exits via the NSIS updater.
    let _guard = service.gate.begin().ok_or("busy")?;
    package.update.install(bytes).map_err(|_| "install")
}

#[tauri::command]
pub(crate) fn open_update_page() -> Result<()> {
    open::that(format!("{RELEASES}/latest")).map_err(|_| "browser")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{backend::Device, simulated::Simulated};
    use serde_json::{json, Value};
    use tauri::test::{self, MockRuntime};

    // A test-only public key and CLI signature bound to version 1.0.0.
    const PUBLIC: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDAwM0NBQzc5ODA4MTM0Q0IKUldUTE5JR0FlYXc4QUdtOGZQcXpCMG5NSi80bTJLYzN6Z3phd2xQL09iT3FmWE5NeFE3bnRuVEoK";
    const SIG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUTE5JR0FlYXc4QUVMUWlKaUNmMlZ2SEZId1NHaXpOU05qMGlycnZ6RGQvK2ZRTEIxeldGbWdVOVBDbWIzQnNkVksxN0JGTXlnWmN6RDNraWFSREFrOUFPc0NGMzM4R1FzPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MjIwMzg2CWZpbGU6Zml4dHVyZS5iaW4JdmVyc2lvbjoxLjAuMApOYytVcHFZL2xmM2xIK1ArTGpUdXF0aUZMRnVpQnJzVnlJT3BWcDMwL2NZMWNCT1RZN05vVlRqZnFnMTdCNDAyYnhxY0I0c3pkZS92cjhQWFUzeGVBdz09Cg==";
    const BYTES: &[u8] = b"Keyboard Hub test fixture";

    fn app(test_key: bool) -> tauri::App<MockRuntime> {
        let mut ctx = test::mock_context(test::noop_assets());
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut plugin = config["plugins"]["updater"].clone();
        assert_eq!(plugin["requireSignedVersion"], true);
        assert_eq!(
            plugin["endpoints"][0],
            format!("{RELEASES}/latest/download/latest.json")
        );
        if test_key {
            plugin["pubkey"] = json!(PUBLIC);
        }
        ctx.config_mut().plugins.0.insert("updater".into(), plugin);
        let builder = test::mock_builder().plugin(tauri_plugin_updater::Builder::new().build());
        crate::configure(builder, Device::new(Simulated::new()))
            .build(ctx)
            .unwrap()
    }

    fn manifest(version: &str) -> Value {
        json!({
            "version":version,"size":BYTES.len(),"notes":"修复更新",
            "platforms":{"windows-x86_64":{
                "url":format!("{RELEASES}/download/v{version}/{FILE}"),
                "signature":SIG
            }}
        })
    }

    #[test]
    fn filters_untrusted_sources_and_requires_signed_stable_versions() {
        let app = app(true);
        let client = updater(app.handle()).unwrap();
        for version in ["0.0.9", "0.1.0", "1.0.0-rc.1", "1.0.0+local"] {
            assert!(client.restore_update(manifest(version)).unwrap().is_none());
        }
        let mut update = client.restore_update(manifest("1.0.0")).unwrap().unwrap();
        assert_eq!(details(&update).unwrap().notes, "修复更新");
        assert!(update.verify(BYTES).is_ok());
        assert_eq!(
            download_error(update.verify(b"modified").unwrap_err()),
            "signature"
        );
        let swapped = client.restore_update(manifest("1.0.1")).unwrap().unwrap();
        assert_eq!(
            download_error(swapped.verify(BYTES).unwrap_err()),
            "signature"
        );
        update.download_url = "https://example.org/other.exe".parse().unwrap();
        assert!(details(&update).is_err());
        update.raw_json["size"] = json!(0);
        assert!(details(&update).is_err());
    }

    #[test]
    fn cached_installer_is_reverified_and_cannot_race_a_write() {
        let app = app(true);
        let client = updater(app.handle()).unwrap();
        let update = client.restore_update(manifest("1.0.0")).unwrap().unwrap();
        let dir = std::env::temp_dir().join(format!("keyboard-hub-test-{}", std::process::id()));
        assert!(!dir.exists());
        cache(&dir, &update, BYTES).unwrap();
        let mut package = restore(&dir, &client);
        let same = select_release(&mut package, Some(update.clone()), &dir)
            .unwrap()
            .unwrap();
        assert!(same.ready && dir.join("setup.bin").exists());
        assert!(candidate(&mut package, "1.0.1").is_err());
        assert_eq!(
            candidate(&mut package, "1.0.0").unwrap().bytes.as_deref(),
            Some(BYTES)
        );
        let bad = vec![0; BYTES.len()];
        cache(&dir, &update, &bad).unwrap();
        assert!(restore(&dir, &client).is_none());
        let mut fresh = None;
        let info = select_release(&mut fresh, Some(update.clone()), &dir)
            .unwrap()
            .unwrap();
        assert!(!info.ready && !dir.join("setup.bin").exists());
        assert!(select_release(&mut fresh, None, &dir).unwrap().is_none() && fresh.is_none());
        fs::remove_dir(dir).unwrap();
        tauri::async_runtime::block_on(async {
            let service = app.state::<Service>();
            let state = app.state::<Updates>();
            let guard = service.gate.begin().unwrap();
            *state.candidate.lock().await = package;
            assert_eq!(
                install_update(app.state(), app.state(), "1.0.0".into()).await,
                Err("busy")
            );
            drop(guard);
            // A failed verification must not leave the write guard held.
            state.candidate.lock().await.as_mut().unwrap().bytes = Some(bad);
            assert_eq!(
                install_update(app.state(), app.state(), "1.0.0".into()).await,
                Err("install")
            );
            assert!(service.gate.begin().is_some());
            let _lock = state.candidate.lock().await;
            assert!(check_for_update(app.handle().clone(), app.state())
                .await
                .is_err());
            assert!(restore_update(app.handle().clone(), app.state())
                .await
                .is_err());
        });
    }

    #[test]
    fn streaming_verifies_signature_reports_progress_and_can_be_cancelled() {
        use std::{
            io::{Read, Write},
            net::TcpListener,
            sync::atomic::{AtomicU64, Ordering},
            sync::Arc,
        };
        let app = app(true);
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut update = app
            .updater_builder()
            .no_proxy()
            .build()
            .unwrap()
            .restore_update(manifest("1.0.0"))
            .unwrap()
            .unwrap();
        update.download_url = format!("http://{}/setup.exe", server.local_addr().unwrap())
            .parse()
            .unwrap();
        update.timeout = Some(Duration::from_secs(4));
        let handler = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut request = [0u8; 4096];
            assert!(stream.read(&mut request).unwrap() > 0);
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                BYTES.len()
            )
            .unwrap();
            stream.write_all(BYTES).unwrap();
        });
        let size = BYTES.len() as u64;
        let received = Arc::new(AtomicU64::new(0));
        let progress = received.clone();
        let channel = Channel::new(move |body| {
            let value: Value = body.deserialize().unwrap();
            progress.store(value["downloaded"].as_u64().unwrap(), Ordering::Relaxed);
            Ok(())
        });
        tauri::async_runtime::block_on(async {
            let state = app.state::<Updates>();
            let bytes = transfer(&state, &update, size, channel).await.unwrap();
            assert_eq!(bytes, BYTES);
            assert_eq!(received.load(Ordering::Relaxed), size);
            let channel = Channel::new(|_| Ok(()));
            let cancel = async {
                assert!(state.cancel.lock().unwrap().is_some());
                cancel_update(app.state());
            };
            let (result, ()) =
                tokio::join!(biased; transfer(&state, &update, size, channel), cancel);
            assert_eq!(result, Err("cancelled"));
            assert!(state.cancel.lock().unwrap().is_none());
        });
        handler.join().unwrap();
    }

    #[test]
    #[ignore = "Fetch the published manifest and verify the installer without launching it."]
    fn verify_published_update() {
        let app = app(false);
        tauri::async_runtime::block_on(async {
            let info = check_for_update(app.handle().clone(), app.state())
                .await
                .expect("fetch latest.json")
                .expect("expected an update for the old test client");
            assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
            let state = app.state::<Updates>();
            let slot = state.candidate.lock().await;
            let update = &slot.as_ref().unwrap().update;
            transfer(&state, update, info.size, Channel::new(|_| Ok(())))
                .await
                .expect("download and verify the published installation package");
            println!(
                "Verified {} bytes for Keyboard Hub {}",
                info.size, info.version
            );
        });
    }

    #[test]
    #[ignore = "Requires a staged, signed release. Run before publishing."]
    fn verify_release_update() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../release");
        let app = app(false);
        let json = serde_json::from_slice(&fs::read(dir.join("latest.json")).unwrap()).unwrap();
        let update = updater(app.handle())
            .unwrap()
            .restore_update(json)
            .unwrap()
            .unwrap();
        let info = details(&update).unwrap();
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        let bytes = fs::read(dir.join(FILE)).unwrap();
        assert_eq!(bytes.len() as u64, info.size);
        update
            .verify(&bytes)
            .expect("The signed installer must match the version and bundled public key");
    }
}

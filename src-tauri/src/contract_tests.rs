//! Exercise Tauri's real command names, argument decoding and response serialization.
#[cfg(all(windows, target_env = "msvc"))]
#[link(name = "resource", kind = "static")]
extern "C" {}
use crate::{
    backend::{Backend, Device},
    commands::Service,
    simulated::{Fault, Simulated},
    DeviceStatus,
};
use serde_json::{json, Value};
use tauri::{
    ipc::{CallbackFn, InvokeBody},
    test::{self, MockRuntime},
    webview::InvokeRequest,
    Manager,
};

struct Harness {
    _app: tauri::App<MockRuntime>,
    view: tauri::WebviewWindow<MockRuntime>,
    bus: Simulated,
    contract: Value,
}
impl Harness {
    fn new() -> Self {
        let bus = Simulated::new();
        let app = crate::configure(test::mock_builder(), Device::new(bus.clone()))
            .build(test::mock_context(test::noop_assets()))
            .unwrap();
        let view = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let contract =
            serde_json::from_str(include_str!("../../tests/device-contract.json")).unwrap();
        let h = Self {
            _app: app,
            view,
            bus,
            contract,
        };
        assert_eq!(h.status(), h.contract["status"]);
        h
    }
    fn invoke(&self, cmd: &str, args: Value) -> Result<Value, Value> {
        invoke(&self.view, cmd, args)
    }
    fn status(&self) -> Value {
        self.invoke("get_device_status", json!({})).unwrap()
    }
    fn submit(&self, case: &str) -> Result<Value, Value> {
        let fixture = &self.contract[case];
        self.invoke(fixture["cmd"].as_str().unwrap(), fixture["args"].clone())
    }
    fn sent(&self) -> Vec<[u8; 65]> {
        self.bus.state().sent.clone()
    }
}

#[test]
fn browser_requests_reach_the_registered_commands_and_generate_expected_reports() {
    for case in ["lighting", "keys", "macro", "clear"] {
        let h = Harness::new();
        assert_eq!(h.submit(case).unwrap(), h.contract[case]["result"]);
        let s = h.bus.state();
        assert!(!s.locked);
        assert!(s.handles.iter().all(|&handle| handle == 1));
        let reports = &s.sent;
        if case == "lighting" {
            assert_eq!(reports.len(), 5);
            assert_eq!(
                &reports[2][..17],
                &[0, 1, 181, 232, 130, 0, 0, 0, 0, 1, 12, 9, 0, 0, 0, 0xaa, 0x55]
            );
            continue;
        }
        let top = if case == "keys" {
            0
        } else {
            assert_eq!(reports[0][2], 0x19);
            assert_eq!((reports[1][2], reports[1][9]), (0x15, 8));
            assert_eq!(reports[10][2], 2);
            let bytes: Vec<_> = reports[2..10]
                .iter()
                .flat_map(|r| r[1..].iter().copied())
                .collect();
            if case == "clear" {
                assert!(bytes[..510].iter().all(|&b| b == 0));
            } else {
                assert_eq!(&bytes[..4], &[0x90, 1, 0, 0]);
                assert_eq!(
                    &bytes[408..420],
                    &[0, 0, 4, 0xb0, 10, 0, 0, 0x50, 0, 0, 4, 0x30]
                );
            }
            assert_eq!(&bytes[510..], &[0xaa, 0x55]);
            11
        };
        assert_eq!(reports.len(), top + 13);
        assert_eq!((reports[top + 1][2], reports[top + 1][9]), (0x11, 9));
        assert_eq!(&reports[top + 2][49..53], &[2, 0, 4, 0]);
        let f12 = if case == "macro" {
            [6, 0, 1, 3]
        } else {
            [0; 4]
        };
        assert_eq!(&reports[top + 2][53..57], &f12);
        assert_eq!(reports.last().unwrap()[2], 0xf0);
    }
}

#[test]
fn invalid_arguments_stale_authorization_and_busy_or_closing_sessions_do_not_send() {
    let h = Harness::new();
    let args = &h.contract["clear"]["args"];
    for invalid in [
        json!({"connection_id":1,"request":args["request"]}),
        json!({"connectionId":1,"request":{"macros":[],"mappings":[],"bindings":[]}}),
        json!({"connectionId":1,"request":{"macros":[],"mappings":[],"bindings":[],"clearMacroTables":true}}),
    ] {
        assert!(h.invoke("sync_macros", invalid).is_err());
    }
    for (case, key, value) in [
        ("lighting", "speed", json!(16)),
        ("keys", "mappings", json!([{"keyIndex":96,"usage":4}])),
        ("macro", "clearMacroTable", json!(true)),
    ] {
        let f = &h.contract[case];
        let mut args = f["args"].clone();
        args["request"][key] = value;
        assert_eq!(
            h.invoke(f["cmd"].as_str().unwrap(), args).unwrap_err()["stage"],
            "not_sent"
        );
    }
    let service = h.view.state::<Service>();
    let guard = service.gate.begin().unwrap();
    assert!(!service.gate.close());
    assert_eq!(h.submit("keys").unwrap_err()["stage"], "not_sent");
    drop(guard);
    assert!(service.gate.close());
    assert_eq!(h.submit("lighting").unwrap_err()["stage"], "not_sent");
    assert!(h.sent().is_empty());
}

#[test]
fn discovery_rejects_descriptor_mismatches() {
    let bus = Simulated::new();
    let device = Device::new(bus.clone());
    let original = bus.state().candidates[0].clone();
    let changes: [fn(&mut DeviceStatus); 9] = [
        |s| s.vendor_id.clear(),
        |s| s.product_id.clear(),
        |s| s.manufacturer = None,
        |s| s.product = None,
        |s| s.version = None,
        |s| s.interface = Some("MI_01".into()),
        |s| s.usage_page = Some(1),
        |s| s.usage = Some(2),
        |s| s.feature_report_length = Some(64),
    ];
    for change in changes {
        let mut wrong = original.clone();
        change(&mut wrong.1);
        bus.state().candidates = vec![wrong];
        assert!(!device.status().connected);
        bus.state().candidates.push(original.clone());
        assert!(device.status().connected);
    }
    assert!(bus.state().sent.is_empty());
}

#[test]
fn lost_or_ambiguous_device_and_driver_conflict_stop_before_first_report() {
    for mode in ["lost", "duplicate", "port", "replaced", "driver", "scan"] {
        let h = Harness::new();
        {
            let mut s = h.bus.state();
            let duplicate = s.candidates[0].clone();
            match mode {
                "lost" => s.candidates.clear(),
                "duplicate" => s.candidates.push(duplicate),
                "port" => s.candidates[0].0 = "port-b".into(),
                "replaced" => s.replaced = true,
                "driver" => s.conflict = true,
                "scan" => s.scan_error = true,
                _ => unreachable!(),
            }
        }
        assert_eq!(
            h.submit("macro").unwrap_err()["stage"],
            "not_sent",
            "{mode}"
        );
        assert!(h.sent().is_empty());
        assert!(!h.bus.state().locked);
        match mode {
            "lost" | "duplicate" | "scan" => assert_eq!(h.status()["connected"], false),
            "port" | "replaced" => assert_eq!(h.status()["connection_id"], 2),
            _ => (),
        }
    }
}

#[test]
fn transport_failures_cancel_and_drain_without_retries_and_invalidate_the_connection() {
    for (case, cmd, fault, sends, stage) in [
        ("lighting", 0x18, Fault::Timeout, 1, "unknown"),
        ("lighting", 0x13, Fault::Rejected, 2, "unknown"),
        ("keys", 0x11, Fault::WrongCommand, 2, "unknown"),
        ("keys", 0x18, Fault::Short, 1, "unknown"),
        ("macro", 0x19, Fault::Read, 1, "macro_table"),
        ("macro", 0x02, Fault::WrongChecksum, 11, "macro_table"),
        ("macro", 0x18, Fault::Send, 12, "top_after_macro"),
        ("clear", 0xf0, Fault::Timeout, 24, "top_after_macro"),
    ] {
        let h = Harness::new();
        h.bus.state().fault = Some((cmd, fault));
        let error = h.submit(case).unwrap_err();
        assert_eq!(error["stage"], stage, "{error}");
        assert!(error["message"].as_str().is_some_and(|s| !s.is_empty()));
        assert_eq!(h.sent().len(), sends);
        {
            let s = h.bus.state();
            assert_eq!(s.cancelled, usize::from(matches!(fault, Fault::Timeout)));
            if matches!(fault, Fault::Timeout) {
                assert!(s.finished > 0)
            }
            assert!(!s.locked);
        }
        assert_eq!(h.status()["connection_id"], 2);
        assert_eq!(h.submit(case).unwrap_err()["stage"], "not_sent");
        assert_eq!(h.sent().len(), sends);
    }
}
fn invoke(
    view: &tauri::WebviewWindow<MockRuntime>,
    cmd: &str,
    args: Value,
) -> Result<Value, Value> {
    test::get_ipc_response(
        view,
        InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: test::INVOKE_KEY.into(),
        },
    )
    .map(|body| body.deserialize::<Value>().unwrap())
}

#[test]
fn pending_command_blocks_close_poll_and_another_writer_until_worker_finishes() {
    let h = Harness::new();
    let (started, wait) = std::sync::mpsc::channel();
    let (release, resume) = std::sync::mpsc::channel();
    h.bus.state().pause = Some((started, resume));
    let view = h.view.clone();
    let args = h.contract["lighting"]["args"].clone();
    let worker = std::thread::spawn(move || invoke(&view, "apply_lighting", args));
    wait.recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let gate = &h.view.state::<Service>().gate;
    assert!(!gate.close());
    assert_eq!(h.status()["connected"], false);
    assert_eq!(h.submit("keys").unwrap_err()["stage"], "not_sent");
    release.send(()).unwrap();
    assert_eq!(
        worker.join().unwrap().unwrap(),
        h.contract["lighting"]["result"]
    );
    assert!(gate.close());
}

#[test]
fn stale_connection_error_keeps_its_wire_shape() {
    let h = Harness::new();
    let mut args = h.contract["keys"]["args"].clone();
    args["connectionId"] = json!(0);
    let err = h.invoke("replace_top_keymap", args).unwrap_err();
    assert_eq!(err, h.contract["staleError"]);
    assert!(h.sent().is_empty());
}

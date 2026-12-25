use super::{backend::Backend, device};

fn send_lighting(request: super::LightingRequest) -> Result<super::SyncResult, super::SyncError> {
    let keyboard = device::native();
    let id = keyboard
        .status()
        .connection_id
        .ok_or_else(|| super::SyncError::not_sent("设备不可用"))?;
    keyboard.write(
        id,
        crate::commands::Operation::Lighting(request),
        std::time::Instant::now() + std::time::Duration::from_secs(4),
    )
}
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
    let result = send_lighting(request);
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
    fn send(brightness: u8) -> Result<super::SyncResult, super::SyncError> {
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
        send_lighting(request)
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
    let status = device::native().status();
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

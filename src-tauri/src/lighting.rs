use super::{LightingRequest, SyncResult};
use std::time::{Duration, Instant};

const REPORT: usize = 65;
const DELAY: Duration = Duration::from_millis(15);

use crate::transport::{checksum, command as packet, Transport};

// Only allow mode codes mapped from the original menu.
fn mode_code(mode: &str) -> Option<u8> {
    match mode {
        "off" => Some(0x00),
        "static" => Some(0x01),
        "single_on" => Some(0x02),
        "single_off" => Some(0x03),
        "stars" => Some(0x04),
        "snowfall" => Some(0x05),
        "blossoms" => Some(0x06),
        "breathing" => Some(0x07),
        "spectrum" => Some(0x08),
        "fountain" => Some(0x09),
        "rainbow_lines" => Some(0x0A),
        "wave" => Some(0x0B),
        "winding" => Some(0x0C),
        "trigger" => Some(0x0D),
        "double_effect" => Some(0x0E),
        "ripple" => Some(0x0F),
        "flowing" => Some(0x10),
        "mountains" => Some(0x11),
        "drizzle" => Some(0x12),
        "shuttle" => Some(0x13),
        _ => None,
    }
}

pub(crate) fn validate(request: &LightingRequest) -> Result<(), String> {
    if mode_code(&request.mode).is_none() {
        return Err("不支持该灯效模式；请使用列表中可同步的模式".into());
    }
    if request.brightness > 15 {
        return Err("亮度应在 0 至 15 范围内".into());
    }
    if request.speed > 15 {
        return Err("动画速度应在 0 至 15 范围内".into());
    }
    if request.mode == "rainbow_lines" {
        if !(2..=3).contains(&request.direction) {
            return Err("多彩纵横仅支持向上或向下方向".into());
        }
    } else if request.direction > 1 {
        return Err("此灯效的方向目前仅支持向右或向左".into());
    }
    Ok(())
}

pub fn run<T: Transport>(
    transport: &mut T,
    request: &LightingRequest,
    deadline: Instant,
) -> Result<SyncResult, String> {
    validate(request)?;
    let mut data = [0u8; REPORT];
    data[1] = mode_code(&request.mode).expect("request was validated before frame construction");
    data[2] = request.red;
    data[3] = request.green;
    data[4] = request.blue;
    data[9] = u8::from(request.random_color);
    data[10] = request.brightness + 1;
    data[11] = request.speed + 1;
    data[12] = request.direction;
    data[15] = 0xaa;
    data[16] = 0x55;
    let checksum = checksum(&data[1..]);
    let execute = |t: &mut T,
                   mut frame: [u8; REPORT],
                   code: u8,
                   expected_checksum: Option<u16>|
     -> Result<(), String> {
        if Instant::now() >= deadline {
            return Err("灯效同步超时；设备状态未知".into());
        }
        let request_copy = frame;
        t.set(&mut frame)
            .map_err(|e| format!("发送命令 {code:02X} 失败；设备状态未知：{e}"))?;
        std::thread::sleep(DELAY);
        if Instant::now() >= deadline {
            return Err("灯效同步超时；设备状态未知".into());
        }
        let mut reply = request_copy;
        t.get(&mut reply)
            .map_err(|e| format!("读取命令 {code:02X} 应答失败；设备状态未知：{e}"))?;
        if Instant::now() >= deadline {
            return Err("灯效同步超时；设备状态未知".into());
        }
        if reply[0] != 0 || reply[1] != 4 || reply[2] != code || reply[4] != 1 {
            return Err(format!(
                "命令 {code:02X} 的应答无效（状态 {:02X}）；设备状态未知",
                reply[4]
            ));
        }
        if let Some(expected) = expected_checksum {
            let got = u16::from_le_bytes([reply[5], reply[6]]);
            if got != expected {
                return Err(format!(
                    "灯效数据校验不符（{got:04X} ≠ {expected:04X}）；设备状态未知"
                ));
            }
        }
        std::thread::sleep(DELAY);
        Ok(())
    };
    execute(transport, packet(0x18, 0), 0x18, None)?;
    execute(transport, packet(0x13, 1), 0x13, None)?;
    if Instant::now() >= deadline {
        return Err("灯效同步超时；设备状态未知".into());
    }
    transport
        .set(&mut data)
        .map_err(|e| format!("发送灯效数据失败；设备状态未知：{e}"))?;
    std::thread::sleep(DELAY);
    execute(transport, packet(0x02, 0), 0x02, Some(checksum))?;
    execute(transport, packet(0xf0, 0), 0xf0, None)?;
    Ok(SyncResult {
        applied: true,
        readback_verified: false,
        message: "键盘已应答灯效设置并校验数据；尚未验证设备读回".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_menu_codes_match_the_frontend_and_protocol_fixture() {
        let modes: Vec<(String, String)> =
            serde_json::from_str(include_str!("../../tests/lighting-modes.json")).unwrap();
        assert_eq!(modes.len(), 20);
        for (code, (label, mode)) in modes.iter().enumerate() {
            assert_eq!(mode_code(mode), Some(code as u8), "{label}");
        }
    }

    struct Mock {
        sent: Vec<[u8; REPORT]>,
        bad_checksum: bool,
    }
    impl Transport for Mock {
        fn set(&mut self, data: &mut [u8; REPORT]) -> Result<(), String> {
            self.sent.push(*data);
            Ok(())
        }
        fn get(&mut self, data: &mut [u8; REPORT]) -> Result<(), String> {
            data[4] = 1;
            if data[2] == 2 {
                let s = self.sent[2][1..].iter().map(|n| *n as u16).sum::<u16>()
                    + u16::from(self.bad_checksum);
                data[5..7].copy_from_slice(&s.to_le_bytes());
            }
            Ok(())
        }
    }
    fn request() -> LightingRequest {
        LightingRequest {
            mode: "wave".into(),
            brightness: 15,
            speed: 10,
            red: 255,
            green: 0,
            blue: 0,
            random_color: true,
            direction: 0,
        }
    }
    #[test]
    fn captures_have_expected_frames_and_checksum() {
        let mut m = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        let r = run(&mut m, &request(), Instant::now() + Duration::from_secs(4)).unwrap();
        assert!(!r.readback_verified);
        assert_eq!(m.sent.len(), 5);
        assert_eq!(m.sent[0][2], 0x18);
        assert_eq!(m.sent[1][2], 0x13);
        assert_eq!(m.sent[1][9], 1);
        assert_eq!(
            &m.sent[2][..17],
            &[0, 11, 255, 0, 0, 0, 0, 0, 0, 1, 16, 11, 0, 0, 0, 0xaa, 0x55]
        );
        assert_eq!(m.sent[3][2], 2);
        assert_eq!(m.sent[4][2], 0xf0);
    }
    #[test]
    fn menu_modes_match_original_driver_and_never_write_keymap_or_macros() {
        let modes = [
            ("off", 0x00),
            ("static", 0x01),
            ("single_on", 0x02),
            ("single_off", 0x03),
            ("stars", 0x04),
            ("snowfall", 0x05),
            ("blossoms", 0x06),
            ("breathing", 0x07),
            ("spectrum", 0x08),
            ("fountain", 0x09),
            ("rainbow_lines", 0x0A),
            ("wave", 0x0B),
            ("winding", 0x0C),
            ("trigger", 0x0D),
            ("double_effect", 0x0E),
            ("ripple", 0x0F),
            ("flowing", 0x10),
            ("mountains", 0x11),
            ("drizzle", 0x12),
            ("shuttle", 0x13),
        ];
        for (name, code) in modes {
            let mut req = request();
            req.mode = name.into();
            if name == "rainbow_lines" {
                req.direction = 2;
            }
            let mut transport = Mock {
                sent: vec![],
                bad_checksum: false,
            };
            run(
                &mut transport,
                &req,
                Instant::now() + Duration::from_secs(4),
            )
            .unwrap();
            assert_eq!(transport.sent.len(), 5, "mode {name}");
            assert_eq!(transport.sent[2][1], code, "mode {name}");
            assert_eq!(
                transport
                    .sent
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| *i != 2)
                    .map(|(_, p)| p[2])
                    .collect::<Vec<_>>(),
                [0x18, 0x13, 0x02, 0xF0]
            );
        }
        for name in ["unknown", "custom", "0x07", "", "lighting", "breathing "] {
            let mut req = request();
            req.mode = name.into();
            let mut transport = Mock {
                sent: vec![],
                bad_checksum: false,
            };
            assert!(run(
                &mut transport,
                &req,
                Instant::now() + Duration::from_secs(4)
            )
            .is_err());
            assert!(transport.sent.is_empty(), "invalid mode {name:?} sent data");
        }
    }
    #[test]
    fn invalid_parameters_produce_no_reports() {
        let mut req = request();
        req.brightness = 16;
        let mut m = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        assert!(run(&mut m, &req, Instant::now() + Duration::from_secs(4)).is_err());
        assert!(m.sent.is_empty());
    }
    #[test]
    fn breathing_mode_uses_original_driver_mode_and_unknown_modes_are_rejected() {
        let mut req = request();
        req.mode = "breathing".into();
        let mut transport = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        run(
            &mut transport,
            &req,
            Instant::now() + Duration::from_secs(4),
        )
        .unwrap();
        assert_eq!(transport.sent[2][1], 0x07);
        req.mode = "unknown".into();
        let mut invalid = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        assert!(run(&mut invalid, &req, Instant::now() + Duration::from_secs(4)).is_err());
        assert!(invalid.sent.is_empty());
    }
    #[test]
    fn expired_deadline_stops_before_any_report() {
        let mut m = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        assert!(run(
            &mut m,
            &request(),
            Instant::now() - Duration::from_millis(1)
        )
        .is_err());
        assert!(m.sent.is_empty());
    }
    #[test]
    fn out_of_range_speed_and_direction_are_rejected() {
        for i in 0..2 {
            let mut req = request();
            match i {
                0 => req.speed = 16,
                1 => req.direction = 2,
                _ => unreachable!(),
            }
            let mut m = Mock {
                sent: vec![],
                bad_checksum: false,
            };
            assert!(run(&mut m, &req, Instant::now() + Duration::from_secs(4)).is_err());
            assert!(m.sent.is_empty());
        }
    }
    #[test]
    fn directions_are_validated_for_each_mode_before_sending() {
        for (mode, valid) in [("rainbow_lines", [2, 3]), ("wave", [0, 1])] {
            for direction in 0..=4 {
                let mut req = request();
                req.mode = mode.into();
                req.direction = direction;
                let mut transport = Mock {
                    sent: vec![],
                    bad_checksum: false,
                };
                let result = run(
                    &mut transport,
                    &req,
                    Instant::now() + Duration::from_secs(4),
                );
                if valid.contains(&direction) {
                    assert!(
                        result.is_ok(),
                        "mode {mode}, direction {direction}: {result:?}"
                    );
                    assert_eq!(transport.sent[2][12], direction);
                } else {
                    assert!(result.is_err(), "mode {mode}, direction {direction}");
                    assert!(transport.sent.is_empty(), "invalid direction sent data");
                }
            }
        }
    }
    #[test]
    fn original_slider_endpoints_and_intermediate_values_use_plus_one_encoding() {
        for (speed, expected) in [(0, 1), (5, 6), (10, 11), (15, 16)] {
            let mut req = request();
            req.speed = speed;
            let mut m = Mock {
                sent: vec![],
                bad_checksum: false,
            };
            run(&mut m, &req, Instant::now() + Duration::from_secs(4)).unwrap();
            assert_eq!(m.sent[2][11], expected);
        }
    }
    #[test]
    fn checksum_failure_stops_before_finalize() {
        let mut m = Mock {
            sent: vec![],
            bad_checksum: true,
        };
        assert!(
            run(&mut m, &request(), Instant::now() + Duration::from_secs(4))
                .unwrap_err()
                .contains("校验")
        );
        assert_eq!(m.sent.len(), 4);
    }
}

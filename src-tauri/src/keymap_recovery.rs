//! Full Top-layer replacement, based on the original driver. No Fn or macro writes.
use crate::transport::{checksum, command, SystemTiming, Timing, Transport};
use crate::TopMapping;
use std::time::{Duration, Instant};
const REPORT: usize = 65;
const DELAY: Duration = Duration::from_millis(15);

fn checked<T: Transport>(
    t: &mut T,
    clock: &mut impl Timing,
    code: u8,
    count: u8,
    checksum: Option<u16>,
    deadline: Instant,
) -> Result<(), String> {
    if clock.now() >= deadline {
        return Err("recovery deadline exceeded; device state unknown".into());
    }
    let original = command(code, count);
    let mut outgoing = original;
    t.set(&mut outgoing)
        .map_err(|e| format!("SetFeature {code:02X} failed: {e}; state unknown"))?;
    clock.sleep(DELAY);
    if clock.now() >= deadline {
        return Err("recovery deadline exceeded; device state unknown".into());
    }
    let mut response = original;
    t.get(&mut response)
        .map_err(|e| format!("GetFeature {code:02X} failed: {e}; state unknown"))?;
    // Especially important for the final ACK: there is no next command to
    // check the deadline if the transport completes its read late.
    if clock.now() >= deadline {
        return Err(format!(
            "基础层命令 {code:02X} 应答超时，设备状态未知，请检查键盘"
        ));
    }
    if response[0] != 0 || response[1] != 4 || response[2] != code || response[4] != 1 {
        return Err(format!(
            "unexpected ACK for {code:02X}: {:02X}; state unknown",
            response[4]
        ));
    }
    if let Some(expected) = checksum {
        let actual = u16::from_le_bytes([response[5], response[6]]);
        if actual != expected {
            return Err(format!(
                "checksum mismatch {actual:04X} != {expected:04X}; state unknown"
            ));
        }
    }
    clock.sleep(DELAY);
    Ok(())
}
const VALID_INDICES: &[u8] = &[
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
    32, 33, 34, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 55, 56, 57, 58, 59,
    60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85,
    86, 87, 88, 91, 92, 93, 94, 95, 98, 99, 100, 101, 102, 103, 104, 105, 106, 117, 118, 119, 120,
    121, 122, 123,
];
const VALID_USAGES: &[u8] = &[
    0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x11, 0x12, 0x13,
    0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1A, 0x1B, 0x1C, 0x1D, 0x1E, 0x1F, 0x20, 0x21, 0x22, 0x23,
    0x24, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2A, 0x2B, 0x2C, 0x2D, 0x2E, 0x2F, 0x30, 0x31, 0x33, 0x34,
    0x35, 0x36, 0x37, 0x38, 0x39, 0x3A, 0x3B, 0x3C, 0x3D, 0x3E, 0x3F, 0x40, 0x41, 0x42, 0x43, 0x44,
    0x45, 0x4A, 0x4B, 0x4C, 0x4D, 0x4E, 0x4F, 0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
    0x59, 0x5A, 0x5B, 0x5C, 0x5D, 0x5E, 0x5F, 0x60, 0x61, 0x62, 0x63,
];
pub fn validate(mappings: &[TopMapping]) -> Result<(), String> {
    let mut seen = [false; 124];
    for mapping in mappings {
        if !VALID_INDICES.contains(&mapping.key_index) {
            return Err(format!("不可编辑的按键索引: {}", mapping.key_index));
        }
        if !VALID_USAGES.contains(&mapping.usage) {
            return Err(format!(
                "目标键码 {:02X} 不属于支持的普通按键",
                mapping.usage
            ));
        }
        if seen[mapping.key_index as usize] {
            return Err(format!("重复的按键索引: {}", mapping.key_index));
        }
        seen[mapping.key_index as usize] = true;
    }
    Ok(())
}
pub fn replace_top<T: Transport>(
    t: &mut T,
    mappings: &[TopMapping],
    deadline: Instant,
) -> Result<(), String> {
    validate(mappings)?;
    let mut data = [0u8; 576];
    for mapping in mappings {
        let i = usize::from(mapping.key_index) * 4;
        data[i..i + 4].copy_from_slice(&[2, 0, mapping.usage, 0]);
    }
    data[574..].copy_from_slice(&[0xAA, 0x55]);
    write_prepared_top(t, &data, deadline)
}

/// Validate a prepared Top table without touching the device. Only ordinary
/// mappings and the analyzed macro-binding records are accepted here. A
/// combined macro operation must additionally ensure referenced macro slots
/// exist before starting either transaction.
pub(crate) fn validate_prepared_top(data: &[u8; 576]) -> Result<(), String> {
    if data[572..] != [0, 0, 0xAA, 0x55] {
        return Err("基础层结束标记或保留字段无效".into());
    }
    for (index, entry) in data[..572].as_chunks::<4>().0.iter().enumerate() {
        if *entry == [0, 0, 0, 0] {
            continue;
        }
        if index > u8::MAX as usize || !VALID_INDICES.contains(&(index as u8)) {
            return Err(format!("不可编辑的基础层按键索引: {index}"));
        }
        let valid = match entry {
            [2, 0, usage, 0] => VALID_USAGES.contains(usage),
            [6, slot, 0 | 2, 0] => *slot < 100,
            [6, slot, 1, count] => *slot < 100 && *count != 0,
            _ => false,
        };
        if !valid {
            return Err(format!("基础层按键 {index} 的映射记录无效"));
        }
    }
    Ok(())
}

/// Send an already prepared Top table using the same checked transaction as
/// normal Top replacement. Caller controls the device lock and must perform
/// all cross-table validation before beginning any macro transaction.
pub(crate) fn write_prepared_top<T: Transport>(
    t: &mut T,
    data: &[u8; 576],
    deadline: Instant,
) -> Result<(), String> {
    run_top(t, data, deadline, &mut SystemTiming)
}

fn run_top(
    t: &mut impl Transport,
    data: &[u8; 576],
    deadline: Instant,
    clock: &mut impl Timing,
) -> Result<(), String> {
    validate_prepared_top(data)?;
    let checksum = checksum(data);
    checked(t, clock, 0x18, 0, None, deadline)?;
    checked(t, clock, 0x11, 9, None, deadline)?;
    for i in 0..9 {
        if clock.now() >= deadline {
            return Err(format!(
                "deadline exceeded before data block {i}; state unknown"
            ));
        }
        let mut block = [0u8; REPORT];
        block[1..].copy_from_slice(&data[i * 64..(i + 1) * 64]);
        t.set(&mut block)
            .map_err(|e| format!("data block {i} failed: {e}; state unknown"))?;
        clock.sleep(DELAY);
    }
    checked(t, clock, 0x02, 0, Some(checksum), deadline)?;
    checked(t, clock, 0xF0, 0, None, deadline)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn whitelist_matches_the_shipped_layout() {
        #[derive(serde::Deserialize)]
        struct Key {
            key_index: u8,
            code: u8,
        }
        let keys: Vec<Key> =
            serde_json::from_str(include_str!("../../src/keyboard-layout.json")).unwrap();
        assert_eq!(keys.len(), 99);
        let mut sources: Vec<_> = keys
            .iter()
            .map(|k| k.key_index)
            .filter(|&i| i != 96)
            .collect();
        let mut targets: Vec<_> = keys
            .iter()
            .map(|k| k.code)
            .filter(|u| (4..=164).contains(u))
            .collect();
        sources.sort_unstable();
        targets.sort_unstable();
        assert_eq!(sources, VALID_INDICES);
        assert_eq!(targets, VALID_USAGES);
    }

    struct Mock {
        sent: Vec<[u8; REPORT]>,
        bad_checksum: bool,
    }
    impl Transport for Mock {
        fn set(&mut self, buf: &mut [u8; REPORT]) -> Result<(), String> {
            self.sent.push(*buf);
            Ok(())
        }
        fn get(&mut self, buf: &mut [u8; REPORT]) -> Result<(), String> {
            buf[4] = 1;
            if buf[2] == 2 {
                let sum: u16 = self.sent[2..11]
                    .iter()
                    .flat_map(|p| p[1..].iter())
                    .map(|n| u16::from(*n))
                    .sum();
                let sum = if self.bad_checksum {
                    sum.wrapping_add(1)
                } else {
                    sum
                };
                buf[5..7].copy_from_slice(&sum.to_le_bytes());
            }
            Ok(())
        }
    }
    #[test]
    fn reply_at_or_after_deadline_never_completes_a_top_transaction() {
        use std::cell::Cell;
        struct Clock<'a>(&'a Cell<Instant>);
        impl Timing for Clock<'_> {
            fn now(&self) -> Instant {
                self.0.get()
            }
            fn sleep(&mut self, d: Duration) {
                self.0.set(self.now() + d)
            }
        }
        struct Late<'a> {
            inner: Mock,
            clock: &'a Cell<Instant>,
            late_code: u8,
            arrival: Instant,
        }
        impl Transport for Late<'_> {
            fn set(&mut self, data: &mut [u8; REPORT]) -> Result<(), String> {
                self.inner.set(data)
            }
            fn get(&mut self, data: &mut [u8; REPORT]) -> Result<(), String> {
                self.inner.get(data)?;
                if data[2] == self.late_code {
                    self.clock.set(self.arrival);
                }
                Ok(())
            }
        }
        let mut data = [0u8; 576];
        data[574..].copy_from_slice(&[0xaa, 0x55]);
        for (code, expected_sends) in [(0x18, 1), (0x11, 2), (0x02, 12), (0xf0, 13)] {
            for extra in [0, 90] {
                let now = Cell::new(Instant::now());
                let deadline = now.get() + Duration::from_secs(8);
                let mut transport = Late {
                    inner: Mock {
                        sent: vec![],
                        bad_checksum: false,
                    },
                    clock: &now,
                    late_code: code,
                    arrival: deadline + Duration::from_millis(extra),
                };
                let err = run_top(&mut transport, &data, deadline, &mut Clock(&now)).unwrap_err();
                assert!(err.contains("应答超时"), "{err}");
                assert_eq!(transport.inner.sent.len(), expected_sends);
            }
        }
    }

    #[test]
    fn invalid_prepared_records_are_rejected_before_any_write() {
        for (index, value) in [(575, 0), (572, 1), (96 * 4, 2), (4, 0xff), (5, 1)] {
            let mut bytes = [0; 576];
            bytes[574..].copy_from_slice(&[0xaa, 0x55]);
            bytes[index] = value;
            let mut transport = Mock {
                sent: vec![],
                bad_checksum: false,
            };
            assert!(write_prepared_top(
                &mut transport,
                &bytes,
                Instant::now() + Duration::from_secs(1)
            )
            .is_err());
            assert!(transport.sent.is_empty());
        }
    }

    #[test]
    fn emits_top_only_default_and_never_fn() {
        let mut m = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        replace_top(&mut m, &[], Instant::now() + Duration::from_secs(5)).unwrap();
        assert_eq!(m.sent.len(), 13);
        assert_eq!(&m.sent[0][..3], &[0, 4, 0x18]);
        assert_eq!(&m.sent[1][..3], &[0, 4, 0x11]);
        assert_eq!(m.sent[1][9], 9);
        assert!(m.sent[2..10].iter().all(|p| p.iter().all(|x| *x == 0)));
        assert!(m.sent[10][..63].iter().all(|x| *x == 0));
        assert_eq!(&m.sent[10][63..], &[0xAA, 0x55]);
        assert_eq!(&m.sent[11][..3], &[0, 4, 0x02]);
        assert_eq!(&m.sent[12][..3], &[0, 4, 0xF0]);
    }
    #[test]
    fn checksum_error_does_not_finalize() {
        let mut m = Mock {
            sent: vec![],
            bad_checksum: true,
        };
        assert!(replace_top(&mut m, &[], Instant::now() + Duration::from_secs(5)).is_err());
        assert_eq!(m.sent.len(), 12);
    }
    #[test]
    fn encodes_f12_to_f11_and_rejects_invalid_mappings_before_io() {
        let mut m = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        replace_top(
            &mut m,
            &[TopMapping {
                key_index: 13,
                usage: 0x44,
            }],
            Instant::now() + Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(&m.sent[2][53..57], &[2, 0, 0x44, 0]);
        assert_eq!(m.sent.len(), 13);
        let mut m = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        assert!(replace_top(
            &mut m,
            &[TopMapping {
                key_index: 96,
                usage: 4
            }],
            Instant::now() + Duration::from_secs(5)
        )
        .is_err());
        assert!(m.sent.is_empty());
        assert!(validate(&[TopMapping {
            key_index: 13,
            usage: 0xE1
        }])
        .is_err());
        assert!(validate(&[
            TopMapping {
                key_index: 13,
                usage: 4
            },
            TopMapping {
                key_index: 13,
                usage: 5
            }
        ])
        .is_err());
    }

    #[test]
    fn maps_across_report_boundary_and_last_layout_index() {
        let mut m = Mock {
            sent: vec![],
            bad_checksum: false,
        };
        // Indices 31 and 32 lie on opposite sides of a 64-byte block
        // boundary. Index 123 is the highest index in the keyboard layout.
        let mappings = [
            TopMapping {
                key_index: 31,
                usage: 0x04,
            },
            TopMapping {
                key_index: 32,
                usage: 0x05,
            },
            TopMapping {
                key_index: 123,
                usage: 0x06,
            },
        ];
        replace_top(&mut m, &mappings, Instant::now() + Duration::from_secs(5)).unwrap();
        assert_eq!(&m.sent[3][61..65], &[2, 0, 0x04, 0]);
        assert_eq!(&m.sent[4][1..5], &[2, 0, 0x05, 0]);
        assert_eq!(&m.sent[9][45..49], &[2, 0, 0x06, 0]);
        assert_eq!(&m.sent[10][63..65], &[0xAA, 0x55]);
        assert_eq!(&m.sent[11][..3], &[0, 4, 0x02]);
        assert_eq!(&m.sent[12][..3], &[0, 4, 0xF0]);
    }

    #[test]
    fn failed_data_block_stops_before_checksum_and_finalize() {
        struct FailingBlock {
            attempts: Vec<[u8; REPORT]>,
        }
        impl Transport for FailingBlock {
            fn set(&mut self, buf: &mut [u8; REPORT]) -> Result<(), String> {
                self.attempts.push(*buf);
                if self.attempts.len() == 6 {
                    return Err("injected block failure".into());
                }
                Ok(())
            }
            fn get(&mut self, buf: &mut [u8; REPORT]) -> Result<(), String> {
                buf[4] = 1;
                Ok(())
            }
        }

        let mut m = FailingBlock { attempts: vec![] };
        let error = replace_top(&mut m, &[], Instant::now() + Duration::from_secs(5)).unwrap_err();
        assert!(error.contains("data block 3 failed"), "{error}");
        // Two initial commands, three successful data reports and the failed
        // fourth data report. No checksum or finalize report may follow.
        assert_eq!(m.attempts.len(), 6);
        assert_eq!(&m.attempts[0][..3], &[0, 4, 0x18]);
        assert_eq!(&m.attempts[1][..3], &[0, 4, 0x11]);
        assert!(m.attempts[2..]
            .iter()
            .all(|report| report.iter().all(|byte| *byte == 0)));
    }
}

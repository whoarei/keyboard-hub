//! Candidate full macro-table transaction for the GK600FS.
//!
//! The sequence and 16-bit byte-sum reply match one captured original-driver
//! transaction. A successful acknowledgement does not prove macro execution
//! or readback. This module is not a Tauri command or a hardware entry point.
//! A future device caller must hold both the in-process transaction lock and
//! the existing named DEVICE_MUTEX across macro and any related keymap writes,
//! reject concurrent original-driver operation, and treat the combined writes
//! as non-atomic. Neither Fn-layer safety nor recovery can be inferred here.

use crate::transport::{checksum, command, Transport};
use std::time::{Duration, Instant};

const REPORT: usize = 65;
const PAYLOAD: usize = 64;
const DIRECTORY: usize = 400;
const MAX_TABLE: usize = 0xE00;
const COMMAND_DELAY: Duration = Duration::from_millis(15);
const BULK_BOUNDARY_DELAY: Duration = Duration::from_millis(30);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MacroTableAck {
    pub blocks: u8,
    pub checksum: u16,
    /// The protocol does not provide a verified readback in this path.
    pub readback_verified: bool,
}

/// Reject malformed buffers before opening a transaction. This accepts the
/// contiguous record layout emitted by the analyzed original driver; it does
/// not claim firmware compatibility or validate the semantics of each event.
pub(crate) fn validate_macro_table(data: &[u8]) -> Result<(), String> {
    if data.len() < 8 * PAYLOAD || data.len() > MAX_TABLE || !data.len().is_multiple_of(PAYLOAD) {
        return Err("宏表长度必须为 8 至 56 个完整数据块".into());
    }
    if data[data.len() - 2..] != [0xaa, 0x55] {
        return Err("宏表结束标记无效".into());
    }
    let mut next = DIRECTORY;
    for entry in data[..DIRECTORY].chunks_exact(4) {
        if entry == [0, 0, 0, 0] || entry == [0xff, 0xff, 0xff, 0xff] {
            continue;
        }
        let offset = usize::from(u16::from_le_bytes([entry[0], entry[1]]));
        if entry[2..] != [0, 0] || offset != next || offset + 8 > data.len() - 2 {
            return Err("宏目录偏移或保留字段无效".into());
        }
        let count = usize::from(u16::from_le_bytes([data[offset], data[offset + 1]]));
        if count == 0 || data[offset + 2..offset + 8] != [0; 6] {
            return Err("宏记录头无效".into());
        }
        next = offset
            .checked_add(8)
            .and_then(|n| n.checked_add(count * 4))
            .filter(|n| *n <= data.len() - 2)
            .ok_or_else(|| "宏事件超出数据块范围".to_string())?;
    }
    let expected_blocks = next / PAYLOAD + if next.is_multiple_of(PAYLOAD) { 1 } else { 2 };
    if expected_blocks * PAYLOAD != data.len() || data[next..data.len() - 2].iter().any(|b| *b != 0)
    {
        return Err("宏表填充或块数与原厂布局不符".into());
    }
    Ok(())
}

trait Timing {
    fn now(&self) -> Instant;
    fn sleep(&mut self, duration: Duration);
}
struct SystemTiming;
impl Timing for SystemTiming {
    fn now(&self) -> Instant {
        Instant::now()
    }
    fn sleep(&mut self, duration: Duration) {
        std::thread::sleep(duration)
    }
}

fn deadline<C: Timing>(clock: &C, until: Instant) -> Result<(), String> {
    if clock.now() >= until {
        Err("宏表同步超时；设备状态可能已改变，请检查键盘".into())
    } else {
        Ok(())
    }
}
fn checked<T: Transport, C: Timing>(
    transport: &mut T,
    clock: &mut C,
    until: Instant,
    code: u8,
    count: u8,
    expected_checksum: Option<u16>,
) -> Result<(), String> {
    deadline(clock, until)?;
    // The original single-report helper waits before Set and before Get.
    clock.sleep(COMMAND_DELAY);
    deadline(clock, until)?;
    let original = command(code, count);
    let mut outgoing = original;
    transport
        .set(&mut outgoing)
        .map_err(|e| format!("宏命令 {code:02X} 发送失败；设备状态未知：{e}"))?;
    clock.sleep(COMMAND_DELAY);
    deadline(clock, until)?;
    let mut reply = original;
    transport
        .get(&mut reply)
        .map_err(|e| format!("宏命令 {code:02X} 应答失败；设备状态未知：{e}"))?;
    deadline(clock, until)?;
    if reply[0] != 0 || reply[1] != 4 || reply[2] != code || reply[4] != 1 {
        return Err(format!("宏命令 {code:02X} 的应答无效；设备状态未知"));
    }
    if let Some(expected) = expected_checksum {
        let actual = u16::from_le_bytes([reply[5], reply[6]]);
        if actual != expected {
            return Err(format!(
                "宏表校验不符（{actual:04X} ≠ {expected:04X}）；设备状态未知"
            ));
        }
    }
    Ok(())
}

/// Caller must validate authorization/scope and hold the shared locks described
/// above. No HID device can be opened through this function itself.
pub(crate) fn write_macro_table<T: Transport>(
    transport: &mut T,
    data: &[u8],
    until: Instant,
) -> Result<MacroTableAck, String> {
    run(transport, data, until, &mut SystemTiming)
}

fn run<T: Transport, C: Timing>(
    transport: &mut T,
    data: &[u8],
    until: Instant,
    clock: &mut C,
) -> Result<MacroTableAck, String> {
    validate_macro_table(data)?;
    deadline(clock, until)?;
    let blocks = (data.len() / PAYLOAD) as u8;
    let checksum = checksum(data);
    checked(transport, clock, until, 0x19, 0, None)?;
    checked(transport, clock, until, 0x15, blocks, None)?;
    clock.sleep(BULK_BOUNDARY_DELAY);
    for (index, block) in data.chunks_exact(PAYLOAD).enumerate() {
        deadline(clock, until)?;
        let mut frame = [0; REPORT];
        frame[1..].copy_from_slice(block);
        transport
            .set(&mut frame)
            .map_err(|e| format!("宏数据块 {index} 发送失败；设备状态未知：{e}"))?;
        clock.sleep(COMMAND_DELAY);
    }
    deadline(clock, until)?;
    clock.sleep(BULK_BOUNDARY_DELAY);
    checked(transport, clock, until, 0x02, 0, Some(checksum))?;
    // No 04 F0 was observed on the macro transaction path.
    Ok(MacroTableAck {
        blocks,
        checksum,
        readback_verified: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    struct FakeTiming {
        now: Instant,
        sleeps: Vec<Duration>,
    }
    impl FakeTiming {
        fn new() -> Self {
            Self {
                now: Instant::now(),
                sleeps: Vec::new(),
            }
        }
    }
    impl Timing for FakeTiming {
        fn now(&self) -> Instant {
            self.now
        }
        fn sleep(&mut self, d: Duration) {
            self.sleeps.push(d);
            self.now += d;
        }
    }
    #[derive(Default)]
    struct Mock {
        sent: Vec<[u8; REPORT]>,
        checksum: u16,
        get_codes: Vec<u8>,
        fail_set_at: Option<usize>,
        fail_get: Option<u8>,
        bad_status: Option<u8>,
        bad_checksum: bool,
    }
    impl Transport for Mock {
        fn set(&mut self, frame: &mut [u8; REPORT]) -> Result<(), String> {
            let index = self.sent.len();
            self.sent.push(*frame);
            if self.fail_set_at == Some(index) {
                Err("mock set".into())
            } else {
                Ok(())
            }
        }
        fn get(&mut self, frame: &mut [u8; REPORT]) -> Result<(), String> {
            let code = frame[2];
            self.get_codes.push(code);
            if self.fail_get == Some(code) {
                return Err("mock get".into());
            }
            frame[4] = if self.bad_status == Some(code) { 0 } else { 1 };
            if code == 0x02 {
                let value = self.checksum.wrapping_add(u16::from(self.bad_checksum));
                frame[5..7].copy_from_slice(&value.to_le_bytes());
            }
            Ok(())
        }
    }
    fn table(events: usize) -> Vec<u8> {
        let end = DIRECTORY + if events == 0 { 0 } else { 8 + events * 4 };
        let blocks = end / PAYLOAD + if end.is_multiple_of(PAYLOAD) { 1 } else { 2 };
        let mut data = vec![0u8; blocks * PAYLOAD];
        if events != 0 {
            data[0..2].copy_from_slice(&(DIRECTORY as u16).to_le_bytes());
            data[DIRECTORY..DIRECTORY + 2].copy_from_slice(&(events as u16).to_le_bytes());
            for chunk in data[DIRECTORY + 8..end].chunks_exact_mut(4) {
                chunk.copy_from_slice(&[0xff, 0xff, 0, 0x50]);
            }
        }
        let len = data.len();
        data[len - 2..].copy_from_slice(&[0xaa, 0x55]);
        data
    }
    fn sum(data: &[u8]) -> u16 {
        data.iter()
            .fold(0u16, |n, byte| n.wrapping_add(u16::from(*byte)))
    }
    fn execute(t: &mut Mock, data: &[u8]) -> Result<MacroTableAck, String> {
        let mut c = FakeTiming::new();
        let end = c.now + Duration::from_secs(10);
        run(t, data, end, &mut c)
    }
    #[test]
    fn sends_captured_shape_and_checks_sum_without_fn_or_f0_commands() {
        let data = table(2);
        let mut t = Mock {
            checksum: sum(&data),
            ..Default::default()
        };
        let mut c = FakeTiming::new();
        let end = c.now + Duration::from_secs(10);
        let ack = run(&mut t, &data, end, &mut c).unwrap();
        assert_eq!(
            ack,
            MacroTableAck {
                blocks: 8,
                checksum: sum(&data),
                readback_verified: false
            }
        );
        assert_eq!(t.sent.len(), 11);
        assert_eq!(&t.sent[0][..3], &[0, 4, 0x19]);
        assert_eq!(&t.sent[1][..3], &[0, 4, 0x15]);
        assert_eq!(t.sent[1][9], 8);
        assert_eq!(&t.sent[2][1..], &data[..64]);
        assert_eq!(&t.sent[9][63..], &[0xaa, 0x55]);
        assert_eq!(&t.sent[10][..3], &[0, 4, 0x02]);
        assert_eq!(t.get_codes, [0x19, 0x15, 0x02]);
        assert_eq!(
            c.sleeps
                .iter()
                .filter(|d| **d == BULK_BOUNDARY_DELAY)
                .count(),
            2
        );
    }
    #[test]
    fn long_table_checksum_wraps_to_low_16_bits() {
        let data = table(778);
        assert_eq!(data.len(), MAX_TABLE);
        assert!(data.iter().map(|b| usize::from(*b)).sum::<usize>() > u16::MAX as usize);
        let mut t = Mock {
            checksum: sum(&data),
            ..Default::default()
        };
        assert_eq!(execute(&mut t, &data).unwrap().checksum, sum(&data));
        assert_eq!(t.sent[1][9], 56);
        assert_eq!(t.sent.len(), 59);
    }
    #[test]
    fn invalid_tables_are_rejected_before_any_io() {
        let mut inputs = vec![vec![], vec![0; 512], table(1), table(2), table(1)];
        inputs[2][0] = 0x91; // Not a record boundary.
        inputs[3][DIRECTORY + 2] = 1; // Reserved header byte.
        inputs[4][DIRECTORY] = 0xff; // Event count overflows payload.
        for input in inputs {
            let mut t = Mock::default();
            assert!(execute(&mut t, &input).is_err());
            assert!(t.sent.is_empty());
        }
    }
    #[test]
    fn failed_command_or_data_stops_before_end() {
        let data = table(2);
        for (index, expected_count) in [(0, 1), (1, 2), (4, 5)] {
            let mut t = Mock {
                fail_set_at: Some(index),
                ..Default::default()
            };
            assert!(execute(&mut t, &data).is_err());
            assert_eq!(t.sent.len(), expected_count);
            assert!(!t.get_codes.contains(&0x02));
        }
        for code in [0x19, 0x15] {
            let mut t = Mock {
                bad_status: Some(code),
                ..Default::default()
            };
            assert!(execute(&mut t, &data).is_err());
            assert!(!t.get_codes.contains(&0x02));
        }
    }
    #[test]
    fn wrong_checksum_and_get_failure_are_not_acknowledged() {
        let data = table(2);
        let mut t = Mock {
            checksum: sum(&data),
            bad_checksum: true,
            ..Default::default()
        };
        assert!(execute(&mut t, &data).unwrap_err().contains("校验"));
        assert_eq!(t.sent.len(), 11);
        let mut t = Mock {
            fail_get: Some(0x02),
            ..Default::default()
        };
        assert!(execute(&mut t, &data).is_err());
        assert_eq!(t.sent.len(), 11);
    }
    #[test]
    fn expiration_never_starts_or_continues_data_writes() {
        let data = table(2);
        let mut t = Mock::default();
        let mut c = FakeTiming::new();
        let already_expired = c.now;
        assert!(run(&mut t, &data, already_expired, &mut c).is_err());
        assert!(t.sent.is_empty());
        let mut c = FakeTiming::new();
        let timeout_before_bulk = c.now + Duration::from_millis(90);
        assert!(run(&mut t, &data, timeout_before_bulk, &mut c).is_err());
        assert_eq!(t.sent.len(), 2);
        assert!(!t.get_codes.contains(&0x02));
    }
}

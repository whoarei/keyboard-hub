//! Shared Windows feature-report layout. Per-operation acknowledgement and
//! timing rules stay in the protocol-specific transaction implementations.
use crate::protocol::REPORT_SIZE;
use std::time::{Duration, Instant};
pub(crate) trait Timing {
    fn now(&self) -> Instant;
    fn sleep(&mut self, duration: Duration);
}
pub(crate) struct SystemTiming;
impl Timing for SystemTiming {
    fn now(&self) -> Instant {
        Instant::now()
    }
    fn sleep(&mut self, duration: Duration) {
        std::thread::sleep(duration)
    }
}

pub trait Transport {
    fn set(&mut self, data: &mut [u8; REPORT_SIZE]) -> Result<(), String>;
    fn get(&mut self, data: &mut [u8; REPORT_SIZE]) -> Result<(), String>;
}

pub fn command(code: u8, count: u8) -> [u8; REPORT_SIZE] {
    let mut report = [0; REPORT_SIZE];
    report[1] = 4;
    report[2] = code;
    report[9] = count;
    report
}

pub fn checksum(payload: &[u8]) -> u16 {
    payload
        .iter()
        .fold(0u16, |sum, byte| sum.wrapping_add(u16::from(*byte)))
}

/// Finish exactly once. A failed wait must cancel and drain before the
/// kernel-owned stack buffer is released, even if cancellation also fails.
pub(crate) fn complete_read(
    wait: Result<(), String>,
    finish: impl FnOnce(bool) -> Result<u32, String>,
) -> Result<(), String> {
    let result = finish(wait.is_err());
    wait?;
    let returned = result?;
    if returned != 64 {
        return Err(format!("设备应答长度异常：{returned}（预期 64）"));
    }
    Ok(())
}

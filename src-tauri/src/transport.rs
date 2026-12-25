//! Shared Windows feature-report layout. Per-operation acknowledgement and
//! timing rules stay in the protocol-specific transaction implementations.
use crate::protocol::REPORT_SIZE;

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

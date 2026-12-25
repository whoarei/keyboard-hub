//! Test-only model of the original macro transaction (VA 0x4207E0).
//!
//! There is no device entry point. Macro-specific acknowledgements, the
//! meaning of bytes following status 01 and any checksum are not verified.
//! The model stops on failure rather than copying the original caller's
//! unchecked return values. It does not assert that a macro was applied.

use crate::protocol::{macro_frames, RawMacroEvent, REPORT_SIZE};
use crate::transport::Transport;

/// Time and sleeping are injected, so tests never sleep or access hardware.
trait Clock {
    fn now_ms(&self) -> u64;
    fn sleep_ms(&mut self, milliseconds: u32);
}

#[derive(Debug, PartialEq, Eq)]
struct ObservedReplies {
    start: [u8; REPORT_SIZE],
    selector: [u8; REPORT_SIZE],
    end: [u8; REPORT_SIZE],
}

fn check_deadline<C: Clock>(clock: &C, deadline_ms: u64) -> Result<(), String> {
    if clock.now_ms() >= deadline_ms {
        Err("macro transaction deadline exceeded; device state unknown".into())
    } else {
        Ok(())
    }
}

/// Models a candidate transaction, recording raw replies without assuming the
/// macro checksum or device semantics. `command_delay_ms` is the helper's
/// caller-supplied delay, not a macro-specific value verified on hardware.
fn simulate<T: Transport, C: Clock>(
    transport: &mut T,
    clock: &mut C,
    slots: &[Vec<RawMacroEvent>],
    deadline_ms: u64,
    command_delay_ms: u32,
) -> Result<ObservedReplies, String> {
    // Construct and validate the entire frame list before the first report.
    let frames = macro_frames(slots).map_err(|e| format!("invalid macro: {e}"))?;
    let mut replies = Vec::new();
    for frame in frames {
        if frame.delay_before_ms != 0 {
            check_deadline(clock, deadline_ms)?;
            clock.sleep_ms(frame.delay_before_ms);
        }
        check_deadline(clock, deadline_ms)?;
        let original = frame.report;
        let mut request = original;
        transport
            .set(&mut request)
            .map_err(|e| format!("macro SetFeature failed: {e}; device state unknown"))?;
        clock.sleep_ms(command_delay_ms);
        if frame.check_status {
            check_deadline(clock, deadline_ms)?;
            let mut reply = original;
            transport
                .get(&mut reply)
                .map_err(|e| format!("macro GetFeature failed: {e}; device state unknown"))?;
            check_deadline(clock, deadline_ms)?;
            if reply[0] != 0 || reply[1] != 4 || reply[2] != original[2] || reply[4] != 1 {
                return Err(format!(
                    "unexpected macro reply for {:02X}; device state unknown",
                    original[2]
                ));
            }
            replies.push(reply);
        }
    }
    let [start, selector, end]: [[u8; REPORT_SIZE]; 3] = replies
        .try_into()
        .map_err(|_| "unexpected macro command sequence".to_string())?;
    Ok(ObservedReplies {
        start,
        selector,
        end,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Default)]
    struct FakeClock {
        now: u64,
        sleeps: Vec<u32>,
    }
    impl Clock for FakeClock {
        fn now_ms(&self) -> u64 {
            self.now
        }
        fn sleep_ms(&mut self, ms: u32) {
            self.sleeps.push(ms);
            self.now += u64::from(ms);
        }
    }
    #[derive(Default)]
    struct Mock {
        sent: Vec<[u8; REPORT_SIZE]>,
        received: Vec<u8>,
        fail_at_set: Option<usize>,
        bad_ack: Option<u8>,
        fail_ack: Option<u8>,
    }
    impl Transport for Mock {
        fn set(&mut self, data: &mut [u8; REPORT_SIZE]) -> Result<(), String> {
            let index = self.sent.len();
            self.sent.push(*data);
            if self.fail_at_set == Some(index) {
                Err("injected failure".into())
            } else {
                Ok(())
            }
        }
        fn get(&mut self, data: &mut [u8; REPORT_SIZE]) -> Result<(), String> {
            let code = data[2];
            self.received.push(code);
            if self.fail_ack == Some(code) {
                return Err("injected failure".into());
            }
            data[4] = if self.bad_ack == Some(code) { 0 } else { 1 };
            // Deliberately arbitrary: status success is not a verified checksum.
            data[5] = 0x12;
            data[6] = 0x34;
            Ok(())
        }
    }
    fn event() -> RawMacroEvent {
        [0, 0, 4, 0xb0]
    }
    #[test]
    fn models_sequence_data_and_raw_replies_without_extra_finalize() {
        let mut t = Mock::default();
        let mut c = FakeClock::default();
        let r = simulate(&mut t, &mut c, &[vec![event()]], 5000, 15).unwrap();
        assert_eq!(&t.sent[0][..3], &[0, 4, 0x19]);
        assert_eq!(&t.sent[1][..3], &[0, 4, 0x15]);
        assert_eq!(t.sent[1][9], 8);
        assert_eq!(t.sent.len(), 11);
        assert_eq!(&t.sent[9][63..65], &[0xaa, 0x55]);
        assert_eq!(&t.sent[10][..3], &[0, 4, 0x02]);
        assert_eq!(t.received, [0x19, 0x15, 0x02]);
        assert_eq!(&r.end[5..7], &[0x12, 0x34]);
        assert_eq!(c.sleeps.iter().filter(|&&n| n == 30).count(), 2);
    }
    #[test]
    fn invalid_input_and_expired_deadline_never_send() {
        let mut t = Mock::default();
        assert!(simulate(
            &mut t,
            &mut FakeClock::default(),
            &vec![vec![]; 101],
            5000,
            0
        )
        .is_err());
        assert!(t.sent.is_empty());
        assert!(simulate(&mut t, &mut FakeClock::default(), &[], 0, 0).is_err());
        assert!(t.sent.is_empty());
    }
    #[test]
    fn bad_command_reply_or_get_failure_stops_before_data() {
        for code in [0x19, 0x15] {
            for get_error in [false, true] {
                let mut t = Mock::default();
                if get_error {
                    t.fail_ack = Some(code);
                } else {
                    t.bad_ack = Some(code);
                }
                assert!(simulate(&mut t, &mut FakeClock::default(), &[], 5000, 0).is_err());
                assert_eq!(t.sent.len(), if code == 0x19 { 1 } else { 2 });
                assert!(t.sent.iter().all(|p| p[2] != 0x02));
            }
        }
    }
    #[test]
    fn data_failure_or_deadline_stops_without_sending_end() {
        let mut t = Mock {
            fail_at_set: Some(4),
            ..Mock::default()
        };
        assert!(simulate(
            &mut t,
            &mut FakeClock::default(),
            &[vec![event()]],
            5000,
            15
        )
        .is_err());
        assert_eq!(t.sent.len(), 5);
        assert_eq!(t.received, [0x19, 0x15]);
        let mut t = Mock::default();
        // First two command delays plus the required 30ms pre-data pause.
        assert!(simulate(&mut t, &mut FakeClock::default(), &[], 60, 15).is_err());
        assert_eq!(t.sent.len(), 2);
        assert_eq!(t.received, [0x19, 0x15]);
    }
    #[test]
    fn bad_end_ack_is_an_error_not_confirmation() {
        let mut t = Mock {
            bad_ack: Some(0x02),
            ..Mock::default()
        };
        assert!(simulate(&mut t, &mut FakeClock::default(), &[vec![event()]], 5000, 0).is_err());
        assert_eq!(t.received, [0x19, 0x15, 0x02]);
        assert_eq!(t.sent.len(), 11);
    }
}

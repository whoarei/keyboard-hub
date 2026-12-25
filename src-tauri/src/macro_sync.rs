//! Coordinated macro and Top transactions. Neither operation is atomic with
//! the other; caller must hold the same device handle and both shared locks for
//! the entire call and must reject concurrent use of the original driver.
//!
//! A successful result confirms the device ACKs and checksums only. There is
//! no configuration readback or guaranteed rollback on failure.
use crate::macro_plan::PreparedMacroPlan;
use crate::macro_transport;
use crate::protocol::Frame;
use crate::transport::{checksum, command, Transport};
use crate::{keymap_recovery, FailureStage, SyncError};
use std::time::Instant;

fn command_matches(frame: &Frame, code: u8, count: u8) -> bool {
    frame.report == command(code, count)
}

/// Validate both transactions completely before sending even the first report.
/// The plan must originate from `macro_plan::prepare`, not frontend raw bytes.
fn preflight(plan: &PreparedMacroPlan) -> Result<(Vec<u8>, [u8; 576]), String> {
    let macro_frames = &plan.macro_frames;
    if !(11..=59).contains(&macro_frames.len()) {
        return Err("宏事务帧数无效".into());
    }
    let blocks = macro_frames.len() - 3;
    if !command_matches(&macro_frames[0], 0x19, 0)
        || !command_matches(&macro_frames[1], 0x15, blocks as u8)
        || !command_matches(&macro_frames[macro_frames.len() - 1], 0x02, 0)
    {
        return Err("宏事务命令无效".into());
    }
    let mut macro_data = Vec::with_capacity(blocks * 64);
    for frame in &macro_frames[2..macro_frames.len() - 1] {
        if frame.report[0] != 0 {
            return Err("宏数据报告 ID 无效".into());
        }
        macro_data.extend_from_slice(&frame.report[1..]);
    }
    macro_transport::validate_macro_table(&macro_data)?;
    if checksum(&macro_data) != plan.macro_checksum {
        return Err("宏表预检校验不符".into());
    }

    let top = &plan.top_frames;
    if top.len() != 13
        || !command_matches(&top[0], 0x18, 0)
        || !command_matches(&top[1], 0x11, 9)
        || !command_matches(&top[11], 0x02, 0)
        || !command_matches(&top[12], 0xF0, 0)
    {
        return Err("基础层事务命令无效".into());
    }
    let mut top_data = [0u8; 576];
    for (index, frame) in top[2..11].iter().enumerate() {
        if frame.report[0] != 0 {
            return Err("基础层数据报告 ID 无效".into());
        }
        top_data[index * 64..(index + 1) * 64].copy_from_slice(&frame.report[1..]);
    }
    keymap_recovery::validate_prepared_top(&top_data)?;
    if checksum(&top_data) != plan.top_checksum {
        return Err("基础层预检校验不符".into());
    }
    let mut bindings = 0;
    for entry in top_data[..572].as_chunks::<4>().0 {
        if entry[0] == 6 {
            bindings += 1;
            let directory = &macro_data[usize::from(entry[1]) * 4..usize::from(entry[1]) * 4 + 4];
            if directory == [0, 0, 0, 0] || directory == [0xff, 0xff, 0xff, 0xff] {
                return Err("基础层宏绑定引用了空槽".into());
            }
        }
    }
    if plan.clear_macro_table {
        // The clear form is intentionally narrow: the complete 512-byte
        // empty-table image inferred from the original driver, with no macro
        // references in the Top table. It is not device-readback evidence.
        if bindings != 0
            || macro_data.len() != 512
            || macro_data[..510].iter().any(|byte| *byte != 0)
        {
            return Err("清空宏表的预检数据或基础层绑定无效".into());
        }
    } else if bindings == 0 {
        return Err("至少需要一个有效的基础层宏绑定".into());
    }
    Ok((macro_data, top_data))
}

/// Execute the already prepared, immutable snapshot. Never reopen the device
/// or release its shared lock between the two independent transactions.
pub(crate) fn run<T: Transport>(
    transport: &mut T,
    prepared: &PreparedMacroPlan,
    deadline: Instant,
) -> Result<(), SyncError> {
    let (macro_data, top_data) = preflight(prepared)
        .map_err(|e| SyncError::not_sent(format!("宏同步预检失败，未发送任何数据：{e}")))?;
    if Instant::now() >= deadline {
        return Err(SyncError::not_sent("宏同步预检超时，未发送任何数据"));
    }
    macro_transport::write_macro_table(transport, &macro_data, deadline).map_err(|e| {
        SyncError {
            stage: FailureStage::MacroTable,
            message: format!("宏表写入未完成，设备状态未知；基础层尚未开始写入：{e}"),
        }
    })?;
    keymap_recovery::write_prepared_top(transport, &top_data, deadline).map_err(|e| SyncError {
        stage: FailureStage::TopAfterMacro,
        message: format!(
            "宏表已获设备确认，但基础层写入未完成；两次写入不能自动回滚，设备状态未知：{e}"
        ),
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::macro_plan::{
        self, DraftEvent, MacroBinding, MacroDraft, MacroPlanRequest, Playback, Repeat,
    };
    use std::time::Duration;

    fn plan() -> PreparedMacroPlan {
        macro_plan::prepare(&MacroPlanRequest {
            clear_macro_table: false,
            macros: vec![MacroDraft {
                id: "test".into(),
                events: vec![
                    DraftEvent::KeyDown("KeyA".into()),
                    DraftEvent::KeyUp("KeyA".into()),
                ],
                repeat: Repeat {
                    mode: Playback::Once,
                    count: 1,
                },
            }],
            bindings: vec![MacroBinding {
                key_index: 13,
                macro_id: "test".into(),
            }],
            mappings: vec![],
        })
        .unwrap()
    }
    struct Mock {
        sent: Vec<[u8; 65]>,
        fail_set_at: Option<usize>,
        fail_get_at: Option<usize>,
        bad_checksum_at: Option<usize>,
        gets: usize,
        macro_checksum: u16,
        top_checksum: u16,
        macro_sets: usize,
    }
    impl Mock {
        fn new(p: &PreparedMacroPlan) -> Self {
            Self {
                sent: vec![],
                fail_set_at: None,
                fail_get_at: None,
                bad_checksum_at: None,
                gets: 0,
                macro_checksum: p.macro_checksum,
                top_checksum: p.top_checksum,
                macro_sets: p.macro_frames.len(),
            }
        }
    }
    impl Transport for Mock {
        fn set(&mut self, report: &mut [u8; 65]) -> Result<(), String> {
            let i = self.sent.len();
            self.sent.push(*report);
            if self.fail_set_at == Some(i) {
                Err("模拟发送失败".into())
            } else {
                Ok(())
            }
        }
        fn get(&mut self, report: &mut [u8; 65]) -> Result<(), String> {
            let i = self.gets;
            self.gets += 1;
            if self.fail_get_at == Some(i) {
                return Err("模拟应答失败".into());
            }
            report[4] = 1;
            if report[2] == 2 {
                let mut sum = if self.sent.len() <= self.macro_sets {
                    self.macro_checksum
                } else {
                    self.top_checksum
                };
                if self.bad_checksum_at == Some(i) {
                    sum = sum.wrapping_add(1);
                }
                report[5..7].copy_from_slice(&sum.to_le_bytes());
            }
            Ok(())
        }
    }
    #[test]
    fn writes_both_transactions_in_order_without_fn() {
        let p = plan();
        let mut t = Mock::new(&p);
        run(&mut t, &p, Instant::now() + Duration::from_secs(5)).unwrap();
        assert_eq!(t.sent.len(), p.macro_frames.len() + p.top_frames.len());
        assert_eq!(t.sent[0][2], 0x19);
        assert_eq!(t.sent[p.macro_frames.len()][2], 0x18);
        assert_eq!(t.sent[p.macro_frames.len() + 1][2], 0x11);
        assert!(!t.sent.iter().any(|f| f[0..3] == [0, 4, 0x27]));
    }
    #[test]
    fn every_corrupt_preflight_fails_without_any_io() {
        let changes: [fn(&mut PreparedMacroPlan); 8] = [
            |p| p.macro_frames.clear(),
            |p| p.macro_frames[1].report[9] ^= 1,
            |p| p.macro_frames[2].report[0] = 1,
            |p| p.macro_checksum ^= 1,
            |p| p.top_frames[0].report[2] ^= 1,
            |p| p.top_frames[2].report[0] = 1,
            |p| p.top_checksum ^= 1,
            // Point to an empty slot while preserving an otherwise valid sum.
            |p| {
                p.top_frames[2].report[54] = 1;
                p.top_checksum += 1;
            },
        ];
        for change in changes {
            let mut p = plan();
            let mut io = Mock::new(&p);
            change(&mut p);
            let e = run(&mut io, &p, Instant::now() + Duration::from_secs(5)).unwrap_err();
            assert!(matches!(e.stage, FailureStage::NotSent));
            assert!(io.sent.is_empty());
            assert_eq!(io.gets, 0);
        }
    }

    #[test]
    fn malformed_snapshot_and_expired_deadline_never_send() {
        let p = plan();
        let mut t = Mock::new(&p);
        assert!(run(&mut t, &p, Instant::now())
            .unwrap_err()
            .message
            .contains("未发送"));
        assert!(t.sent.is_empty());
        let mut p = plan();
        p.top_frames[2].report[53] = 7;
        let mut t = Mock::new(&p);
        assert!(run(&mut t, &p, Instant::now() + Duration::from_secs(5))
            .unwrap_err()
            .message
            .contains("预检失败"));
        assert!(t.sent.is_empty());
        let mut p = plan();
        p.macro_frames[2].report[1] ^= 1;
        let mut t = Mock::new(&p);
        assert!(run(&mut t, &p, Instant::now() + Duration::from_secs(5))
            .unwrap_err()
            .message
            .contains("预检失败"));
        assert!(t.sent.is_empty());
    }
    #[test]
    fn explicit_empty_table_sends_before_preserved_top_mappings() {
        use crate::macro_plan::OrdinaryMapping;
        let plan = macro_plan::prepare(&MacroPlanRequest {
            clear_macro_table: true,
            macros: vec![],
            bindings: vec![],
            mappings: vec![OrdinaryMapping {
                key_index: 13,
                usage: 4,
            }],
        })
        .unwrap();
        assert_eq!(plan.macro_checksum, 0xff);
        let mut transport = Mock::new(&plan);
        run(
            &mut transport,
            &plan,
            Instant::now() + Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(transport.sent[1][9], 8);
        assert!(transport.sent[2..9]
            .iter()
            .all(|f| f[1..].iter().all(|b| *b == 0)));
        assert!(transport.sent[9][1..63].iter().all(|b| *b == 0));
        assert_eq!(&transport.sent[9][63..65], &[0xaa, 0x55]);
        assert_eq!(
            &transport.sent[plan.macro_frames.len() + 2][53..57],
            &[2, 0, 4, 0]
        );
        assert!(!transport.sent.iter().any(|f| f[0..3] == [0, 4, 0x27]));
    }
    #[test]
    fn clear_marker_must_match_prepared_tables_before_any_write() {
        let mut nonempty = plan();
        nonempty.clear_macro_table = true;
        let mut t = Mock::new(&nonempty);
        assert!(run(&mut t, &nonempty, Instant::now() + Duration::from_secs(5)).is_err());
        assert!(t.sent.is_empty());

        let mut empty = macro_plan::prepare(&MacroPlanRequest {
            clear_macro_table: true,
            macros: vec![],
            bindings: vec![],
            mappings: vec![],
        })
        .unwrap();
        empty.clear_macro_table = false;
        let mut t = Mock::new(&empty);
        assert!(run(&mut t, &empty, Instant::now() + Duration::from_secs(5)).is_err());
        assert!(t.sent.is_empty());
    }
    #[test]
    fn macro_failures_do_not_start_top() {
        let p = plan();
        for at in [0, 1, 2, p.macro_frames.len() - 1] {
            let mut t = Mock::new(&p);
            t.fail_set_at = Some(at);
            assert!(run(&mut t, &p, Instant::now() + Duration::from_secs(5))
                .unwrap_err()
                .message
                .contains("基础层尚未开始"));
            assert_eq!(t.sent.len(), at + 1);
        }
        let mut t = Mock::new(&p);
        t.bad_checksum_at = Some(2);
        assert!(run(&mut t, &p, Instant::now() + Duration::from_secs(5))
            .unwrap_err()
            .message
            .contains("基础层尚未开始"));
        assert_eq!(t.sent.len(), p.macro_frames.len());
    }
    #[test]
    fn top_failures_stop_and_explain_non_atomic_state() {
        let p = plan();
        for offset in [0, 1, 2, 11, 12] {
            let at = p.macro_frames.len() + offset;
            let mut t = Mock::new(&p);
            t.fail_set_at = Some(at);
            let error = run(&mut t, &p, Instant::now() + Duration::from_secs(5)).unwrap_err();
            assert!(error.message.contains("宏表已获设备确认"));
            assert!(error.message.contains("不能自动回滚"));
            assert_eq!(t.sent.len(), at + 1);
        }
        // Get order: macro 19/15/02, then Top 18/11/02/F0.
        for (get_at, top_sets) in [(3, 1), (4, 2), (5, 12), (6, 13)] {
            let mut t = Mock::new(&p);
            t.fail_get_at = Some(get_at);
            let error = run(&mut t, &p, Instant::now() + Duration::from_secs(5)).unwrap_err();
            assert!(error.message.contains("宏表已获设备确认"));
            assert_eq!(t.sent.len(), p.macro_frames.len() + top_sets);
        }
        let mut t = Mock::new(&p);
        t.bad_checksum_at = Some(5);
        let error = run(&mut t, &p, Instant::now() + Duration::from_secs(5)).unwrap_err();
        assert!(error.message.contains("宏表已获设备确认"));
        assert!(error.message.contains("checksum mismatch"));
        assert_eq!(t.sent.len(), p.macro_frames.len() + 12); // no F0
    }
}

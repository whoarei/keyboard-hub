//! Test-only HID peer. Tracks the advertised block count rather than guessing
//! commands from the leading bytes of arbitrary macro or keymap payloads.
use crate::{
    backend::{Candidate, Platform},
    transport::{complete_read, Transport},
    DeviceStatus,
};
use std::{
    sync::{Arc, Mutex, MutexGuard},
    time::Instant,
};

#[derive(Clone, Copy, Debug)]
pub enum Fault {
    Send,
    Read,
    Timeout,
    Short,
    Rejected,
    WrongCommand,
    WrongChecksum,
}

pub struct State {
    pub candidates: Vec<(String, DeviceStatus)>,
    pub conflict: bool,
    pub scan_error: bool,
    pub replaced: bool,
    pub fault: Option<(u8, Fault)>,
    pub sent: Vec<[u8; 65]>,
    pub handles: Vec<usize>,
    pub cancelled: usize,
    pub finished: usize,
    pub locked: bool,
    pub pause: Option<(std::sync::mpsc::Sender<()>, std::sync::mpsc::Receiver<()>)>,
    scans: usize,
}
#[derive(Clone)]
pub struct Simulated(Arc<Mutex<State>>);
impl Simulated {
    pub fn new() -> Self {
        let status = DeviceStatus {
            connected: true,
            connection_id: None,
            vendor_id: "05AC".into(),
            product_id: "024F".into(),
            manufacturer: Some("SOAI".into()),
            product: Some("Gaming Keyboard".into()),
            version: Some("0117".into()),
            interface: Some("MI_02".into()),
            usage_page: Some(0xff13),
            usage: Some(1),
            feature_report_length: Some(65),
            message: "已识别配置接口".into(),
        };
        Self(Arc::new(Mutex::new(State {
            candidates: vec![("port-a".into(), status)],
            conflict: false,
            scan_error: false,
            replaced: false,
            fault: None,
            sent: vec![],
            handles: vec![],
            cancelled: 0,
            finished: 0,
            locked: false,
            pause: None,
            scans: 0,
        })))
    }
    pub fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap()
    }
}
struct Exclusive(Simulated);
impl Drop for Exclusive {
    fn drop(&mut self) {
        self.0.state().locked = false;
    }
}

impl Platform for Simulated {
    type Handle = usize;
    fn acquire(&self) -> Result<impl Sized, String> {
        let mut s = self.state();
        if s.conflict || s.locked {
            return Err("设备正在使用中".into());
        }
        s.locked = true;
        Ok(Exclusive(self.clone()))
    }
    fn scan(&self) -> Result<Vec<Candidate<usize>>, String> {
        let mut s = self.state();
        if s.scan_error {
            return Err("设备枚举中断".into());
        }
        s.scans += 1;
        Ok(s.candidates
            .iter()
            .cloned()
            .map(|(path, status)| Candidate {
                path,
                status,
                handle: s.scans,
            })
            .collect())
    }
    fn alive(&self, _: &usize) -> bool {
        !std::mem::take(&mut self.state().replaced)
    }
    fn transport<'a>(&'a self, handle: &'a usize, _: Instant) -> impl Transport + 'a {
        Peer {
            bus: self,
            handle: *handle,
            remaining: 0,
            sum: 0,
        }
    }
}
struct Peer<'a> {
    bus: &'a Simulated,
    handle: usize,
    remaining: u8,
    sum: u16,
}
impl Transport for Peer<'_> {
    fn set(&mut self, report: &mut [u8; 65]) -> Result<(), String> {
        let mut s = self.bus.state();
        if let Some((started, resume)) = s.pause.take() {
            drop(s);
            started.send(()).unwrap();
            resume
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("release simulated write");
            s = self.bus.state();
        }
        assert!(s.locked);
        s.sent.push(*report);
        s.handles.push(self.handle);
        if self.remaining != 0 {
            self.remaining -= 1;
            for byte in &report[1..] {
                self.sum = self.sum.wrapping_add(u16::from(*byte));
            }
            return Ok(());
        }
        assert_eq!(&report[..2], &[0, 4]);
        if matches!(s.fault, Some((cmd,Fault::Send)) if cmd==report[2]) {
            return Err("模拟发送失败".into());
        }
        match report[2] {
            0x11 | 0x13 | 0x15 => {
                self.remaining = report[9];
                self.sum = 0;
            }
            0x02 | 0xf0 | 0x18 | 0x19 => (),
            other => panic!("unexpected command {other:x}"),
        }
        Ok(())
    }
    fn get(&mut self, report: &mut [u8; 65]) -> Result<(), String> {
        let mut s = self.bus.state();
        let fault = s.fault.filter(|(cmd, _)| *cmd == report[2]).map(|(_, f)| f);
        let wait = if matches!(fault, Some(Fault::Timeout)) {
            Err("模拟应答超时".into())
        } else {
            Ok(())
        };
        complete_read(wait, |cancel| {
            s.finished += 1;
            if cancel {
                s.cancelled += 1;
                return Err("已取消".into());
            }
            if matches!(fault, Some(Fault::Read)) {
                return Err("模拟读取失败".into());
            }
            Ok(if matches!(fault, Some(Fault::Short)) {
                63
            } else {
                64
            })
        })?;
        report[4] = if matches!(fault, Some(Fault::Rejected)) {
            0xff
        } else {
            1
        };
        if report[2] == 2 {
            assert_eq!(self.remaining, 0);
            let sum = self
                .sum
                .wrapping_add(u16::from(matches!(fault, Some(Fault::WrongChecksum))));
            report[5..7].copy_from_slice(&sum.to_le_bytes());
        }
        if matches!(fault, Some(Fault::WrongCommand)) {
            report[2] ^= 1;
        }
        Ok(())
    }
}

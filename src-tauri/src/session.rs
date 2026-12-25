//! A write owns the shutdown guard until the blocking worker has really stopped.
use std::sync::{
    atomic::{AtomicU8, Ordering},
    Arc,
};

const IDLE: u8 = 0;
const WRITING: u8 = 1;
const CLOSING: u8 = 2;

#[derive(Clone)]
pub struct Gate {
    state: Arc<AtomicU8>,
}
pub struct WriteGuard(Gate);
impl Gate {
    pub fn new() -> Self {
        Self {
            state: Arc::new(AtomicU8::new(IDLE)),
        }
    }
    pub fn begin(&self) -> Option<WriteGuard> {
        self.state
            .compare_exchange(IDLE, WRITING, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| WriteGuard(self.clone()))
    }
    pub fn close(&self) -> bool {
        matches!(
            self.state
                .compare_exchange(IDLE, CLOSING, Ordering::AcqRel, Ordering::Acquire),
            Ok(_) | Err(CLOSING)
        )
    }
}
impl Drop for WriteGuard {
    fn drop(&mut self) {
        self.0.state.store(IDLE, Ordering::Release);
    }
}

/// Keep the original open handle across scans. A new device with the same
/// descriptors/path must never inherit a pending write through a fresh handle.
pub struct Connection<H> {
    generation: u32,
    active: Option<(String, H)>,
}

impl<H> Connection<H> {
    pub const fn new() -> Self {
        Self {
            generation: 0,
            active: None,
        }
    }
    pub fn disconnect(&mut self) {
        self.active = None;
    }
    pub fn observe(&mut self, path: String, new_handle: H, alive: impl FnOnce(&H) -> bool) -> u32 {
        if !self
            .active
            .as_ref()
            .is_some_and(|(prior, h)| *prior == path && alive(h))
        {
            self.generation = self.generation.wrapping_add(1).max(1);
            self.active = Some((path, new_handle));
        }
        self.generation
    }
    pub fn reviewed_handle(&mut self, id: u32) -> Result<&mut H, String> {
        match self.active.as_mut() {
            Some((_, h)) if id == self.generation => Ok(h),
            _ => Err("键盘连接已变化，请重新检测并检查写入范围".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn close_and_write_cannot_both_win() {
        use std::sync::Barrier;
        for _ in 0..128 {
            let gate = Gate::new();
            let barrier = Barrier::new(2);
            std::thread::scope(|s| {
                let worker = s.spawn(|| {
                    barrier.wait();
                    gate.begin()
                });
                barrier.wait();
                let closed = gate.close();
                let writing = worker.join().unwrap();
                assert_ne!(closed, writing.is_some());
                assert!(gate.begin().is_none());
            });
            assert!(gate.close());
            assert!(gate.begin().is_none());
        }
    }
    #[test]
    fn worker_protects_close_after_receiver_leaves_and_on_unwind() {
        let gate = Gate::new();
        std::thread::scope(|s| {
            let (tx, rx) = std::sync::mpsc::channel();
            let guard = gate.begin().unwrap();
            let thread = s.spawn(move || {
                let _guard = guard;
                rx.recv().unwrap();
                panic!("simulated worker error")
            });
            assert!(!gate.close());
            assert!(gate.begin().is_none());
            tx.send(()).unwrap();
            assert!(thread.join().is_err());
        });
        assert!(gate.begin().is_some());
        assert!(gate.close());
    }
    #[test]
    fn reject_stale_ids_and_never_substitute_an_unreviewed_handle() {
        let mut conn = Connection::new();
        assert!(conn.reviewed_handle(0).is_err());
        let a = conn.observe("port1".into(), 1, |_| true);
        assert_eq!(a, conn.observe("port1".into(), 2, |_| true));
        assert_eq!(*conn.reviewed_handle(a).unwrap(), 1);
        let b = conn.observe("port1".into(), 3, |_| false);
        assert!(conn.reviewed_handle(a).is_err());
        assert_eq!(*conn.reviewed_handle(b).unwrap(), 3);
        conn.disconnect();
        assert!(conn.reviewed_handle(b).is_err());
        let c = conn.observe("port1".into(), 4, |_| true);
        assert!(conn.reviewed_handle(b).is_err());
        conn.observe("port2".into(), 5, |_| true);
        assert!(conn.reviewed_handle(c).is_err());
    }
}

//! The application owns one session. Only enumeration, locking and the open
//! handle depend on the platform. Test transports exercise the same state machine.
use crate::{
    commands::Operation, session::Connection, transport::Transport, DeviceStatus, SyncError,
    SyncResult,
};
use std::{sync::Mutex, time::Instant};

pub(crate) trait Backend: Send + Sync + 'static {
    fn status(&self) -> DeviceStatus;
    fn write(
        &self,
        id: u32,
        operation: Operation,
        deadline: Instant,
    ) -> Result<SyncResult, SyncError>;
}

pub(crate) struct Candidate<H> {
    pub path: String,
    pub status: DeviceStatus,
    pub handle: H,
}

fn matches_keyboard(status: &DeviceStatus) -> bool {
    status.connected
        && status.vendor_id == "05AC"
        && status.product_id == "024F"
        && status.version.as_deref() == Some("0117")
        && status.interface.as_deref() == Some("MI_02")
        && status.usage_page == Some(0xff13)
        && status.usage == Some(1)
        && status.feature_report_length == Some(65)
        && status.manufacturer.as_deref() == Some("SOAI")
        && status.product.as_deref() == Some("Gaming Keyboard")
}

pub(crate) trait Platform: Send + Sync + 'static {
    type Handle: Send;
    fn acquire(&self) -> Result<impl Sized, String>;
    fn scan(&self) -> Result<Vec<Candidate<Self::Handle>>, String>;
    fn alive(&self, handle: &Self::Handle) -> bool;
    fn transport<'a>(&'a self, handle: &'a Self::Handle, deadline: Instant) -> impl Transport + 'a;
}

pub(crate) struct Device<P: Platform> {
    platform: P,
    session: Mutex<Connection<P::Handle>>,
}
impl<P: Platform> Device<P> {
    pub fn new(platform: P) -> Self {
        Self {
            platform,
            session: Mutex::new(Connection::new()),
        }
    }
    fn probe(&self) -> Result<Candidate<P::Handle>, String> {
        let mut candidates = self
            .platform
            .scan()?
            .into_iter()
            .filter(|c| matches_keyboard(&c.status));
        let first = candidates
            .next()
            .ok_or("未检测到 GK600FS，请检查 USB 连接")?;
        if candidates.next().is_some() {
            return Err("检测到多把匹配的键盘，请只连接要配置的一把".into());
        }
        Ok(first)
    }
    fn refresh(&self, session: &mut Connection<P::Handle>) -> Result<DeviceStatus, String> {
        match self.probe() {
            Ok(Candidate {
                path,
                mut status,
                handle,
            }) => {
                status.connection_id =
                    Some(session.observe(path, handle, |old| self.platform.alive(old)));
                Ok(status)
            }
            Err(e) => {
                session.disconnect();
                Err(e)
            }
        }
    }
}
impl<P: Platform> Backend for Device<P> {
    fn status(&self) -> DeviceStatus {
        match self.session.try_lock() {
            Ok(mut session) => self
                .refresh(&mut session)
                .unwrap_or_else(DeviceStatus::unavailable),
            Err(_) => DeviceStatus::unavailable("设备正在使用中，请稍后重试"),
        }
    }
    fn write(
        &self,
        id: u32,
        operation: Operation,
        deadline: Instant,
    ) -> Result<SyncResult, SyncError> {
        let _exclusive = self.platform.acquire().map_err(SyncError::not_sent)?;
        let mut session = self
            .session
            .lock()
            .map_err(|_| SyncError::not_sent("设备会话异常，请重启程序"))?;
        self.refresh(&mut session).map_err(SyncError::not_sent)?;
        let handle = session.reviewed_handle(id).map_err(SyncError::not_sent)?;
        let result = operation.execute(&mut self.platform.transport(handle, deadline), deadline);
        if result.is_err() {
            session.disconnect();
        }
        result
    }
}

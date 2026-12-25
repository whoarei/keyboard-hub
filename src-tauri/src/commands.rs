//! Validated Tauri commands. No raw feature-report command is exposed.
use crate::{
    backend::Backend, keymap_recovery, lighting, macro_plan, macro_sync, session, DeviceStatus,
    LightingRequest, SyncError, SyncResult, TopKeymapRequest,
};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub(crate) struct Service {
    pub gate: session::Gate,
    backend: Arc<dyn Backend>,
}
impl Service {
    pub fn new(backend: impl Backend) -> Self {
        Self {
            gate: session::Gate::new(),
            backend: Arc::new(backend),
        }
    }
}
pub(crate) enum Operation {
    Lighting(LightingRequest),
    Top(TopKeymapRequest),
    Macros(macro_plan::PreparedMacroPlan),
}

impl Operation {
    fn timeout(&self) -> Duration {
        Duration::from_secs(match self {
            Self::Lighting(_) => 4,
            Self::Top(_) => 8,
            Self::Macros(_) => 15,
        })
    }
    pub(crate) fn execute(
        self,
        t: &mut impl crate::transport::Transport,
        deadline: Instant,
    ) -> Result<SyncResult, SyncError> {
        if Instant::now() >= deadline {
            return Err(SyncError::not_sent("设备检测超时，请重新检查"));
        }
        let message = match self {
            Self::Lighting(request) => {
                return lighting::run(t, &request, deadline).map_err(SyncError::unknown)
            }
            Self::Top(request) => {
                keymap_recovery::replace_top(t, &request.mappings, deadline)
                    .map_err(SyncError::unknown)?;
                "Top 层已整体替换，设备应答和校验通过；未读回验证"
            }
            Self::Macros(prepared) => {
                macro_sync::run(t, &prepared, deadline)?;
                "宏表和基础层命令已获设备确认；未读回验证"
            }
        };
        Ok(SyncResult {
            applied: true,
            readback_verified: false,
            message: message.into(),
        })
    }
}

async fn write(
    service: &Service,
    connection_id: u32,
    operation: Operation,
) -> Result<SyncResult, SyncError> {
    let backend = Arc::clone(&service.backend);
    let guard = service
        .gate
        .begin()
        .ok_or_else(|| SyncError::not_sent("程序正在关闭或另一个设备同步仍在进行"))?;
    let deadline = Instant::now() + operation.timeout();
    // The command must not return 'idle' while a native call still owns the handle.
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        backend.write(connection_id, operation, deadline)
    })
    .await
    .map_err(|_| SyncError::unknown("设备同步线程异常，设备状态未知"))?
}

#[tauri::command]
pub(crate) async fn replace_top_keymap(
    service: tauri::State<'_, Service>,
    connection_id: u32,
    request: TopKeymapRequest,
) -> Result<SyncResult, SyncError> {
    keymap_recovery::validate(&request.mappings).map_err(SyncError::not_sent)?;
    write(&service, connection_id, Operation::Top(request)).await
}
#[tauri::command]
pub(crate) async fn sync_macros(
    service: tauri::State<'_, Service>,
    connection_id: u32,
    request: macro_plan::MacroPlanRequest,
) -> Result<SyncResult, SyncError> {
    let plan = macro_plan::prepare(&request).map_err(SyncError::not_sent)?;
    write(&service, connection_id, Operation::Macros(plan)).await
}
#[tauri::command]
pub(crate) async fn apply_lighting(
    service: tauri::State<'_, Service>,
    connection_id: u32,
    request: LightingRequest,
) -> Result<SyncResult, SyncError> {
    lighting::validate(&request).map_err(SyncError::not_sent)?;
    write(&service, connection_id, Operation::Lighting(request)).await
}

#[tauri::command]
pub(crate) async fn get_device_status(
    service: tauri::State<'_, Service>,
) -> Result<DeviceStatus, String> {
    let backend = Arc::clone(&service.backend);
    tauri::async_runtime::spawn_blocking(move || backend.status())
        .await
        .map_err(|_| "设备检测线程异常".to_string())
}

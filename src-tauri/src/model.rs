use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LightingRequest {
    pub(crate) mode: String,
    pub(crate) brightness: u8,
    pub(crate) speed: u8,
    pub(crate) red: u8,
    pub(crate) green: u8,
    pub(crate) blue: u8,
    pub(crate) random_color: bool,
    pub(crate) direction: u8,
}

#[derive(Debug, Serialize)]
pub struct SyncResult {
    pub(crate) applied: bool,
    pub(crate) readback_verified: bool,
    pub(crate) message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopMapping {
    pub(crate) key_index: u8,
    pub(crate) usage: u8,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopKeymapRequest {
    pub(crate) mappings: Vec<TopMapping>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureStage {
    NotSent,
    Unknown,
    MacroTable,
    TopAfterMacro,
}
#[derive(Debug, Serialize)]
pub struct SyncError {
    pub(crate) stage: FailureStage,
    pub(crate) message: String,
}
impl SyncError {
    pub fn not_sent(message: impl Into<String>) -> Self {
        Self {
            stage: FailureStage::NotSent,
            message: message.into(),
        }
    }
    pub(crate) fn unknown(message: impl Into<String>) -> Self {
        Self {
            stage: FailureStage::Unknown,
            message: message.into(),
        }
    }
}

/// Information obtained from HID descriptors only. No feature report is sent.
#[derive(Debug, Clone, Serialize)]
pub struct DeviceStatus {
    pub(crate) connection_id: Option<u32>,
    pub(crate) connected: bool,
    pub(crate) vendor_id: String,
    pub(crate) product_id: String,
    pub(crate) manufacturer: Option<String>,
    pub(crate) product: Option<String>,
    pub(crate) version: Option<String>,
    pub(crate) interface: Option<String>,
    pub(crate) usage_page: Option<u16>,
    pub(crate) usage: Option<u16>,
    pub(crate) feature_report_length: Option<u16>,
    pub(crate) message: String,
}

impl DeviceStatus {
    pub(crate) fn unavailable(message: impl Into<String>) -> Self {
        Self {
            connected: false,
            connection_id: None,
            vendor_id: "05AC".into(),
            product_id: "024F".into(),
            manufacturer: None,
            product: None,
            version: None,
            interface: None,
            usage_page: None,
            usage: None,
            feature_report_length: None,
            message: message.into(),
        }
    }
}

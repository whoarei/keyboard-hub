//! Offline frame construction for the GK600FS driver analyzed in the repository.
//!
//! This module does not open a HID device or send reports. The original binary's
//! packet shapes have only been statically analyzed: status behavior, semantic
//! mapping and hardware compatibility are NOT verified. These functions are for
//! inspection/tests, not a device-writing API. Offsets below refer to the 64-byte
//! vendor payload; Windows HID adds the leading report-ID byte (`00`).

use std::fmt;

pub const PAYLOAD_SIZE: usize = 64;
pub const REPORT_SIZE: usize = 65;
const KEY_BLOCKS: usize = 9;
const MAX_LAYOUT_INDEX: u8 = 123;
const MACRO_DIRECTORY_BYTES: usize = 400;
const MACRO_BUFFER_BYTES: usize = 0xE00;

/// A hypothetical SetFeature buffer. A delay and status check record what the
/// original driver attempted at that stage; they do not implement I/O.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frame {
    pub report: [u8; REPORT_SIZE],
    pub delay_before_ms: u32,
    pub check_status: bool,
}

impl Frame {
    fn new(payload: &[u8; PAYLOAD_SIZE], check_status: bool, delay_before_ms: u32) -> Self {
        let mut report = [0; REPORT_SIZE];
        report[1..].copy_from_slice(payload);
        Self {
            report,
            delay_before_ms,
            check_status,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EncodeError {
    InvalidIndex(u8),
    DuplicateIndex(u8),
    TooManyMacroSlots,
    TooManyMacroEvents,
    MacroBufferOverflow,
}
impl fmt::Display for EncodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidIndex(i) => write!(f, "layout index {i} is outside 1..=123"),
            Self::DuplicateIndex(i) => write!(f, "layout index {i} is duplicated"),
            Self::TooManyMacroSlots => write!(f, "more than 100 macro slots"),
            Self::TooManyMacroEvents => write!(f, "macro event count exceeds 65535"),
            Self::MacroBufferOverflow => write!(
                f,
                "macro payload exceeds the original driver's 0xE00-byte buffer"
            ),
        }
    }
}
impl std::error::Error for EncodeError {}

fn command(code: u8, count: Option<u8>, checked: bool, delay: u32) -> Frame {
    Frame {
        report: crate::transport::command(code, count.unwrap_or(0)),
        check_status: checked,
        delay_before_ms: delay,
    }
}
fn data_frames(data: &[u8]) -> Vec<Frame> {
    debug_assert_eq!(data.len() % PAYLOAD_SIZE, 0);
    data.chunks_exact(PAYLOAD_SIZE)
        .map(|chunk| {
            let mut payload = [0; PAYLOAD_SIZE];
            payload.copy_from_slice(chunk);
            Frame::new(&payload, false, 0)
        })
        .collect()
}
fn verify_indices<T>(values: &[(u8, T)]) -> Result<(), EncodeError> {
    let mut seen = [false; 124];
    for (index, _) in values {
        if !(1..=MAX_LAYOUT_INDEX).contains(index) {
            return Err(EncodeError::InvalidIndex(*index));
        }
        if seen[*index as usize] {
            return Err(EncodeError::DuplicateIndex(*index));
        }
        seen[*index as usize] = true;
    }
    Ok(())
}

/// Raw 4-byte records; the meaning of many record values is still unknown.
/// Index 1..123 refers to the shipped layout's `key_index`, not HID usage.
/// Top/Fn labels match the original UI, but their association with layer 0/1
/// still requires verification against the specific physical keyboard.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layer {
    Zero,
    #[cfg(test)] // No live Fn-layer writes.
    One,
}
pub fn keymap_frames(layer: Layer, records: &[(u8, [u8; 4])]) -> Result<Vec<Frame>, EncodeError> {
    verify_indices(records)?;
    let mut data = [0; KEY_BLOCKS * PAYLOAD_SIZE];
    for (index, value) in records {
        let offset = *index as usize * 4;
        data[offset..offset + 4].copy_from_slice(value);
    }
    data[574..576].copy_from_slice(&[0xAA, 0x55]);
    let selector = if layer == Layer::Zero { 0x11 } else { 0x27 };
    let mut frames = vec![
        command(0x18, None, true, 0),
        command(selector, Some(9), true, 0),
    ];
    frames.extend(data_frames(&data));
    frames.extend([command(0x02, None, true, 0), command(0xF0, None, true, 0)]);
    Ok(frames)
}

/// Raw three-byte color values as stored in the analyzed database, low byte
/// first. Their physical RGB channel order has not been verified.
#[cfg(test)]
pub fn color_frames(values: &[(u8, [u8; 3])]) -> Result<Vec<Frame>, EncodeError> {
    verify_indices(values)?;
    let mut data = [0; KEY_BLOCKS * PAYLOAD_SIZE];
    for (index, value) in values {
        let offset = *index as usize * 4;
        data[offset] = *index;
        data[offset + 1..offset + 4].copy_from_slice(value);
    }
    data[574..576].copy_from_slice(&[0xAA, 0x55]);
    let mut frames = vec![
        command(0x18, None, true, 0),
        command(0x23, Some(9), true, 0),
    ];
    frames.extend(data_frames(&data));
    frames.extend([command(0x02, None, true, 0), command(0xF0, None, true, 0)]);
    // Original then runs a separate mode-selection sequence using database
    // fields. It is deliberately omitted because those semantics are unknown.
    Ok(frames)
}

/// Monochrome branch with XML-index mapping. The original writes FD for an
/// enabled LED through this branch (FF through a different fallback branch).
#[cfg(test)]
pub fn mono_frames(values: &[(u8, bool)]) -> Result<Vec<Frame>, EncodeError> {
    verify_indices(values)?;
    let mut data = [0; 3 * PAYLOAD_SIZE];
    for (index, enabled) in values {
        if *enabled {
            data[*index as usize] = 0xFD;
        }
    }
    data[190..192].copy_from_slice(&[0xAA, 0x55]);
    let mut frames = vec![
        command(0x18, None, true, 0),
        command(0x23, Some(3), true, 0),
    ];
    frames.extend(data_frames(&data));
    frames.extend([command(0x02, None, true, 0), command(0xF0, None, true, 0)]);
    Ok(frames)
}

/// A raw macro event. Bytes 0..1 are little-endian delay and byte 3 is a
/// type, but key/mouse direction and time units remain unverified. Provide
/// explicit delay events yourself; automatic insertion is not modeled here.
pub type RawMacroEvent = [u8; 4];
/// Each input slot corresponds to an entry actually present in the original
/// driver's list. Empty slots are FF FF FF FF; unlisted directory bytes remain
/// zero as in the statically analyzed initialization. The original driver also
/// leaves a null list pointer as zero; this interface cannot represent that
/// case separately from an unlisted slot. The macro payload is
/// aligned using the original driver's extra-block rule at VA 0x420D02.
pub fn macro_frames(slots: &[Vec<RawMacroEvent>]) -> Result<Vec<Frame>, EncodeError> {
    if slots.len() > 100 {
        return Err(EncodeError::TooManyMacroSlots);
    }
    let mut data = vec![0u8; MACRO_DIRECTORY_BYTES];
    for (i, events) in slots.iter().enumerate() {
        let entry = i * 4;
        if events.is_empty() {
            data[entry..entry + 4].fill(0xFF);
            continue;
        }
        let count = u16::try_from(events.len()).map_err(|_| EncodeError::TooManyMacroEvents)?;
        let offset = u16::try_from(data.len()).map_err(|_| EncodeError::MacroBufferOverflow)?;
        data[entry..entry + 2].copy_from_slice(&offset.to_le_bytes());
        data.extend_from_slice(&count.to_le_bytes());
        data.extend_from_slice(&[0; 6]);
        for event in events {
            data.extend_from_slice(event);
        }
        if data.len() > MACRO_BUFFER_BYTES {
            return Err(EncodeError::MacroBufferOverflow);
        }
    }
    let n = data.len() / PAYLOAD_SIZE
        + if data.len().is_multiple_of(PAYLOAD_SIZE) {
            1
        } else {
            2
        };
    let padded_len = n * PAYLOAD_SIZE;
    if padded_len > MACRO_BUFFER_BYTES {
        return Err(EncodeError::MacroBufferOverflow);
    }
    data.resize(padded_len, 0);
    data[padded_len - 2..].copy_from_slice(&[0xAA, 0x55]);
    let mut frames = vec![
        command(0x19, None, true, 0),
        command(0x15, Some(n as u8), true, 0),
    ];
    let mut blocks = data_frames(&data);
    if let Some(first) = blocks.first_mut() {
        first.delay_before_ms = 30;
    }
    frames.extend(blocks);
    frames.push(command(0x02, None, true, 30));
    Ok(frames)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keymap_layer_zero_has_original_nine_blocks_and_marker() {
        let frames = keymap_frames(Layer::Zero, &[(56, [2, 0, 4, 0])]).unwrap();
        assert_eq!(frames.len(), 13);
        assert_eq!(&frames[0].report[..4], &[0, 4, 0x18, 0]);
        assert_eq!(&frames[1].report[..3], &[0, 4, 0x11]);
        assert_eq!(frames[1].report[9], 9);
        // index 56 -> payload offset 224 -> block 3 offset 32.
        assert_eq!(&frames[5].report[33..37], &[2, 0, 4, 0]);
        assert_eq!(&frames[10].report[63..65], &[0xAA, 0x55]);
        assert_eq!(&frames[11].report[..3], &[0, 4, 2]);
        assert_eq!(&frames[12].report[..3], &[0, 4, 0xF0]);
        assert_eq!(keymap_frames(Layer::One, &[]).unwrap()[1].report[2], 0x27);
    }
    #[test]
    fn rgb_and_mono_use_different_data_sizes_and_index_layouts() {
        let rgb = color_frames(&[(1, [0x11, 0x22, 0x33])]).unwrap();
        assert_eq!(rgb[1].report[9], 9);
        assert_eq!(&rgb[2].report[5..9], &[1, 0x11, 0x22, 0x33]);
        let mono = mono_frames(&[(1, true), (2, false)]).unwrap();
        assert_eq!(mono.len(), 7);
        assert_eq!(mono[1].report[9], 3);
        assert_eq!(&mono[2].report[2..4], &[0xFD, 0]);
        assert_eq!(&mono[4].report[63..65], &[0xAA, 0x55]);
    }
    #[test]
    fn rejects_out_of_layout_and_duplicate_indices() {
        assert_eq!(
            keymap_frames(Layer::Zero, &[(0, [0; 4])]),
            Err(EncodeError::InvalidIndex(0))
        );
        assert_eq!(
            color_frames(&[(124, [0; 3])]),
            Err(EncodeError::InvalidIndex(124))
        );
        assert_eq!(
            mono_frames(&[(1, true), (1, false)]),
            Err(EncodeError::DuplicateIndex(1))
        );
    }
    #[test]
    fn macro_directory_header_and_raw_events_are_little_endian() {
        let frames = macro_frames(&[vec![[10, 0, 0, 0x50], [0, 0, 4, 0xB0]], vec![]]).unwrap();
        assert_eq!(&frames[0].report[..3], &[0, 4, 0x19]);
        assert_eq!(&frames[1].report[..3], &[0, 4, 0x15]);
        assert_eq!(frames[1].report[9], 8); // 416 bytes -> 8 blocks under original rule
        assert_eq!(
            &frames[2].report[1..9],
            &[0x90, 1, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF]
        );
        // 0x190 -> block 6, byte offset 16
        assert_eq!(
            &frames[8].report[17..33],
            &[2, 0, 0, 0, 0, 0, 0, 0, 10, 0, 0, 0x50, 0, 0, 4, 0xB0]
        );
        assert_eq!(&frames[9].report[63..65], &[0xAA, 0x55]);
        assert_eq!(frames[2].delay_before_ms, 30);
        assert_eq!(frames.last().unwrap().delay_before_ms, 30);
    }
    #[test]
    fn macro_limits_are_checked() {
        assert_eq!(
            macro_frames(&vec![vec![]; 101]),
            Err(EncodeError::TooManyMacroSlots)
        );
        assert_eq!(
            macro_frames(&[vec![[0; 4]; 1000]]),
            Err(EncodeError::MacroBufferOverflow)
        );
    }

    #[test]
    fn macro_directory_and_extra_block_boundaries_match_static_driver() {
        let empty = macro_frames(&[]).unwrap();
        assert_eq!(empty[1].report[9], 8); // 400 bytes: floor(400/64) + 2
        assert_eq!(&empty[2].report[1..9], &[0; 8]);
        assert_eq!(&empty[9].report[63..65], &[0xaa, 0x55]);

        let event = [0, 0, 4, 0xb0];
        let sparse = macro_frames(&[vec![], vec![event]]).unwrap();
        assert_eq!(
            &sparse[2].report[1..9],
            &[0xff, 0xff, 0xff, 0xff, 0x90, 1, 0, 0]
        );
        assert_eq!(
            &sparse[8].report[17..29],
            &[1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0xb0]
        );

        // 400-byte directory + 8-byte header + 10 events = 448 bytes.
        let aligned = macro_frames(&[vec![event; 10]]).unwrap();
        assert_eq!(aligned[1].report[9], 8); // 448 / 64 + 1
        assert_eq!(&aligned[9].report[63..65], &[0xaa, 0x55]);
        // One more event means 452 bytes and therefore 9 blocks.
        let unaligned = macro_frames(&[vec![event; 11]]).unwrap();
        assert_eq!(unaligned[1].report[9], 9);
        assert_eq!(&unaligned[10].report[63..65], &[0xaa, 0x55]);

        // Largest one-slot payload that fits the original 0xE00-byte buffer,
        // including the extra block and marker.
        let largest = macro_frames(&[vec![event; 778]]).unwrap();
        assert_eq!(largest[1].report[9], 56);
        assert_eq!(
            macro_frames(&[vec![event; 779]]),
            Err(EncodeError::MacroBufferOverflow)
        );
    }
}

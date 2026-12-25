//! Pure macro/Top plan preparation. No device I/O or command is exposed here.
//!
//! A caller must treat the two prepared whole-table transactions as non-atomic:
//! changing the macro directory can change existing Fn macro references even
//! though this plan never writes the Fn layer. Device readback is unavailable.

use crate::keymap_recovery;
use crate::macro_codec::{self, FreshMacroPlayback, MacroEvent, MouseButton};
use crate::protocol::{self, Frame, Layer};
use crate::TopMapping;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MacroPlanRequest {
    pub macros: Vec<MacroDraft>,
    pub bindings: Vec<MacroBinding>,
    pub mappings: Vec<OrdinaryMapping>,
    /// Explicit opt-in to replace the device macro table with an empty one.
    /// Missing means false for compatibility with already-released clients.
    #[serde(default)]
    pub clear_macro_table: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MacroDraft {
    pub id: String,
    pub events: Vec<DraftEvent>,
    pub repeat: Repeat,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", content = "value")]
pub enum DraftEvent {
    #[serde(rename = "按下")]
    KeyDown(String),
    #[serde(rename = "释放")]
    KeyUp(String),
    #[serde(rename = "延时")]
    Delay(u16),
    #[serde(rename = "鼠标按下")]
    MouseDown(String),
    #[serde(rename = "鼠标释放")]
    MouseUp(String),
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Repeat {
    pub mode: Playback,
    pub count: u16,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Playback {
    Once,
    Count,
    Toggle,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MacroBinding {
    pub key_index: u8,
    pub macro_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrdinaryMapping {
    pub key_index: u8,
    pub usage: u8,
}

/// Data is prebuilt from a single validated snapshot. `macro_frames` and
/// `top_frames` are independent transactions, not an atomic device operation.
#[derive(Debug)]
pub struct PreparedMacroPlan {
    pub macro_frames: Vec<Frame>,
    pub top_frames: Vec<Frame>,
    pub macro_checksum: u16,
    pub top_checksum: u16,
    pub clear_macro_table: bool,
}

fn button(name: &str) -> Result<(u8, MouseButton), String> {
    match name {
        "左键" => Ok((1, MouseButton::Left)),
        "中键" => Ok((2, MouseButton::Middle)),
        "右键" => Ok((3, MouseButton::Right)),
        _ => Err(format!("不支持的鼠标按键：{name}")),
    }
}

fn translate_events(draft: &MacroDraft) -> Result<Vec<[u8; 4]>, String> {
    if draft.events.is_empty() || draft.events.len() > 1000 {
        return Err(format!("宏 {} 必须包含 1–1000 个事件", draft.id));
    }
    let mut pressed_keys = HashSet::new();
    let mut pressed_buttons = HashSet::new();
    let mut out = Vec::with_capacity(draft.events.len());
    for event in &draft.events {
        let translated = match event {
            DraftEvent::Delay(value) => MacroEvent::Delay(*value),
            DraftEvent::KeyDown(name) | DraftEvent::KeyUp(name) => {
                let usage = macro_codec::keyboard_usage(name)
                    .ok_or_else(|| format!("不支持的宏按键：{name}"))?;
                let down = matches!(event, DraftEvent::KeyDown(_));
                if if down {
                    !pressed_keys.insert(usage)
                } else {
                    !pressed_keys.remove(&usage)
                } {
                    return Err(format!("宏 {} 中按键 {name} 按下和释放不匹配", draft.id));
                }
                MacroEvent::Key {
                    usage,
                    pressed: down,
                }
            }
            DraftEvent::MouseDown(name) | DraftEvent::MouseUp(name) => {
                let (id, button) = button(name)?;
                let down = matches!(event, DraftEvent::MouseDown(_));
                if if down {
                    !pressed_buttons.insert(id)
                } else {
                    !pressed_buttons.remove(&id)
                } {
                    return Err(format!("宏 {} 中鼠标 {name} 按下和释放不匹配", draft.id));
                }
                MacroEvent::Mouse {
                    button,
                    pressed: down,
                }
            }
        };
        out.push(translated);
    }
    if !pressed_keys.is_empty() || !pressed_buttons.is_empty() {
        return Err(format!("宏 {} 有未释放的按键或鼠标按键", draft.id));
    }
    macro_codec::encode_events(&out).map_err(|e| format!("宏事件编码失败：{e:?}"))
}

pub fn prepare(request: &MacroPlanRequest) -> Result<PreparedMacroPlan, String> {
    if request.macros.len() > 100 {
        return Err("最多支持 100 个宏".into());
    }
    if request.clear_macro_table && (!request.macros.is_empty() || !request.bindings.is_empty()) {
        return Err("清空宏表时不能包含宏或宏绑定".into());
    }
    if !request.clear_macro_table && request.macros.is_empty() {
        return Err("清空宏表需要明确确认".into());
    }
    if !request.clear_macro_table && request.bindings.is_empty() {
        return Err("至少需要一个基础层宏绑定".into());
    }
    let mut slots = HashMap::new();
    let mut events = Vec::with_capacity(request.macros.len());
    for (index, draft) in request.macros.iter().enumerate() {
        if draft.id.trim().is_empty()
            || draft.id.len() > 400
            || slots.insert(&draft.id, index).is_some()
        {
            return Err("宏 ID 缺失、过长或重复".into());
        }
        if !(1..=255).contains(&draft.repeat.count) {
            return Err(format!("宏 {} 的循环次数超出 1–255", draft.id));
        }
        events.push(translate_events(draft)?);
    }

    // Validate all indices and all regular keyboard usages together, so a
    // physical key cannot receive both an ordinary and a macro mapping.
    let mut indices = Vec::with_capacity(request.mappings.len() + request.bindings.len());
    let mut records = Vec::with_capacity(indices.capacity());
    for mapping in &request.mappings {
        indices.push(TopMapping {
            key_index: mapping.key_index,
            usage: mapping.usage,
        });
        records.push((mapping.key_index, [2, 0, mapping.usage, 0]));
    }
    for binding in &request.bindings {
        let slot = slots
            .get(&binding.macro_id)
            .ok_or_else(|| format!("宏绑定引用不存在的宏：{}", binding.macro_id))?;
        indices.push(TopMapping {
            key_index: binding.key_index,
            usage: 4,
        });
        let repeat = &request.macros[*slot].repeat;
        let playback = match repeat.mode {
            Playback::Once => FreshMacroPlayback::Once,
            Playback::Count => FreshMacroPlayback::Repeat(i32::from(repeat.count)),
            Playback::Toggle => FreshMacroPlayback::StopOnNextPress,
        };
        let value = macro_codec::encode_fresh_macro_binding(*slot, playback)
            .map_err(|e| format!("宏绑定编码失败：{e:?}"))?;
        records.push((binding.key_index, value));
    }
    keymap_recovery::validate(&indices)?;
    let macro_frames = protocol::macro_frames(&events).map_err(|e| format!("宏表无法编码：{e}"))?;
    let top_frames = protocol::keymap_frames(Layer::Zero, &records)
        .map_err(|e| format!("基础层无法编码：{e}"))?;
    // In both sequences the first two reports are commands; the final one
    // (or final two for Top) are commands, not checksum input.
    let sum = |frames: &[Frame]| {
        frames
            .iter()
            .flat_map(|frame| frame.report[1..].iter())
            .fold(0u16, |sum, byte| sum.wrapping_add(u16::from(*byte)))
    };
    let macro_checksum = sum(&macro_frames[2..macro_frames.len() - 1]);
    let top_checksum = sum(&top_frames[2..top_frames.len() - 2]);
    Ok(PreparedMacroPlan {
        macro_frames,
        top_frames,
        macro_checksum,
        top_checksum,
        clear_macro_table: request.clear_macro_table,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> MacroPlanRequest {
        MacroPlanRequest {
            clear_macro_table: false,
            macros: vec![MacroDraft {
                id: "test".into(),
                events: vec![
                    DraftEvent::KeyDown("KeyA".into()),
                    DraftEvent::KeyUp("KeyA".into()),
                    DraftEvent::KeyDown("ShiftLeft".into()),
                    DraftEvent::KeyUp("ShiftLeft".into()),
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
        }
    }
    #[test]
    fn playback_mode_and_count_reach_the_final_f12_record() {
        for (mode, count, expected) in [
            (Playback::Once, 1, [6, 0, 0, 0]),
            (Playback::Count, 1, [6, 0, 1, 1]),
            (Playback::Count, 3, [6, 0, 1, 3]),
            (Playback::Count, 255, [6, 0, 1, 255]),
            (Playback::Toggle, 5, [6, 0, 2, 0]),
        ] {
            let mut p = sample();
            p.macros[0].repeat = Repeat { mode, count };
            let result = prepare(&p).unwrap();
            assert_eq!(&result.top_frames[2].report[53..57], &expected);
        }
    }

    #[test]
    fn mouse_pairs_and_explicit_delays_survive_plan_translation() {
        use DraftEvent::*;
        for (button, usage) in [("左键", 1), ("中键", 4), ("右键", 2)] {
            let mut p = sample();
            p.macros[0].events = vec![
                MouseDown(button.into()),
                Delay(0x0123),
                MouseUp(button.into()),
            ];
            let result = prepare(&p).unwrap();
            let bytes = &result.macro_frames[8].report;
            assert_eq!(
                &bytes[25..37],
                &[0, 0, usage, 0x90, 0x23, 1, 0, 0x50, 0, 0, usage, 0x10]
            );
        }
        for events in [
            vec![],
            (0..1001).map(|_| Delay(0)).collect(),
            vec![MouseDown("其他".into())],
            vec![MouseDown("左键".into()), MouseDown("左键".into())],
            vec![MouseUp("右键".into())],
        ] {
            let mut p = sample();
            p.macros[0].events = events;
            assert!(prepare(&p).is_err());
        }
        let mut p = sample();

        p.macros = (0..101)
            .map(|i| MacroDraft {
                id: i.to_string(),
                events: vec![Delay(0)],
                repeat: Repeat {
                    mode: Playback::Once,
                    count: 1,
                },
            })
            .collect();
        assert!(prepare(&p).unwrap_err().contains("100"));
    }

    #[test]
    fn captured_macro_and_f12_binding_are_prepared_from_one_snapshot() {
        let plan = prepare(&sample()).unwrap();
        let bytes: Vec<_> = plan.macro_frames[2..plan.macro_frames.len() - 1]
            .iter()
            .flat_map(|f| f.report[1..].iter().copied())
            .collect();
        assert_eq!(
            bytes.as_slice(),
            include_bytes!("../../evidence/macro_first_save_20261030.bin")
        );
        assert_eq!(plan.macro_checksum, 0x062f);
        assert_eq!(&plan.top_frames[2].report[53..57], &[6, 0, 0, 0]);
        assert_eq!(plan.top_checksum, 0x105);
    }
    #[test]
    fn invalid_bindings_and_indices_are_rejected_before_a_plan_exists() {
        let mut request = sample();
        request.bindings[0].macro_id = "missing".into();
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.bindings[0].key_index = 96;
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.mappings.push(OrdinaryMapping {
            key_index: 13,
            usage: 4,
        });
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.mappings.push(OrdinaryMapping {
            key_index: 32,
            usage: 0xe1,
        });
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.bindings.clear();
        assert!(prepare(&request).is_err());
    }
    #[test]
    fn invalid_or_unbalanced_events_are_rejected() {
        let mut request = sample();
        request.macros[0].events = vec![DraftEvent::KeyUp("KeyA".into())];
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.macros[0].events = vec![DraftEvent::KeyDown("KeyA".into())];
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.macros[0].events = vec![DraftEvent::KeyDown("Unknown".into())];
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.macros[0].events = vec![DraftEvent::MouseDown("左键".into())];
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.macros[0].repeat.count = 0;
        assert!(prepare(&request).is_err());
    }
    #[test]
    fn duplicate_ids_and_capacity_overflow_are_rejected() {
        let mut request = sample();
        request.macros.push(MacroDraft {
            id: "test".into(),
            events: vec![],
            repeat: Repeat {
                mode: Playback::Once,
                count: 1,
            },
        });
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.macros[0].events = (0..390)
            .flat_map(|_| {
                [
                    DraftEvent::KeyDown("KeyA".into()),
                    DraftEvent::KeyUp("KeyA".into()),
                ]
            })
            .collect();
        assert!(prepare(&request).is_err());
    }
    #[test]
    fn empty_macro_table_requires_explicit_clear_and_no_bindings() {
        let mut request = sample();
        request.macros.clear();
        request.bindings.clear();
        request.mappings.push(OrdinaryMapping {
            key_index: 13,
            usage: 4,
        });
        assert!(
            prepare(&request).is_err(),
            "missing clear flag must never erase the table"
        );
        request.clear_macro_table = true;
        let plan = prepare(&request).unwrap();
        assert!(plan.clear_macro_table);
        assert_eq!(plan.macro_frames[1].report[9], 8);
        let data: Vec<_> = plan.macro_frames[2..plan.macro_frames.len() - 1]
            .iter()
            .flat_map(|f| f.report[1..].iter().copied())
            .collect();
        assert_eq!(data.len(), 512);
        assert!(data[..510].iter().all(|b| *b == 0));
        assert_eq!(&data[510..], &[0xaa, 0x55]);
        assert_eq!(plan.macro_checksum, 0x00ff);
        assert_eq!(&plan.top_frames[2].report[53..57], &[2, 0, 4, 0]);

        request.bindings.push(MacroBinding {
            key_index: 12,
            macro_id: "missing".into(),
        });
        assert!(prepare(&request).is_err());
        let mut request = sample();
        request.clear_macro_table = true;
        assert!(prepare(&request).is_err());
        request.bindings.clear();
        assert!(prepare(&request).is_err());
    }
}

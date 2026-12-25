//! Pure event encoding used by macro_plan::prepare before hardware writes.
//!
//! This module performs no device I/O. Event directions are reconstructed
//! from the original raw-input and macro-building code, not hardware-verified.
//! Addresses: 0x449C4F (WM_KEYDOWN/KEYUP), 0x4211A0 (record types),
//! 0x420A57..0x420B92 (wire event types). See protocol document for limits.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MouseButton {
    Left,
    Middle,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MacroEvent {
    /// The original UI stores recorded time deltas from GetTickCount; units
    /// appear to be milliseconds, but actual device timing is unverified.
    Delay(u16),
    /// A pre-converted USB HID keyboard usage, not a Windows virtual key or
    /// a browser KeyboardEvent.code. 0 is reserved and rejected.
    Key {
        usage: u8,
        pressed: bool,
    },
    Mouse {
        button: MouseButton,
        pressed: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MacroEncodeError {
    InvalidKeyboardUsage,
    TooManyEvents,
    InvalidMacroSlot,
}

/// Playback options used when the original UI creates a fresh macro mapping.
/// These values are derived from the program and are not hardware-verified.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FreshMacroPlayback {
    Once,
    /// The original UI clamps this integer into 1..=255.
    Repeat(i32),
    StopOnNextPress,
}

/// Construct a mapping record for the original *fresh-object UI path* only.
///
/// `slot` must be the existing macro's zero-based position in the original
/// macro list, including null positions; this function cannot verify that the
/// slot actually contains the intended macro. The directory supports at most
/// 100 positions. At 0x408D21..0x408D36 the new object initializes both fields
/// to zero; 0x40FB4B..0x40FC28 assigns the playback mode and, only for Repeat,
/// a clamped count. Existing objects and other creation paths may preserve
/// different bytes. The record's firmware semantics remain unverified.
/// This function performs no device I/O.
pub fn encode_fresh_macro_binding(
    slot: usize,
    playback: FreshMacroPlayback,
) -> Result<[u8; 4], MacroEncodeError> {
    if slot >= 100 {
        return Err(MacroEncodeError::InvalidMacroSlot);
    }
    let (mode, count) = match playback {
        FreshMacroPlayback::Once => (0, 0),
        FreshMacroPlayback::Repeat(count) => (1, count.clamp(1, 255) as u8),
        FreshMacroPlayback::StopOnNextPress => (2, 0),
    };
    Ok([0x06, slot as u8, mode, count])
}

/// Encode one list of events (not a whole macro table). Per the original driver,
/// insert a delay event of value 10 between adjacent non-delay events.
/// Explicit delay events, including zero, are preserved by the encoder.
pub fn encode_events(events: &[MacroEvent]) -> Result<Vec<[u8; 4]>, MacroEncodeError> {
    let mut out = Vec::new();
    let mut previous_was_action = false;
    for event in events {
        let action = !matches!(event, MacroEvent::Delay(_));
        if action && previous_was_action {
            out.push([10, 0, 0, 0x50]);
        }
        match *event {
            MacroEvent::Delay(delay) => {
                let [low, high] = delay.to_le_bytes();
                out.push([low, high, 0, 0x50]);
            }
            MacroEvent::Key { usage, pressed } => {
                if usage == 0 {
                    return Err(MacroEncodeError::InvalidKeyboardUsage);
                }
                out.push([0, 0, usage, if pressed { 0xb0 } else { 0x30 }]);
            }
            MacroEvent::Mouse { button, pressed } => {
                let button = match button {
                    MouseButton::Left => 1,
                    MouseButton::Middle => 4,
                    MouseButton::Right => 2,
                };
                out.push([0, 0, button, if pressed { 0x90 } else { 0x10 }]);
            }
        }
        if out.len() > u16::MAX as usize {
            return Err(MacroEncodeError::TooManyEvents);
        }
        previous_was_action = action;
    }
    Ok(out)
}

/// Convert common browser physical key codes or simple names to USB keyboard
/// usages. Layout-dependent characters and browser names not listed here are
/// rejected during preparation before a device write.
pub fn keyboard_usage(name: &str) -> Option<u8> {
    let name = name.trim();
    let bytes = name.as_bytes();
    if bytes.len() == 4 && &bytes[..3] == b"Key" && bytes[3].is_ascii_uppercase() {
        return Some(4 + bytes[3] - b'A');
    }
    if bytes.len() == 1 && bytes[0].is_ascii_alphabetic() {
        return Some(4 + bytes[0].to_ascii_uppercase() - b'A');
    }
    let digit = if bytes.len() == 6 && &bytes[..5] == b"Digit" {
        Some(bytes[5])
    } else if bytes.len() == 1 {
        Some(bytes[0])
    } else {
        None
    };
    if let Some(d) = digit {
        if (b'1'..=b'9').contains(&d) {
            return Some(0x1e + d - b'1');
        }
        if d == b'0' {
            return Some(0x27);
        }
    }
    if let Some(number) = name
        .strip_prefix('F')
        .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|s| s.parse::<u8>().ok())
    {
        if (1..=12).contains(&number) {
            return Some(0x3a + number - 1);
        }
        if (13..=24).contains(&number) {
            return Some(0x68 + number - 13);
        }
    }
    Some(match name {
        "Enter" => 0x28,
        "Escape" | "Esc" => 0x29,
        "Backspace" => 0x2a,
        "Tab" => 0x2b,
        "Space" | "Spacebar" => 0x2c,
        "Minus" => 0x2d,
        "Equal" => 0x2e,
        "BracketLeft" => 0x2f,
        "BracketRight" => 0x30,
        "Backslash" => 0x31,
        "Semicolon" => 0x33,
        "Quote" => 0x34,
        "Backquote" => 0x35,
        "Comma" => 0x36,
        "Period" => 0x37,
        "Slash" => 0x38,
        "CapsLock" => 0x39,
        "PrintScreen" => 0x46,
        "ScrollLock" => 0x47,
        "Pause" => 0x48,
        "Insert" => 0x49,
        "Home" => 0x4a,
        "PageUp" => 0x4b,
        "Delete" => 0x4c,
        "End" => 0x4d,
        "PageDown" => 0x4e,
        "ArrowRight" => 0x4f,
        "ArrowLeft" => 0x50,
        "ArrowDown" => 0x51,
        "ArrowUp" => 0x52,
        "NumLock" => 0x53,
        "NumpadDivide" => 0x54,
        "NumpadMultiply" => 0x55,
        "NumpadSubtract" => 0x56,
        "NumpadAdd" => 0x57,
        "NumpadEnter" => 0x58,
        "Numpad1" => 0x59,
        "Numpad2" => 0x5a,
        "Numpad3" => 0x5b,
        "Numpad4" => 0x5c,
        "Numpad5" => 0x5d,
        "Numpad6" => 0x5e,
        "Numpad7" => 0x5f,
        "Numpad8" => 0x60,
        "Numpad9" => 0x61,
        "Numpad0" => 0x62,
        "NumpadDecimal" => 0x63,
        "ControlLeft" => 0xe0,
        "ShiftLeft" => 0xe1,
        "AltLeft" => 0xe2,
        "MetaLeft" => 0xe3,
        "ControlRight" => 0xe4,
        "ShiftRight" => 0xe5,
        "AltRight" => 0xe6,
        "MetaRight" => 0xe7,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_driver_macro_capture_matches_encoded_frames() {
        // Single GK600FS capture, 2026-10-30: A down/up, left Shift down/up;
        // the original UI inserted three 10-unit delays between those events.
        // The fixture contains the eight 64-byte payloads from the first macro
        // transaction only; this test does not open a device or prove playback.
        let observed = include_bytes!("../../evidence/macro_first_save_20261030.bin");
        let events = encode_events(&[
            MacroEvent::Key {
                usage: 0x04,
                pressed: true,
            },
            MacroEvent::Key {
                usage: 0x04,
                pressed: false,
            },
            MacroEvent::Key {
                usage: 0xe1,
                pressed: true,
            },
            MacroEvent::Key {
                usage: 0xe1,
                pressed: false,
            },
        ])
        .unwrap();
        let frames = crate::protocol::macro_frames(&[events]).unwrap();
        assert_eq!(frames[1].report[9], 8);
        let encoded: Vec<u8> = frames[2..10]
            .iter()
            .flat_map(|frame| frame.report[1..].iter().copied())
            .collect();
        assert_eq!(encoded.as_slice(), observed);
        let checksum = encoded
            .iter()
            .fold(0u16, |sum, byte| sum.wrapping_add(*byte as u16));
        // Observed 04 02 reply contained bytes 2F 06 (little-endian 0x062f).
        assert_eq!(checksum, 0x062f);
    }
    #[test]
    fn fresh_macro_bindings_match_driver_ui_and_clamp_count() {
        assert_eq!(
            encode_fresh_macro_binding(0, FreshMacroPlayback::Once),
            Ok([6, 0, 0, 0])
        );
        assert_eq!(
            encode_fresh_macro_binding(99, FreshMacroPlayback::StopOnNextPress),
            Ok([6, 99, 2, 0])
        );
        for (input, expected) in [(-1, 1), (0, 1), (1, 1), (25, 25), (255, 255), (256, 255)] {
            assert_eq!(
                encode_fresh_macro_binding(1, FreshMacroPlayback::Repeat(input)),
                Ok([6, 1, 1, expected])
            );
        }
        assert_eq!(
            encode_fresh_macro_binding(100, FreshMacroPlayback::Once),
            Err(MacroEncodeError::InvalidMacroSlot)
        );
    }

    #[test]
    fn macro_bindings_reference_the_matching_directory_slots() {
        use crate::protocol::{keymap_frames, macro_frames, Layer};

        let macro_a = encode_events(&[
            MacroEvent::Key {
                usage: 4,
                pressed: true,
            },
            MacroEvent::Key {
                usage: 4,
                pressed: false,
            },
        ])
        .unwrap();
        let macro_b = encode_events(&[
            MacroEvent::Key {
                usage: 5,
                pressed: true,
            },
            MacroEvent::Key {
                usage: 5,
                pressed: false,
            },
        ])
        .unwrap();
        // Slot 1 is an existing empty macro object (not a null pointer). Its
        // presence must not shift the second binding from directory slot 2.
        let frames = macro_frames(&[macro_a, vec![], macro_b]).unwrap();
        let directory = &frames[2].report[1..13];
        assert_eq!(
            directory,
            &[0x90, 0x01, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xa4, 0x01, 0, 0]
        );
        let first_binding = encode_fresh_macro_binding(0, FreshMacroPlayback::Once).unwrap();
        let second_binding = encode_fresh_macro_binding(2, FreshMacroPlayback::Repeat(3)).unwrap();
        let mapping =
            keymap_frames(Layer::Zero, &[(13, first_binding), (32, second_binding)]).unwrap();
        assert_eq!(&mapping[2].report[53..57], &[6, 0, 0, 0]);
        assert_eq!(&mapping[4].report[1..5], &[6, 2, 1, 3]);
        // The slot 2 directory entry points at its own record header, whose
        // first action is B. The earlier A record begins at 0x190.
        assert_eq!(&frames[8].report[17..19], &[3, 0]);
        assert_eq!(&frames[8].report[37..39], &[3, 0]);
        assert_eq!(&frames[8].report[45..49], &[0, 0, 5, 0xb0]);
    }
    #[test]
    fn explicit_zero_delay_does_not_gain_a_default_delay() {
        let encoded = encode_events(&[
            MacroEvent::Key {
                usage: 4,
                pressed: true,
            },
            MacroEvent::Delay(0),
            MacroEvent::Key {
                usage: 4,
                pressed: false,
            },
        ])
        .unwrap();
        assert_eq!(
            encoded,
            vec![[0, 0, 4, 0xb0], [0, 0, 0, 0x50], [0, 0, 4, 0x30]]
        );
    }

    #[test]
    fn named_keys_preserve_hid_usage_in_both_macro_actions() {
        // Runs of consecutive USB keyboard usages. Keep the holes at the
        // non-US key (0x32) and function keys out of the named-key runs.
        let groups = [
            (0x28u8, "Enter Escape Backspace Tab Space Minus Equal BracketLeft BracketRight Backslash"),
            (0x33, "Semicolon Quote Backquote Comma Period Slash CapsLock"),
            (0x46, "PrintScreen ScrollLock Pause Insert Home PageUp Delete End PageDown ArrowRight ArrowLeft ArrowDown ArrowUp"),
            (0x53, "NumLock NumpadDivide NumpadMultiply NumpadSubtract NumpadAdd NumpadEnter"),
            (0x59, "Numpad1 Numpad2 Numpad3 Numpad4 Numpad5 Numpad6 Numpad7 Numpad8 Numpad9 Numpad0 NumpadDecimal"),
            (0xe0, "ControlLeft ShiftLeft AltLeft MetaLeft ControlRight ShiftRight AltRight MetaRight"),
        ];
        for (first, names) in groups {
            for (offset, name) in names.split_ascii_whitespace().enumerate() {
                let expected = first + u8::try_from(offset).unwrap();
                let usage = keyboard_usage(name).expect("supported physical key");
                let actions = encode_events(&[
                    MacroEvent::Key {
                        usage,
                        pressed: true,
                    },
                    MacroEvent::Key {
                        usage,
                        pressed: false,
                    },
                ])
                .unwrap();
                assert_eq!(actions[0], [0, 0, expected, 0xb0], "{name} down");
                assert_eq!(actions[2], [0, 0, expected, 0x30], "{name} up");
            }
        }
        assert_eq!(keyboard_usage("Esc"), keyboard_usage("Escape"));
        assert_eq!(keyboard_usage("Spacebar"), keyboard_usage("Space"));
    }

    #[test]
    fn browser_codes_translate_only_known_physical_keys() {
        assert_eq!(keyboard_usage("KeyA"), Some(4));
        assert_eq!(keyboard_usage("a"), Some(4));
        assert_eq!(keyboard_usage("Digit0"), Some(0x27));
        assert_eq!(keyboard_usage("Numpad1"), Some(0x59));
        assert_eq!(keyboard_usage("ControlRight"), Some(0xe4));
        assert_eq!(keyboard_usage("F12"), Some(0x45));
        for (name, usage) in [
            ("0", 0x27),
            ("9", 0x26),
            ("Digit1", 0x1e),
            ("F13", 0x68),
            ("F24", 0x73),
        ] {
            assert_eq!(keyboard_usage(name), Some(usage));
        }
        assert_eq!(keyboard_usage("F25"), None);
        assert_eq!(keyboard_usage("F+1"), None);
        assert_eq!(keyboard_usage("F01"), Some(0x3a));
        assert_eq!(keyboard_usage("Fn"), None);
        assert_eq!(keyboard_usage("中文"), None);
    }
    #[test]
    fn key_press_release_has_driver_default_delay() {
        let events = [
            MacroEvent::Key {
                usage: 4,
                pressed: true,
            },
            MacroEvent::Key {
                usage: 4,
                pressed: false,
            },
        ];
        assert_eq!(
            encode_events(&events).unwrap(),
            [[0, 0, 4, 0xb0], [10, 0, 0, 0x50], [0, 0, 4, 0x30]]
        );
    }
    #[test]
    fn explicit_delay_prevents_insertion_and_is_little_endian() {
        let events = [
            MacroEvent::Key {
                usage: 4,
                pressed: true,
            },
            MacroEvent::Delay(0x1234),
            MacroEvent::Key {
                usage: 4,
                pressed: false,
            },
        ];
        assert_eq!(
            encode_events(&events).unwrap(),
            [[0, 0, 4, 0xb0], [0x34, 0x12, 0, 0x50], [0, 0, 4, 0x30]]
        );
    }
    #[test]
    fn mouse_button_codes_and_press_release_differ() {
        let events = [
            MacroEvent::Mouse {
                button: MouseButton::Left,
                pressed: true,
            },
            MacroEvent::Delay(0),
            MacroEvent::Mouse {
                button: MouseButton::Middle,
                pressed: false,
            },
            MacroEvent::Delay(0),
            MacroEvent::Mouse {
                button: MouseButton::Right,
                pressed: true,
            },
        ];
        assert_eq!(
            encode_events(&events).unwrap(),
            [
                [0, 0, 1, 0x90],
                [0, 0, 0, 0x50],
                [0, 0, 4, 0x10],
                [0, 0, 0, 0x50],
                [0, 0, 2, 0x90]
            ]
        );
    }
    #[test]
    fn rejects_reserved_keyboard_usage_and_overflow_after_delay_insertion() {
        assert_eq!(
            encode_events(&[MacroEvent::Key {
                usage: 0,
                pressed: true
            }]),
            Err(MacroEncodeError::InvalidKeyboardUsage)
        );
        let events = vec![
            MacroEvent::Key {
                usage: 4,
                pressed: true
            };
            32769
        ];
        assert_eq!(encode_events(&events), Err(MacroEncodeError::TooManyEvents));
    }
}

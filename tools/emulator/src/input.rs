//! Keyboard -> Buttons. Two models for PTY events plus exact ctrl injection:
//! - enhanced (verified): terminal reports real press/release (kitty keyboard protocol)
//! - fallback / unverified enhanced: terminals only report presses/repeats (e.g. Herdr's
//!   Vt::encode_key hardcodes PRESS), so a key counts as held for HOLD after its last event
//!   until an actual Release event proves the terminal emits releases.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use crossterm::event::{KeyCode, KeyEvent, KeyEventKind};
use termboy_core::Buttons;

/// Fallback hold window. Long enough to bridge the OS key-repeat delay on
/// most setups, short enough that taps don't feel sticky.
const HOLD: Duration = Duration::from_millis(160);

pub struct Input {
    enhanced: bool,
    seen_release: bool,
    keymap: HashMap<KeyCode, Buttons>,
    held: Buttons,                 // verified enhanced PTY state
    latched: Buttons,              // PTY presses seen since last rendered frame
    timers: [Option<Instant>; 16], // fallback / unverified: last PTY event per button bit
    ctrl_held: Buttons,            // exact press/release injected via --ctrl (EmuBar)
    ctrl_latched: Buttons,         // 1-frame latch for --ctrl presses
}

pub fn default_keymap() -> HashMap<KeyCode, Buttons> {
    let mut m = HashMap::new();
    m.insert(KeyCode::Right, Buttons::RIGHT);
    m.insert(KeyCode::Left, Buttons::LEFT);
    m.insert(KeyCode::Up, Buttons::UP);
    m.insert(KeyCode::Down, Buttons::DOWN);
    m.insert(KeyCode::Char('x'), Buttons::A);
    m.insert(KeyCode::Char('z'), Buttons::B);
    m.insert(KeyCode::Tab, Buttons::SELECT);
    m.insert(KeyCode::Enter, Buttons::START);
    m.insert(KeyCode::Char('a'), Buttons::L);
    m.insert(KeyCode::Char('s'), Buttons::R);
    m
}

fn key_from_name(name: &str) -> Option<KeyCode> {
    Some(match name.to_ascii_lowercase().as_str() {
        "enter" | "return" => KeyCode::Enter,
        "tab" => KeyCode::Tab,
        "space" => KeyCode::Char(' '),
        "backspace" => KeyCode::Backspace,
        "up" => KeyCode::Up,
        "down" => KeyCode::Down,
        "left" => KeyCode::Left,
        "right" => KeyCode::Right,
        s if s.chars().count() == 1 => KeyCode::Char(s.chars().next()?.to_ascii_lowercase()),
        _ => return None,
    })
}

/// Display label for a bound key, e.g. `X`, `ENTER`, `RIGHT`.
fn key_label(code: KeyCode) -> String {
    match code {
        KeyCode::Char(' ') => "SPACE".into(),
        KeyCode::Char(c) => c.to_ascii_uppercase().to_string(),
        KeyCode::Enter => "ENTER".into(),
        KeyCode::Tab => "TAB".into(),
        KeyCode::Up => "UP".into(),
        KeyCode::Down => "DOWN".into(),
        KeyCode::Left => "LEFT".into(),
        KeyCode::Right => "RIGHT".into(),
        _ => "?".into(),
    }
}

/// `swap` (A/B swapped) or `button=key,...` overriding individual buttons.
pub fn parse_keys(spec: &str) -> Option<HashMap<KeyCode, Buttons>> {
    let mut map = default_keymap();
    if spec == "swap" {
        map.insert(KeyCode::Char('z'), Buttons::A);
        map.insert(KeyCode::Char('x'), Buttons::B);
        return Some(map);
    }
    for part in spec.split(',') {
        let (button, key) = part.split_once('=')?;
        let b = match button.trim() {
            "a" => Buttons::A,
            "b" => Buttons::B,
            "start" => Buttons::START,
            "select" => Buttons::SELECT,
            "up" => Buttons::UP,
            "down" => Buttons::DOWN,
            "left" => Buttons::LEFT,
            "right" => Buttons::RIGHT,
            "l" => Buttons::L,
            "r" => Buttons::R,
            _ => return None,
        };
        let code = key_from_name(key.trim())?;
        // remove any key previously bound to this button, then bind
        map.retain(|_, v| *v != b);
        map.insert(code, b);
    }
    Some(map)
}

impl Input {
    pub fn new(enhanced: bool, keymap: HashMap<KeyCode, Buttons>) -> Self {
        Self {
            enhanced,
            seen_release: false,
            keymap,
            held: Buttons::default(),
            latched: Buttons::default(),
            timers: [None; 16],
            ctrl_held: Buttons::default(),
            ctrl_latched: Buttons::default(),
        }
    }

    /// Whether the kitty keyboard protocol is active (real press/release).
    /// Callers building their own hold-tracking (e.g. [`HoldKey`]) need it.
    pub fn enhanced(&self) -> bool {
        self.enhanced
    }

    fn map(&self, code: KeyCode) -> Option<Buttons> {
        // case-insensitive chars: look up lowercased; treat Shift+Tab (BackTab) as Tab
        let code = match code {
            KeyCode::Char(c) => KeyCode::Char(c.to_ascii_lowercase()),
            KeyCode::BackTab => KeyCode::Tab,
            other => other,
        };
        self.keymap.get(&code).copied()
    }

    pub fn handle(&mut self, key: &KeyEvent, now: Instant) {
        let Some(b) = self.map(key.code) else { return };
        if self.enhanced && self.seen_release {
            match key.kind {
                KeyEventKind::Press => {
                    self.held = self.held.with(b);
                    self.latched = self.latched.with(b);
                }
                KeyEventKind::Repeat => self.held = self.held.with(b),
                KeyEventKind::Release => self.held = Buttons(self.held.0 & !b.0),
            }
        } else {
            match key.kind {
                KeyEventKind::Press => {
                    self.timers[b.0.trailing_zeros() as usize] = Some(now);
                    if self.enhanced {
                        self.latched = self.latched.with(b);
                    }
                }
                KeyEventKind::Repeat => {
                    self.timers[b.0.trailing_zeros() as usize] = Some(now);
                }
                KeyEventKind::Release if self.enhanced => {
                    // First real PTY release proves the terminal actually emits Release events.
                    // Promote any other currently-active timed keys into `held`, then clear `b`.
                    self.seen_release = true;
                    let mut promoted = Buttons::default();
                    for (bit, timer) in self.timers.iter_mut().enumerate() {
                        if let Some(t) = timer.take() {
                            if now.duration_since(t) < HOLD {
                                promoted = promoted.with(Buttons(1 << bit));
                            }
                        }
                    }
                    self.held = Buttons(promoted.0 & !b.0);
                }
                KeyEventKind::Release => {}
            }
        }
    }

    /// Inject exact press/release button events from `--ctrl` (EmuBar focus path).
    /// Kept separate from PTY `seen_release` so EmuBar never tricks the PTY path
    /// into expecting Release events from a terminal that doesn't emit them.
    pub fn handle_ctrl(&mut self, key: &KeyEvent) {
        let Some(b) = self.map(key.code) else { return };
        match key.kind {
            KeyEventKind::Press => {
                self.ctrl_held = self.ctrl_held.with(b);
                self.ctrl_latched = self.ctrl_latched.with(b);
            }
            KeyEventKind::Repeat => {
                self.ctrl_held = self.ctrl_held.with(b);
            }
            KeyEventKind::Release => {
                self.ctrl_held = Buttons(self.ctrl_held.0 & !b.0);
            }
        }
    }

    pub fn buttons(&self, now: Instant) -> Buttons {
        let mut out = if self.enhanced && self.seen_release {
            self.held.with(self.latched)
        } else {
            let mut timed = self.latched;
            for (bit, timer) in self.timers.iter().enumerate() {
                if let Some(t) = timer {
                    if now.duration_since(*t) < HOLD {
                        timed = timed.with(Buttons(1 << bit));
                    }
                }
            }
            timed
        };
        out = out.with(self.ctrl_held).with(self.ctrl_latched);
        out
    }

    /// Clear the 1-frame press latch once at least one emulated frame has
    /// sampled `buttons()`.
    pub fn consume_latched(&mut self) {
        self.latched = Buttons::default();
        self.ctrl_latched = Buttons::default();
    }

    /// `(action, key)` rows for the face/shoulder buttons, read from the live
    /// keymap so remaps (e.g. `--keys swap`) show the real key.
    pub fn button_bindings(&self) -> Vec<(String, String)> {
        let find = |b: Buttons| {
            self.keymap
                .iter()
                .find(|(_, v)| **v == b)
                .map(|(k, _)| key_label(*k))
                .unwrap_or_else(|| "-".into())
        };
        [
            ("A", Buttons::A),
            ("B", Buttons::B),
            ("START", Buttons::START),
            ("SELECT", Buttons::SELECT),
            ("L", Buttons::L),
            ("R", Buttons::R),
        ]
        .iter()
        .map(|(name, b)| (name.to_string(), find(*b)))
        .collect()
    }

    /// Clear all held/timed button state — called on resume from the pause menu
    /// or terminal focus loss so a held button doesn't stay stuck.
    pub fn release_all(&mut self) {
        self.held = Buttons::default();
        self.latched = Buttons::default();
        self.timers = [None; 16];
        self.ctrl_held = Buttons::default();
        self.ctrl_latched = Buttons::default();
    }
}

/// Hold-detection for a single non-button key (used for rewind). Mirrors the
/// same PTY (`seen_release`-guarded) + exact `--ctrl` models as [`Input`].
pub struct HoldKey {
    enhanced: bool,
    seen_release: bool,
    held: bool,            // verified enhanced: live PTY state
    last: Option<Instant>, // fallback / unverified: last PTY press/repeat event
    ctrl_held: bool,       // exact press/release injected via --ctrl
}

impl HoldKey {
    pub fn new(enhanced: bool) -> Self {
        Self {
            enhanced,
            seen_release: false,
            held: false,
            last: None,
            ctrl_held: false,
        }
    }

    /// Feed a key event for the tracked key (caller filters by key code first).
    pub fn handle(&mut self, kind: KeyEventKind, now: Instant) {
        if self.enhanced && self.seen_release {
            self.held = matches!(kind, KeyEventKind::Press | KeyEventKind::Repeat);
        } else {
            match kind {
                KeyEventKind::Press | KeyEventKind::Repeat => self.last = Some(now),
                KeyEventKind::Release if self.enhanced => {
                    self.seen_release = true;
                    self.held = false;
                    self.last = None;
                }
                KeyEventKind::Release => {}
            }
        }
    }

    pub fn handle_ctrl(&mut self, kind: KeyEventKind) {
        self.ctrl_held = matches!(kind, KeyEventKind::Press | KeyEventKind::Repeat);
    }

    pub fn is_held(&self, now: Instant) -> bool {
        if self.ctrl_held {
            return true;
        }
        if self.enhanced && self.seen_release {
            self.held
        } else {
            self.last.is_some_and(|t| now.duration_since(t) < HOLD)
        }
    }

    pub fn release(&mut self) {
        self.held = false;
        self.last = None;
        self.ctrl_held = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crossterm::event::KeyModifiers;

    fn press(code: KeyCode) -> KeyEvent {
        KeyEvent::new_with_kind(code, KeyModifiers::NONE, KeyEventKind::Press)
    }

    fn release(code: KeyCode) -> KeyEvent {
        KeyEvent::new_with_kind(code, KeyModifiers::NONE, KeyEventKind::Release)
    }

    #[test]
    fn fallback_holds_for_window_then_releases() {
        let mut input = Input::new(false, default_keymap());
        let t0 = Instant::now();
        input.handle(&press(KeyCode::Char('x')), t0);
        assert!(
            input
                .buttons(t0 + Duration::from_millis(100))
                .contains(Buttons::A)
        );
        assert!(
            !input
                .buttons(t0 + Duration::from_millis(250))
                .contains(Buttons::A)
        );
    }

    #[test]
    fn fallback_repeat_extends_hold() {
        let mut input = Input::new(false, default_keymap());
        let t0 = Instant::now();
        input.handle(&press(KeyCode::Down), t0);
        input.handle(&press(KeyCode::Down), t0 + Duration::from_millis(150));
        assert!(
            input
                .buttons(t0 + Duration::from_millis(300))
                .contains(Buttons::DOWN)
        );
    }

    #[test]
    fn fallback_ignores_release_events() {
        let mut input = Input::new(false, default_keymap());
        let t0 = Instant::now();
        input.handle(&press(KeyCode::Enter), t0);
        input.handle(&release(KeyCode::Enter), t0); // some terminals send these anyway
        assert!(
            input
                .buttons(t0 + Duration::from_millis(50))
                .contains(Buttons::START)
        );
    }

    #[test]
    fn enhanced_without_release_releases_after_hold() {
        let mut input = Input::new(true, default_keymap());
        let t0 = Instant::now();
        input.handle(&press(KeyCode::Char('x')), t0);
        input.consume_latched();
        assert!(
            input
                .buttons(t0 + Duration::from_millis(100))
                .contains(Buttons::A)
        );
        // Terminals like Herdr report kitty support but never emit Release: don't stay stuck!
        assert!(
            !input
                .buttons(t0 + Duration::from_millis(250))
                .contains(Buttons::A)
        );
    }

    #[test]
    fn enhanced_tracks_press_and_release_exactly() {
        let mut input = Input::new(true, default_keymap());
        let t0 = Instant::now();
        // Once a terminal proves it emits Release, enhanced mode holds indefinitely until Release.
        input.handle(&press(KeyCode::Char('x')), t0);
        input.handle(&release(KeyCode::Char('x')), t0);
        input.consume_latched();

        input.handle(&press(KeyCode::Left), t0);
        input.handle(&press(KeyCode::Char('z')), t0);
        let b = input.buttons(t0 + Duration::from_secs(60)); // no time decay
        assert!(b.contains(Buttons::LEFT) && b.contains(Buttons::B));
        input.consume_latched();
        input.handle(&release(KeyCode::Left), t0);
        let b = input.buttons(t0);
        assert!(!b.contains(Buttons::LEFT) && b.contains(Buttons::B));
    }

    #[test]
    fn ctrl_injection_is_exact_and_keeps_pty_safe() {
        let mut input = Input::new(true, default_keymap());
        let t0 = Instant::now();
        input.handle_ctrl(&press(KeyCode::Char('x')));
        input.handle_ctrl(&release(KeyCode::Char('x')));
        // Still latched for 1 frame even if pressed & released in the same poll batch
        assert!(input.buttons(t0).contains(Buttons::A));
        input.consume_latched();
        assert!(!input.buttons(t0).contains(Buttons::A));

        // ctrl release must NOT switch PTY into permanent-held mode
        input.handle(&press(KeyCode::Char('z')), t0);
        input.consume_latched();
        assert!(
            !input
                .buttons(t0 + Duration::from_millis(250))
                .contains(Buttons::B)
        );
    }

    #[test]
    fn keys_swap_and_custom_specs() {
        let m = parse_keys("swap").unwrap();
        assert_eq!(m[&KeyCode::Char('z')], Buttons::A);
        assert_eq!(m[&KeyCode::Char('x')], Buttons::B);
        let m = parse_keys("a=k,start=space").unwrap();
        assert_eq!(m[&KeyCode::Char('k')], Buttons::A);
        assert_eq!(m[&KeyCode::Char(' ')], Buttons::START);
        assert!(!m.contains_key(&KeyCode::Char('x'))); // old A binding removed
        assert!(!m.contains_key(&KeyCode::Enter)); // old Start binding removed
        assert_eq!(m[&KeyCode::Char('z')], Buttons::B); // untouched default
        assert!(parse_keys("a=").is_none());
        assert!(parse_keys("warp=k").is_none());
        assert!(parse_keys("a=notakey").is_none());
    }

    #[test]
    fn shoulder_buttons_default_and_remap() {
        let mut input = Input::new(true, default_keymap());
        let t0 = Instant::now();
        input.handle(&press(KeyCode::Char('a')), t0);
        input.handle(&press(KeyCode::Char('s')), t0);
        let b = input.buttons(t0);
        assert!(b.contains(Buttons::L) && b.contains(Buttons::R));
        let m = parse_keys("l=q").unwrap();
        assert_eq!(m[&KeyCode::Char('q')], Buttons::L);
        assert!(!m.contains_key(&KeyCode::Char('a')));
    }

    #[test]
    fn holdkey_enhanced_without_release_decays() {
        let mut h = HoldKey::new(true);
        let t0 = Instant::now();
        h.handle(KeyEventKind::Press, t0);
        assert!(h.is_held(t0 + Duration::from_millis(100)));
        assert!(!h.is_held(t0 + Duration::from_millis(250)));
    }

    #[test]
    fn holdkey_enhanced_tracks_press_and_release() {
        let mut h = HoldKey::new(true);
        let t0 = Instant::now();
        h.handle(KeyEventKind::Press, t0);
        h.handle(KeyEventKind::Release, t0);
        h.handle(KeyEventKind::Press, t0);
        assert!(h.is_held(t0 + Duration::from_secs(60))); // no time decay once verified
        h.handle(KeyEventKind::Release, t0);
        assert!(!h.is_held(t0));
    }

    #[test]
    fn holdkey_fallback_holds_for_window_then_releases() {
        let mut h = HoldKey::new(false);
        let t0 = Instant::now();
        h.handle(KeyEventKind::Press, t0);
        assert!(h.is_held(t0 + Duration::from_millis(100)));
        assert!(!h.is_held(t0 + Duration::from_millis(250)));
    }

    #[test]
    fn release_all_clears_held_and_timers() {
        let t0 = Instant::now();
        // enhanced: held bits cleared
        let mut input = Input::new(true, default_keymap());
        input.handle(&press(KeyCode::Left), t0);
        assert!(input.buttons(t0).contains(Buttons::LEFT));
        input.release_all();
        assert_eq!(input.buttons(t0), Buttons::default());
        // fallback: timers cleared
        let mut input = Input::new(false, default_keymap());
        input.handle(&press(KeyCode::Down), t0);
        input.release_all();
        assert_eq!(input.buttons(t0), Buttons::default());
    }

    #[test]
    fn button_bindings_reflect_the_keymap() {
        let input = Input::new(true, default_keymap());
        let rows = input.button_bindings();
        assert!(rows.contains(&("A".to_string(), "X".to_string())));
        assert!(rows.contains(&("B".to_string(), "Z".to_string())));
        // A swap rebinds A to Z.
        let input = Input::new(true, parse_keys("swap").unwrap());
        assert!(
            input
                .button_bindings()
                .contains(&("A".to_string(), "Z".to_string()))
        );
    }

    #[test]
    fn unmapped_keys_do_nothing() {
        let mut input = Input::new(false, default_keymap());
        let t0 = Instant::now();
        input.handle(&press(KeyCode::Char('q')), t0);
        assert_eq!(input.buttons(t0), Buttons::default());
    }

    #[test]
    fn enhanced_latches_quick_tap_until_consumed() {
        let mut input = Input::new(true, default_keymap());
        let t0 = Instant::now();
        // Press and release arriving in the same poll batch before frame runs
        input.handle(&press(KeyCode::Char('x')), t0);
        input.handle(&release(KeyCode::Char('x')), t0);
        assert!(input.buttons(t0).contains(Buttons::A));
        input.consume_latched();
        assert!(!input.buttons(t0).contains(Buttons::A));
    }

    #[test]
    fn enhanced_backtab_maps_to_tab_select() {
        let mut input = Input::new(true, default_keymap());
        let t0 = Instant::now();
        input.handle(&press(KeyCode::BackTab), t0);
        assert!(input.buttons(t0).contains(Buttons::SELECT));
        input.handle(&release(KeyCode::BackTab), t0);
        input.consume_latched();
        assert!(!input.buttons(t0).contains(Buttons::SELECT));
    }
}

//! Herdrmon GB / GBC / GBA emulator frontend (powered by termboy-core, termboy-gb, termboy-gba).
//! Runs inside a Herdr terminal (Kitty graphics + Kitty keyboard protocol, with half-block
//! fallback), writes all saves/states under Herdr home (--save-dir), and speaks a tiny
//! file-based control/status protocol so Herdrmon's UI bar can mute, change speed, or save/load.

mod audio;
mod capture;
mod input;
mod kitty;
mod pause;
mod playback;
mod rewind;
mod screen;
mod thumb;

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use crossterm::event::{
    self, DisableFocusChange, EnableFocusChange, Event, KeyCode, KeyEvent, KeyEventKind,
    KeyModifiers, KeyboardEnhancementFlags, PopKeyboardEnhancementFlags,
    PushKeyboardEnhancementFlags,
};
use crossterm::{cursor, execute, terminal};
use termboy_core::{Buttons, Core, Rgb};
use termboy_gb::{DMG_GREEN, GameBoy};
use termboy_gba::GbaCore;

use pause::Action;

const USAGE: &str = "\
usage: herdrmon-emu [options] <rom.gb|rom.gbc|rom.gba>

options:
  --save-dir <dir>   directory for .sav, save states, and screenshots (default: Herdr home)
  --ctrl <path>      control file polled by emulator (mute, unmute, toggle_mute, speed:N, save:N, load:N, pause, quit)
  --status <path>    JSON status file updated on state changes and removed on exit
  --palette <name>   green (default), gray, pocket, or four hex colors (GB only)
  --keys <spec>      'swap' or per-button: 'a=x,b=z,start=enter,select=tab,up=up,...'
  --graphics <mode>  auto (default), kitty, or half
  --speed <mult>     initial speed: 0.5, 1, 2, or 4
  --mute             start muted
  --color-correct    GBA hardware color correction
  --exact            require native cell size instead of auto-scaling
  --headless         run GB ROM headlessly and print serial output
  -h, --help         show this help";

/// Shared 59.7275 Hz frame period across GB, GBC, and GBA.
const FRAME_TIME: Duration =
    Duration::from_nanos(termboy_gb::CYCLES_PER_FRAME * 1_000_000_000 / termboy_gb::CLOCK_HZ);
const REWIND_STEP: u32 = 3;
const MAX_CATCHUP: u32 = 4;

#[derive(Clone, Copy)]
enum GraphicsPref {
    Auto,
    Kitty,
    Half,
}

impl GraphicsPref {
    fn use_kitty(self) -> bool {
        match self {
            GraphicsPref::Kitty => true,
            GraphicsPref::Half => false,
            GraphicsPref::Auto => kitty::detect_kitty(|k| std::env::var(k).ok()),
        }
    }
}

enum Display {
    Half(screen::Screen),
    Kitty(kitty::KittyScreen),
}

impl Display {
    fn new(use_kitty: bool, width: usize, height: usize) -> Self {
        if use_kitty {
            Display::Kitty(kitty::KittyScreen::new(width, height))
        } else {
            Display::Half(screen::Screen::new(width, height))
        }
    }

    fn required_size(&self) -> (usize, usize) {
        match self {
            Display::Half(s) => s.required_size(),
            Display::Kitty(k) => k.required_size(),
        }
    }

    fn set_viewport(&mut self, cols: usize, rows: usize, cell_px: Option<(usize, usize)>) {
        match self {
            Display::Half(s) => s.set_viewport(cols, rows),
            Display::Kitty(k) => k.set_viewport(cols, rows, cell_px),
        }
    }

    fn invalidate(&mut self) {
        match self {
            Display::Half(s) => s.invalidate(),
            Display::Kitty(k) => k.invalidate(),
        }
    }

    fn set_overlay(&mut self, msg: &str) {
        match self {
            Display::Half(s) => s.set_overlay(msg),
            Display::Kitty(k) => k.set_overlay(msg),
        }
    }

    fn clear_overlay(&mut self) {
        match self {
            Display::Half(s) => s.clear_overlay(),
            Display::Kitty(k) => k.clear_overlay(),
        }
    }

    fn render(&mut self, fb: &termboy_core::FrameBuffer, out: &mut String) {
        match self {
            Display::Half(s) => s.render(fb, out),
            Display::Kitty(k) => k.render(fb, out),
        }
    }

    fn render_menu(&mut self, view: &pause::MenuView, cols: usize, rows: usize, out: &mut String) {
        use std::fmt::Write as _;
        let (text, rect) = pause::render(view, cols, rows);
        match self {
            Display::Half(s) => {
                s.invalidate();
                out.push_str(&text);
                if let (Some(r), Some(t)) = (rect, &view.preview) {
                    for (i, line) in pause::preview_lines(t, r.cols, r.rows).iter().enumerate() {
                        let _ = write!(out, "\x1b[{};{}H{line}\x1b[0m", r.row + i, r.col);
                    }
                }
            }
            Display::Kitty(k) => {
                out.push_str("\x1b_Ga=d,d=A\x1b\\");
                out.push_str(&text);
                if let (Some(r), Some(t)) = (rect, &view.preview) {
                    k.place_preview(t, r, out);
                }
            }
        }
    }

    fn teardown(&self, out: &mut String) {
        if let Display::Kitty(_) = self {
            out.push_str("\x1b_Ga=d,d=A\x1b\\");
        }
    }
}

enum RenderMsg {
    Frame {
        fb: termboy_core::FrameBuffer,
        overlay: Option<String>,
    },
    Menu {
        view: pause::MenuView,
        cols: usize,
        rows: usize,
    },
    Viewport {
        cols: usize,
        rows: usize,
        cell_px: Option<(usize, usize)>,
    },
    Invalidate,
    Raw(String),
}

enum Draw {
    Frame(termboy_core::FrameBuffer, Option<String>),
    Menu(pause::MenuView, usize, usize),
}

struct Renderer {
    tx: Option<std::sync::mpsc::Sender<RenderMsg>>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl Renderer {
    fn spawn(display: Display) -> Self {
        let (tx, rx) = std::sync::mpsc::channel::<RenderMsg>();
        let handle = std::thread::spawn(move || render_loop(display, rx));
        Self {
            tx: Some(tx),
            handle: Some(handle),
        }
    }

    fn send(&self, msg: RenderMsg) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(msg);
        }
    }

    fn frame(&self, fb: termboy_core::FrameBuffer, overlay: Option<String>) {
        self.send(RenderMsg::Frame { fb, overlay });
    }
    fn menu(&self, view: pause::MenuView, cols: usize, rows: usize) {
        self.send(RenderMsg::Menu { view, cols, rows });
    }
    fn viewport(&self, cols: usize, rows: usize, cell_px: Option<(usize, usize)>) {
        self.send(RenderMsg::Viewport {
            cols,
            rows,
            cell_px,
        });
    }
    fn invalidate(&self) {
        self.send(RenderMsg::Invalidate);
    }
    fn raw(&self, s: String) {
        self.send(RenderMsg::Raw(s));
    }
}

impl Drop for Renderer {
    fn drop(&mut self) {
        self.tx.take();
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

fn render_loop(mut display: Display, rx: std::sync::mpsc::Receiver<RenderMsg>) {
    use std::sync::mpsc::TryRecvError;
    let write = |s: &str| {
        let mut so = std::io::stdout();
        let _ = so.write_all(s.as_bytes());
        let _ = so.flush();
    };
    let mut last_overlay: Option<String> = None;
    let mut out = String::new();
    let mut last_draw = Instant::now();
    loop {
        let Ok(mut msg) = rx.recv() else { break };
        let mut latest: Option<Draw> = None;
        let mut disconnected = false;
        loop {
            match msg {
                RenderMsg::Frame { fb, overlay } => latest = Some(Draw::Frame(fb, overlay)),
                RenderMsg::Menu { view, cols, rows } => latest = Some(Draw::Menu(view, cols, rows)),
                RenderMsg::Viewport {
                    cols,
                    rows,
                    cell_px,
                } => {
                    display.set_viewport(cols, rows, cell_px);
                }
                RenderMsg::Invalidate => display.invalidate(),
                RenderMsg::Raw(s) => write(&s),
            }
            match rx.try_recv() {
                Ok(m) => msg = m,
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    disconnected = true;
                    break;
                }
            }
        }
        if let Some(draw) = latest {
            let since = last_draw.elapsed();
            if since < FRAME_TIME {
                std::thread::sleep(FRAME_TIME - since);
            }
            out.clear();
            match draw {
                Draw::Frame(fb, overlay) => {
                    if overlay != last_overlay {
                        match &overlay {
                            Some(m) => display.set_overlay(m),
                            None => display.clear_overlay(),
                        }
                        last_overlay = overlay;
                    }
                    display.render(&fb, &mut out);
                }
                Draw::Menu(view, cols, rows) => {
                    if last_overlay.is_some() {
                        display.clear_overlay();
                        last_overlay = None;
                    }
                    display.render_menu(&view, cols, rows, &mut out);
                }
            }
            if !out.is_empty() {
                write(&out);
            }
            last_draw = Instant::now();
        }
        if disconnected {
            break;
        }
    }
    out.clear();
    display.teardown(&mut out);
    if !out.is_empty() {
        write(&out);
    }
}

struct Options {
    rom: String,
    save_dir: PathBuf,
    ctrl: Option<PathBuf>,
    status: Option<PathBuf>,
    palette: [Rgb; 4],
    keymap: std::collections::HashMap<KeyCode, Buttons>,
    graphics: GraphicsPref,
    speed: f64,
    muted: bool,
    color_correct: bool,
    exact: bool,
    headless: bool,
}

fn default_save_dir() -> PathBuf {
    if let Ok(h) = std::env::var("HERDR_APP_HOME") {
        if !h.is_empty() {
            return PathBuf::from(h).join("herdrmon").join("saves");
        }
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.is_empty() {
            return PathBuf::from(xdg)
                .join("herdr-app")
                .join("herdrmon")
                .join("saves");
        }
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    PathBuf::from(home)
        .join(".config")
        .join("herdr-app")
        .join("herdrmon")
        .join("saves")
}

fn parse_palette(name: &str) -> Option<[Rgb; 4]> {
    match name {
        "green" => Some(DMG_GREEN),
        "gray" | "grey" => Some([
            Rgb(0xFF, 0xFF, 0xFF),
            Rgb(0xAA, 0xAA, 0xAA),
            Rgb(0x55, 0x55, 0x55),
            Rgb(0x00, 0x00, 0x00),
        ]),
        "pocket" => Some([
            Rgb(0xE0, 0xDB, 0xCD),
            Rgb(0xA8, 0x9F, 0x94),
            Rgb(0x70, 0x6B, 0x66),
            Rgb(0x2B, 0x28, 0x26),
        ]),
        custom => {
            let mut out = [Rgb(0, 0, 0); 4];
            let mut n = 0;
            for part in custom.split(',') {
                let hex = part.trim().strip_prefix('#')?;
                if hex.len() != 6 || n == 4 {
                    return None;
                }
                let v = u32::from_str_radix(hex, 16).ok()?;
                out[n] = Rgb((v >> 16) as u8, (v >> 8) as u8, v as u8);
                n += 1;
            }
            (n == 4).then_some(out)
        }
    }
}

fn sanitize_slug(s: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    out.trim_matches('-').chars().take(48).collect()
}

fn sav_path_for(save_dir: &Path, rom_path: &str, rom_bytes: &[u8]) -> PathBuf {
    let stem = Path::new(rom_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(sanitize_slug)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "game".to_string());
    let mut hasher = DefaultHasher::new();
    rom_bytes.hash(&mut hasher);
    let id = hasher.finish();
    let dir = save_dir.join(format!("{stem}-{:08x}", id as u32));
    let _ = std::fs::create_dir_all(&dir);
    dir.join(format!("{stem}.sav"))
}

fn ss_path(sav: &Path, slot: u8) -> PathBuf {
    sav.with_extension(format!("ss{slot}"))
}

fn thumb_path(sav: &Path, slot: u8) -> PathBuf {
    let mut s = ss_path(sav, slot).into_os_string();
    s.push(".thumb");
    PathBuf::from(s)
}

fn write_thumb(sav: &Path, slot: u8, fb: &termboy_core::FrameBuffer) {
    let _ = std::fs::write(thumb_path(sav, slot), thumb::encode(fb));
}

fn capture_path(sav: &Path, dir: &str) -> PathBuf {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let stem = sav.file_stem().unwrap_or_default().to_string_lossy();
    let folder = sav.parent().unwrap_or_else(|| Path::new(".")).join(dir);
    let _ = std::fs::create_dir_all(&folder);
    folder.join(format!("{stem}-{ts}.png"))
}

fn write_save(path: &Path, data: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("sav.tmp");
    std::fs::write(&tmp, data)?;
    std::fs::rename(&tmp, path)
}

fn flush_save(core: &impl Core, sav: &Path, last: &mut Option<Vec<u8>>) {
    if let Some(data) = core.save_ram() {
        if last.as_deref() != Some(&data[..]) && write_save(sav, &data).is_ok() {
            *last = Some(data);
        }
    }
}

fn cell_pixels() -> Option<(usize, usize)> {
    let ws = terminal::window_size().ok()?;
    if ws.width == 0 || ws.height == 0 || ws.columns == 0 || ws.rows == 0 {
        return None;
    }
    Some((
        ws.width as usize / ws.columns as usize,
        ws.height as usize / ws.rows as usize,
    ))
}

fn control_rows(input: &input::Input) -> Vec<(String, String)> {
    let mut rows = vec![("D-PAD".to_string(), "ARROWS".to_string())];
    rows.extend(input.button_bindings());
    rows.extend(
        [
            ("SAVE", "1-0"),
            ("LOAD", "SHIFT 1-0"),
            ("SPEED", "+/-"),
            ("MUTE", "M"),
            ("REWIND", "BACKSPACE"),
            ("SCREENSHOT", "P"),
            ("CLIP", "R"),
            ("MENU", "ESC"),
        ]
        .iter()
        .map(|(a, k)| (a.to_string(), k.to_string())),
    );
    rows
}

fn load_slots(sav: &Path) -> Vec<pause::SlotInfo> {
    let now = std::time::SystemTime::now();
    (0..pause::SLOTS)
        .map(|i| {
            let ssp = ss_path(sav, i as u8);
            let filled = ssp.exists();
            let age = if filled {
                std::fs::metadata(&ssp)
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| now.duration_since(t).ok())
                    .map(|d| pause::age_label(d.as_secs()))
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let thumb = std::fs::read(thumb_path(sav, i as u8))
                .ok()
                .and_then(|b| thumb::decode(&b));
            pause::SlotInfo { filled, age, thumb }
        })
        .collect()
}

fn handle_slot_key<C: Core>(
    k: &KeyEvent,
    core: &mut C,
    sav: &Path,
    fb: Option<&termboy_core::FrameBuffer>,
) -> Option<String> {
    let KeyCode::Char(c) = k.code else {
        return None;
    };
    let digit = |c: char| c.to_digit(10).map(|d| d as u8);
    let shift = k.modifiers.contains(KeyModifiers::SHIFT);
    if c.is_ascii_digit() && !shift {
        let slot = digit(c).unwrap();
        return Some(match write_save(&ss_path(sav, slot), &core.save_state()) {
            Ok(()) => {
                if let Some(fb) = fb {
                    write_thumb(sav, slot, fb);
                }
                format!("saved {slot}")
            }
            Err(_) => format!("failed {slot}"),
        });
    }
    const SYMBOLS: [char; 10] = [')', '!', '@', '#', '$', '%', '^', '&', '*', '('];
    let load_slot = if c.is_ascii_digit() && shift {
        digit(c)
    } else {
        SYMBOLS.iter().position(|&s| s == c).map(|i| i as u8)
    };
    let slot = load_slot?;
    Some(match std::fs::read(ss_path(sav, slot)) {
        Ok(d) => match core.load_state(&d) {
            Ok(()) => format!("loaded {slot}"),
            Err(_) => format!("failed {slot}"),
        },
        Err(_) => format!("empty {slot}"),
    })
}

fn handle_capture_key(
    k: &KeyEvent,
    screenshot_pending: &mut bool,
    recorder: &mut Option<capture::Recorder>,
    sav: &Path,
) -> Option<String> {
    let KeyCode::Char(c) = k.code else {
        return None;
    };
    match c.to_ascii_lowercase() {
        'p' => {
            *screenshot_pending = true;
            Some(String::new())
        }
        'r' => Some(match recorder.take() {
            Some(rec) => {
                let path = capture_path(sav, "clips");
                let label = path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned();
                match std::fs::write(&path, rec.finish()) {
                    Ok(()) => format!("saved clip {label}"),
                    Err(e) => format!("clip failed: {e}"),
                }
            }
            None => {
                *recorder = Some(capture::Recorder::new(3));
                "\u{25CF} REC".to_string()
            }
        }),
        _ => None,
    }
}

fn handle_playback_key(k: &KeyEvent, pb: &mut playback::Playback) -> Option<String> {
    let KeyCode::Char(c) = k.code else {
        return None;
    };
    match c {
        '+' | '=' => pb.faster(),
        '-' | '_' => pb.slower(),
        'm' => {
            pb.toggle_mute();
            return Some(pb.mute_label().to_string());
        }
        _ => return None,
    }
    Some(pb.speed_label())
}

struct TerminalGuard {
    enhanced: bool,
}

impl TerminalGuard {
    fn enter() -> std::io::Result<Self> {
        terminal::enable_raw_mode()?;
        let enhanced = terminal::supports_keyboard_enhancement().unwrap_or(false);
        execute!(
            std::io::stdout(),
            terminal::EnterAlternateScreen,
            cursor::Hide,
            terminal::Clear(terminal::ClearType::All),
            EnableFocusChange
        )?;
        let mut o = std::io::stdout();
        write!(o, "\x1b[?1007l")?;
        o.flush()?;
        if enhanced {
            execute!(
                std::io::stdout(),
                PushKeyboardEnhancementFlags(
                    KeyboardEnhancementFlags::DISAMBIGUATE_ESCAPE_CODES
                        | KeyboardEnhancementFlags::REPORT_EVENT_TYPES
                        | KeyboardEnhancementFlags::REPORT_ALL_KEYS_AS_ESCAPE_CODES
                )
            )?;
        }
        Ok(Self { enhanced })
    }
}

impl Drop for TerminalGuard {
    fn drop(&mut self) {
        let _ = write!(std::io::stdout(), "\x1b[?1007h");
        let _ = std::io::stdout().flush();
        if self.enhanced {
            let _ = execute!(std::io::stdout(), PopKeyboardEnhancementFlags);
        }
        let _ = execute!(
            std::io::stdout(),
            DisableFocusChange,
            cursor::Show,
            terminal::LeaveAlternateScreen
        );
        let _ = terminal::disable_raw_mode();
    }
}

fn install_panic_hook() {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let _ = execute!(
            std::io::stdout(),
            PopKeyboardEnhancementFlags,
            DisableFocusChange,
            cursor::Show,
            terminal::LeaveAlternateScreen
        );
        let _ = terminal::disable_raw_mode();
        default_hook(info);
    }));
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn write_status(
    path: Option<&Path>,
    system: &str,
    rom: &str,
    sav: &Path,
    paused: bool,
    muted: bool,
    speed: f64,
) {
    let Some(p) = path else { return };
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let body = format!(
        "{{\"playing\":true,\"system\":{},\"rom\":{},\"sav\":{},\"paused\":{},\"muted\":{},\"speed\":{}}}",
        json_escape(system),
        json_escape(rom),
        json_escape(&sav.to_string_lossy()),
        paused,
        muted,
        speed
    );
    let tmp = p.with_extension("json.tmp");
    if std::fs::write(&tmp, body).is_ok() {
        let _ = std::fs::rename(&tmp, p);
    }
}

fn clear_status(path: Option<&Path>) {
    if let Some(p) = path {
        let _ = std::fs::remove_file(p);
    }
}

fn poll_ctrl(path: Option<&Path>) -> Vec<String> {
    let Some(p) = path else { return Vec::new() };
    let Ok(raw) = std::fs::read_to_string(p) else {
        return Vec::new();
    };
    let _ = std::fs::remove_file(p);
    raw.lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

fn parse_ctrl_key(spec: &str, kind: KeyEventKind) -> Option<KeyEvent> {
    let mut s = spec.trim();
    let mut mods = KeyModifiers::NONE;
    if let Some(rest) = s.strip_prefix("shift+") {
        mods |= KeyModifiers::SHIFT;
        s = rest;
    }
    let code = match s.to_ascii_lowercase().as_str() {
        "enter" | "return" => KeyCode::Enter,
        "tab" => KeyCode::Tab,
        "backtab" => KeyCode::BackTab,
        "space" => KeyCode::Char(' '),
        "backspace" => KeyCode::Backspace,
        "escape" | "esc" => KeyCode::Esc,
        "up" => KeyCode::Up,
        "down" => KeyCode::Down,
        "left" => KeyCode::Left,
        "right" => KeyCode::Right,
        _ => {
            let mut chars = s.chars();
            let ch = chars.next()?;
            if chars.next().is_some() {
                return None;
            }
            KeyCode::Char(ch)
        }
    };
    Some(KeyEvent::new_with_kind(code, mods, kind))
}

enum PauseOutcome {
    Stay,
    Resumed,
    Quit,
}

#[allow(clippy::too_many_arguments)]
fn apply_pause_menu_key<C: Core>(
    k: &KeyEvent,
    menu: &mut pause::Menu,
    core: &mut C,
    playback: &mut playback::Playback,
    audio_sample_rate: u32,
    sav: &Path,
    last_fb: Option<&termboy_core::FrameBuffer>,
    overlay: &mut Option<String>,
    overlay_until: &mut Instant,
) -> PauseOutcome {
    let action = match k.code {
        KeyCode::Up | KeyCode::Char('k') => {
            menu.up();
            Action::None
        }
        KeyCode::Down | KeyCode::Char('j') => {
            menu.down();
            Action::None
        }
        KeyCode::Left => menu.left(),
        KeyCode::Right => menu.right(),
        KeyCode::Enter => menu.select(),
        KeyCode::Esc => menu.back(),
        _ => Action::None,
    };
    match action {
        Action::None => PauseOutcome::Stay,
        Action::SpeedFaster => {
            playback.faster();
            core.set_audio_rate(playback.audio_rate(audio_sample_rate));
            menu.set_speed_label(playback.multiplier_label());
            PauseOutcome::Stay
        }
        Action::SpeedSlower => {
            playback.slower();
            core.set_audio_rate(playback.audio_rate(audio_sample_rate));
            menu.set_speed_label(playback.multiplier_label());
            PauseOutcome::Stay
        }
        Action::ToggleMute => {
            playback.toggle_mute();
            menu.set_muted(playback.is_muted());
            PauseOutcome::Stay
        }
        Action::Resume => PauseOutcome::Resumed,
        Action::Save(slot) => {
            *overlay = Some(
                match write_save(&ss_path(sav, slot as u8), &core.save_state()) {
                    Ok(()) => {
                        if let Some(fb) = last_fb {
                            write_thumb(sav, slot as u8, fb);
                        }
                        format!("saved {slot}")
                    }
                    Err(_) => format!("failed {slot}"),
                },
            );
            *overlay_until = Instant::now() + Duration::from_millis(1500);
            PauseOutcome::Resumed
        }
        Action::Load(slot) => {
            *overlay = Some(match std::fs::read(ss_path(sav, slot as u8)) {
                Ok(d) => match core.load_state(&d) {
                    Ok(()) => format!("loaded {slot}"),
                    Err(_) => format!("failed {slot}"),
                },
                Err(_) => format!("empty {slot}"),
            });
            *overlay_until = Instant::now() + Duration::from_millis(1500);
            PauseOutcome::Resumed
        }
        Action::Library | Action::Quit => PauseOutcome::Quit,
    }
}

fn run_game<C: Core>(
    mut core: C,
    width: usize,
    height: usize,
    system: &str,
    sav: &Path,
    opts: &Options,
) -> ExitCode {
    install_panic_hook();
    let guard = match TerminalGuard::enter() {
        Ok(g) => g,
        Err(e) => {
            eprintln!("error: cannot enter raw mode: {e}");
            return ExitCode::FAILURE;
        }
    };
    let mut input = input::Input::new(guard.enhanced, opts.keymap.clone());
    let screen = Display::new(opts.graphics.use_kitty(), width, height);
    let audio = audio::Audio::with_lowpass(if system == "GBA" { 6_500.0 } else { 14_000.0 });
    core.set_color_correction(opts.color_correct);
    let mut playback = playback::Playback::with(opts.speed, opts.muted);
    core.set_audio_rate(playback.audio_rate(audio.sample_rate));

    let mut audio_buf: Vec<(f32, f32)> = Vec::new();
    let (need_cols, need_rows) = screen.required_size();
    let renderer = Renderer::spawn(screen);
    renderer.invalidate();
    let mut last_size = (0u16, 0u16);
    let mut next_emu = Instant::now();
    let mut last_saved: Option<Vec<u8>> = core.save_ram();
    let mut frames: u32 = 0;
    let mut overlay: Option<String> = None;
    let mut overlay_until = Instant::now();
    let mut rewind = rewind::Rewind::new();
    let mut rewind_key = input::HoldKey::new(input.enhanced());
    let mut rewind_tick: u32 = 0;
    let mut recorder: Option<capture::Recorder> = None;
    let mut screenshot_pending = false;
    let mut capture_tick: u32 = 0;
    let mut last_fb: Option<termboy_core::FrameBuffer> = None;
    let mut paused: Option<pause::Menu> = None;
    let mut menu_dirty = false;
    let mut last_status_state = (false, playback.is_muted(), playback.multiplier());
    let stop_flag = Arc::new(AtomicBool::new(false));
    let _ = signal_hook::flag::register(signal_hook::consts::SIGINT, Arc::clone(&stop_flag));
    let _ = signal_hook::flag::register(signal_hook::consts::SIGTERM, Arc::clone(&stop_flag));
    #[cfg(unix)]
    let _ = signal_hook::flag::register(signal_hook::consts::SIGHUP, Arc::clone(&stop_flag));
    write_status(
        opts.status.as_deref(),
        system,
        &opts.rom,
        sav,
        false,
        playback.is_muted(),
        playback.multiplier(),
    );

    'game: loop {
        if stop_flag.load(Ordering::Relaxed) {
            break 'game;
        }
        let now = Instant::now();

        for cmd in poll_ctrl(opts.ctrl.as_deref()) {
            match cmd.as_str() {
                "quit" => break 'game,
                "mute" => {
                    if !playback.is_muted() {
                        playback.toggle_mute();
                    }
                    overlay = Some(playback.mute_label().to_string());
                    overlay_until = now + Duration::from_millis(1200);
                }
                "unmute" => {
                    if playback.is_muted() {
                        playback.toggle_mute();
                    }
                    overlay = Some(playback.mute_label().to_string());
                    overlay_until = now + Duration::from_millis(1200);
                }
                "toggle_mute" => {
                    playback.toggle_mute();
                    if let Some(m) = paused.as_mut() {
                        m.set_muted(playback.is_muted());
                        menu_dirty = true;
                    }
                    overlay = Some(playback.mute_label().to_string());
                    overlay_until = now + Duration::from_millis(1200);
                }
                "speed_up" => {
                    playback.faster();
                    core.set_audio_rate(playback.audio_rate(audio.sample_rate));
                    if let Some(m) = paused.as_mut() {
                        m.set_speed_label(playback.multiplier_label());
                        menu_dirty = true;
                    }
                    overlay = Some(playback.speed_label());
                    overlay_until = now + Duration::from_millis(1200);
                }
                "speed_down" => {
                    playback.slower();
                    core.set_audio_rate(playback.audio_rate(audio.sample_rate));
                    if let Some(m) = paused.as_mut() {
                        m.set_speed_label(playback.multiplier_label());
                        menu_dirty = true;
                    }
                    overlay = Some(playback.speed_label());
                    overlay_until = now + Duration::from_millis(1200);
                }
                "pause" => {
                    if paused.is_some() {
                        paused = None;
                        input.release_all();
                        renderer.invalidate();
                        last_size = (0, 0);
                        next_emu = Instant::now();
                    } else if last_fb.is_some() {
                        let mut menu = pause::Menu::new(
                            false,
                            playback.multiplier_label(),
                            playback.is_muted(),
                            load_slots(sav),
                        );
                        menu.set_controls(control_rows(&input));
                        paused = Some(menu);
                        menu_dirty = true;
                    }
                }
                c if c.starts_with("save:") => {
                    if let Ok(slot) = c[5..].parse::<u8>() {
                        if slot < 10 {
                            overlay =
                                Some(match write_save(&ss_path(sav, slot), &core.save_state()) {
                                    Ok(()) => {
                                        if let Some(fb) = &last_fb {
                                            write_thumb(sav, slot, fb);
                                        }
                                        format!("saved {slot}")
                                    }
                                    Err(_) => format!("failed {slot}"),
                                });
                            overlay_until = now + Duration::from_millis(1500);
                        }
                    }
                }
                c if c.starts_with("load:") => {
                    if let Ok(slot) = c[5..].parse::<u8>() {
                        if slot < 10 {
                            overlay = Some(match std::fs::read(ss_path(sav, slot)) {
                                Ok(d) => match core.load_state(&d) {
                                    Ok(()) => format!("loaded {slot}"),
                                    Err(_) => format!("failed {slot}"),
                                },
                                Err(_) => format!("empty {slot}"),
                            });
                            overlay_until = now + Duration::from_millis(1500);
                        }
                    }
                }
                "release_all" => {
                    input.release_all();
                    rewind_key.release();
                }
                c if c.starts_with("key_down:") || c.starts_with("key_up:") => {
                    let (kind, spec) = if let Some(rest) = c.strip_prefix("key_down:") {
                        (KeyEventKind::Press, rest)
                    } else {
                        (KeyEventKind::Release, &c[7..])
                    };
                    if let Some(k) = parse_ctrl_key(spec, kind) {
                        if let Some(menu) = paused.as_mut() {
                            if k.kind == KeyEventKind::Press {
                                menu_dirty = true;
                                match apply_pause_menu_key(
                                    &k,
                                    menu,
                                    &mut core,
                                    &mut playback,
                                    audio.sample_rate,
                                    sav,
                                    last_fb.as_ref(),
                                    &mut overlay,
                                    &mut overlay_until,
                                ) {
                                    PauseOutcome::Stay => {}
                                    PauseOutcome::Resumed => {
                                        paused = None;
                                        input.release_all();
                                        rewind_key.release();
                                        renderer.invalidate();
                                        last_size = (0, 0);
                                        next_emu = Instant::now();
                                    }
                                    PauseOutcome::Quit => break 'game,
                                }
                            }
                        } else if k.code == KeyCode::Backspace {
                            rewind_key.handle_ctrl(k.kind);
                        } else if k.kind == KeyEventKind::Press {
                            if k.code == KeyCode::Esc {
                                if last_fb.is_some() {
                                    let mut menu = pause::Menu::new(
                                        false,
                                        playback.multiplier_label(),
                                        playback.is_muted(),
                                        load_slots(sav),
                                    );
                                    menu.set_controls(control_rows(&input));
                                    paused = Some(menu);
                                    menu_dirty = true;
                                }
                            } else if let Some(msg) =
                                handle_capture_key(&k, &mut screenshot_pending, &mut recorder, sav)
                            {
                                if !msg.is_empty() {
                                    overlay = Some(msg);
                                    overlay_until = Instant::now() + Duration::from_millis(1500);
                                }
                            } else if let Some(msg) =
                                handle_slot_key(&k, &mut core, sav, last_fb.as_ref())
                            {
                                overlay = Some(msg);
                                overlay_until = Instant::now() + Duration::from_millis(1500);
                            } else if let Some(msg) = handle_playback_key(&k, &mut playback) {
                                core.set_audio_rate(playback.audio_rate(audio.sample_rate));
                                overlay = Some(msg);
                                overlay_until = Instant::now() + Duration::from_millis(1500);
                            } else {
                                input.handle_ctrl(&k);
                            }
                        } else {
                            input.handle_ctrl(&k);
                        }
                    }
                }
                _ => {}
            }
        }

        let cur_status_state = (paused.is_some(), playback.is_muted(), playback.multiplier());
        if cur_status_state != last_status_state {
            last_status_state = cur_status_state;
            write_status(
                opts.status.as_deref(),
                system,
                &opts.rom,
                sav,
                cur_status_state.0,
                cur_status_state.1,
                cur_status_state.2,
            );
        }

        if paused.is_some() {
            let (cols, rows) = terminal::size().unwrap_or((0, 0));
            if (cols, rows) != last_size {
                last_size = (cols, rows);
                renderer.viewport(cols as usize, rows as usize, cell_pixels());
                renderer.invalidate();
                renderer.raw("\x1b[0m\x1b[2J".to_string());
                menu_dirty = true;
            }
            if menu_dirty {
                let (mc, mr) = terminal::size().unwrap_or((80, 24));
                renderer.menu(paused.as_ref().unwrap().view(), mc as usize, mr as usize);
                menu_dirty = false;
            }
            if event::poll(Duration::from_millis(60)).unwrap_or(false) {
                if let Ok(Event::Key(k)) = event::read() {
                    if matches!(k.kind, KeyEventKind::Press | KeyEventKind::Repeat) {
                        menu_dirty = true;
                        match apply_pause_menu_key(
                            &k,
                            paused.as_mut().unwrap(),
                            &mut core,
                            &mut playback,
                            audio.sample_rate,
                            sav,
                            last_fb.as_ref(),
                            &mut overlay,
                            &mut overlay_until,
                        ) {
                            PauseOutcome::Stay => {}
                            PauseOutcome::Resumed => {
                                paused = None;
                                input.release_all();
                                rewind_key.release();
                                renderer.invalidate();
                                last_size = (0, 0);
                                next_emu = Instant::now();
                            }
                            PauseOutcome::Quit => break 'game,
                        }
                    }
                }
            }
            continue;
        }

        while event::poll(Duration::ZERO).unwrap_or(false) {
            match event::read() {
                Ok(Event::Key(k))
                    if k.code == KeyCode::Char('c')
                        && k.modifiers.contains(KeyModifiers::CONTROL) =>
                {
                    break 'game;
                }
                Ok(Event::Key(k)) if k.code == KeyCode::Backspace => {
                    rewind_key.handle(k.kind, now);
                }
                Ok(Event::Key(k)) if k.kind == KeyEventKind::Press => {
                    if k.code == KeyCode::Esc && last_fb.is_some() {
                        let mut menu = pause::Menu::new(
                            false,
                            playback.multiplier_label(),
                            playback.is_muted(),
                            load_slots(sav),
                        );
                        menu.set_controls(control_rows(&input));
                        paused = Some(menu);
                        menu_dirty = true;
                        continue 'game;
                    }
                    if let Some(msg) =
                        handle_capture_key(&k, &mut screenshot_pending, &mut recorder, sav)
                    {
                        if !msg.is_empty() {
                            overlay = Some(msg);
                            overlay_until = Instant::now() + Duration::from_millis(1500);
                        }
                    } else if let Some(msg) = handle_slot_key(&k, &mut core, sav, last_fb.as_ref())
                    {
                        overlay = Some(msg);
                        overlay_until = Instant::now() + Duration::from_millis(1500);
                    } else if let Some(msg) = handle_playback_key(&k, &mut playback) {
                        core.set_audio_rate(playback.audio_rate(audio.sample_rate));
                        overlay = Some(msg);
                        overlay_until = Instant::now() + Duration::from_millis(1500);
                    } else {
                        input.handle(&k, now);
                    }
                }
                Ok(Event::Key(k)) => input.handle(&k, now),
                Ok(Event::FocusLost) => {
                    input.release_all();
                    rewind_key.release();
                }
                Ok(Event::Resize(..)) => renderer.invalidate(),
                _ => {}
            }
        }
        if overlay_until <= now {
            overlay = None;
        }

        let (cols, rows) = terminal::size().unwrap_or((0, 0));
        let too_small = if opts.exact {
            (cols as usize) < need_cols || (rows as usize) < need_rows
        } else {
            cols < 16 || rows < 8
        };
        if too_small {
            let (nc, nr) = if opts.exact {
                (need_cols, need_rows)
            } else {
                (16, 8)
            };
            renderer.raw(format!(
                "\x1b[0m\x1b[2J\x1b[Hherdrmon-emu needs a {nc}x{nr} terminal (yours: {cols}x{rows})."
            ));
            renderer.invalidate();
            last_size = (0, 0);
            std::thread::sleep(Duration::from_millis(100));
            next_emu = Instant::now();
            continue;
        }
        if (cols, rows) != last_size {
            last_size = (cols, rows);
            renderer.viewport(cols as usize, rows as usize, cell_pixels());
            renderer.invalidate();
            renderer.raw("\x1b[0m\x1b[2J".to_string());
        }

        let frame_dt = playback.frame_dt(FRAME_TIME);
        if rewind_key.is_held(now) {
            if rewind_tick % REWIND_STEP == 0 {
                if let Some(snap) = rewind.pop() {
                    let _ = core.load_state(&snap);
                    let fb = core.run_frame(Buttons::default());
                    renderer.frame(fb.clone(), Some("rewind".to_string()));
                    core.drain_audio(&mut audio_buf);
                    audio_buf.clear();
                }
            }
            rewind_tick = rewind_tick.wrapping_add(1);
            overlay_until = now + Duration::from_millis(400);
            next_emu = now + FRAME_TIME;
        } else {
            rewind_tick = 0;
            let due = playback::frames_due(
                now.saturating_duration_since(next_emu),
                frame_dt,
                MAX_CATCHUP,
            );
            let buttons = input.buttons(now);
            for i in 0..due {
                let fb = core.run_frame(buttons);
                if i + 1 == due {
                    renderer.frame(fb.clone(), overlay.clone());
                    last_fb = Some(fb.clone());
                    if screenshot_pending {
                        screenshot_pending = false;
                        let path = capture_path(sav, "images");
                        let label = path
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned();
                        overlay = Some(match std::fs::write(&path, capture::encode_png(fb, 4)) {
                            Ok(()) => format!("saved {label}"),
                            Err(e) => format!("screenshot failed: {e}"),
                        });
                        overlay_until = Instant::now() + Duration::from_millis(1500);
                    }
                    let mut auto_save = false;
                    if let Some(rec) = recorder.as_mut() {
                        capture_tick = capture_tick.wrapping_add(1);
                        if capture_tick % 2 == 0 {
                            rec.push(fb);
                        }
                        auto_save = rec.len() >= 600;
                    }
                    if auto_save {
                        if let Some(rec) = recorder.take() {
                            let path = capture_path(sav, "clips");
                            let label = path
                                .file_name()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .into_owned();
                            let _ = std::fs::write(&path, rec.finish());
                            overlay = Some(format!("saved clip {label}"));
                            overlay_until = Instant::now() + Duration::from_millis(1500);
                        }
                    }
                }
                core.drain_audio(&mut audio_buf);
                if playback.is_muted() {
                    audio_buf.clear();
                } else {
                    audio.push(&mut audio_buf);
                }
                rewind.record(|| core.save_state());
            }
            if due > 0 {
                input.consume_latched();
            }
            next_emu += frame_dt * due;
        }

        frames += 1;
        if frames % 300 == 0 {
            flush_save(&core, sav, &mut last_saved);
        }

        let now = Instant::now();
        if now.saturating_duration_since(next_emu) > frame_dt * MAX_CATCHUP {
            next_emu = now;
        } else if next_emu > now {
            std::thread::sleep(next_emu - now);
        }
    }

    flush_save(&core, sav, &mut last_saved);
    clear_status(opts.status.as_deref());
    ExitCode::SUCCESS
}

fn run_headless(mut gb: GameBoy, sav: &Path) -> ExitCode {
    let mut printed = 0usize;
    let mut last = gb.save_ram();
    for _ in 0..3600 {
        gb.run_frame(Buttons::default());
        let out = gb.serial_output();
        if out.len() > printed {
            let _ = std::io::stdout().write_all(&out[printed..]);
            let _ = std::io::stdout().flush();
            printed = out.len();
        }
    }
    flush_save(&gb, sav, &mut last);
    ExitCode::SUCCESS
}

fn parse_args() -> Result<Options, ExitCode> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args.iter().any(|a| a == "-h" || a == "--help") {
        println!("{USAGE}");
        return Err(if args.is_empty() {
            ExitCode::FAILURE
        } else {
            ExitCode::SUCCESS
        });
    }

    let mut rom: Option<String> = None;
    let mut save_dir = default_save_dir();
    let mut ctrl: Option<PathBuf> = None;
    let mut status: Option<PathBuf> = None;
    let mut palette = DMG_GREEN;
    let mut keymap = input::default_keymap();
    let mut graphics = GraphicsPref::Auto;
    let mut speed = 1.0;
    let mut muted = false;
    let mut color_correct = false;
    let mut exact = false;
    let mut headless = false;

    let mut it = args.into_iter();
    while let Some(arg) = it.next() {
        let take_val = |flag: &str,
                        inline: Option<&str>,
                        it: &mut std::vec::IntoIter<String>|
         -> Result<String, ExitCode> {
            match inline {
                Some(v) => Ok(v.to_string()),
                None => it.next().ok_or_else(|| {
                    eprintln!("error: {flag} requires a value");
                    ExitCode::FAILURE
                }),
            }
        };
        if arg == "--headless" {
            headless = true;
        } else if arg == "--exact" {
            exact = true;
        } else if arg == "--mute" {
            muted = true;
        } else if arg == "--color-correct" {
            color_correct = true;
        } else if arg == "--save-dir" || arg.starts_with("--save-dir=") {
            let v = take_val("--save-dir", arg.strip_prefix("--save-dir="), &mut it)?;
            save_dir = PathBuf::from(v);
        } else if arg == "--ctrl" || arg.starts_with("--ctrl=") {
            let v = take_val("--ctrl", arg.strip_prefix("--ctrl="), &mut it)?;
            ctrl = Some(PathBuf::from(v));
        } else if arg == "--status" || arg.starts_with("--status=") {
            let v = take_val("--status", arg.strip_prefix("--status="), &mut it)?;
            status = Some(PathBuf::from(v));
        } else if arg == "--palette" || arg.starts_with("--palette=") {
            let v = take_val("--palette", arg.strip_prefix("--palette="), &mut it)?;
            palette = parse_palette(&v).ok_or_else(|| {
                eprintln!("error: invalid palette: {v}");
                ExitCode::FAILURE
            })?;
        } else if arg == "--keys" || arg.starts_with("--keys=") {
            let v = take_val("--keys", arg.strip_prefix("--keys="), &mut it)?;
            keymap = input::parse_keys(&v).ok_or_else(|| {
                eprintln!("error: invalid keys spec: {v}");
                ExitCode::FAILURE
            })?;
        } else if arg == "--graphics" || arg.starts_with("--graphics=") {
            let v = take_val("--graphics", arg.strip_prefix("--graphics="), &mut it)?;
            graphics = match v.as_str() {
                "auto" => GraphicsPref::Auto,
                "kitty" => GraphicsPref::Kitty,
                "half" => GraphicsPref::Half,
                _ => {
                    eprintln!("error: invalid graphics mode: {v}");
                    return Err(ExitCode::FAILURE);
                }
            };
        } else if arg == "--speed" || arg.starts_with("--speed=") {
            let v = take_val("--speed", arg.strip_prefix("--speed="), &mut it)?;
            speed = v.parse::<f64>().unwrap_or(1.0);
        } else if arg.starts_with('-') {
            eprintln!("error: unknown option: {arg}");
            return Err(ExitCode::FAILURE);
        } else {
            rom = Some(arg);
        }
    }

    let Some(rom) = rom else {
        eprintln!("error: missing ROM file path");
        return Err(ExitCode::FAILURE);
    };
    Ok(Options {
        rom,
        save_dir,
        ctrl,
        status,
        palette,
        keymap,
        graphics,
        speed,
        muted,
        color_correct,
        exact,
        headless,
    })
}

fn main() -> ExitCode {
    let opts = match parse_args() {
        Ok(o) => o,
        Err(code) => return code,
    };
    let rom_bytes = match std::fs::read(&opts.rom) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("error: cannot read {}: {e}", opts.rom);
            return ExitCode::FAILURE;
        }
    };
    let sav = sav_path_for(&opts.save_dir, &opts.rom, &rom_bytes);
    let is_gba = Path::new(&opts.rom)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("gba"));

    if is_gba {
        if opts.headless {
            eprintln!("error: --headless is only for GB ROMs");
            return ExitCode::FAILURE;
        }
        let mut core = match GbaCore::new(rom_bytes) {
            Ok(c) => c,
            Err(e) => {
                eprintln!("error: {e}");
                return ExitCode::FAILURE;
            }
        };
        if let Ok(data) = std::fs::read(&sav) {
            core.load_ram(&data);
        }
        run_game(core, 240, 160, "GBA", &sav, &opts)
    } else {
        let is_cgb = rom_bytes
            .get(0x0143)
            .copied()
            .is_some_and(|f| f == 0x80 || f == 0xC0);
        let mut gb = match GameBoy::new(rom_bytes) {
            Ok(g) => g,
            Err(e) => {
                eprintln!("error: {e}");
                return ExitCode::FAILURE;
            }
        };
        let sys = if is_cgb { "GBC" } else { "GB" };
        gb.set_palette(opts.palette);
        if let Ok(data) = std::fs::read(&sav) {
            gb.load_ram(&data);
        }
        if opts.headless {
            run_headless(gb, &sav)
        } else {
            run_game(gb, 160, 144, sys, &sav, &opts)
        }
    }
}

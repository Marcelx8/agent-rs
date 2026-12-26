//! Companion mode: a small agent that floats over every other window.
//!
//! Turning it on opens a borderless, see-through window that stays on top,
//! with only the orb (and its pause button) taking clicks: the rest of the
//! window lets clicks through to whatever is underneath. The main window is
//! minimised, but keeps the mic, the router and the voice, so the orb is only
//! a picture of their state. Clicking the orb brings the main window back and
//! ends the mode.
//!
//! The orb's page is its own small entry (companion.html), so none of the
//! main app's code runs in it. It reports that it started, and any error, to
//! `companion.log` in the app's log folder; if it hasn't started within a few
//! seconds the window is closed and the main window says why.

use serde::Deserialize;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "companion";

/// Chromium switches for every window. A minimised page would otherwise have
/// its timers slowed down, and the main window keeps listening and talking
/// while it's minimised. WebView2 refuses a second window whose switches
/// differ from the first, so tauri.conf.json carries the same string (a test
/// checks they match). The first three switches are the ones wry sets itself.
#[cfg_attr(not(windows), allow(dead_code))]
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

/// The window's size, in logical pixels: room for a caption to the orb's left.
const WIDTH: f64 = 380.0;
const HEIGHT: f64 = 170.0;
const MARGIN: f64 = 20.0;

/// How long the orb's page has to say it started before the window is closed.
const START_TIMEOUT: Duration = Duration::from_secs(10);

/// The companion window's state on this side.
#[derive(Default)]
pub struct Hits {
    /// The parts of the window that take clicks, in the page's own pixels.
    rects: Mutex<Vec<Rect>>,
    /// The page said it started.
    ready: AtomicBool,
    /// The last error the page reported, for the main window to show.
    last_error: Mutex<Option<String>>,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    fn holds(&self, x: f64, y: f64) -> bool {
        x >= self.x && x <= self.x + self.w && y >= self.y && y <= self.y + self.h
    }
}

/// Open the orb (or bring it back) and minimise the main window.
///
/// Async on purpose: on Windows, building a window from a synchronous command
/// blocks the main thread that has to create it, which froze the app and left
/// the companion as a bare, empty window.
#[tauri::command]
pub async fn companion_show(app: AppHandle) -> Result<(), String> {
    // The Start menu's apps, read now so the first "open <app>" doesn't wait.
    crate::apps::warm();
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.show();
    } else {
        let state = app.state::<Hits>();
        state.ready.store(false, Ordering::SeqCst);
        state.rects.lock().unwrap().clear();
        *state.last_error.lock().unwrap() = None;
        log(&app, "opening the companion window");
        let mut b =
            WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("companion.html".into()))
                .title(concat!(env!("APP_NAME"), " companion"))
                .inner_size(WIDTH, HEIGHT)
                .decorations(false)
                .transparent(true)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .shadow(false)
                .focused(false)
                .on_page_load(|w, p| {
                    let what = match p.event() {
                        tauri::webview::PageLoadEvent::Started => "page started loading",
                        tauri::webview::PageLoadEvent::Finished => "page finished loading",
                    };
                    log(w.app_handle(), &format!("{what}: {}", p.url()));
                });
        #[cfg(windows)]
        {
            b = b.additional_browser_args(BROWSER_ARGS);
        }
        // Bottom right of the screen the main window is on, above the taskbar.
        if let Some(m) = app
            .get_webview_window("main")
            .and_then(|w| w.current_monitor().ok().flatten())
        {
            let scale = m.scale_factor();
            let area = m.work_area();
            let x = (area.position.x as f64 + area.size.width as f64) / scale - WIDTH - MARGIN;
            let y = (area.position.y as f64 + area.size.height as f64) / scale - HEIGHT - MARGIN;
            b = b.position(x, y);
        }
        let w = b.build().map_err(|e| {
            let text = format!("The companion couldn't open: {e}");
            log(&app, &text);
            text
        })?;
        // However it closes, the main window comes back and stops listening.
        let handle = app.clone();
        w.on_window_event(move |e| {
            if let tauri::WindowEvent::Destroyed = e {
                restore_main(&handle);
            }
        });
        watch_cursor(app.clone());
        watch_start(app.clone());
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.minimize();
    }
    Ok(())
}

/// If the orb's page hasn't started in time, close it and tell the main
/// window, so a blank window never sits on top of everything.
fn watch_start(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(START_TIMEOUT);
        let state = app.state::<Hits>();
        if state.ready.load(Ordering::SeqCst) {
            return;
        }
        let Some(w) = app.get_webview_window(LABEL) else {
            return;
        };
        let error = state
            .last_error
            .lock()
            .unwrap()
            .clone()
            .unwrap_or_else(|| "The orb's page didn't start.".into());
        log(
            &app,
            &format!("closing: the page didn't start in time ({error})"),
        );
        let _ = app.emit_to("main", "companion-failed", error);
        let _ = w.close();
    });
}

/// What the orb's page reports: that it started, or an error.
#[tauri::command]
pub fn companion_report(app: AppHandle, kind: String, text: String, hits: tauri::State<'_, Hits>) {
    let text: String = text.chars().take(2000).collect();
    match kind.as_str() {
        "ready" => hits.ready.store(true, Ordering::SeqCst),
        "error" => *hits.last_error.lock().unwrap() = Some(text.clone()),
        _ => {}
    }
    // The orb's page reports "ready" and "error"; the main window reports
    // each step from hearing you to answering ("main").
    let from = if kind == "main" { "main" } else { "orb" };
    log(&app, &format!("{from} {kind}: {text}"));
}

/// One line in companion.log, in the app's log folder. It's kept short: past
/// 256 KB it starts again.
pub fn log(app: &AppHandle, line: &str) {
    let Ok(dir) = app.path().app_log_dir() else {
        return;
    };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("companion.log");
    if std::fs::metadata(&path)
        .map(|m| m.len() > 256 * 1024)
        .unwrap_or(false)
    {
        let _ = std::fs::remove_file(&path);
    }
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = writeln!(f, "{secs} {line}");
    }
}

/// Close the orb and bring the main window back.
#[tauri::command]
pub async fn companion_hide(app: AppHandle) {
    match app.get_webview_window(LABEL) {
        Some(w) => {
            let _ = w.close();
        }
        None => restore_main(&app),
    }
}

fn restore_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
    let _ = app.emit_to("main", "companion-ended", ());
}

/// The orb is being dragged: the window moves with the mouse.
#[tauri::command]
pub fn companion_drag(app: AppHandle) -> Result<(), String> {
    let w = app
        .get_webview_window(LABEL)
        .ok_or("The companion isn't open.")?;
    w.start_dragging().map_err(|e| e.to_string())
}

/// Where the orb is now, so only it takes clicks.
#[tauri::command]
pub fn companion_hits(rects: Vec<Rect>, hits: tauri::State<'_, Hits>) {
    *hits.rects.lock().unwrap() = rects;
}

/// Let clicks through everywhere but over the orb. Windows has no "click
/// through except here" for a window, so the mouse is checked a few times a
/// second and the whole window is switched. Ends when the window closes.
fn watch_cursor(app: AppHandle) {
    std::thread::spawn(move || {
        // The window takes clicks until the page says where the orb is, so a
        // page that never draws can't leave an invisible window on top.
        let mut through = false;
        loop {
            std::thread::sleep(Duration::from_millis(40));
            let Some(w) = app.get_webview_window(LABEL) else {
                break;
            };
            let (Ok(cursor), Ok(at), Ok(scale)) =
                (w.cursor_position(), w.inner_position(), w.scale_factor())
            else {
                continue;
            };
            let x = (cursor.x - at.x as f64) / scale;
            let y = (cursor.y - at.y as f64) / scale;
            let over = {
                let state = app.state::<Hits>();
                let rects = state.rects.lock().unwrap();
                rects.is_empty() || rects.iter().any(|r| r.holds(x, y))
            };
            if over == through {
                through = !over;
                let _ = w.set_ignore_cursor_events(through);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rects_hold_points_inside_only() {
        let r = Rect {
            x: 300.0,
            y: 90.0,
            w: 64.0,
            h: 64.0,
        };
        assert!(r.holds(330.0, 120.0));
        assert!(!r.holds(10.0, 120.0));
        assert!(!r.holds(330.0, 200.0));
    }

    /// WebView2 won't open the companion if the main window's switches differ.
    #[test]
    fn main_window_has_the_same_browser_switches() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let main = &conf["app"]["windows"][0];
        assert_eq!(main["label"], "main");
        assert_eq!(main["additionalBrowserArgs"], BROWSER_ARGS);
    }
}

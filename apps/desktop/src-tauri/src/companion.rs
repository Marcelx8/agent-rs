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

use agent_store::OrbSpot;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const LABEL: &str = "companion";

/// Chromium switches for every window. A minimised page would otherwise have
/// its timers slowed down, and the main window keeps listening and talking
/// while it's minimised. WebView2 refuses a second window whose switches
/// differ from the first, so tauri.conf.json carries the same string (a test
/// checks they match). The first three switches are the ones wry sets itself.
#[cfg_attr(not(windows), allow(dead_code))]
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

/// The window's size, in logical pixels. The orb is in the middle, with room
/// for its caption on every side, so the caption can change sides without the
/// window moving. What sticks out past the screen's edge is only empty glass.
const WIDTH: f64 = 640.0;
const HEIGHT: f64 = 300.0;

/// From a screen's edge to the middle of the orb, in logical pixels: where it
/// starts in a corner (half the drawing, and 20 to spare), and the closest it
/// can be dragged (the bead, all of it on the screen).
const INSET: f64 = 86.0;
const CLOSEST: f64 = 44.0;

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
    /// Where it starts, as the settings have it.
    home: Mutex<OrbSpot>,
    /// Where the middle of the orb should be, until the window is there. A
    /// move to a screen with another scale resizes the window on the way, so
    /// one move isn't always enough.
    going: Mutex<Option<Point>>,
    /// The page doesn't know yet how much room there is around the orb.
    tell: AtomicBool,
}

type Point = (f64, f64);

/// The part of a screen that isn't the taskbar, in physical pixels.
#[derive(Clone, Debug, PartialEq)]
struct Area {
    screen: Option<String>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    scale: f64,
}

/// How far it is from the middle of the orb to each edge of the screen, in
/// the page's own pixels, so the page can put the caption where it fits.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
struct Room {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    /// It's where it starts, so there's nothing to keep.
    home: bool,
}

impl Area {
    fn of(m: &Monitor) -> Area {
        let a = m.work_area();
        Area {
            screen: m.name().cloned(),
            x: a.position.x as f64,
            y: a.position.y as f64,
            w: a.size.width as f64,
            h: a.size.height as f64,
            scale: m.scale_factor(),
        }
    }

    /// Where along one side a place is: its start, and how long it runs.
    fn span(&self) -> (Point, Point) {
        let inset = INSET * self.scale;
        (
            (self.x + inset, self.y + inset),
            (
                (self.w - 2.0 * inset).max(1.0),
                (self.h - 2.0 * inset).max(1.0),
            ),
        )
    }

    /// The middle of the orb for a place, in physical pixels.
    fn centre(&self, spot: &OrbSpot) -> Point {
        let (from, run) = self.span();
        self.keep_in((from.0 + spot.x * run.0, from.1 + spot.y * run.1))
    }

    /// The place the orb is at, the other way round.
    fn spot(&self, c: Point) -> OrbSpot {
        let (from, run) = self.span();
        let round = |v: f64| (v * 10_000.0).round() / 10_000.0;
        OrbSpot {
            x: round((c.0 - from.0) / run.0),
            y: round((c.1 - from.1) / run.1),
            screen: self.screen.clone(),
        }
    }

    /// The nearest point where all of the orb is on this screen.
    fn keep_in(&self, c: Point) -> Point {
        let edge = CLOSEST * self.scale;
        let hold = |v: f64, from: f64, run: f64| {
            if run < 2.0 * edge {
                from + run / 2.0
            } else {
                v.clamp(from + edge, from + run - edge)
            }
        };
        (hold(c.0, self.x, self.w), hold(c.1, self.y, self.h))
    }

    /// How far a point is outside, squared. 0 inside.
    fn away(&self, c: Point) -> f64 {
        let out = |v: f64, from: f64, run: f64| (from - v).max(v - from - run).max(0.0);
        out(c.0, self.x, self.w).powi(2) + out(c.1, self.y, self.h).powi(2)
    }

    fn room(&self, c: Point, home: bool) -> Room {
        let px = |v: f64| (v / self.scale).round();
        Room {
            left: px(c.0 - self.x),
            top: px(c.1 - self.y),
            right: px(self.x + self.w - c.0),
            bottom: px(self.y + self.h - c.1),
            home,
        }
    }
}

/// The screen a point is on, or the nearest one.
fn nearest(areas: &[Area], c: Point) -> Option<&Area> {
    areas.iter().min_by(|a, b| a.away(c).total_cmp(&b.away(c)))
}

/// The screen a place is on: the one it was kept on while that's connected,
/// otherwise the one the app is on.
fn screen_for<'a>(areas: &'a [Area], spot: &OrbSpot, main: Option<&Area>) -> Option<&'a Area> {
    let named = |name: &Option<String>| {
        name.as_ref()
            .and_then(|n| areas.iter().find(|a| a.screen.as_ref() == Some(n)))
    };
    named(&spot.screen)
        .or_else(|| main.and_then(|m| areas.iter().find(|a| *a == m)))
        .or(areas.first())
}

fn near(a: Point, b: Point, by: f64) -> bool {
    (a.0 - b.0).abs() <= by && (a.1 - b.1).abs() <= by
}

/// The same place, give or take what rounding does to it on the way through
/// the settings file.
fn same_spot(a: &OrbSpot, b: &OrbSpot) -> bool {
    a.screen == b.screen && near((a.x, a.y), (b.x, b.y), 0.001)
}

fn areas(app: &AppHandle) -> Vec<Area> {
    app.available_monitors()
        .map(|all| all.iter().map(Area::of).collect())
        .unwrap_or_default()
}

/// Where a place is on the screens there are now.
fn find_place(app: &AppHandle, spot: &OrbSpot) -> Option<(Area, Point)> {
    let main = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .map(|m| Area::of(&m));
    let all = areas(app);
    let area = screen_for(&all, spot, main.as_ref())?.clone();
    let c = area.centre(spot);
    Some((area, c))
}

/// The middle of the window, which is the middle of the orb.
fn centre_now(w: &WebviewWindow) -> Option<Point> {
    let (at, size) = (w.inner_position().ok()?, w.inner_size().ok()?);
    Some((
        at.x as f64 + size.width as f64 / 2.0,
        at.y as f64 + size.height as f64 / 2.0,
    ))
}

/// Move the window so that its middle is at `to`.
fn move_to(w: &WebviewWindow, to: Point) {
    if let Ok(size) = w.inner_size() {
        let _ = w.set_position(PhysicalPosition::new(
            (to.0 - size.width as f64 / 2.0).round() as i32,
            (to.1 - size.height as f64 / 2.0).round() as i32,
        ));
    }
}

/// Is a mouse button down? While the orb is dragged, it's left alone.
#[cfg(windows)]
fn dragging() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    // Both, because this reads the real buttons and they can be swapped.
    [VK_LBUTTON, VK_RBUTTON]
        .iter()
        .any(|k| unsafe { GetAsyncKeyState(k.0 as i32) } as u16 & 0x8000 != 0)
}
#[cfg(not(windows))]
fn dragging() -> bool {
    false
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
pub async fn companion_show(app: AppHandle, spot: Option<OrbSpot>) -> Result<(), String> {
    // The Start menu's apps, read now so the first "open <app>" doesn't wait.
    crate::apps::warm();
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.show();
    } else {
        let state = app.state::<Hits>();
        state.ready.store(false, Ordering::SeqCst);
        state.rects.lock().unwrap().clear();
        *state.last_error.lock().unwrap() = None;
        let spot = spot.unwrap_or_default();
        let place = find_place(&app, &spot);
        *state.home.lock().unwrap() = spot;
        *state.going.lock().unwrap() = place.as_ref().map(|(_, c)| *c);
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
        if let Some((area, c)) = &place {
            b = b.position(
                c.0 / area.scale - WIDTH / 2.0,
                c.1 / area.scale - HEIGHT / 2.0,
            );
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
        "ready" => {
            hits.ready.store(true, Ordering::SeqCst);
            hits.tell.store(true, Ordering::SeqCst);
        }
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

/// The settings have another place for the orb: go there now. The settings
/// come here on every save, so a place it already has changes nothing, and an
/// orb that was dragged stays where it is.
#[tauri::command]
pub async fn companion_place(app: AppHandle, spot: OrbSpot) {
    let state = app.state::<Hits>();
    {
        let mut home = state.home.lock().unwrap();
        if same_spot(&home, &spot) {
            return;
        }
        *home = spot.clone();
    }
    let Some(w) = app.get_webview_window(LABEL) else {
        return;
    };
    if let Some((_, c)) = find_place(&app, &spot) {
        *state.going.lock().unwrap() = Some(c);
        move_to(&w, c);
    }
}

/// Where the orb is now, as a place to start from the next time.
#[tauri::command]
pub async fn companion_keep(app: AppHandle) -> Result<OrbSpot, String> {
    let c = app
        .get_webview_window(LABEL)
        .and_then(|w| centre_now(&w))
        .ok_or("The companion isn't open.")?;
    let all = areas(&app);
    let area = nearest(&all, c).ok_or("No screen was found.")?;
    let spot = area.spot(area.keep_in(c));
    let state = app.state::<Hits>();
    *state.home.lock().unwrap() = spot.clone();
    state.tell.store(true, Ordering::SeqCst);
    Ok(spot)
}

/// Where the orb is in its window, so only it takes clicks.
#[tauri::command]
pub fn companion_hits(rects: Vec<Rect>, hits: tauri::State<'_, Hits>) {
    *hits.rects.lock().unwrap() = rects;
}

/// Let clicks through everywhere but over the orb. Windows has no "click
/// through except here" for a window, so the mouse is checked a few times a
/// second and the whole window is switched. The same look sees where the orb
/// is. Ends when the window closes.
fn watch_cursor(app: AppHandle) {
    std::thread::spawn(move || {
        // The window takes clicks until the page says where the orb is, so a
        // page that never draws can't leave an invisible window on top.
        let mut through = false;
        let mut place = Place::default();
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
            if let Ok(size) = w.inner_size() {
                let c = (
                    at.x as f64 + size.width as f64 / 2.0,
                    at.y as f64 + size.height as f64 / 2.0,
                );
                place.look(&app, &w, c);
            }
        }
    });
}

/// How often the screens are looked at again: one can be unplugged, or the
/// taskbar moved.
const SCREENS: Duration = Duration::from_secs(2);
/// How long the orb rests before it's pulled back onto the screen.
const RESTED: Duration = Duration::from_millis(400);
/// How many times the window is moved to the same place before it's left there.
const TRIES: u8 = 5;

/// What was last seen of the orb's place.
#[derive(Default)]
struct Place {
    areas: Vec<Area>,
    looked: Option<Instant>,
    at: Point,
    since: Option<Instant>,
    tries: u8,
    told: Option<Room>,
}

impl Place {
    /// Finish a move that's under way, keep the orb on a screen, and tell the
    /// page how much room there is around it.
    fn look(&mut self, app: &AppHandle, w: &WebviewWindow, c: Point) {
        let state = app.state::<Hits>();
        if self.looked.is_none_or(|t| t.elapsed() > SCREENS) {
            self.areas = areas(app);
            self.looked = Some(Instant::now());
        }
        let going = *state.going.lock().unwrap();
        if let Some(to) = going {
            if near(c, to, 1.5) || self.tries >= TRIES {
                *state.going.lock().unwrap() = None;
                self.tries = 0;
            } else {
                self.tries += 1;
                move_to(w, to);
            }
        }
        if self.since.is_none() || !near(c, self.at, 0.5) {
            self.at = c;
            self.since = Some(Instant::now());
        }
        let home = state.home.lock().unwrap().clone();
        let Some(area) = nearest(&self.areas, c) else {
            return;
        };
        let inside = area.keep_in(c);
        if going.is_none()
            && !near(c, inside, 1.0)
            && self.since.is_some_and(|t| t.elapsed() > RESTED)
            && !dragging()
        {
            // Dropped partly over an edge, or its screen is gone.
            *state.going.lock().unwrap() = Some(inside);
        }
        let here = area.spot(c);
        // A place with no screen of its own is home on any screen.
        let at_home = near((here.x, here.y), (home.x, home.y), 0.01)
            && (home.screen.is_none() || home.screen == here.screen);
        let room = area.room(c, at_home);
        if state.tell.swap(false, Ordering::SeqCst) || self.told != Some(room) {
            let _ = app.emit_to(LABEL, "companion-room", room);
            self.told = Some(room);
        }
    }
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

    fn area(name: &str, x: f64, y: f64, w: f64, h: f64, scale: f64) -> Area {
        Area {
            screen: Some(name.into()),
            x,
            y,
            w,
            h,
            scale,
        }
    }

    fn spot(x: f64, y: f64, screen: Option<&str>) -> OrbSpot {
        OrbSpot {
            x,
            y,
            screen: screen.map(Into::into),
        }
    }

    #[test]
    fn a_place_is_the_same_on_any_screen_and_scale() {
        // The bottom right corner is where the orb was before it had a place.
        let a = area("one", 0.0, 0.0, 1920.0, 1040.0, 1.0);
        assert_eq!(a.centre(&OrbSpot::default()), (1834.0, 954.0));
        let b = area("two", -2560.0, 200.0, 2560.0, 1528.0, 1.5);
        assert_eq!(b.centre(&spot(0.0, 0.0, None)), (-2431.0, 329.0));
        for a in [a, b] {
            for (x, y) in [(0.0, 0.0), (0.5, 1.0), (1.0, 0.5), (0.31, 0.77)] {
                let back = a.spot(a.centre(&spot(x, y, None)));
                assert!(same_spot(&back, &spot(x, y, a.screen.as_deref())));
            }
        }
    }

    #[test]
    fn the_orb_stays_on_the_screen() {
        let a = area("one", 0.0, 0.0, 1920.0, 1040.0, 1.0);
        assert_eq!(a.keep_in((900.0, 500.0)), (900.0, 500.0));
        assert_eq!(a.keep_in((1915.0, 1200.0)), (1876.0, 996.0));
        // A place kept close to the edge is still there after a restart.
        let edge = a.spot((1876.0, 996.0));
        assert!(edge.x > 1.0 && near(a.centre(&edge), (1876.0, 996.0), 1.0));
        // A place from a file someone edited can't put it out of sight.
        assert_eq!(a.centre(&spot(40.0, -9.0, None)), (1876.0, 44.0));
        // Smaller than the orb: in the middle, and no panic.
        let tiny = area("t", 0.0, 0.0, 60.0, 60.0, 1.0);
        assert_eq!(tiny.centre(&OrbSpot::default()), (30.0, 30.0));
    }

    #[test]
    fn a_kept_screen_wins_while_its_connected() {
        let all = [
            area("one", 0.0, 0.0, 1920.0, 1040.0, 1.0),
            area("two", 1920.0, 0.0, 1920.0, 1040.0, 1.0),
        ];
        let on = |s: Option<&str>, main: Option<&Area>| {
            screen_for(&all, &spot(1.0, 1.0, s), main)
                .unwrap()
                .screen
                .clone()
                .unwrap()
        };
        assert_eq!(on(Some("two"), Some(&all[0])), "two");
        assert_eq!(on(None, Some(&all[1])), "two");
        assert_eq!(on(Some("unplugged"), Some(&all[1])), "two");
        assert_eq!(on(Some("unplugged"), None), "one");
        assert!(screen_for(&[], &OrbSpot::default(), None).is_none());
        assert_eq!(nearest(&all, (1930.0, 500.0)), Some(&all[1]));
        assert_eq!(nearest(&all, (500.0, 5000.0)), Some(&all[0]));
    }

    #[test]
    fn the_room_is_in_the_pages_own_pixels() {
        let a = area("one", 100.0, 0.0, 3000.0, 1500.0, 1.5);
        assert_eq!(
            a.room((400.0, 300.0), true),
            Room {
                left: 200.0,
                top: 200.0,
                right: 1800.0,
                bottom: 800.0,
                home: true,
            }
        );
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

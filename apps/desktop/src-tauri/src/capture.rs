//! Pictures of other apps' windows, and the text in pictures, read on this
//! computer. Windows only: elsewhere the commands say so.
//!
//! A capture is one window, drawn by Windows itself into an off-screen bitmap
//! (`PrintWindow` with full-content rendering, which also gets GPU-drawn
//! windows), cropped to the visible frame. Its text comes from two places:
//! Windows' own OCR on the pixels, and the window's accessibility tree (UI
//! Automation), which is the app's real text where the app provides it. The
//! same tree gives the buttons and fields for numbered marks.
//!
//! Nothing here clicks, types or moves anything; it only looks.

use crate::spot::View;
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub id: i64,
    pub title: String,
    pub app: String,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Mark {
    pub n: u32,
    pub role: String,
    pub name: String,
    pub rect: Rect,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadText {
    pub body: String,
    /// "ocr" or "window".
    pub source: &'static str,
    /// Share of the picture's area under words, 0-1.
    pub coverage: f32,
    pub words: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    pub media_type: String,
    /// PNG, base64.
    pub data: String,
    pub title: String,
    pub app: String,
    pub text: Option<ReadText>,
    pub marks: Vec<Mark>,
}

/// The windows that can be captured: visible, titled, top-level, not ours.
#[tauri::command]
pub async fn list_windows() -> Result<Vec<WindowInfo>, String> {
    tauri::async_runtime::spawn_blocking(imp::list_windows)
        .await
        .map_err(|e| e.to_string())?
}

/// The window list, from any thread (the hands module uses it).
pub(crate) fn list_windows_now() -> Result<Vec<WindowInfo>, String> {
    imp::list_windows()
}

/// Open dialogs that belong to another window (Save As, a confirm box), which
/// the list above leaves out.
pub(crate) fn list_dialogs_now() -> Result<Vec<WindowInfo>, String> {
    imp::list_dialogs()
}

/// Any window's title and app, listed or not. Empty where they can't be read.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn names_of_window(id: i64) -> (String, String) {
    imp::names(id)
}

/// Bring an open window to the front.
pub async fn focus_window(id: i64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || imp::focus(id))
        .await
        .map_err(|e| e.to_string())?
}

/// One window as a picture, with its text and marks if asked for.
#[tauri::command]
pub async fn capture_window(id: i64, read_text: bool, marks: bool) -> Result<Capture, String> {
    tauri::async_runtime::spawn_blocking(move || imp::capture(id, read_text, marks))
        .await
        .map_err(|e| e.to_string())?
}

/// Part of the app's own window as a PNG, in base64: what a page in the
/// Studio looks like now. The page gives its place in CSS pixels.
#[tauri::command]
pub async fn studio_shot(
    window: tauri::WebviewWindow,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    scale: f64,
) -> Result<String, String> {
    let px = |v: f64| (v * scale).round() as i32;
    let area = Rect {
        x: px(x),
        y: px(y),
        w: px(w),
        h: px(h),
    };
    let at = window.inner_position().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    let id = window.hwnd().map_err(|e| e.to_string())?.0 as i64;
    #[cfg(not(windows))]
    let id = 0;
    tauri::async_runtime::spawn_blocking(move || imp::part(id, (at.x, at.y), area))
        .await
        .map_err(|e| e.to_string())?
}

/// The text in a picture, read by Windows' OCR. The body is the picture's
/// RGBA pixels; its size comes in the `x-width` and `x-height` headers.
/// Nothing (not an error) where OCR isn't available.
#[tauri::command]
pub async fn read_image_text(request: Request<'_>) -> Result<Option<ReadText>, String> {
    let InvokeBody::Raw(rgba) = request.body() else {
        return Err("Expected the picture's pixels.".into());
    };
    let dim = |name: &str| -> Result<u32, String> {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .filter(|n| (1..=10_000).contains(n))
            .ok_or_else(|| "The picture's size is missing.".to_string())
    };
    let (w, h) = (dim("x-width")?, dim("x-height")?);
    if rgba.len() != (w as usize) * (h as usize) * 4 {
        return Err("The picture's pixels don't match its size.".into());
    }
    let mut bgra = rgba.to_vec();
    for px in bgra.chunks_exact_mut(4) {
        px.swap(0, 2);
    }
    tauri::async_runtime::spawn_blocking(move || imp::ocr(&bgra, w, h))
        .await
        .map_err(|e| e.to_string())?
}

/// Words and the share of the area they cover, for the "text is enough" rule.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn summarize(lines: &[(String, Vec<Rect>)], area: i64) -> (String, u32, f32) {
    let mut words = 0u32;
    let mut covered = 0i64;
    let mut body = Vec::new();
    for (text, boxes) in lines {
        let t = text.trim();
        if t.is_empty() {
            continue;
        }
        words += t.split_whitespace().count() as u32;
        covered += boxes
            .iter()
            .map(|r| r.w.max(0) as i64 * r.h.max(0) as i64)
            .sum::<i64>();
        body.push(t.to_string());
    }
    let coverage = if area > 0 {
        (covered as f32 / area as f32).min(1.0)
    } else {
        0.0
    };
    (body.join("\n"), words, coverage)
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    const ONLY: &str = "Capturing a window works on Windows only for now.";

    pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
        Err(ONLY.into())
    }
    pub fn list_dialogs() -> Result<Vec<WindowInfo>, String> {
        Err(ONLY.into())
    }
    pub fn names(_: i64) -> (String, String) {
        Default::default()
    }
    pub fn focus(_: i64) -> Result<(), String> {
        Err(ONLY.into())
    }
    pub fn capture(_: i64, _: bool, _: bool) -> Result<Capture, String> {
        Err(ONLY.into())
    }
    pub fn part(_: i64, _: (i32, i32), _: Rect) -> Result<String, String> {
        Err(ONLY.into())
    }
    pub fn ocr(_: &[u8], _: u32, _: u32) -> Result<Option<ReadText>, String> {
        Ok(None)
    }
    pub fn view_png(_: &View) -> Result<String, String> {
        Err(ONLY.into())
    }
}

/// A picture for the hands planner, as base64 PNG.
pub(crate) fn view_png(v: &View) -> Result<String, String> {
    imp::view_png(v)
}

/// The text read around a place: lines, with each word's box in screen
/// pixels. None when Windows has nothing to read it with.
#[cfg(windows)]
pub(crate) type Lines = Option<Vec<crate::spot::Words>>;

/// A window as the hands planner gets it (see `spot`), with `cover` (places
/// in window pixels) blacked out. `read`: read its text at full size too.
#[cfg(windows)]
pub(crate) fn view(id: i64, cover: &[Rect], read: bool) -> Result<(View, Lines), String> {
    imp::view(id, cover, read)
}

#[cfg(windows)]
mod imp {
    use super::*;
    use crate::spot;
    use base64::Engine;
    use std::time::{Duration, Instant};
    use windows::core::BOOL;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
        MonitorFromWindow, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Accessibility::*;
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextLengthW,
        GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
        SetForegroundWindow, ShowWindow, GWL_EXSTYLE, GW_OWNER, SW_RESTORE, WS_EX_TOOLWINDOW,
    };

    /// Bring a window to the front, restoring it if it's minimised.
    pub fn focus(id: i64) -> Result<(), String> {
        let h = HWND(id as isize as *mut _);
        unsafe {
            if !IsWindow(Some(h)).as_bool() {
                return Err("That window has closed.".into());
            }
            if IsIconic(h).as_bool() {
                let _ = ShowWindow(h, SW_RESTORE);
            }
            if SetForegroundWindow(h).as_bool() {
                Ok(())
            } else {
                Err(concat!("Windows didn't let ", env!("APP_NAME"), " bring that window to the front.").into())
            }
        }
    }

    /// PW_RENDERFULLCONTENT: draw GPU and DirectComposition content too.
    const FULL_CONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);
    const MAX_MARKS: u32 = 60;
    const TREE_BUDGET: Duration = Duration::from_millis(1500);
    const MAX_ELEMENTS: usize = 800;

    fn hwnd(id: i64) -> HWND {
        HWND(id as isize as *mut core::ffi::c_void)
    }

    fn title_of(h: HWND) -> String {
        unsafe {
            let n = GetWindowTextLengthW(h);
            if n <= 0 {
                return String::new();
            }
            let mut buf = vec![0u16; n as usize + 1];
            let got = GetWindowTextW(h, &mut buf);
            String::from_utf16_lossy(&buf[..got.max(0) as usize])
        }
    }

    fn pid_of(h: HWND) -> u32 {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
        pid
    }

    fn app_of(pid: u32) -> String {
        unsafe {
            let Ok(p) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return String::new();
            };
            let mut buf = vec![0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                p,
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(p);
            if !ok {
                return String::new();
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            std::path::Path::new(&path)
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default()
        }
    }

    pub fn names(id: i64) -> (String, String) {
        let h = HWND(id as isize as *mut _);
        (title_of(h), app_of(pid_of(h)))
    }

    fn cloaked(h: HWND) -> bool {
        let mut v = 0u32;
        unsafe {
            DwmGetWindowAttribute(
                h,
                DWMWA_CLOAKED,
                &mut v as *mut u32 as *mut _,
                std::mem::size_of::<u32>() as u32,
            )
            .is_ok()
                && v != 0
        }
    }

    /// A window that belongs in the list; `owned`: in the list of dialogs.
    fn listable(h: HWND, own: u32, owned: bool) -> bool {
        unsafe {
            IsWindowVisible(h).as_bool()
                && GetWindowTextLengthW(h) > 0
                && GetWindow(h, GW_OWNER).is_ok_and(|o| !o.0.is_null()) == owned
                && (GetWindowLongW(h, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0) == 0
                && !cloaked(h)
                && pid_of(h) != own
        }
    }

    pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
        list(false)
    }

    pub fn list_dialogs() -> Result<Vec<WindowInfo>, String> {
        list(true)
    }

    fn list(owned: bool) -> Result<Vec<WindowInfo>, String> {
        unsafe extern "system" fn each(h: HWND, out: LPARAM) -> BOOL {
            let list = unsafe { &mut *(out.0 as *mut Vec<HWND>) };
            list.push(h);
            BOOL(1)
        }
        let mut all: Vec<HWND> = Vec::new();
        unsafe {
            EnumWindows(Some(each), LPARAM(&mut all as *mut Vec<HWND> as isize))
                .map_err(|e| e.to_string())?;
        }
        let own = unsafe { GetCurrentProcessId() };
        Ok(all
            .into_iter()
            .filter(|h| listable(*h, own, owned))
            .map(|h| WindowInfo {
                id: h.0 as isize as i64,
                title: title_of(h),
                app: app_of(pid_of(h)),
            })
            .collect())
    }

    /// The window's pixels as top-down BGRA, and its rectangle on screen.
    fn grab(h: HWND) -> Result<(Vec<u8>, RECT), String> {
        let mut r = RECT::default();
        unsafe { GetWindowRect(h, &mut r) }.map_err(|e| e.to_string())?;
        let (w, ht) = (r.right - r.left, r.bottom - r.top);
        if w <= 0 || ht <= 0 || w > 16_384 || ht > 16_384 {
            return Err("That window has no size to capture.".into());
        }
        unsafe {
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            let bmp = CreateCompatibleBitmap(screen, w, ht);
            let old = SelectObject(dc, bmp.into());
            let drawn = PrintWindow(h, dc, FULL_CONTENT).as_bool();
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    // Negative: rows top to bottom.
                    biHeight: -ht,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut px = vec![0u8; (w * ht * 4) as usize];
            let rows = GetDIBits(
                dc,
                bmp,
                0,
                ht as u32,
                Some(px.as_mut_ptr() as *mut _),
                &mut info,
                DIB_RGB_COLORS,
            );
            SelectObject(dc, old);
            let _ = DeleteObject(bmp.into());
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
            if !drawn || rows == 0 {
                return Err("Windows couldn't draw that window.".into());
            }
            Ok((px, r))
        }
    }

    /// The visible frame, without the invisible resize border, in window pixels.
    fn frame_in(h: HWND, win: &RECT) -> Rect {
        let mut f = RECT::default();
        let ok = unsafe {
            DwmGetWindowAttribute(
                h,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                &mut f as *mut RECT as *mut _,
                std::mem::size_of::<RECT>() as u32,
            )
        }
        .is_ok();
        let full = Rect {
            x: 0,
            y: 0,
            w: win.right - win.left,
            h: win.bottom - win.top,
        };
        if !ok {
            return full;
        }
        let x = (f.left - win.left).clamp(0, full.w);
        let y = (f.top - win.top).clamp(0, full.h);
        let r = Rect {
            x,
            y,
            w: (f.right - win.left).clamp(x, full.w) - x,
            h: (f.bottom - win.top).clamp(y, full.h) - y,
        };
        if r.w < 8 || r.h < 8 {
            full
        } else {
            r
        }
    }

    fn crop(px: &[u8], width: i32, area: Rect) -> Vec<u8> {
        let mut out = Vec::with_capacity((area.w * area.h * 4) as usize);
        for y in area.y..area.y + area.h {
            let start = ((y * width + area.x) * 4) as usize;
            out.extend_from_slice(&px[start..start + (area.w * 4) as usize]);
        }
        out
    }

    fn png(bgra: &[u8], w: u32, h: u32) -> Result<Vec<u8>, String> {
        let mut rgba = bgra.to_vec();
        for p in rgba.chunks_exact_mut(4) {
            p.swap(0, 2);
            // GDI leaves alpha at 0 for most windows; the picture is opaque.
            p[3] = 255;
        }
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, w, h);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            enc.set_compression(png::Compression::Fast);
            let mut wr = enc.write_header().map_err(|e| e.to_string())?;
            wr.write_image_data(&rgba).map_err(|e| e.to_string())?;
        }
        Ok(out)
    }

    /// `area` of the app's own window, counted from its inside corner `at`.
    pub fn part(id: i64, at: (i32, i32), area: Rect) -> Result<String, String> {
        let (px, win) = grab(hwnd(id))?;
        let (full_w, full_h) = (win.right - win.left, win.bottom - win.top);
        let x = (at.0 - win.left + area.x).clamp(0, full_w);
        let y = (at.1 - win.top + area.y).clamp(0, full_h);
        let area = Rect {
            x,
            y,
            w: area.w.clamp(0, full_w - x),
            h: area.h.clamp(0, full_h - y),
        };
        if area.w < 2 || area.h < 2 {
            return Err("There's nothing in view to picture.".into());
        }
        let px = crop(&px, full_w, area);
        Ok(base64::engine::general_purpose::STANDARD.encode(png(
            &px,
            area.w as u32,
            area.h as u32,
        )?))
    }

    pub fn capture(id: i64, read_text: bool, want_marks: bool) -> Result<Capture, String> {
        let h = hwnd(id);
        unsafe {
            if !IsWindow(Some(h)).as_bool() {
                return Err("That window has closed.".into());
            }
            if IsIconic(h).as_bool() {
                return Err(
                    "That window is minimised. Bring it back on screen, then capture it again."
                        .into(),
                );
            }
        }
        let (px, win) = grab(h)?;
        let full_w = win.right - win.left;
        let area = frame_in(h, &win);
        let px = crop(&px, full_w, area);
        if px
            .chunks_exact(4)
            .all(|p| p[0] == 0 && p[1] == 0 && p[2] == 0)
        {
            return Err(
                "That window came out black. Some apps block being captured; a screenshot (Win+Shift+S) pasted here works instead."
                    .into(),
            );
        }
        let (w, hgt) = (area.w as u32, area.h as u32);
        let title = title_of(h);
        let app = app_of(pid_of(h));
        // The window's top-left on screen, for turning screen rectangles into picture ones.
        let origin = (win.left + area.x, win.top + area.y);

        let mut tree = None;
        if read_text || want_marks {
            tree = walk(h, origin, area).ok();
        }
        let text = if read_text {
            let window_text = tree.as_ref().map(|t| {
                let (body, words, coverage) = summarize(&t.text, area.w as i64 * area.h as i64);
                ReadText {
                    body,
                    source: "window",
                    coverage,
                    words,
                }
            });
            let ocr_text = ocr(&px, w, hgt).ok().flatten();
            // The app's own text is cleaner; OCR wins when the app gives little of it.
            match (window_text, ocr_text) {
                (Some(wt), Some(ot)) if wt.words as f32 >= ot.words as f32 * 0.6 => Some(wt),
                (_, Some(ot)) => Some(ot),
                (Some(wt), None) if wt.words > 0 => Some(wt),
                _ => None,
            }
        } else {
            None
        };
        let marks = if want_marks {
            tree.map(|t| t.marks).unwrap_or_default()
        } else {
            Vec::new()
        };
        let data = base64::engine::general_purpose::STANDARD.encode(png(&px, w, hgt)?);
        Ok(Capture {
            media_type: "image/png".into(),
            data,
            title,
            app,
            text,
            marks,
        })
    }

    struct Tree {
        text: Vec<(String, Vec<Rect>)>,
        marks: Vec<Mark>,
    }

    #[allow(non_upper_case_globals)]
    fn role(t: UIA_CONTROLTYPE_ID) -> Option<&'static str> {
        Some(match t {
            UIA_ButtonControlTypeId => "button",
            UIA_EditControlTypeId => "text field",
            UIA_CheckBoxControlTypeId => "checkbox",
            UIA_RadioButtonControlTypeId => "radio button",
            UIA_ComboBoxControlTypeId => "dropdown",
            UIA_HyperlinkControlTypeId => "link",
            UIA_MenuItemControlTypeId => "menu item",
            UIA_TabItemControlTypeId => "tab",
            UIA_SliderControlTypeId => "slider",
            UIA_SplitButtonControlTypeId => "button",
            _ => return None,
        })
    }

    #[allow(non_upper_case_globals)]
    fn holds_text(t: UIA_CONTROLTYPE_ID) -> bool {
        matches!(
            t,
            UIA_TextControlTypeId
                | UIA_EditControlTypeId
                | UIA_DocumentControlTypeId
                | UIA_ListItemControlTypeId
                | UIA_DataItemControlTypeId
                | UIA_TreeItemControlTypeId
                | UIA_HeaderItemControlTypeId
                | UIA_TitleBarControlTypeId
        )
    }

    /// Walk the window's accessibility tree for its text and its controls.
    fn walk(h: HWND, origin: (i32, i32), area: Rect) -> Result<Tree, String> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let ua: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| e.to_string())?;
            let root = ua.ElementFromHandle(h).map_err(|e| e.to_string())?;
            let walker = ua.ControlViewWalker().map_err(|e| e.to_string())?;
            let started = Instant::now();
            let mut tree = Tree {
                text: Vec::new(),
                marks: Vec::new(),
            };
            let mut seen = 0usize;
            let mut stack: Vec<(IUIAutomationElement, u32)> = Vec::new();
            if let Ok(c) = walker.GetFirstChildElement(&root) {
                stack.push((c, 1));
            }
            while let Some((el, depth)) = stack.pop() {
                seen += 1;
                if seen > MAX_ELEMENTS || started.elapsed() > TREE_BUDGET {
                    break;
                }
                if let Ok(next) = walker.GetNextSiblingElement(&el) {
                    stack.push((next, depth));
                }
                if el
                    .CurrentIsOffscreen()
                    .map(|b| b.as_bool())
                    .unwrap_or(false)
                {
                    continue;
                }
                let kind = el.CurrentControlType().unwrap_or_default();
                let name = el.CurrentName().map(|b| b.to_string()).unwrap_or_default();
                let r = el.CurrentBoundingRectangle().unwrap_or_default();
                let rect = Rect {
                    x: r.left - origin.0,
                    y: r.top - origin.1,
                    w: r.right - r.left,
                    h: r.bottom - r.top,
                };
                let inside = rect.w > 0
                    && rect.h > 0
                    && rect.x + rect.w > 0
                    && rect.y + rect.h > 0
                    && rect.x < area.w
                    && rect.y < area.h;
                if inside && holds_text(kind) {
                    let mut t = name.clone();
                    // A password field's value is never read.
                    let password = el.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(true);
                    if (kind == UIA_EditControlTypeId || kind == UIA_DocumentControlTypeId)
                        && !password
                    {
                        if let Ok(v) =
                            el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                        {
                            if let Ok(val) = v.CurrentValue() {
                                let val = val.to_string();
                                if !val.trim().is_empty() && val != name {
                                    t = if name.is_empty() {
                                        val
                                    } else {
                                        format!("{name}: {val}")
                                    };
                                }
                            }
                        }
                    }
                    if !t.trim().is_empty()
                        && tree.text.last().map(|(l, _)| l != &t).unwrap_or(true)
                    {
                        tree.text.push((t, vec![rect]));
                    }
                }
                if inside
                    && tree.marks.len() < MAX_MARKS as usize
                    && rect.w >= 6
                    && rect.h >= 6
                    && el.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(false)
                {
                    if let Some(role) = role(kind) {
                        tree.marks.push(Mark {
                            n: tree.marks.len() as u32 + 1,
                            role: role.into(),
                            name: name.chars().take(80).collect(),
                            rect,
                        });
                    }
                }
                if depth < 30 {
                    if let Ok(c) = walker.GetFirstChildElement(&el) {
                        stack.push((c, depth + 1));
                    }
                }
            }
            Ok(tree)
        }
    }

    /// A window's visible part for the hands planner: small enough that
    /// Claude doesn't resize it, at the place it has on the screen.
    pub fn view(id: i64, cover: &[Rect], read: bool) -> Result<(View, Lines), String> {
        let h = hwnd(id);
        unsafe {
            if !IsWindow(Some(h)).as_bool() {
                return Err("That window has closed.".into());
            }
            if IsIconic(h).as_bool() {
                return Err("That window is minimised.".into());
            }
        }
        let (px, win) = grab(h)?;
        let (full_w, full_h) = (win.right - win.left, win.bottom - win.top);
        let area = frame_in(h, &win);
        let own = unsafe { GetDpiForWindow(h) };
        let mut screen = (0u32, 0u32);
        let _ = unsafe {
            let on = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
            GetDpiForMonitor(on, MDT_EFFECTIVE_DPI, &mut screen.0, &mut screen.1)
        };
        // A window Windows scales up may be drawn at its own, smaller size.
        let (dw, dh) = spot::drawn(&px, full_w as u32, full_h as u32, own, screen.0);
        let (x, y) = (
            |v: i32| (v as i64 * dw as i64 / full_w as i64) as i32,
            |v: i32| (v as i64 * dh as i64 / full_h as i64) as i32,
        );
        let inner = Rect {
            x: x(area.x),
            y: y(area.y),
            w: (x(area.x + area.w) - x(area.x)).max(1),
            h: (y(area.y + area.h) - y(area.y)).max(1),
        };
        let px = crop(&px, full_w, inner);
        if px.chunks_exact(4).all(|p| p[..3] == [0, 0, 0]) {
            return Err("It came out black: some apps don't let their window be captured.".into());
        }
        let (iw, ih) = (inner.w as u32, inner.h as u32);
        let on_screen = Rect {
            x: win.left + area.x,
            y: win.top + area.y,
            ..area
        };
        let lines = if read {
            lines(&px, iw, ih)?.map(|all| {
                let sx = |v: i32| (v as i64 * area.w as i64 / iw as i64) as i32;
                let sy = |v: i32| (v as i64 * area.h as i64 / ih as i64) as i32;
                let place = |r: Rect| Rect {
                    x: on_screen.x + sx(r.x),
                    y: on_screen.y + sy(r.y),
                    w: sx(r.w),
                    h: sy(r.h),
                };
                all.into_iter()
                    .map(|(t, words)| (t, words.into_iter().map(place).collect()))
                    .collect()
            })
        } else {
            None
        };
        let (w, hgt) = spot::fit(iw, ih);
        let mut view = View {
            window: id,
            area: on_screen,
            w,
            h: hgt,
            px: spot::shrink(&px, iw, ih, w, hgt),
        };
        view.cover(cover, (area.x, area.y));
        Ok((view, lines))
    }

    /// Without the unused fourth byte, and packed well: Claude Code makes a
    /// big file smaller itself, which would move every place in it.
    pub fn view_png(v: &View) -> Result<String, String> {
        let rgb: Vec<u8> = v
            .px
            .chunks_exact(4)
            .flat_map(|p| [p[2], p[1], p[0]])
            .collect();
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, v.w, v.h);
            enc.set_color(png::ColorType::Rgb);
            enc.set_depth(png::BitDepth::Eight);
            enc.set_compression(png::Compression::Balanced);
            let mut wr = enc.write_header().map_err(|e| e.to_string())?;
            wr.write_image_data(&rgb).map_err(|e| e.to_string())?;
        }
        Ok(base64::engine::general_purpose::STANDARD.encode(out))
    }

    /// The text in a picture, summed up.
    pub fn ocr(bgra: &[u8], w: u32, h: u32) -> Result<Option<ReadText>, String> {
        Ok(lines(bgra, w, h)?.and_then(|lines| {
            let (body, words, coverage) = summarize(&lines, w as i64 * h as i64);
            (words > 0).then_some(ReadText {
                body,
                source: "ocr",
                coverage,
                words,
            })
        }))
    }

    /// Windows' OCR on top-down BGRA pixels, in the user's languages: each
    /// line with its words' boxes.
    fn lines(bgra: &[u8], w: u32, h: u32) -> Result<Lines, String> {
        let run = || -> windows::core::Result<Lines> {
            let engine = match OcrEngine::TryCreateFromUserProfileLanguages() {
                Ok(e) => e,
                // No OCR language installed: nothing to read with.
                Err(_) => return Ok(None),
            };
            let max = OcrEngine::MaxImageDimension()?;
            if w > max || h > max {
                return Ok(None);
            }
            let writer = DataWriter::new()?;
            writer.WriteBytes(bgra)?;
            let buffer = writer.DetachBuffer()?;
            let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
                &buffer,
                BitmapPixelFormat::Bgra8,
                w as i32,
                h as i32,
            )?;
            let result = engine.RecognizeAsync(&bitmap)?.join()?;
            let mut lines = Vec::new();
            for line in result.Lines()? {
                let text = line.Text()?.to_string();
                let mut boxes = Vec::new();
                for word in line.Words()? {
                    let b = word.BoundingRect()?;
                    boxes.push(Rect {
                        x: b.X as i32,
                        y: b.Y as i32,
                        w: b.Width as i32,
                        h: b.Height as i32,
                    });
                }
                lines.push((text, boxes));
            }
            Ok(Some(lines))
        };
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        run().map_err(|e| format!("Windows couldn't read the text: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_counts_words_and_area() {
        let r = |w, h| Rect { x: 0, y: 0, w, h };
        let lines = vec![
            ("Hello there world".to_string(), vec![r(10, 10), r(10, 10)]),
            ("   ".to_string(), vec![r(50, 50)]),
            ("again".to_string(), vec![r(20, 10)]),
        ];
        let (body, words, cov) = summarize(&lines, 1000);
        assert_eq!(body, "Hello there world\nagain");
        assert_eq!(words, 4);
        assert!((cov - 0.4).abs() < 1e-6);
    }
}

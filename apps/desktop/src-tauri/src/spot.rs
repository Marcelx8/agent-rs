//! Phase 5 of the clicks step: clicking a place in a picture.
//!
//! Some windows give Windows no names for what's in them (games, drawing
//! surfaces, a few old apps). Only then does the hands planner get a picture
//! of the window and answer with a place in it. This file holds the parts
//! that need no Windows: when a picture is called for, how big it may be,
//! what it costs, where a place in it is on the screen, whether the screen
//! has changed since, and whether a click there has to ask first.
//!
//! The picture is made small enough that Claude never resizes it, so the
//! numbers it answers with are this picture's own pixels.

#![cfg_attr(not(windows), allow(dead_code))]

use crate::capture::Rect;
use crate::hands::{careful, clean, risky, Control};
use std::sync::Arc;

/// Claude counts a picture in squares of this many pixels, a token each.
const PATCH: u32 = 28;
/// The longest side every current model takes without resizing.
const MAX_EDGE: u32 = 1568;
/// The most one picture may cost. The models allow 1,568 or more; less
/// leaves room for several pictures in a part's 20,000 tokens.
const MAX_TOKENS: u32 = 1200;
/// Below this share of changed pixels a picture is the same one.
pub const SAME: f32 = 0.01;
/// Past this share, places chosen before a click aren't trusted after it.
const OTHER: f32 = 0.25;
/// The most pieces of a changed window sent on their own.
const MAX_PIECES: usize = 3;
/// The smallest side of a piece: Claude reads less from tiny pictures.
const MIN_PIECE: u32 = 196;
/// How often a window that only flickers is looked at before a picture of
/// it is good enough, and how often one that's being moved.
const STILL_TRIES: u32 = 3;
const MOVING_TRIES: u32 = 14;
/// What's said when it never stands still.
pub const MOVING: &str = "The window keeps moving.";

/// What a picture of this size costs, in tokens.
pub fn cost(w: u32, h: u32) -> u32 {
    w.div_ceil(PATCH) * h.div_ceil(PATCH)
}

/// The size to send a picture at: as large as the limits allow, in the same
/// shape, never larger than it is.
pub fn fit(w: u32, h: u32) -> (u32, u32) {
    let (w, h) = (w.max(1), h.max(1));
    let long = w.max(h);
    let at = |l: u32| {
        let s = |v: u32| ((v as u64 * l as u64 + long as u64 / 2) / long as u64).max(1) as u32;
        (s(w), s(h))
    };
    let fits = |(w, h): (u32, u32)| w.max(h) <= MAX_EDGE && cost(w, h) <= MAX_TOKENS;
    let (mut lo, mut hi) = (1, long);
    while lo < hi {
        let mid = (lo + hi).div_ceil(2);
        if fits(at(mid)) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    at(lo)
}

/// Make a picture smaller (four bytes a pixel), each new pixel the average
/// of the ones it stands for.
pub fn shrink(px: &[u8], w: u32, h: u32, nw: u32, nh: u32) -> Vec<u8> {
    if (w, h) == (nw, nh) {
        return px.to_vec();
    }
    let span = |i: u32, new: u32, old: u32| {
        let a = (i as u64 * old as u64 / new as u64) as usize;
        let b = ((i as u64 + 1) * old as u64 / new as u64) as usize;
        (a, b.max(a + 1))
    };
    let cols: Vec<_> = (0..nw).map(|x| span(x, nw, w)).collect();
    let mut out = Vec::with_capacity((nw * nh * 4) as usize);
    for y in 0..nh {
        let (y0, y1) = span(y, nh, h);
        for &(x0, x1) in &cols {
            let mut sum = [0u32; 4];
            for row in y0..y1 {
                let at = row * w as usize * 4;
                for p in px[at + x0 * 4..at + x1 * 4].chunks_exact(4) {
                    for (s, v) in sum.iter_mut().zip(p) {
                        *s += *v as u32;
                    }
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            out.extend(sum.map(|s| (s / n) as u8));
        }
    }
    out
}

/// How much of a window's bitmap was drawn on. Windows scales up a window
/// that knows nothing of display scaling, but may draw it here at its own
/// size, in the top left corner with black around it. `own` and `screen` are
/// the window's and its screen's dots per inch.
pub fn drawn(px: &[u8], w: u32, h: u32, own: u32, screen: u32) -> (u32, u32) {
    if own == 0 || own >= screen {
        return (w, h);
    }
    let s = |v: u32| (v as u64 * own as u64).div_ceil(screen as u64) as u32;
    let (dw, dh) = (s(w), s(h));
    let black = px.chunks_exact(4).enumerate().all(|(i, p)| {
        let (x, y) = (i as u32 % w, i as u32 / w);
        (x < dw + 2 && y < dh + 2) || p[..3].iter().all(|v| *v < 8)
    });
    if black {
        (dw, dh)
    } else {
        (w, h)
    }
}

/// A picture of a window as Claude gets it, and where it is on the screen.
#[derive(Clone)]
pub struct View {
    pub window: i64,
    /// What it shows, in screen pixels.
    pub area: Rect,
    pub w: u32,
    pub h: u32,
    /// Blue, green, red and an unused byte for each pixel.
    pub px: Vec<u8>,
}

impl View {
    /// Black out places given in the window's own pixels (`at`: where the
    /// picture starts in it): what's in a password field is never sent.
    pub fn cover(&mut self, places: &[Rect], at: (i32, i32)) {
        for r in places {
            let x = |v: i32| part(v - at.0, self.w, self.area.w);
            let y = |v: i32| part(v - at.1, self.h, self.area.h);
            for row in y(r.y)..y(r.y + r.h + 1) {
                let at = (row * self.w) as usize * 4;
                let (from, to) = (x(r.x) as usize * 4, x(r.x + r.w + 1) as usize * 4);
                self.px[at + from..at + to].fill(0);
            }
        }
    }

    /// The middle of a picture's pixel, on the screen. None outside it.
    pub fn on_screen(&self, x: u32, y: u32) -> Option<(i32, i32)> {
        let to = |v: u32, n: u32, len: i32| {
            (v < n).then(|| ((2 * v as i64 + 1) * len as i64 / (2 * n as i64)) as i32)
        };
        Some((
            self.area.x + to(x, self.w, self.area.w)?,
            self.area.y + to(y, self.h, self.area.h)?,
        ))
    }

    /// The piece around a place, with a ring on it, for the user to check.
    pub fn around(&self, x: u32, y: u32) -> Option<View> {
        const HALF: (u32, u32) = (150, 80);
        if x >= self.w || y >= self.h {
            return None;
        }
        let (x0, y0) = (x.saturating_sub(HALF.0), y.saturating_sub(HALF.1));
        let (x1, y1) = ((x + HALF.0).min(self.w), (y + HALF.1).min(self.h));
        let (w, h) = (x1 - x0, y1 - y0);
        let mut px = Vec::with_capacity((w * h * 4) as usize);
        for row in y0..y1 {
            for col in x0..x1 {
                let d = (((col.abs_diff(x)).pow(2) + (row.abs_diff(y)).pow(2)) as f32).sqrt();
                let at = ((row * self.w + col) * 4) as usize;
                match d {
                    // Red with a white edge, so it shows on any colour.
                    d if (16.0..19.0).contains(&d) => px.extend([40, 40, 230, 255]),
                    d if (14.5..20.5).contains(&d) => px.extend([255; 4]),
                    _ => px.extend(&self.px[at..at + 4]),
                }
            }
        }
        Some(View {
            window: self.window,
            area: self.area,
            w,
            h,
            px,
        })
    }

    /// The share of pixels that look different in `other`; all of them when
    /// the window has another size. Where it is on the screen doesn't count.
    pub fn changed(&self, other: &View) -> f32 {
        self.changed_in(other, (0, 0), (self.w, self.h))
    }

    /// Whether what's around a place still looks as it did. A game moves all
    /// the time, so only a clear change counts.
    pub fn still_there(&self, now: &View, x: u32, y: u32) -> bool {
        const AROUND: u32 = 24;
        let from = (x.saturating_sub(AROUND), y.saturating_sub(AROUND));
        let to = ((x + AROUND).min(self.w), (y + AROUND).min(self.h));
        self.changed_in(now, from, to) < 0.35
    }

    fn changed_in(&self, o: &View, from: (u32, u32), to: (u32, u32)) -> f32 {
        if !self.fits(o) || to.0 <= from.0 || to.1 <= from.1 {
            return 1.0;
        }
        let mut n = 0u32;
        for y in from.1..to.1 {
            let a = ((y * self.w + from.0) * 4) as usize;
            let b = ((y * self.w + to.0) * 4) as usize;
            n += self.px[a..b]
                .chunks_exact(4)
                .zip(o.px[a..b].chunks_exact(4))
                .filter(|(p, q)| (0..3).any(|i| p[i].abs_diff(q[i]) > 32))
                .count() as u32;
        }
        n as f32 / ((to.0 - from.0) * (to.1 - from.1)) as f32
    }

    /// The same window at the same size: a place in one is that place in the
    /// other, also when the window was moved.
    fn fits(&self, o: &View) -> bool {
        let size = |v: &View| (v.window, v.area.w, v.area.h, v.w, v.h);
        size(self) == size(o)
    }

    /// The parts of the window that look different now, a few at most. None
    /// when so much changed that a whole picture tells more for its tokens.
    pub fn pieces(&self, now: &View) -> Option<Vec<Piece>> {
        if !self.fits(now) {
            return None;
        }
        // Squares of the grid with more than a blinking cursor in them.
        let (cols, rows) = (self.w.div_ceil(PATCH), self.h.div_ceil(PATCH));
        let mut left: Vec<(u32, u32)> = (0..rows)
            .flat_map(|r| (0..cols).map(move |c| (c, r)))
            .filter(|(c, r)| {
                let from = (c * PATCH, r * PATCH);
                let to = ((from.0 + PATCH).min(self.w), (from.1 + PATCH).min(self.h));
                self.changed_in(now, from, to) > 0.03
            })
            .collect();
        let mut out: Vec<Piece> = Vec::new();
        while let Some(first) = left.pop() {
            // Everything close to it goes in the same piece.
            let (mut group, mut i) = (vec![first], 0);
            while i < group.len() {
                let (c, r) = group[i];
                left.retain(|t| {
                    let near = t.0.abs_diff(c) <= 2 && t.1.abs_diff(r) <= 2;
                    if near {
                        group.push(*t);
                    }
                    !near
                });
                i += 1;
            }
            out.push(Piece::over(&group, self.w, self.h));
        }
        // Two that overlap would pay twice for the same place.
        while let Some((a, b)) = (0..out.len())
            .flat_map(|a| (a + 1..out.len()).map(move |b| (a, b)))
            .find(|(a, b)| out.len() > MAX_PIECES || out[*a].meets(&out[*b]))
        {
            let b = out.swap_remove(b);
            out[a] = out[a].with(&b);
        }
        out.sort_by_key(|p| (p.y, p.x));
        let price: u32 = out.iter().map(|p| cost(p.w, p.h)).sum();
        (price * 2 <= cost(self.w, self.h).max(2)).then_some(out)
    }

    /// One piece of it as a picture of its own.
    pub fn piece(&self, p: &Piece) -> View {
        let px = (p.y..p.y + p.h)
            .flat_map(|row| {
                let at = ((row * self.w + p.x) * 4) as usize;
                &self.px[at..at + (p.w * 4) as usize]
            })
            .copied()
            .collect();
        View {
            window: self.window,
            area: self.area,
            w: p.w,
            h: p.h,
            px,
        }
    }
}

/// A part of a picture, in its pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Piece {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

impl Piece {
    /// Around some squares of the grid, with a little of what's beside them.
    fn over(squares: &[(u32, u32)], w: u32, h: u32) -> Piece {
        let span = |vals: Vec<u32>, len: u32| {
            let from = (vals.iter().min().unwrap_or(&0) * PATCH).saturating_sub(PATCH);
            let to = ((vals.iter().max().unwrap_or(&0) + 2) * PATCH).min(len);
            let size = (to - from).max(MIN_PIECE.min(len));
            let from = (from + (to - from) / 2)
                .saturating_sub(size / 2)
                .min(len - size);
            (from, size)
        };
        let (x, w) = span(squares.iter().map(|s| s.0).collect(), w);
        let (y, h) = span(squares.iter().map(|s| s.1).collect(), h);
        Piece { x, y, w, h }
    }

    fn meets(&self, o: &Piece) -> bool {
        self.x < o.x + o.w && o.x < self.x + self.w && self.y < o.y + o.h && o.y < self.y + self.h
    }

    fn with(&self, o: &Piece) -> Piece {
        let (x, y) = (self.x.min(o.x), self.y.min(o.y));
        Piece {
            x,
            y,
            w: (self.x + self.w).max(o.x + o.w) - x,
            h: (self.y + self.h).max(o.y + o.h) - y,
        }
    }

    pub fn holds(&self, x: u32, y: u32) -> bool {
        (self.x..self.x + self.w).contains(&x) && (self.y..self.y + self.h).contains(&y)
    }
}

/// A place Claude noted in a picture, to click later without another one.
#[derive(Debug, Clone, PartialEq)]
pub struct Mark {
    pub name: String,
    pub x: u32,
    pub y: u32,
}

/// What Claude gets to see of the window before its next lines.
#[derive(Debug, PartialEq)]
pub enum Show {
    /// Nothing: it's as the session last saw it.
    Same,
    /// Only the places noted earlier: the window still looks like that.
    Marks,
    /// Those, and the parts that changed.
    Pieces(Vec<Piece>),
    Whole,
}

/// Choose the least that will do. `old`: the last picture of this window;
/// `told`: the session knows how that one looked, and `whole`: it holds all
/// of it. `marks`: places were noted in it. `asked`: Claude asked to see it.
pub fn show(old: Option<&View>, now: &View, told: bool, whole: bool, marks: bool, asked: bool) -> Show {
    let Some(old) = old else {
        return Show::Whole;
    };
    match old.pieces(now) {
        Some(p) if p.is_empty() && told && (whole || marks && !asked) => Show::Same,
        _ if asked || !marks => Show::Whole,
        None => Show::Whole,
        Some(p) if p.is_empty() => Show::Marks,
        Some(p) => Show::Pieces(p),
    }
}

/// A picture of the window once it stands still. One that only flickers or
/// plays is taken as it is after a few tries; one that's being moved or
/// resized isn't taken at all. `take` waits a moment before each picture.
pub fn steady(
    mut take: impl FnMut() -> Result<View, String>,
    stop: impl Fn() -> bool,
) -> Result<View, String> {
    let mut view = take()?;
    let (mut flickers, mut moves) = (0, 0);
    loop {
        let now = take()?;
        let moved = view.area != now.area;
        let still = !moved && view.changed(&now) < SAME;
        view = now;
        if still || stop() {
            return Ok(view);
        }
        if moved {
            (flickers, moves) = (0, moves + 1);
        } else {
            flickers += 1;
        }
        if flickers >= STILL_TRIES {
            return Ok(view);
        }
        if moves >= MOVING_TRIES {
            return Err(MOVING.into());
        }
    }
}

/// `v` out of `len`, as a place in `n`.
fn part(v: i32, n: u32, len: i32) -> u32 {
    (v.clamp(0, len) as i64 * n as i64 / len.max(1) as i64) as u32
}

// ---------------------------------------------------------------------------
// When

/// Buttons every window has: on their own they're nothing to work with.
const FRAME: &[&str] = &[
    "minimise",
    "minimize",
    "maximise",
    "maximize",
    "restore",
    "restore down",
    "close",
    "system",
];

/// Whether a window names nothing that can be pressed: no control with a
/// name but the frame's own buttons, or a web page with nothing in it but a
/// drawing (`empty_page`).
pub fn bare(controls: &[Control], empty_page: bool) -> bool {
    empty_page
        || !controls.iter().any(|c| {
            !c.name.trim().is_empty()
                && !matches!(
                    c.role.as_str(),
                    "document" | "list" | "grid" | "tree" | "table"
                )
                && !FRAME.contains(&c.name.trim().to_lowercase().as_str())
        })
}

fn holds(r: &Rect, x: i32, y: i32) -> bool {
    x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h
}

// ---------------------------------------------------------------------------
// Whether to ask

/// Words that settle or spend something in windows like these, on top of the
/// ones every click is checked for.
const SPENDS: &[&str] = &[
    "accept",
    "agree",
    "allow",
    "authorise",
    "authorize",
    "ban",
    "bid",
    "bin",
    "confirm",
    "donate",
    "draw",
    "exchange",
    "gift",
    "grant",
    "pull",
    "recharge",
    "redeem",
    "sell",
    "spend",
    "subscribe",
    "summon",
    "top up",
    "trade",
    "trash",
    "unlock",
    "upgrade",
];

/// A line of text read from the picture, and where its words are.
pub type Words = (String, Vec<Rect>);

/// What the app read for itself where a click would land.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Read {
    /// Text could be read at all.
    pub works: bool,
    /// The words at the place itself.
    pub at: String,
    /// Those and the ones close by, such as a caption under an icon.
    pub near: String,
    /// Everything in the picture.
    pub all: String,
}

impl Read {
    /// A name Windows gives what's at the place, on top of the text read.
    pub fn also(&mut self, name: &str) {
        for part in [&mut self.at, &mut self.near, &mut self.all] {
            part.push(' ');
            part.push_str(name);
        }
    }
}

/// A place in a picture that the planner wants clicked.
#[derive(Clone)]
pub struct Spot {
    /// The picture it chose the place in.
    pub view: Arc<View>,
    /// The look that picture went with.
    pub state: String,
    pub x: u32,
    pub y: u32,
    /// What it says is there.
    pub what: String,
    /// Another click on the same picture came before it.
    pub later: bool,
}

impl Spot {
    /// Whether the place can still be trusted. After another click it takes
    /// more: that one may have opened something elsewhere in the window.
    pub fn holds(&self, now: &View) -> bool {
        self.view.still_there(now, self.x, self.y)
            && !(self.later && self.view.changed(now) > OTHER)
    }
}

/// A place checked against the window just now.
#[derive(Debug, Clone)]
pub struct Aimed {
    /// The app (or the window's title) it's in.
    pub place: String,
    pub title: String,
    pub read: Read,
}

/// Sort the lines read from a picture by how close they are to a place.
pub fn read_at(lines: Option<&[Words]>, x: i32, y: i32) -> Read {
    let Some(lines) = lines else {
        return Read::default();
    };
    let within = |grow: f32| {
        let hit = lines.iter().filter(|(_, words)| {
            words.iter().any(|r| {
                let g = (r.h as f32 * grow) as i32;
                holds(
                    &Rect {
                        x: r.x - g,
                        y: r.y - g,
                        w: r.w + 2 * g,
                        h: r.h + 2 * g,
                    },
                    x,
                    y,
                )
            })
        });
        clean(
            &hit.map(|(t, _)| t.as_str()).collect::<Vec<_>>().join(" "),
            200,
        )
    };
    Read {
        works: true,
        at: within(0.6),
        near: within(2.5),
        all: lines
            .iter()
            .map(|(t, _)| t.as_str())
            .collect::<Vec<_>>()
            .join(" "),
    }
}

/// Whether a click on a place asks the user first.
#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    Plain,
    /// It looks like it sends, deletes, spends or settles something.
    Risky,
    /// The app can't tell that this is what the planner says it is.
    Unsure,
}

/// `label`: what the planner says it clicks. A place has no name Windows
/// vouches for, so what the app read there counts as much as the label.
pub fn judge(label: &str, read: &Read, title: &str, every: bool) -> Verdict {
    let here = format!("{label} {}", read.near);
    let spends = |s: &str| risky(s) || has(s, SPENDS) || priced(s);
    if spends(&here) || risky(title) {
        return Verdict::Risky;
    }
    // "OK" and "Continue" are as risky as the question they answer.
    if careful(&here) && (!every || spends(&read.all)) {
        return Verdict::Risky;
    }
    if words(label).is_empty() || !read.works || !agree(label, &read.at) {
        return Verdict::Unsure;
    }
    Verdict::Plain
}

/// The card's question for a click on a place.
pub fn question(label: &str, place: &str, verdict: &Verdict) -> String {
    let q = format!("Click \"{label}\" in {place}?");
    match verdict {
        Verdict::Unsure => {
            format!("{q} Windows doesn't name what's there, so check the ringed place first.")
        }
        _ => q,
    }
}

fn words(s: &str) -> Vec<String> {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(String::from)
        .collect()
}

fn has(s: &str, list: &[&str]) -> bool {
    let s = format!(" {} ", words(s).join(" "));
    list.iter().any(|w| s.contains(&format!(" {w} ")))
}

/// Whether the words at a place fit what it's said to be: they share a word,
/// or there's nothing there to go by (an icon, a number, a level).
fn agree(label: &str, at: &str) -> bool {
    let real = |s: &str| -> Vec<String> {
        words(s)
            .into_iter()
            .filter(|w| w.chars().filter(|c| c.is_alphabetic()).count() >= 3)
            .collect()
    };
    let (said, there) = (real(label), real(at));
    if there.is_empty() {
        return true;
    }
    // Reading text from a picture drops and joins spaces.
    let (a, b) = (words(label).concat(), words(at).concat());
    said.iter().any(|w| there.contains(w)) || a.contains(&b) || (a.len() > 3 && b.contains(&a))
}

/// Whether a text holds a price: "$4.99", "4,99 €", "R 89.99", "USD 5".
fn priced(s: &str) -> bool {
    let c: Vec<char> = s.chars().collect();
    let digit = |i: Option<usize>| i.and_then(|i| c.get(i)).is_some_and(char::is_ascii_digit);
    let sign = c.iter().enumerate().any(|(i, ch)| {
        matches!(ch, '$' | '€' | '£' | '¥' | '₩' | '₹')
            && (digit(Some(i + 1))
                || digit(Some(i + 2))
                || digit(i.checked_sub(1))
                || digit(i.checked_sub(2)))
    });
    let w = words(s);
    let number = |w: &str| !w.is_empty() && w.chars().all(|c| c.is_ascii_digit());
    let money = |w: &str| matches!(w, "r" | "zar" | "usd" | "eur" | "gbp");
    sign || w
        .iter()
        .any(|w| w.strip_prefix('r').is_some_and(|n| n.len() > 1 && number(n)))
        || w.windows(2)
            .any(|p| (money(&p[0]) && number(&p[1])) || (p[0] != "r" && number(&p[0]) && p[1] != "r" && money(&p[1])))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn control(role: &str, name: &str, rect: (i32, i32, i32, i32)) -> Control {
        Control {
            n: 1,
            role: role.into(),
            name: name.into(),
            state: None,
            value: None,
            fields: Vec::new(),
            password: false,
            focused: false,
            rect: Rect {
                x: rect.0,
                y: rect.1,
                w: rect.2,
                h: rect.3,
            },
        }
    }

    fn view(w: u32, h: u32, area: (i32, i32, i32, i32), fill: u8) -> View {
        View {
            window: 1,
            area: Rect {
                x: area.0,
                y: area.1,
                w: area.2,
                h: area.3,
            },
            w,
            h,
            px: vec![fill; (w * h * 4) as usize],
        }
    }

    #[test]
    fn a_picture_costs_what_claude_counts() {
        // From Claude's own table of sizes.
        assert_eq!(cost(200, 200), 64);
        assert_eq!(cost(1000, 1000), 1296);
        assert_eq!(cost(1456, 819), 1560);
        assert_eq!(cost(1920, 1080), 2691);
    }

    #[test]
    fn a_picture_is_never_resized_again() {
        for (w, h) in [
            (1920, 1080),
            (3840, 2400),
            (1080, 2400),
            (5120, 700),
            (640, 480),
            (1, 1),
        ] {
            let (nw, nh) = fit(w, h);
            assert!(nw <= w && nh <= h, "{w}x{h}");
            assert!(nw.max(nh) <= MAX_EDGE && cost(nw, nh) <= MAX_TOKENS);
            let (a, b) = (w as f64 / h as f64, nw as f64 / nh as f64);
            assert!((a / b - 1.0).abs() < 0.01, "{w}x{h} became {nw}x{nh}");
        }
        assert_eq!(fit(640, 480), (640, 480));
        // Full HD: most of the detail, for under half of what it costs whole.
        let (w, h) = fit(1920, 1080);
        assert!(w > 1200 && cost(w, h) > 1100, "{w}x{h}");
    }

    #[test]
    fn shrinking_averages_and_keeps_places() {
        // Left half white, right half black.
        let px: Vec<u8> = (0..8 * 4)
            .flat_map(|i| [if i % 8 < 4 { 200 } else { 0 }; 4])
            .collect();
        let s = shrink(&px, 8, 4, 4, 2);
        let row: Vec<u8> = s.chunks(4).take(4).map(|p| p[0]).collect();
        assert_eq!(row, [200, 200, 0, 0]);
        let s = shrink(&px, 8, 4, 1, 1);
        assert_eq!(s[0], 100);
        assert_eq!(shrink(&px, 8, 4, 3, 3).len(), 3 * 3 * 4);
    }

    #[test]
    fn a_place_in_the_picture_lands_on_the_same_place_on_screen() {
        // A second screen left of and above the main one, shown at a third.
        let v = view(1000, 500, (-3000, -200, 3000, 1500), 0);
        assert_eq!(v.on_screen(0, 0), Some((-2999, -199)));
        assert_eq!(v.on_screen(500, 250), Some((-1499, 551)));
        assert_eq!(v.on_screen(999, 499), Some((-2, 1298)));
        assert_eq!(v.on_screen(1000, 10), None);
        assert_eq!(v.on_screen(10, 500), None);
        // Not made smaller: pixel for pixel.
        let v = view(300, 200, (40, 60, 300, 200), 0);
        assert_eq!(v.on_screen(299, 199), Some((339, 259)));
    }

    #[test]
    fn password_fields_are_blacked_out() {
        let mut v = view(100, 50, (500, 500, 200, 100), 255);
        // The picture starts 8 pixels into the window.
        v.cover(
            &[Rect {
                x: 28,
                y: 20,
                w: 40,
                h: 20,
            }],
            (8, 0),
        );
        let at = |x: usize, y: usize| v.px[(y * 100 + x) * 4];
        assert_eq!((at(10, 10), at(29, 19)), (0, 0));
        assert_eq!((at(9, 10), at(32, 15), at(20, 9), at(20, 22)), (255, 255, 255, 255));
        // One hanging over the edge doesn't matter.
        v.cover(
            &[Rect {
                x: 150,
                y: 80,
                w: 900,
                h: 900,
            }],
            (0, 0),
        );
    }

    #[test]
    fn a_changed_place_is_noticed_and_a_flicker_is_not() {
        let v = view(100, 100, (0, 0, 100, 100), 10);
        let mut now = v.clone();
        assert_eq!(v.changed(&now), 0.0);
        now.px[(50 * 100 + 50) * 4] = 200;
        assert!(v.changed(&now) < SAME && v.still_there(&now, 50, 50));
        for p in &mut now.px[..50 * 100 * 4] {
            *p = 200;
        }
        assert!(!v.still_there(&now, 50, 30));
        assert!(v.still_there(&now, 50, 90));
        // A window that moved takes its places along; another size doesn't.
        let mut moved = v.clone();
        moved.area.x = 5;
        assert!(v.pieces(&moved) == Some(vec![]) && v.still_there(&moved, 50, 50));
        moved.area.w = 120;
        assert_eq!(v.changed(&moved), 1.0);
        assert!(!v.still_there(&moved, 50, 50));
    }

    /// Paint a square in it.
    fn paint(v: &mut View, x: u32, y: u32, side: u32, colour: u8) {
        for row in y..y + side {
            for col in x..x + side {
                let at = ((row * v.w + col) * 4) as usize;
                v.px[at..at + 3].fill(colour);
            }
        }
    }

    /// A full HD window with three buttons.
    fn dots() -> View {
        let (w, h) = fit(1920, 1080);
        let mut v = view(w, h, (0, 0, 1920, 1080), 250);
        for x in [200, 600, 1000] {
            paint(&mut v, x, 300, 60, 90);
        }
        v
    }

    fn dot(v: &View, x: u32, later: bool) -> Spot {
        Spot {
            view: Arc::new(v.clone()),
            state: "s1".into(),
            x: x + 30,
            y: 330,
            what: "dot".into(),
            later,
        }
    }

    #[test]
    fn a_noted_place_is_only_clicked_while_it_looks_the_same() {
        let was = dots();
        // The first click changed its own button: the second still stands.
        let mut now = was.clone();
        paint(&mut now, 200, 300, 60, 10);
        assert!(dot(&was, 600, true).holds(&now));
        assert!(!dot(&was, 200, true).holds(&now));
        // A menu over it: no click there.
        paint(&mut now, 560, 280, 200, 255);
        assert!(!dot(&was, 600, true).holds(&now));
        // The button didn't change, but most of the window did.
        let mut now = view(was.w, was.h, (0, 0, 1920, 1080), 20);
        paint(&mut now, 560, 260, 140, 250);
        paint(&mut now, 600, 300, 60, 90);
        assert!(dot(&was, 600, false).holds(&now));
        assert!(!dot(&was, 600, true).holds(&now));
    }

    #[test]
    fn only_what_changed_is_sent_again() {
        let was = dots();
        let whole = cost(was.w, was.h);
        assert_eq!(was.pieces(&was), Some(vec![]));
        // A blinking cursor is nothing new.
        let mut now = was.clone();
        for y in 500..520 {
            paint(&mut now, 700, y, 1, 0);
        }
        assert_eq!(was.pieces(&now), Some(vec![]));
        // Two buttons change colour: two small pictures.
        let mut now = was.clone();
        paint(&mut now, 200, 300, 60, 10);
        paint(&mut now, 1000, 300, 60, 10);
        let p = was.pieces(&now).unwrap();
        assert_eq!(p.len(), 2);
        assert!(p[0].holds(230, 330) && p[1].holds(1030, 330));
        assert!(!p.iter().any(|p| p.holds(630, 330)));
        let price: u32 = p.iter().map(|p| cost(p.w, p.h)).sum();
        assert!(price * 8 < whole, "{price} of {whole}");
        let cut = now.piece(&p[0]);
        assert_eq!(cut.px.len(), (cut.w * cut.h * 4) as usize);
        let at = ((230 - p[0].x) + (330 - p[0].y) * cut.w) as usize * 4;
        assert_eq!(cut.px[at], 10);
        // In a corner it stays inside the picture.
        let mut now = was.clone();
        paint(&mut now, was.w - 20, was.h - 20, 20, 0);
        let p = was.pieces(&now).unwrap()[0];
        assert_eq!((p.x + p.w, p.y + p.h), (was.w, was.h));
        // Changes all over: never more than three.
        let mut now = was.clone();
        for x in [20, 320, 620, 920] {
            paint(&mut now, x, 20, 30, 0);
        }
        assert!(was.pieces(&now).unwrap().len() <= MAX_PIECES);
        // Another page: the whole picture.
        let now = view(was.w, was.h, (0, 0, 1920, 1080), 20);
        assert_eq!(was.pieces(&now), None);
    }

    #[test]
    fn claude_sees_the_least_that_will_do() {
        let was = dots();
        let mut now = was.clone();
        paint(&mut now, 200, 300, 60, 10);
        // Never seen, or nothing noted in it: all of it, as before.
        assert_eq!(show(None, &now, false, false, true, false), Show::Whole);
        assert_eq!(show(Some(&was), &now, true, true, false, false), Show::Whole);
        assert_eq!(show(Some(&was), &was, true, true, false, false), Show::Same);
        // Noted in an earlier task: no picture, or what changed since.
        assert_eq!(show(Some(&was), &was, false, false, true, false), Show::Marks);
        let part = show(Some(&was), &now, false, false, true, false);
        assert!(matches!(part, Show::Pieces(p) if p.len() == 1));
        assert_eq!(show(Some(&was), &was, true, false, true, false), Show::Same);
        // It wants to see for itself, and hasn't got the picture.
        assert_eq!(show(Some(&was), &was, true, false, true, true), Show::Whole);
        assert_eq!(show(Some(&was), &now, true, true, true, true), Show::Whole);
        assert_eq!(show(Some(&was), &was, true, true, true, true), Show::Same);
        // A window that only moved is the same one.
        let mut moved = was.clone();
        moved.area.x += 400;
        assert_eq!(show(Some(&was), &moved, true, false, true, false), Show::Same);
    }

    #[test]
    fn a_moving_window_is_waited_for() {
        let run = |at: &dyn Fn(i32) -> (i32, u8)| {
            let mut n = 0;
            let r = steady(
                || {
                    n += 1;
                    let (x, fill) = at(n);
                    Ok(view(40, 40, (x, 0, 40, 40), fill))
                },
                || false,
            );
            (r.map(|v| v.area.x), n)
        };
        assert_eq!(run(&|_| (0, 0)), (Ok(0), 2));
        // Moved for a while, then let go.
        assert_eq!(run(&|n| (n.min(8), 0)), (Ok(8), 9));
        // Never still where it is: a game, so take it as it is.
        assert_eq!(run(&|n| (0, (n % 2 * 200) as u8)), (Ok(0), 4));
        assert_eq!(run(&|n| (n, 0)).0, Err(MOVING.to_string()));
    }

    #[test]
    fn a_window_drawn_at_its_own_size_is_noticed() {
        // 100 by 60 on a screen at 200%: drawn in the top left quarter.
        let mut px = vec![0u8; 100 * 60 * 4];
        for y in 0..30 {
            for x in 0..50 {
                px[(y * 100 + x) * 4] = 90;
            }
        }
        assert_eq!(drawn(&px, 100, 60, 96, 192), (50, 30));
        assert_eq!(drawn(&px, 100, 60, 192, 192), (100, 60));
        assert_eq!(drawn(&px, 100, 60, 0, 192), (100, 60));
        px[(55 * 100 + 90) * 4] = 90;
        assert_eq!(drawn(&px, 100, 60, 96, 192), (100, 60));
    }

    #[test]
    fn a_picture_is_only_for_windows_that_name_nothing() {
        let at = (0, 0, 10, 10);
        assert!(bare(&[], false));
        assert!(bare(
            &[
                control("button", "Minimise", at),
                control("button", "Close", at),
                control("button", "", at),
                control("document", "Game", at),
            ],
            false
        ));
        let named = [
            control("button", "Close", at),
            control("button", "Send", at),
        ];
        assert!(!bare(&named, false));
        // A browser's own buttons have names; a page that's one drawing hasn't.
        assert!(bare(&named, true));
    }

    fn line(text: &str, x: i32, y: i32) -> Words {
        let r = Rect { x, y, w: 80, h: 20 };
        (text.into(), vec![r])
    }

    fn read(lines: &[Words], x: i32, y: i32) -> Read {
        read_at(Some(lines), x, y)
    }

    #[test]
    fn a_plain_place_goes_ahead() {
        let l = [line("PLAY", 100, 100), line("Shop", 400, 100)];
        let r = read(&l, 140, 110);
        assert_eq!((r.at.as_str(), r.near.as_str()), ("PLAY", "PLAY"));
        assert_eq!(judge("Play button", &r, "Tiny Quest", true), Verdict::Plain);
        // An icon with nothing to read, and a character with a level on it.
        let r = read(&l, 300, 400);
        assert_eq!(judge("settings gear", &r, "Tiny Quest", true), Verdict::Plain);
        let r = read(&[line("Lv. 60", 100, 100)], 140, 110);
        assert_eq!(judge("first character", &r, "Tiny Quest", true), Verdict::Plain);
        // Spaces lost in reading.
        let r = read(&[line("NewGame", 100, 100)], 140, 110);
        assert_eq!(judge("New Game", &r, "Tiny Quest", true), Verdict::Plain);
    }

    #[test]
    fn what_the_picture_says_counts_over_the_planners_word() {
        let judge_at = |text: &str, label: &str| {
            judge(label, &read(&[line(text, 100, 100)], 140, 110), "Game", true)
        };
        assert_eq!(judge_at("Buy now", "Play"), Verdict::Risky);
        assert_eq!(judge_at("R89.99", "offer"), Verdict::Risky);
        assert_eq!(judge_at("$4.99", "gems"), Verdict::Risky);
        assert_eq!(judge_at("Summon x10", "banner"), Verdict::Risky);
        assert_eq!(judge_at("Inventory", "Play"), Verdict::Unsure);
        assert_eq!(judge_at("", ""), Verdict::Unsure);
        assert_eq!(judge("Delete", &read(&[], 5, 5), "Game", true), Verdict::Risky);
        // A caption under the icon counts too.
        let r = read(&[line("Delete", 100, 140)], 140, 110);
        assert_eq!((r.at.as_str(), r.near.as_str()), ("", "Delete"));
        assert_eq!(judge("icon", &r, "Game", true), Verdict::Risky);
        // Nothing to read with: every place asks.
        assert_eq!(
            judge("Play", &read_at(None, 5, 5), "Game", true),
            Verdict::Unsure
        );
    }

    #[test]
    fn ok_is_as_risky_as_its_question() {
        let ask = |q: &str, every: bool| {
            let r = read(&[line(q, 100, 20), line("OK", 100, 200)], 140, 210);
            judge("OK", &r, "Game", every)
        };
        assert_eq!(ask("Delete this character?", true), Verdict::Risky);
        assert_eq!(ask("Spend 300 gems?", true), Verdict::Risky);
        assert_eq!(ask("Welcome back", true), Verdict::Plain);
        // "Only risky ones" asks for these by any name, so it does here.
        assert_eq!(ask("Welcome back", false), Verdict::Risky);
    }

    #[test]
    fn prices_are_seen_and_other_numbers_are_not() {
        for s in ["$4.99", "4,99 €", "R 89.99", "R89", "USD 5", "5 usd"] {
            assert!(priced(s), "{s}");
        }
        for s in ["Level 60", "R2D2", "12 / 30", "Chapter 3 R", "r"] {
            assert!(!priced(s), "{s}");
        }
    }
}

//! Is the graphics card holding itself back? A hot laptop can run at a
//! quarter of its speed, and then "it took 47 seconds" says nothing about
//! the model. Read with nvidia-smi, only while a run is on this computer's
//! card. Without it, nothing is said.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Seldom enough not to matter to the run.
const EVERY: Duration = Duration::from_secs(5);

const ASK: &str = "temperature.gpu,clocks.gr,clocks.max.gr,clocks_event_reasons.sw_thermal_slowdown,clocks_event_reasons.hw_thermal_slowdown,clocks_event_reasons.hw_power_brake_slowdown";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Look {
    degrees: u32,
    clock: u32,
    most: u32,
    hot: bool,
    /// Held back from outside: the power supply can't give what it asks for.
    power: bool,
}

/// One card's line. What a card doesn't tell is "[N/A]".
fn read(line: &str) -> Option<Look> {
    let v: Vec<&str> = line.split(',').map(str::trim).collect();
    let [degrees, clock, most, soft, hard, power] = v[..] else { return None };
    let n = |s: &str| s.parse().unwrap_or(0);
    let on = |s: &str| s == "Active";
    Some(Look { degrees: n(degrees), clock: n(clock), most: n(most), hot: on(soft) || on(hard), power: on(power) })
}

fn look() -> Option<Look> {
    let mut c = std::process::Command::new("nvidia-smi");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // no console window
    }
    let out = c
        .arg(format!("--query-gpu={ASK}"))
        .arg("--format=csv,noheader,nounits")
        .stdin(std::process::Stdio::null())
        .output()
        .ok()
        .filter(|o| o.status.success())?;
    // With several cards the one that holds itself back is the news.
    let all: Vec<Look> = String::from_utf8_lossy(&out.stdout).lines().filter_map(read).collect();
    all.iter().find(|l| l.hot || l.power).or(all.first()).copied()
}

/// What was seen during one run.
#[derive(Debug, Default)]
pub struct Seen {
    looks: u32,
    hot: u32,
    power: u32,
    hottest: u32,
    now: Option<Look>,
}

impl Seen {
    fn add(&mut self, l: Look) {
        self.looks += 1;
        self.hot += u32::from(l.hot);
        self.power += u32::from(l.power);
        if l.hot {
            self.hottest = self.hottest.max(l.degrees);
        }
        self.now = Some(l);
    }

    /// While it runs: only what is true right now.
    pub fn now(&self) -> Option<String> {
        let l = self.now.filter(|l| l.hot || l.power)?;
        let speed = match (l.clock, l.most) {
            (c, m) if c > 0 && m > c => format!(", now at {}% of its top speed", (c * 100 / m).max(1)),
            _ => String::new(),
        };
        Some(if l.hot {
            format!("The graphics card is slowing itself down from heat: {} °C{speed}.", l.degrees)
        } else {
            format!("The graphics card is held back by its power supply{speed}.")
        })
    }

    /// Afterwards: only when it lasted long enough to matter to the time.
    pub fn after(&self) -> Option<String> {
        let much = |n: u32| n > 0 && n * 5 >= self.looks;
        let part = |n: u32| if n * 3 >= self.looks * 2 { "most of" } else { "part of" };
        if much(self.hot) {
            Some(format!(
                "The graphics card slowed itself down from heat for {} this run, up to {} °C, so a cool card is faster.",
                part(self.hot),
                self.hottest
            ))
        } else if much(self.power) {
            Some(format!("The graphics card was held back by its power supply for {} this run, so it can be faster.", part(self.power)))
        } else {
            None
        }
    }
}

/// Look every few seconds until `end`. A card that says nothing the first
/// time isn't asked again.
pub fn watch(end: Arc<AtomicBool>) -> Arc<Mutex<Seen>> {
    let seen = Arc::new(Mutex::new(Seen::default()));
    let into = seen.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(EVERY).await;
            if end.load(Ordering::Relaxed) {
                return;
            }
            let Ok(Some(l)) = tauri::async_runtime::spawn_blocking(look).await else { return };
            if !end.load(Ordering::Relaxed) {
                into.lock().unwrap().add(l);
            }
        }
    });
    seen
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_is_read_and_what_a_card_hides_is_not_a_slowdown() {
        let l = read("89, 555, 2100, Active, Not Active, Not Active").unwrap();
        assert_eq!((l.degrees, l.clock, l.most, l.hot, l.power), (89, 555, 2100, true, false));
        let l = read("61, [N/A], [N/A], [N/A], [N/A], [N/A]").unwrap();
        assert!(!l.hot && !l.power && l.clock == 0);
        assert!(read("Field \"x\" is not a valid field to query.").is_none());
    }

    #[test]
    fn it_speaks_only_when_it_matters() {
        let cool = read("60, 1900, 2100, Not Active, Not Active, Not Active").unwrap();
        let hot = read("89, 555, 2100, Active, Not Active, Not Active").unwrap();
        let mut s = Seen::default();
        assert_eq!((s.now(), s.after()), (None, None));
        s.add(hot);
        assert_eq!(s.now().unwrap(), "The graphics card is slowing itself down from heat: 89 °C, now at 26% of its top speed.");
        assert!(s.after().unwrap().contains("most of this run, up to 89 °C"));
        for _ in 0..3 {
            s.add(cool);
        }
        assert_eq!(s.now(), None);
        assert!(s.after().unwrap().contains("part of this run"));
        for _ in 0..3 {
            s.add(cool);
        }
        assert_eq!(s.after(), None, "a moment in a long run changes nothing");
        let mut s = Seen::default();
        s.add(read("70, 300, 2100, Not Active, Not Active, Active").unwrap());
        assert!(s.now().unwrap().contains("power supply"));
        assert!(s.after().unwrap().contains("power supply"));
    }
}

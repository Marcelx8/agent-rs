//! The checklist for a longer screen task.
//!
//! The planner writes the parts of the job first and marks each one done or
//! blocked as it goes. agent-rs holds the list: it shows it, says it back to
//! the planner, doesn't let "done" pass while a part is still open, and keeps
//! it when the task stops, so it can carry on later. The step, time and token
//! limits start again with each settled part, under a ceiling for the whole
//! job. The list allows nothing by itself: every card and refusal stays.

use serde::Serialize;
use std::time::Duration;

/// Parts in one list, at most.
pub const MAX_PARTS: usize = 12;

/// Actions, seconds and tokens for one part (or a task with no list).
pub const PART_STEPS: usize = 15;
pub const PART_SECS: u64 = 60;
pub const PART_TOKENS: u32 = 20_000;
/// And for the whole job, whatever it settles.
pub const JOB_STEPS: usize = 60;
pub const JOB_SECS: u64 = 300;
pub const JOB_TOKENS: u32 = 80_000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Todo,
    Done,
    Blocked,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub text: String,
    pub state: State,
    /// Why it's blocked.
    pub why: String,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct List(Vec<Part>);

impl List {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The parts still to do. Once there's a list, only a correction from the
    /// user writes them anew; what's settled stays, first.
    pub fn plan(&mut self, parts: Vec<String>, corrected: bool) -> Result<(), String> {
        if !self.is_empty() && !corrected {
            return Err("The list is set, and only the user changes it. Mark its parts.".into());
        }
        let mut now: Vec<Part> = self
            .0
            .iter()
            .filter(|p| p.state != State::Todo)
            .cloned()
            .collect();
        for text in parts {
            let text = crate::hands::clean(text.trim(), 80);
            let there = |p: &Part| p.text.to_lowercase() == text.to_lowercase();
            if !text.is_empty() && !now.iter().any(there) {
                now.push(Part {
                    text,
                    state: State::Todo,
                    why: String::new(),
                });
            }
        }
        if now.len() > MAX_PARTS {
            return Err(format!(
                "A list has at most {MAX_PARTS} parts. Put some together."
            ));
        }
        self.0 = now;
        Ok(())
    }

    /// Mark a part, by its number. True when it was still open.
    pub fn mark(&mut self, n: usize, state: State, why: &str) -> Result<bool, String> {
        let len = self.0.len();
        if len == 0 {
            return Err("There's no list yet. Write parts first.".into());
        }
        let Some(p) = n.checked_sub(1).and_then(|i| self.0.get_mut(i)) else {
            return Err(format!("The parts are 1 to {len}."));
        };
        let open = p.state == State::Todo;
        p.state = state;
        p.why = crate::hands::clean(why.trim().trim_end_matches('.'), 120);
        Ok(open)
    }

    /// The numbers of the parts still open.
    pub fn open(&self) -> Vec<usize> {
        (1..)
            .zip(&self.0)
            .filter(|(_, p)| p.state == State::Todo)
            .map(|(n, _)| n)
            .collect()
    }

    pub fn blocked(&self) -> bool {
        self.0.iter().any(|p| p.state == State::Blocked)
    }

    /// Going on later: what was in the way may be gone by now.
    pub fn reopen(&mut self) {
        for p in self.0.iter_mut().filter(|p| p.state == State::Blocked) {
            p.state = State::Todo;
            p.why.clear();
        }
    }

    /// The list as the planner reads it. Empty without one.
    pub fn for_model(&self) -> String {
        if self.is_empty() {
            return String::new();
        }
        let mut out = "The list:".to_string();
        for (n, p) in (1..).zip(&self.0) {
            let how = match p.state {
                State::Todo => "to do".to_string(),
                State::Done => "done".to_string(),
                State::Blocked if p.why.is_empty() => "blocked".to_string(),
                State::Blocked => format!("blocked, {}", p.why),
            };
            out.push_str(&format!("\n{n}. {}: {how}", p.text));
        }
        out
    }

    /// "2 of 5 parts are done." Empty without a list.
    pub fn tally(&self) -> String {
        if self.is_empty() {
            return String::new();
        }
        let done = self.0.iter().filter(|p| p.state == State::Done).count();
        let is = if done == 1 { "is" } else { "are" };
        format!("{done} of {} parts {is} done.", self.0.len())
    }

    /// The blocked parts and why, to say at the end. Empty when there are none.
    pub fn not_done(&self) -> String {
        let parts: Vec<String> = self
            .0
            .iter()
            .filter(|p| p.state == State::Blocked)
            .map(|p| match p.why.as_str() {
                "" => p.text.clone(),
                why => format!("{} ({why})", p.text),
            })
            .collect();
        if parts.is_empty() {
            return String::new();
        }
        format!("Not done: {}.", parts.join(", "))
    }
}

/// What a task has used up so far.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Used {
    pub steps: usize,
    pub worked: Duration,
    pub tokens: u32,
}

impl Used {
    /// Actions left, `since` the last settled part.
    pub fn steps_left(&self, since: &Used) -> usize {
        (since.steps + PART_STEPS)
            .min(JOB_STEPS)
            .saturating_sub(self.steps)
    }

    pub fn time_left(&self, since: &Used) -> Duration {
        (since.worked + Duration::from_secs(PART_SECS))
            .min(Duration::from_secs(JOB_SECS))
            .saturating_sub(self.worked)
    }

    /// No action is left. One that ran may still be followed by "done".
    pub fn out_of_steps(&self, since: &Used) -> Option<Limit> {
        let whole = self.steps >= JOB_STEPS;
        (self.steps_left(since) == 0).then(|| Limit {
            what: format!("{} steps", if whole { JOB_STEPS } else { PART_STEPS }),
            whole,
        })
    }

    /// The time or tokens that ran out, in words. None: carry on.
    pub fn over(&self, since: &Used) -> Option<Limit> {
        let limit = |what: String, whole| Some(Limit { what, whole });
        if self.worked >= Duration::from_secs(JOB_SECS) {
            limit(format!("{} minutes", JOB_SECS / 60), true)
        } else if self.time_left(since).is_zero() {
            limit(format!("{PART_SECS} seconds"), false)
        } else if self.tokens > JOB_TOKENS {
            limit(format!("{},000 tokens", JOB_TOKENS / 1000), true)
        } else if self.tokens > since.tokens + PART_TOKENS {
            limit(format!("{},000 tokens", PART_TOKENS / 1000), false)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Limit {
    /// "15 steps"
    pub what: String,
    /// The ceiling for the whole job, not for one part.
    pub whole: bool,
}

/// What to say when a task stops at a limit.
pub fn stopped_at(limit: &Limit, list: &List) -> String {
    let what = &limit.what;
    if list.is_empty() {
        return format!("I stopped after {what} without finishing. Say it again to carry on, or finish it yourself.");
    }
    let of = if limit.whole { "in all" } else { "on one part" };
    format!(
        "I stopped after {what} {of}. {} Say \"carry on with the list\" to go on.",
        list.tally()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(parts: &[&str]) -> List {
        let mut l = List::default();
        l.plan(parts.iter().map(|p| p.to_string()).collect(), false)
            .unwrap();
        l
    }

    fn used(steps: usize, secs: u64, tokens: u32) -> Used {
        Used {
            steps,
            worked: Duration::from_secs(secs),
            tokens,
        }
    }

    #[test]
    fn parts_are_ticked_off_by_number() {
        let mut l = list(&["mute Slack", "turn on Bluetooth", "open Spotify"]);
        assert_eq!(l.open(), [1, 2, 3]);
        assert_eq!(l.mark(1, State::Done, ""), Ok(true));
        assert_eq!(l.mark(2, State::Blocked, "there's no Bluetooth"), Ok(true));
        assert_eq!(l.open(), [3]);
        // Marking it again starts no new limits.
        assert_eq!(l.mark(1, State::Done, ""), Ok(false));
        assert!(l.mark(0, State::Done, "").is_err());
        assert!(l.mark(4, State::Done, "").unwrap_err().contains("1 to 3"));
        assert!(List::default().mark(1, State::Done, "").is_err());
    }

    #[test]
    fn the_planner_reads_where_each_part_stands() {
        let mut l = list(&["mute Slack", "turn on Bluetooth", "open Spotify"]);
        l.mark(1, State::Done, "").unwrap();
        l.mark(2, State::Blocked, "no Bluetooth here").unwrap();
        assert_eq!(
            l.for_model(),
            "The list:\n1. mute Slack: done\n2. turn on Bluetooth: blocked, no Bluetooth here\n3. open Spotify: to do"
        );
        assert_eq!(List::default().for_model(), "");
    }

    #[test]
    fn a_new_plan_keeps_what_is_settled() {
        let mut l = list(&["mute Slack", "turn on Bluetooth", "open Spotify"]);
        l.mark(2, State::Done, "").unwrap();
        // After a correction, with a done part written down again.
        l.plan(
            vec!["Turn on Bluetooth".into(), "open WhatsApp".into()],
            true,
        )
        .unwrap();
        assert_eq!(
            l.for_model(),
            "The list:\n1. turn on Bluetooth: done\n2. open WhatsApp: to do"
        );
        let many: Vec<String> = (0..MAX_PARTS).map(|n| format!("part {n}")).collect();
        assert!(l.plan(many, true).unwrap_err().contains("12"));
        // Refused, so nothing changed.
        assert_eq!(l.open(), [2]);
    }

    #[test]
    fn only_the_user_changes_a_list_that_is_set() {
        let mut l = list(&["mute Slack"]);
        let more = || vec!["mute Slack".into(), "delete the chat".into()];
        assert!(l.plan(more(), false).is_err());
        assert_eq!(l.open(), [1]);
        assert!(l.plan(more(), true).is_ok());
        assert_eq!(l.open(), [1, 2]);
    }

    #[test]
    fn going_on_tries_the_blocked_parts_again() {
        let mut l = list(&["mute Slack", "turn on Bluetooth"]);
        l.mark(1, State::Done, "").unwrap();
        l.mark(2, State::Blocked, "you said no").unwrap();
        assert!(l.blocked());
        l.reopen();
        assert!(!l.blocked());
        assert_eq!(l.open(), [2]);
        assert!(!l.for_model().contains("you said no"));
    }

    #[test]
    fn the_end_names_what_was_not_done() {
        let mut l = list(&["mute Slack", "turn on Bluetooth", "open Spotify"]);
        assert_eq!(l.not_done(), "");
        l.mark(1, State::Done, "").unwrap();
        l.mark(2, State::Blocked, "there's no Bluetooth").unwrap();
        l.mark(3, State::Blocked, "").unwrap();
        assert_eq!(l.tally(), "1 of 3 parts is done.");
        assert_eq!(
            l.not_done(),
            "Not done: turn on Bluetooth (there's no Bluetooth), open Spotify."
        );
        assert_eq!(List::default().tally(), "");
    }

    #[test]
    fn a_settled_part_starts_the_limits_again_up_to_a_ceiling() {
        let start = Used::default();
        assert_eq!(used(3, 10, 0).steps_left(&start), 12);
        assert_eq!(used(3, 10, 0).time_left(&start), Duration::from_secs(50));
        assert_eq!(used(14, 59, 20_000).over(&start), None);
        for (u, what) in [
            (used(0, 60, 0), "60 seconds"),
            (used(0, 0, 20_001), "20,000 tokens"),
        ] {
            let l = u.over(&start).unwrap();
            assert_eq!((l.what.as_str(), l.whole), (what, false));
        }
        let steps = |u: Used, since: &Used| u.out_of_steps(since).map(|l| (l.what, l.whole));
        assert_eq!(steps(used(14, 0, 0), &start), None);
        assert_eq!(
            steps(used(15, 0, 0), &start),
            Some(("15 steps".into(), false))
        );
        assert_eq!(
            steps(used(60, 0, 0), &used(59, 0, 0)),
            Some(("60 steps".into(), true))
        );
        // The last step it's allowed can still be followed by "done".
        assert_eq!(used(15, 0, 0).over(&start), None);
        // From the part settled after 14 steps.
        let since = used(14, 50, 15_000);
        assert_eq!(used(20, 70, 30_000).over(&since), None);
        assert_eq!(used(20, 70, 30_000).steps_left(&since), 9);
        // The whole job runs out, however lately a part was settled.
        for (u, what) in [
            (used(0, 300, 0), "5 minutes"),
            (used(0, 0, 80_001), "80,000 tokens"),
        ] {
            let l = u.over(&u).unwrap();
            assert_eq!((l.what.as_str(), l.whole), (what, true));
        }
        assert_eq!(used(58, 295, 0).steps_left(&used(57, 290, 0)), 2);
        assert_eq!(
            used(58, 295, 0).time_left(&used(57, 290, 0)),
            Duration::from_secs(5)
        );
    }

    #[test]
    fn stopping_at_a_limit_says_how_to_go_on() {
        let part = Limit {
            what: "15 steps".into(),
            whole: false,
        };
        let s = stopped_at(&part, &List::default());
        assert!(s.contains("15 steps") && s.contains("Say it again"), "{s}");
        let mut l = list(&["a", "b", "c"]);
        l.mark(1, State::Done, "").unwrap();
        l.mark(2, State::Done, "").unwrap();
        let s = stopped_at(&part, &l);
        assert!(s.contains("on one part"), "{s}");
        assert!(s.contains("2 of 3 parts are done."), "{s}");
        assert!(s.contains("carry on with the list"), "{s}");
        let whole = Limit {
            what: "5 minutes".into(),
            whole: true,
        };
        assert!(stopped_at(&whole, &l).contains("5 minutes in all"));
    }
}

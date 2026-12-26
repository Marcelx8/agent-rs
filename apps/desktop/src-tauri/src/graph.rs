//! The shape of a method: which stage leads to which.
//!
//! Without `next` a stage goes on to the one after it in the list, so a
//! method is a straight line until someone draws something else. Ways only
//! ever lead forward. Going back is a check's job, and a check counts its
//! rounds, so every method comes to an end however it's drawn.

use crate::methods::{Method, Way, Who};

/// Ways out of one stage.
pub const MAX_WAYS: usize = 6;
/// What the way without a condition is called.
pub const OTHERWISE: &str = "Otherwise";

impl Way {
    /// Taken when none of the others fits.
    pub fn otherwise(&self) -> bool {
        self.when.trim().is_empty()
    }
}

impl Method {
    pub fn stage(&self, id: &str) -> Option<usize> {
        self.stages.iter().position(|s| s.id == id)
    }

    /// Does this stage pick one way on, instead of taking them all?
    pub fn chooses(&self, i: usize) -> bool {
        self.stages[i]
            .next
            .as_ref()
            .is_some_and(|w| w.iter().any(|w| !w.otherwise()))
    }

    /// The stages that can come straight after this one.
    pub fn after(&self, i: usize) -> Vec<usize> {
        match &self.stages[i].next {
            None => (i + 1 < self.stages.len())
                .then_some(i + 1)
                .into_iter()
                .collect(),
            Some(ways) => {
                let mut out: Vec<usize> = Vec::new();
                for t in ways
                    .iter()
                    .filter_map(|w| w.to.as_deref().and_then(|t| self.stage(t)))
                {
                    if !out.contains(&t) {
                        out.push(t);
                    }
                }
                out
            }
        }
    }

    /// The stages that lead straight to this one.
    pub fn before(&self, i: usize) -> Vec<usize> {
        (0..self.stages.len())
            .filter(|a| self.after(*a).contains(&i))
            .collect()
    }

    /// Everything that can come after `from`, not looking past `stop`.
    fn ahead(&self, from: usize, stop: Option<usize>) -> Vec<usize> {
        let mut seen = Vec::new();
        let mut todo = self.after(from);
        while let Some(i) = todo.pop() {
            if seen.contains(&i) {
                continue;
            }
            seen.push(i);
            if Some(i) != stop {
                todo.extend(self.after(i));
            }
        }
        seen
    }

    /// Can work go forward from `a` to `b`?
    pub fn reaches(&self, a: usize, b: usize) -> bool {
        a != b && self.ahead(a, None).contains(&b)
    }

    /// Is it anything but a straight line?
    pub fn is_graph(&self) -> bool {
        self.stages.iter().any(|s| s.next.is_some())
    }

    /// Stages that can be at work at the same time as this one.
    pub fn beside(&self, i: usize) -> Vec<usize> {
        (0..self.stages.len())
            .filter(|j| *j != i && !self.reaches(i, *j) && !self.reaches(*j, i))
            .filter(|j| {
                (0..self.stages.len()).any(|s| {
                    let ways = self.after(s);
                    !self.chooses(s)
                        && ways.iter().any(|a| {
                            (*a == i || self.reaches(*a, i))
                                && ways
                                    .iter()
                                    .any(|b| a != b && (*b == *j || self.reaches(*b, *j)))
                        })
                })
            })
            .collect()
    }

    /// Put the ways in order: known stages, no circles, every stage reached.
    /// A method drawn in another order than it runs in is put in running
    /// order, so "earlier in the list" always means "can come before".
    pub fn arrange(&mut self) -> Result<(), String> {
        let n = self.stages.len();
        for i in 0..n {
            self.tidy_ways(i)?;
        }
        if !self.is_graph() {
            return Ok(());
        }
        if (0..n).any(|i| self.after(i).iter().any(|t| *t <= i)) {
            self.sort()?;
        }
        for i in 1..n {
            if self.before(i).is_empty() {
                return Err(format!(
                    "Nothing leads to \"{}\". Draw a path to it, or take it out.",
                    self.stages[i].name
                ));
            }
        }
        for i in 0..n {
            let after = self.after(i);
            if !self.chooses(i) && after.len() > 1 {
                // One session can't be in two places at once.
                for t in after {
                    self.stages[t].session = Who::Fresh;
                }
            }
        }
        Ok(())
    }

    fn tidy_ways(&mut self, i: usize) -> Result<(), String> {
        let Some(mut ways) = self.stages[i].next.take() else {
            return Ok(());
        };
        let me = self.stages[i].name.clone();
        for w in &mut ways {
            w.when = w.when.trim().to_string();
            w.name = w.name.split_whitespace().collect::<Vec<_>>().join(" ");
            w.to = w.to.take().filter(|t| !t.trim().is_empty());
            if let Some(t) = &w.to {
                let to = self.stage(t).ok_or_else(|| {
                    format!("\"{me}\" goes on to \"{t}\", and there's no stage called that.")
                })?;
                if to == i {
                    return Err(format!(
                        "\"{me}\" can't lead to itself. To go round again, add a check after it that sends work back."
                    ));
                }
            }
        }
        let chooses = ways.iter().any(|w| !w.otherwise());
        if chooses {
            if ways.iter().filter(|w| w.otherwise()).count() > 1 {
                return Err(format!(
                    "\"{me}\" has two paths without a condition. Only one can be for everything else."
                ));
            }
            let mut names: Vec<String> = Vec::new();
            for w in &mut ways {
                if w.otherwise() {
                    w.name = OTHERWISE.into();
                } else if w.name.is_empty() {
                    w.name = match w.to.as_deref().and_then(|t| self.stage(t)) {
                        Some(t) => self.stages[t].name.clone(),
                        None => "Stop here".into(),
                    };
                }
                let low = w.name.to_lowercase();
                if names.contains(&low) {
                    return Err(format!(
                        "Two paths out of \"{me}\" are called \"{}\". Give each its own name.",
                        w.name
                    ));
                }
                names.push(low);
            }
        } else {
            // Side by side: the end isn't somewhere to go, and names say nothing.
            ways.retain(|w| w.to.is_some());
            for w in &mut ways {
                w.name.clear();
            }
        }
        let mut seen: Vec<&str> = Vec::new();
        for t in ways.iter().filter_map(|w| w.to.as_deref()) {
            if seen.contains(&t) {
                return Err(format!(
                    "Two paths lead from \"{me}\" to the same stage. Put them together in one."
                ));
            }
            seen.push(t);
        }
        if ways.len() > MAX_WAYS {
            return Err(format!("\"{me}\" can have up to {MAX_WAYS} paths."));
        }
        // What the list says anyway isn't written down.
        let following = self.stages.get(i + 1).map(|s| s.id.as_str());
        let plain = !chooses
            && match ways.as_slice() {
                [] => following.is_none(),
                [w] => w.to.as_deref() == following,
                _ => false,
            };
        self.stages[i].next = (!plain).then_some(ways);
        Ok(())
    }

    /// Running order, keeping the list's own order where it can.
    fn sort(&mut self) -> Result<(), String> {
        let n = self.stages.len();
        let after: Vec<Vec<usize>> = (0..n).map(|i| self.after(i)).collect();
        let mut order: Vec<usize> = Vec::new();
        while order.len() < n {
            let free = (0..n).find(|i| {
                !order.contains(i) && (0..n).all(|a| order.contains(&a) || !after[a].contains(i))
            });
            let Some(i) = free else {
                let stuck: Vec<String> = (0..n)
                    .filter(|i| self.in_circle(*i))
                    .map(|i| format!("\"{}\"", self.stages[i].name))
                    .collect();
                return Err(format!(
                    "The paths through {} go round in a circle with nothing to end it. Make one of them a check: it sends work back a set number of times.",
                    stuck.join(" and ")
                ));
            };
            order.push(i);
        }
        // Once stages move, "the one after it" has to be written down.
        for (i, to) in after.iter().enumerate() {
            if self.stages[i].next.is_none() {
                let ways = to
                    .iter()
                    .map(|t| Way {
                        to: Some(self.stages[*t].id.clone()),
                        ..Default::default()
                    })
                    .collect();
                self.stages[i].next = Some(ways);
            }
        }
        self.stages = order.iter().map(|i| self.stages[*i].clone()).collect();
        for i in 0..n {
            self.tidy_ways(i)?;
        }
        Ok(())
    }

    fn in_circle(&self, i: usize) -> bool {
        self.ahead(i, None).contains(&i)
    }

    /// Where a check sends work when it doesn't say, or says something that
    /// can't be: the last stage that leads to it.
    pub fn default_back(&self, check: usize) -> Option<usize> {
        self.before(check)
            .into_iter()
            .rev()
            .find(|b| self.loop_problem(*b, check).is_none())
    }

    /// Why work can't go back from `check` to `back`: it would start stages
    /// again that never come back to the check, and may still be at work.
    pub fn loop_problem(&self, back: usize, check: usize) -> Option<String> {
        let name = |i: usize| self.stages[i].name.as_str();
        if !self.reaches(back, check) {
            return Some(format!(
                "\"{}\" can't send work back to \"{}\": that stage doesn't lead to it.",
                name(check),
                name(back)
            ));
        }
        let mut region = self.ahead(back, Some(check));
        region.retain(|i| *i != check);
        region.push(back);
        for s in region {
            if self.chooses(s) || self.after(s).len() < 2 {
                continue;
            }
            if let Some(out) = self
                .ahead(s, Some(check))
                .into_iter()
                .find(|t| *t != check && !self.reaches(*t, check))
            {
                return Some(format!(
                    "\"{}\" sends work back to \"{}\", which would start \"{}\" again too, and that path never comes back to the check. Send it to a later stage, or let the paths join before the check.",
                    name(check),
                    name(back),
                    name(out)
                ));
            }
        }
        None
    }
}

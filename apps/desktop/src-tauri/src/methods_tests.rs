use super::*;

fn run_of(method: Method) -> Run {
    Run {
        id: "r1".into(),
        name: "A bag page".into(),
        idea: "A page for a bag".into(),
        folder: PathBuf::from("/tmp"),
        method: method.check().unwrap(),
        state: RunState::Running,
        why: None,
        steps: Vec::new(),
        spent: 0,
        limit_cents: None,
        main: None,
        created: 0,
        updated: 0,
    }
}

/// A method that's a straight line only ever goes on to one stage at a time.
trait Line {
    fn ended(&mut self, task: &str, out: Result<&str, &str>) -> Option<Begin>;
    fn yes(&mut self, pick: Option<usize>, note: &str) -> Result<Option<Begin>, String>;
    fn redo(&mut self, pick: Option<usize>, note: &str) -> Result<Begin, String>;
    fn unfinished(&self) -> Vec<usize>;
}

fn only(mut all: Vec<Begin>) -> Option<Begin> {
    assert!(all.len() < 2, "{all:?}");
    all.pop()
}

impl Line for Run {
    fn ended(&mut self, task: &str, out: Result<&str, &str>) -> Option<Begin> {
        only(self.turn_ended(task, out))
    }
    fn yes(&mut self, pick: Option<usize>, note: &str) -> Result<Option<Begin>, String> {
        self.approve(None, pick, None, note).map(only)
    }
    fn redo(&mut self, pick: Option<usize>, note: &str) -> Result<Begin, String> {
        self.change(None, pick, note).map(|b| only(b).unwrap())
    }
    fn unfinished(&self) -> Vec<usize> {
        let s = self.steps.last().unwrap();
        (0..s.copies.len())
            .filter(|k| s.copies[*k].state == CopyState::Failed)
            .collect()
    }
}

fn named(id: &str) -> Method {
    builtin().into_iter().find(|m| m.id == id).unwrap()
}

/// What `begin` does, without real sessions: new ones get new names.
fn play(r: &mut Run, b: Begin) -> Vec<String> {
    let n = r.method.stages[b.stage].angles.len().max(1);
    let tasks: Vec<(String, Option<String>)> = match &b.sessions {
        Some(ix) => ix
            .iter()
            .map(|i| {
                let c = &r.steps[b.from_step].copies[*i];
                (c.task.clone(), c.angle.clone())
            })
            .collect(),
        None => (0..n)
            .map(|i| (format!("t{}-{}-{i}", b.stage, b.round), None))
            .collect(),
    };
    r.steps[b.step].copies = tasks
        .iter()
        .map(|(t, a)| Copy {
            task: t.clone(),
            state: CopyState::Running,
            angle: a.clone(),
            output: String::new(),
            spent: 0,
            tree: None,
        })
        .collect();
    tasks.into_iter().map(|t| t.0).collect()
}

#[test]
fn the_built_in_methods_all_load_and_can_run() {
    let raw: Vec<Method> = serde_json::from_str(BUILTIN).unwrap();
    let ok = builtin();
    assert_eq!(raw.len(), ok.len());
    assert!(ok.len() >= 12);
    for (a, b) in raw.iter().zip(&ok) {
        assert_eq!(a, b, "{} was changed by the check", a.name);
        for s in &a.stages {
            assert!(!s.why.is_empty(), "{} / {}", a.name, s.name);
            if s.angles.len() > 1 {
                assert!(s.brief.contains("{angle}"), "{} / {}", a.name, s.name);
            }
        }
    }
}

#[test]
fn spec_first_waits_for_you_loops_with_the_check_and_ends() {
    let mut r = run_of(named("spec-first"));
    let b = r.first();
    let spec = play(&mut r, b);
    assert_eq!(r.ended(&spec[0], Ok("The spec")), None);
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Gate)));

    // The plan goes on in the session that wrote the spec.
    let b = r.yes(None, "Keep it small").unwrap().unwrap();
    assert_eq!((b.stage, b.sessions.clone()), (1, Some(vec![0])));
    assert_eq!(play(&mut r, b), spec);
    r.ended(&spec[0], Ok("The plan"));
    let b = r.yes(None, "").unwrap().unwrap();
    assert_eq!((b.stage, b.sessions.clone()), (2, None));

    // The builder is new and gets both results and the user's note.
    let brief = r.brief(&b, 0, None, false);
    for want in ["A page for a bag", "The spec", "The plan", "Keep it small"] {
        assert!(brief.contains(want), "{want}");
    }
    let build = play(&mut r, b);
    let b = r.ended(&build[0], Ok("Built")).unwrap();
    assert_eq!(b.stage, 3);
    let check = play(&mut r, b);

    // Sent back: the same builder, then a new checker.
    let b = r
        .ended(&check[0], Ok("1. No title\n\n**VERDICT: fix**"))
        .unwrap();
    assert_eq!(
        (b.stage, b.round, b.sessions.clone()),
        (2, 2, Some(vec![0]))
    );
    assert!(r.brief(&b, 0, Some(&build[0]), false).contains("No title"));
    assert_eq!(play(&mut r, b), build);
    let b = r.ended(&build[0], Ok("Fixed")).unwrap();
    assert_eq!((b.stage, b.round, b.sessions.clone()), (3, 2, None));
    let check2 = play(&mut r, b);
    assert_ne!(check, check2);
    assert_eq!(r.ended(&check2[0], Ok("All good.\nVERDICT: pass")), None);
    assert_eq!(r.state, RunState::Done);
}

#[test]
fn a_check_that_never_passes_asks_you_instead_of_going_round_forever() {
    let mut r = run_of(named("explore-plan-build"));
    let mut next = Some(r.first());
    let mut turns = 0;
    while let Some(b) = next.take() {
        turns += 1;
        assert!(turns < 20);
        let stage = b.stage;
        let t = play(&mut r, b);
        let say = if stage == 3 {
            "Broken\nVERDICT: fix"
        } else {
            "ok"
        };
        next = r.ended(&t[0], Ok(say));
        if r.why == Some(Why::Gate) {
            next = r.yes(None, "").unwrap();
        }
    }
    assert_eq!(r.why, Some(Why::Rounds));
    assert_eq!(r.steps.iter().filter(|s| s.stage == 3).count(), 2);
    // One more go, with the user's own words added.
    let mut again = r.clone();
    let b = again.redo(None, "Try the simple way").unwrap();
    let Message::Fix(f) = &b.message else {
        panic!()
    };
    assert!(f.contains("Broken") && f.contains("Try the simple way"));
    // Or the user takes it as it is.
    assert_eq!(r.yes(None, "").unwrap(), None);
    assert_eq!(r.state, RunState::Done);
}

#[test]
fn takes_need_a_pick_and_the_picked_session_finishes_it() {
    let mut r = run_of(named("takes"));
    let b = r.first();
    assert!(r.brief(&b, 1, None, false).contains("takes/b/"));
    let t = play(&mut r, b);
    assert_eq!(t.len(), 3);
    r.ended(&t[2], Ok("C"));
    assert_eq!(r.state, RunState::Running);
    r.ended(&t[0], Ok("A"));
    r.ended(&t[1], Ok("B"));
    assert_eq!(r.why, Some(Why::Gate));
    assert!(r.yes(None, "").is_err());
    let b = r.yes(Some(1), "").unwrap().unwrap();
    assert_eq!(b.sessions, Some(vec![1]));
    assert_eq!(play(&mut r, b), vec![t[1].clone()]);
    // Only the picked take is passed on from here.
    let m = r.material(2, None);
    assert!(!m.contains("\nA\n") && m.contains("\nB\n"));
    // Finish has its own yes, but not again while the polish check loops.
    r.ended(&t[1], Ok("Finished"));
    assert_eq!(r.why, Some(Why::Gate));
    let b = r.yes(None, "").unwrap().unwrap();
    let polish = play(&mut r, b);
    let b = r
        .ended(&polish[0], Ok("Low contrast\nVERDICT: fix"))
        .unwrap();
    assert_eq!(b.stage, 1);
    play(&mut r, b);
    assert_eq!(r.ended(&t[1], Ok("Fixed")).unwrap().stage, 2);
}

#[test]
fn three_critics_all_have_to_pass() {
    let mut r = run_of(named("critics"));
    let b = r.first();
    let maker = play(&mut r, b);
    let b = r.ended(&maker[0], Ok("Made")).unwrap();
    let c = play(&mut r, b);
    r.ended(&c[0], Ok("VERDICT: pass"));
    r.ended(&c[1], Ok("Leaks a key\nVERDICT: fix"));
    let b = r.ended(&c[2], Ok("VERDICT: pass")).unwrap();
    let Message::Fix(f) = &b.message else {
        panic!()
    };
    assert!(f.contains("Leaks a key") && !f.to_lowercase().contains("verdict: pass"));
}

#[test]
fn a_question_or_a_failure_waits_and_carries_on() {
    let mut r = run_of(named("critics"));
    let b = r.first();
    let t = play(&mut r, b);
    r.ended(&t[0], Ok("Stuck.\nNEEDS: which folder?"));
    assert_eq!(r.why, Some(Why::Needs));
    // The user answers in the session; its next turn moves the run on.
    assert!(r.ended(&t[0], Ok("Done")).is_some());

    let mut r = run_of(named("critics"));
    let b = r.first();
    let t = play(&mut r, b);
    assert_eq!(r.ended(&t[0], Err("stopped")), None);
    assert_eq!(r.why, Some(Why::Failed));
    assert_eq!(r.unfinished(), vec![0]);
    // Someone else's session changes nothing.
    assert_eq!(r.ended("other", Ok("hi")), None);
}

#[test]
fn a_talk_at_the_gate_updates_the_result_without_going_on() {
    let mut r = run_of(named("spec-first"));
    let b = r.first();
    let t = play(&mut r, b);
    r.ended(&t[0], Ok("One"));
    assert_eq!(r.ended(&t[0], Ok("Two")), None);
    assert_eq!(r.why, Some(Why::Gate));
    assert_eq!(r.steps[0].copies[0].output, "Two");
    // Changes stay in the same session and come back to the gate.
    assert!(r.redo(None, " ").is_err());
    let b = r.redo(None, "Shorter").unwrap();
    assert_eq!(
        (b.stage, b.round, b.sessions.clone()),
        (0, 2, Some(vec![0]))
    );
    assert!(r.brief(&b, 0, Some(&t[0]), false).contains("Shorter"));
}

#[test]
fn a_loop_can_take_a_new_session_each_round() {
    let mut r = run_of(named("until-done"));
    let b = r.first();
    let t = play(&mut r, b);
    r.ended(&t[0], Ok("Line set"));
    let b = r.yes(None, "").unwrap().unwrap();
    let w = play(&mut r, b);
    let b = r.ended(&w[0], Ok("Three done")).unwrap();
    let c = play(&mut r, b);
    let b = r.ended(&c[0], Ok("Nine left\nVERDICT: fix")).unwrap();
    assert_eq!((b.stage, b.sessions.clone()), (1, None));
    let text = r.brief(&b, 0, None, false);
    assert!(text.contains("PROGRESS.md") && text.contains("Nine left"));
}

#[test]
fn closing_the_app_pauses_a_run() {
    let mut r = run_of(named("critics"));
    let b = r.first();
    play(&mut r, b);
    r.found_after_restart();
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Closed)));
    assert_eq!(r.unfinished(), vec![0]);
}

#[test]
fn markers_are_found_through_markdown_and_not_in_the_middle_of_a_sentence() {
    assert_eq!(verdict("x\n\n**VERDICT:** pass"), Some(true));
    assert_eq!(verdict("- Verdict: FIX, two things"), Some(false));
    assert_eq!(verdict("the verdict: pass was wrong"), None);
    assert_eq!(verdict("VERDICT: maybe"), None);
    assert_eq!(needs("ok\nNEEDS: a name?"), Some("a name?"));
    assert_eq!(needs("NEEDS: none"), None);
    assert_eq!(needs("é"), None);
}

#[test]
fn a_method_is_checked_and_filled_in() {
    let m = |stages: Vec<Stage>| Method {
        name: "My Way!".into(),
        stages,
        ..Default::default()
    };
    let s = |name: &str| Stage {
        name: name.into(),
        brief: "Do it".into(),
        ..Default::default()
    };
    assert!(m(vec![]).check().is_err());
    assert!(m(vec![Stage {
        brief: "  ".into(),
        ..s("A")
    }])
    .check()
    .is_err());
    let check = Stage {
        gate: Gate::Check,
        session: Who::Previous,
        back_to: Some("nowhere".into()),
        ..s("Look")
    };
    assert!(m(vec![check.clone()]).check().is_err());
    let ok = m(vec![s("Make"), s("Make"), check]).check().unwrap();
    assert_eq!(ok.id, "my-way");
    assert_eq!(ok.stages[1].id, "stage-2");
    assert_eq!(ok.stages[2].back_to.as_deref(), Some("stage-2"));
    assert_eq!((ok.stages[2].rounds, ok.stages[2].session), (1, Who::Fresh));
}

#[test]
fn a_skill_says_where_to_stop_and_never_replaces_someone_elses() {
    let m = named("takes");
    let text = m.as_skill();
    assert!(text.starts_with("---\nname: takes\ndescription: \""));
    assert!(text.contains("Start 3 subagents"));
    assert_eq!(text.matches("**Stop here.**").count(), 2);
    assert!(text.contains("go back to stage 2"));
    assert!(!text.contains("{angle}") && !text.contains("{letter}"));

    let dir = tempfile::tempdir().unwrap();
    let f = write_skill(&m, dir.path()).unwrap();
    write_skill(&m, dir.path()).unwrap();
    std::fs::write(&f, "mine").unwrap();
    assert!(write_skill(&m, dir.path()).is_err());
    assert_eq!(std::fs::read_to_string(&f).unwrap(), "mine");
}

#[test]
fn project_methods_load_and_runs_survive_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = project_dir(dir.path());
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(
        p.join("house-style.json"),
        r#"{"name":"House style","stages":[{"name":"Go","brief":"Do it"}]}"#,
    )
    .unwrap();
    std::fs::write(p.join("broken.json"), "{").unwrap();
    let got = read_methods(&p, Source::Project);
    assert_eq!(got.len(), 1);
    assert_eq!(
        (got[0].id.as_str(), got[0].source),
        ("house-style", Source::Project)
    );

    let mut r = run_of(named("critics"));
    let b = r.first();
    play(&mut r, b);
    std::fs::create_dir_all(dir.path().join("runs")).unwrap();
    std::fs::write(run_file(dir.path(), &r.id), serde_json::to_vec(&r).unwrap()).unwrap();
    let back = load_runs(dir.path());
    assert_eq!(back.0["r1"].why, Some(Why::Closed));
}

// ---- Graphs ----

fn st(id: &str, next: &[(&str, &str, &str)]) -> Stage {
    let ways: Vec<Way> = next
        .iter()
        .map(|(name, when, to)| Way {
            name: (*name).into(),
            when: (*when).into(),
            to: Some((*to).to_string()).filter(|t| !t.is_empty()),
        })
        .collect();
    Stage {
        id: id.into(),
        name: id.into(),
        brief: format!("Do {id}"),
        next: (!ways.is_empty()).then_some(ways),
        ..Default::default()
    }
}

fn graph(stages: Vec<Stage>) -> Method {
    Method {
        name: "G".into(),
        stages,
        ..Default::default()
    }
}

fn names(r: &Run, all: &[Begin]) -> Vec<String> {
    all.iter()
        .map(|b| r.method.stages[b.stage].id.clone())
        .collect()
}

/// Start these stages and say which session has which.
fn go(r: &mut Run, all: Vec<Begin>) -> Vec<(String, String)> {
    all.into_iter()
        .map(|b| {
            let name = r.method.stages[b.stage].id.clone();
            let t = play(r, b);
            (name, t[0].clone())
        })
        .collect()
}

fn triage() -> Method {
    graph(vec![
        st(
            "look",
            &[
                ("Bug", "something is broken", "fix"),
                ("Bug report only", "it's a report", ""),
                ("", "", "build"),
            ],
        ),
        st("fix", &[("", "", "ship")]),
        st("build", &[]),
        st("ship", &[]),
    ])
}

#[test]
fn a_choice_takes_one_path_and_a_join_never_waits_for_the_other() {
    let mut r = run_of(triage());
    let b = r.first();
    let text = r.brief(&b, 0, None, false);
    assert!(text.contains("PATH:") && text.contains("Bug: something is broken"));
    assert!(text.contains("Otherwise: none of the others fits"));
    let t = play(&mut r, b);
    let next = r.turn_ended(
        &t[0],
        Ok("Seen.\n\n**PATH: Bug**, because the page crashes."),
    );
    assert_eq!(names(&r, &next), ["fix"]);
    assert_eq!(r.steps[0].way.as_deref(), Some("Bug"));
    assert_eq!(r.steps[0].because.as_deref(), Some("the page crashes."));
    let t = go(&mut r, next);
    let next = r.turn_ended(&t[0].1, Ok("Fixed"));
    assert_eq!(names(&r, &next), ["ship"]);
    let t = go(&mut r, next);
    assert!(r.turn_ended(&t[0].1, Ok("Shipped")).is_empty());
    assert_eq!(r.state, RunState::Done);
    assert_eq!(r.steps.len(), 3);
}

#[test]
fn a_path_can_end_the_run_and_the_longest_name_wins() {
    let mut r = run_of(triage());
    let b = r.first();
    let t = play(&mut r, b);
    assert!(r
        .turn_ended(&t[0], Ok("PATH: bug report only - nothing to do"))
        .is_empty());
    assert_eq!(r.state, RunState::Done);
    assert_eq!(r.steps[0].way.as_deref(), Some("Bug report only"));
    assert_eq!(r.steps[0].because.as_deref(), Some("nothing to do"));
}

#[test]
fn an_answer_that_fits_no_path_takes_the_one_for_everything_else_or_asks() {
    for say in ["No idea", "PATH: Bugs, many", "PATH: Marketing"] {
        let mut r = run_of(triage());
        let b = r.first();
        let t = play(&mut r, b);
        let next = r.turn_ended(&t[0], Ok(say));
        assert_eq!(names(&r, &next), ["build"], "{say}");
        assert!(r.steps[0].because.is_some());
    }
    // Without one for everything else, the user picks.
    let mut m = triage();
    m.stages[0].next.as_mut().unwrap().pop();
    m.stages[1].next = Some(vec![
        Way {
            name: "More".into(),
            when: "there's more".into(),
            to: Some("build".into()),
        },
        Way {
            name: "Enough".into(),
            when: "that's all".into(),
            to: Some("ship".into()),
        },
    ]);
    let mut r = run_of(m);
    let b = r.first();
    let t = play(&mut r, b);
    assert!(r.turn_ended(&t[0], Ok("Hm")).is_empty());
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Path)));
    assert!(r.clone().approve(None, None, None, "").is_err());
    assert!(r.clone().approve(None, None, Some("Nope"), "").is_err());
    let next = r.approve(None, None, Some("bug"), "").unwrap();
    assert_eq!(names(&r, &next), ["fix"]);
    assert_eq!(r.steps[0].because.as_deref(), Some("You chose it."));
}

fn side_by_side() -> Method {
    graph(vec![
        st("plan", &[("", "", "api"), ("", "", "ui")]),
        st("api", &[("", "", "tests")]),
        st("tests", &[("", "", "join")]),
        st("ui", &[]),
        st("join", &[]),
    ])
}

#[test]
fn side_by_side_stages_start_together_and_the_join_waits_for_both() {
    let mut r = run_of(side_by_side());
    let b = r.first();
    let t = play(&mut r, b);
    let next = r.turn_ended(&t[0], Ok("Plan"));
    assert_eq!(names(&r, &next), ["api", "ui"]);
    assert!(r
        .brief(&next[0], 0, None, false)
        .contains("Other sessions may be at work"));
    let t = go(&mut r, next);
    // The short path is done first; the join isn't.
    assert!(r.turn_ended(&t[1].1, Ok("UI done")).is_empty());
    assert_eq!(r.state, RunState::Running);
    let next = r.turn_ended(&t[0].1, Ok("API done"));
    assert_eq!(names(&r, &next), ["tests"]);
    let t = go(&mut r, next);
    let next = r.turn_ended(&t[0].1, Ok("Tests done"));
    assert_eq!(names(&r, &next), ["join"]);
    assert_eq!(r.steps[next[0].step].from.len(), 2);
    let text = r.brief(&next[0], 0, None, false);
    for want in ["Plan", "UI done", "API done", "Tests done"] {
        assert!(text.contains(want), "{want}");
    }
    // A stage beside another doesn't see that one's work.
    let ui = r.steps.iter().position(|s| s.stage == 3).unwrap();
    assert!(!r.brief(&r.begin_of(ui), 0, None, false).contains("API done"));
}

#[test]
fn a_failed_path_holds_the_join_until_you_retry_or_go_on_without_it() {
    let mut r = run_of(side_by_side());
    let b = r.first();
    let t = play(&mut r, b);
    let next = r.turn_ended(&t[0], Ok("Plan"));
    let t = go(&mut r, next);
    assert!(r.turn_ended(&t[1].1, Err("crashed")).is_empty());
    // The other path carries on by itself while this one waits.
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Failed)));
    let next = r.turn_ended(&t[0].1, Ok("API done"));
    assert_eq!(names(&r, &next), ["tests"]);
    let t2 = go(&mut r, next);
    assert!(r.turn_ended(&t2[0].1, Ok("Tests done")).is_empty());
    assert_eq!(r.why, Some(Why::Failed));

    let mut without = r.clone();
    let next = without.skip(None).unwrap();
    assert_eq!(names(&without, &next), ["join"]);
    assert!(without
        .brief(&next[0], 0, None, false)
        .contains("the user went on without it"));
    // Or its session gets there after all.
    let next = r.turn_ended(&t[1].1, Ok("UI done"));
    assert_eq!(names(&r, &next), ["join"]);
}

#[test]
fn the_only_path_left_cant_be_left_out() {
    let mut r = run_of(named("critics"));
    let b = r.first();
    let t = play(&mut r, b);
    r.turn_ended(&t[0], Err("crashed"));
    assert!(r.skip(None).is_err());
}

#[test]
fn a_gate_waits_on_every_path_and_two_at_once_need_naming() {
    let mut m = side_by_side();
    m.stages[1].gate = Gate::You;
    m.stages[3].gate = Gate::You;
    let mut r = run_of(m);
    let b = r.first();
    let t = play(&mut r, b);
    let next = r.turn_ended(&t[0], Ok("Plan"));
    let t = go(&mut r, next);
    r.turn_ended(&t[0].1, Ok("API"));
    r.turn_ended(&t[1].1, Ok("UI"));
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Gate)));
    assert!(r
        .approve(None, None, None, "")
        .unwrap_err()
        .contains("More than one"));
    let next = r.approve(Some(1), None, None, "").unwrap();
    assert_eq!(names(&r, &next), ["tests"]);
    // Still waiting for the other one, though this path works on.
    go(&mut r, next);
    assert_eq!(r.why, Some(Why::Gate));
    assert!(r.approve(Some(1), None, None, "").is_err());
    assert!(r.approve(None, None, None, "").unwrap().is_empty());
}

#[test]
fn a_gate_shows_the_path_it_would_take_and_you_can_pick_another() {
    let mut m = triage();
    m.stages[0].gate = Gate::You;
    let mut r = run_of(m);
    let b = r.first();
    let t = play(&mut r, b);
    assert!(r.turn_ended(&t[0], Ok("PATH: Bug, it crashes")).is_empty());
    assert_eq!(r.why, Some(Why::Gate));
    assert_eq!(r.steps[0].took, [1]);
    let mut same = r.clone();
    let next = same.approve(None, None, Some("Bug"), "").unwrap();
    assert_eq!(names(&same, &next), ["fix"]);
    assert_eq!(same.steps[0].because.as_deref(), Some("it crashes"));
    let next = r.approve(None, None, Some("Otherwise"), "").unwrap();
    assert_eq!(names(&r, &next), ["build"]);
    assert_eq!(r.steps[0].because.as_deref(), Some("You chose it."));
}

/// make > check (> make again), beside another path, then a join.
fn loop_beside() -> Method {
    let mut check = st("check", &[("", "", "join")]);
    check.gate = Gate::Check;
    check.back_to = Some("make".into());
    check.rounds = 2;
    graph(vec![
        st("plan", &[("", "", "make"), ("", "", "write")]),
        st("make", &[]),
        check,
        st("write", &[]),
        st("join", &[]),
    ])
}

#[test]
fn a_loop_in_one_path_stops_and_the_join_waits_for_it() {
    let mut r = run_of(loop_beside());
    let b = r.first();
    let t = play(&mut r, b);
    let next = r.turn_ended(&t[0], Ok("Plan"));
    let t = go(&mut r, next);
    assert!(r.turn_ended(&t[1].1, Ok("Written")).is_empty());
    let make = t[0].1.clone();
    let mut next = r.turn_ended(&make, Ok("Made"));
    let c = go(&mut r, next);
    next = r.turn_ended(&c[0].1, Ok("Bad\nVERDICT: fix"));
    assert_eq!(names(&r, &next), ["make"]);
    assert_eq!(next[0].sessions, Some(vec![0]));
    go(&mut r, next);
    next = r.turn_ended(&make, Ok("Made again"));
    assert_eq!(names(&r, &next), ["check"]);
    let c = go(&mut r, next);
    let mut stuck = r.clone();
    assert!(stuck
        .turn_ended(&c[0].1, Ok("Still bad\nVERDICT: fix"))
        .is_empty());
    assert_eq!(stuck.why, Some(Why::Rounds));
    next = r.turn_ended(&c[0].1, Ok("VERDICT: pass"));
    assert_eq!(names(&r, &next), ["join"]);
}

#[test]
fn a_run_stops_starting_things_at_its_limit_and_goes_on_when_its_raised() {
    let mut m = side_by_side();
    m.limit_cents = Some(100);
    let mut r = run_of(m);
    let b = r.first();
    assert_eq!(r.limit_cents, Some(100));
    let t = play(&mut r, b);
    r.used(&t[0], 400_000);
    let next = r.turn_ended(&t[0], Ok("Plan"));
    let t = go(&mut r, next);
    // What's left is shared by the two at work.
    assert!((r.share().unwrap() - 0.30).abs() < 1e-9);
    r.used(&t[0].1, 700_000);
    assert!(r.turn_ended(&t[0].1, Ok("API")).is_empty());
    // The other one still works; nothing new starts.
    assert_eq!(r.state, RunState::Running);
    assert!(r.turn_ended(&t[1].1, Ok("UI")).is_empty());
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Cost)));
    assert!(r.set_limit(Some(100)).is_err());
    r.set_limit(Some(300)).unwrap();
    let next = r.flow();
    assert_eq!(names(&r, &next), ["tests"]);
    assert_eq!(r.steps[1].copies[0].spent, 700_000);

    // One that was stopped in the middle of a turn waits for the same.
    let t = go(&mut r, next);
    r.turn_ended(&t[0].1, Err(AT_LIMIT));
    assert_eq!(r.why, Some(Why::Cost));
}

#[test]
fn closing_the_app_in_the_middle_of_two_paths_pauses_both() {
    let mut r = run_of(side_by_side());
    let b = r.first();
    let t = play(&mut r, b);
    let next = r.turn_ended(&t[0], Ok("Plan"));
    // Closed after one got its session and before the other did.
    let api = next[0].clone();
    let ui = next[1].step;
    play(&mut r, api);
    let mut r: Run = serde_json::from_slice(&serde_json::to_vec(&r).unwrap()).unwrap();
    r.found_after_restart();
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Closed)));
    assert_eq!(r.broken(), [1, 2]);
    assert_eq!(r.begin_of(ui).stage, 3);
}

#[test]
fn a_picked_up_run_takes_the_same_stages_as_one_never_closed() {
    // Every stop on the way, saved and loaded, ends the same.
    let mut r = run_of(loop_beside());
    let mut at_work = {
        let b = r.first();
        go(&mut r, vec![b])
    };
    let mut seen = Vec::new();
    let mut fixed = false;
    while let Some((stage, task)) = at_work.pop() {
        r = serde_json::from_slice(&serde_json::to_vec(&r).unwrap()).unwrap();
        let say = match stage.as_str() {
            "check" if !fixed => {
                fixed = true;
                "VERDICT: fix"
            }
            "check" => "VERDICT: pass",
            _ => "ok",
        };
        seen.push(stage);
        let next = r.turn_ended(&task, Ok(say));
        at_work.extend(go(&mut r, next));
    }
    assert_eq!(r.state, RunState::Done);
    assert_eq!(
        seen,
        ["plan", "write", "make", "check", "make", "check", "join"]
    );
}

#[test]
fn every_built_in_method_ends_whatever_the_sessions_say() {
    // A small fixed shuffle, so a failure can be found again.
    let mut seed = 7u64;
    let mut roll = |n: u64| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    let mut all = builtin();
    all.extend([
        triage().check().unwrap(),
        side_by_side().check().unwrap(),
        loop_beside().check().unwrap(),
    ]);
    for m in all {
        for _ in 0..60 {
            let mut r = run_of(m.clone());
            let b = r.first();
            let mut busy = play(&mut r, b);
            let mut turns = 0;
            while !r.over() {
                turns += 1;
                assert!(turns < 3000, "{} never ends", m.name);
                let next = if let Some(i) = (!busy.is_empty()).then(|| roll(busy.len() as u64)) {
                    let t = busy.remove(i as usize);
                    match roll(12) {
                        0 => r.turn_ended(&t, Err("crashed")),
                        1 => r.turn_ended(&t, Ok("NEEDS: what?")),
                        2..=4 => r.turn_ended(&t, Ok("Bad\nVERDICT: fix")),
                        _ => {
                            let ways: Vec<String> = r.method.stages
                                [r.steps[r.step_of(&t).unwrap()].stage]
                                .next
                                .iter()
                                .flatten()
                                .map(|w| w.name.clone())
                                .collect();
                            let name = match ways.len() {
                                0 => String::new(),
                                n => ways[roll(n as u64) as usize].clone(),
                            };
                            r.turn_ended(&t, Ok(&format!("ok\nPATH: {name}\nVERDICT: pass")))
                        }
                    }
                } else {
                    // Nothing at work: then something must wait for the user,
                    // and there must be a way on.
                    let i = r
                        .steps
                        .iter()
                        .position(|s| s.open && s.why.is_some())
                        .unwrap_or_else(|| panic!("{} is stuck: {:?}", m.name, r.steps));
                    let path = r.method.stages[r.steps[i].stage]
                        .next
                        .iter()
                        .flatten()
                        .map(|w| w.name.clone())
                        .next();
                    match r.steps[i].why {
                        Some(Why::Failed | Why::Needs) => {
                            let t = r.steps[i]
                                .copies
                                .iter()
                                .find(|c| matches!(c.state, CopyState::Failed | CopyState::Needs))
                                .unwrap()
                                .task
                                .clone();
                            r.turn_ended(&t, Ok("VERDICT: pass"))
                        }
                        _ => r.approve(Some(i), Some(0), path.as_deref(), "").unwrap(),
                    }
                };
                for b in next {
                    // No session is ever given two jobs at once.
                    let new = play(&mut r, b);
                    for t in &new {
                        assert!(!busy.contains(t), "{}: {t} is busy", m.name);
                    }
                    busy.extend(new);
                }
                assert!(r.steps.len() <= MAX_STEPS + r.method.stages.len());
            }
        }
    }
}

#[test]
fn drawings_that_cant_end_or_never_start_are_refused_in_plain_words() {
    let err = |m: Method| m.check().unwrap_err();
    // A circle without a check.
    let e = err(graph(vec![
        st("a", &[("", "", "b")]),
        st("b", &[("Again", "more to do", "a"), ("", "", "c")]),
        st("c", &[]),
    ]));
    assert!(e.contains("circle") && e.contains("\"a\" and \"b\""), "{e}");
    let e = err(graph(vec![st("a", &[("", "", "a")]), st("b", &[])]));
    assert!(e.contains("can't lead to itself"), "{e}");
    let e = err(graph(vec![
        st("a", &[("", "", "c")]),
        st("b", &[]),
        st("c", &[]),
    ]));
    assert!(e.contains("Nothing leads to \"b\""), "{e}");
    let e = err(graph(vec![st("a", &[("", "", "zzz")])]));
    assert!(e.contains("no stage called that"), "{e}");
    let e = err(graph(vec![
        st("a", &[("X", "one", "b"), ("x", "two", "c")]),
        st("b", &[]),
        st("c", &[]),
    ]));
    assert!(e.contains("its own name"), "{e}");
}

#[test]
fn a_check_only_sends_work_back_where_it_comes_round_again() {
    // plan starts two paths; the check on one of them can't restart both.
    let mut m = loop_beside();
    m.stages[2].back_to = Some("plan".into());
    let mut joined = m.clone();
    let e = m.check().unwrap_err();
    assert!(e.contains("\"write\" again too"), "{e}");
    // After the join it can.
    joined.stages[2].gate = Gate::None;
    joined.stages[2].back_to = None;
    joined.stages[4].gate = Gate::Check;
    joined.stages[4].back_to = Some("plan".into());
    let m = joined.check().unwrap();
    assert_eq!(m.stages[4].back_to.as_deref(), Some("plan"));
    // Another path than its own is no place either: the stage before is.
    let mut m = loop_beside();
    m.stages[2].back_to = Some("write".into());
    assert_eq!(
        m.check().unwrap().stages[2].back_to.as_deref(),
        Some("make")
    );
}

#[test]
fn stages_drawn_in_another_order_are_put_in_running_order() {
    let m = graph(vec![
        st("a", &[("", "", "c")]),
        st("b", &[("", "", "d")]),
        st("c", &[("", "", "b")]),
        st("d", &[]),
    ])
    .check()
    .unwrap();
    let ids: Vec<&str> = m.stages.iter().map(|s| s.id.as_str()).collect();
    assert_eq!(ids, ["a", "c", "b", "d"]);
    // And it turned out to be a straight line after all.
    assert!(!m.is_graph());
}

#[test]
fn methods_from_a_folder_cant_loosen_what_needs_your_yes() {
    let mut m = graph(vec![st("a", &[])]);
    m.stages[0].allow = vec!["git push".into()];
    m.stages[0].level = Some(Level::Autonomous);
    m.source = Source::Project;
    let mut mine = m.clone();
    mine.source = Source::Mine;
    let m = m.check().unwrap().tightened(Level::Ask);
    assert!(m.stages[0].allow.is_empty());
    assert_ne!(m.stages[0].level, Some(Level::Autonomous));
    let mine = mine.check().unwrap().tightened(Level::Ask);
    assert_eq!(mine.stages[0].allow, ["git push"]);
}

#[test]
fn a_graph_as_a_skill_says_where_each_path_goes() {
    let mut m = triage();
    m.limit_cents = Some(250);
    let t = m.check().unwrap().as_skill();
    assert!(
        t.contains("- Bug, when something is broken: go to stage 2 (fix)."),
        "{t}"
    );
    assert!(t.contains("- Bug report only, when it's a report: end here."));
    assert!(t.contains("- Otherwise, when none of the others fits: go to stage 3 (build)."));
    assert!(t.contains("$2.50"));
    let t = side_by_side().check().unwrap().as_skill();
    assert!(
        t.contains("start stage 2 (api) and stage 4 (ui) at the same time"),
        "{t}"
    );
    assert!(
        t.contains("Start this when stage 3 (tests) and stage 4 (ui) are finished."),
        "{t}"
    );
}

fn old_run(json: &str) -> Run {
    let mut r: Run = serde_json::from_str(json).unwrap();
    r.found_after_restart();
    r
}

#[test]
fn runs_saved_before_there_were_paths_carry_on() {
    // Written by the version before this one.
    let mut r = old_run(include_str!("../methods/old/waiting.json"));
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Gate)));
    let next = r.approve(None, None, None, "").unwrap();
    assert_eq!(names(&r, &next), ["build"]);

    // Closed in the middle of the second build, after a check.
    let mut r = old_run(include_str!("../methods/old/fixing.json"));
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Closed)));
    let at = r.steps.len() - 1;
    assert_eq!(r.broken(), [at]);
    assert!(matches!(r.begin_of(at).message, Message::Fix(_)));
    let task = r.steps[at].copies[0].task.clone();
    let next = r.turn_ended(&task, Ok("Fixed"));
    assert_eq!(r.method.stages[next[0].stage].gate, Gate::Check);
    let t = go(&mut r, next);
    r.turn_ended(&t[0].1, Ok("VERDICT: pass"));
    assert_eq!(r.state, RunState::Done);

    let r = old_run(include_str!("../methods/old/done.json"));
    assert_eq!(r.state, RunState::Done);
    assert!(r.steps.iter().all(|s| !s.open));
    assert!(r.steps[..r.steps.len() - 1]
        .iter()
        .all(|s| s.took.len() == 1));
}

#[test]
fn methods_without_paths_are_saved_the_way_they_always_were() {
    let m = named("spec-first");
    let v = serde_json::to_value(&m).unwrap();
    for s in v["stages"].as_array().unwrap() {
        for k in ["next", "effort", "level", "off", "allow", "skills"] {
            assert!(s.get(k).is_none(), "{k}");
        }
    }
    assert!(v.get("limitCents").is_none());
}

#[test]
fn work_from_before_a_loop_went_round_isnt_passed_on_as_new() {
    let mut check = st("check", &[]);
    check.gate = Gate::Check;
    check.back_to = Some("look".into());
    check.rounds = 3;
    let mut r = run_of(graph(vec![
        st(
            "look",
            &[("Bug", "it's broken", "fix"), ("New", "it's new", "build")],
        ),
        st("fix", &[("", "", "check")]),
        st("build", &[("", "", "check")]),
        check,
        st("ship", &[]),
    ]));
    let b = r.first();
    let t = play(&mut r, b);
    let next = r.turn_ended(&t[0], Ok("PATH: Bug"));
    let f = go(&mut r, next);
    assert_eq!(f[0].0, "fix");
    let next = r.turn_ended(&f[0].1, Ok("Patched"));
    assert!(!r.material(3, None).contains("sent back"));
    let c = go(&mut r, next);
    let next = r.turn_ended(&c[0].1, Ok("It's not a bug\nVERDICT: fix"));
    let l = go(&mut r, next);
    let next = r.turn_ended(&l[0].1, Ok("PATH: New"));
    let b = go(&mut r, next);
    assert_eq!(b[0].0, "build");
    r.turn_ended(&b[0].1, Ok("Built"));
    let said = r.material(3, None);
    assert!(
        said.contains("fix (from before the work was sent back"),
        "{said}"
    );
    assert!(
        said.contains("\nbuild:\n") && said.contains("\nlook:\n"),
        "{said}"
    );
}

#[test]
fn a_talk_after_the_run_isnt_held_to_its_limit_or_counted_in_it() {
    let mut r = run_of(graph(vec![st("a", &[]), st("b", &[])]));
    let b = r.first();
    let a = play(&mut r, b)[0].clone();
    assert!(r.has_at_work(&a));
    r.used(&a, 5);
    let next = r.turn_ended(&a, Ok("Done"));
    assert!(!r.has_at_work(&a));
    let b = go(&mut r, next)[0].1.clone();
    r.turn_ended(&b, Ok("Done"));
    assert!(r.over());
    r.used(&b, 7);
    assert_eq!(r.spent, 5);
}

fn tree(name: &str) -> crate::copies::Tree {
    crate::copies::Tree {
        dir: PathBuf::from("/tmp/wt").join(name),
        cwd: PathBuf::from("/tmp/wt").join(name),
        ..Default::default()
    }
}

#[test]
fn work_from_a_copy_goes_into_the_folder_once_the_stage_is_done() {
    let mut takes = st("takes", &[]);
    takes.angles = vec!["one".into(), "two".into()];
    takes.brief = "Do it like {angle}".into();
    takes.gate = Gate::You;
    takes.own_copy = true;
    let mut r = run_of(graph(vec![takes, st("ship", &[])]));
    let b = r.first();
    let t = play(&mut r, b);
    for (k, c) in r.steps[0].copies.iter_mut().enumerate() {
        c.tree = Some(tree(&format!("r1-1{}", letter(k))));
    }
    r.turn_ended(&t[0], Ok("A"));
    r.turn_ended(&t[1], Ok("B"));
    // It waits for a pick, so nothing goes in yet.
    assert!(r.handed_on(0).is_empty());
    assert_eq!(r.trees().len(), 2);
    r.approve(None, Some(1), None, "").unwrap();
    assert_eq!(r.handed_on(0), [1]);
    r.steps[0].copies[1].tree.as_mut().unwrap().brought = true;
    assert!(r.handed_on(0).is_empty());

    // The user can see in one line what didn't make it.
    r.steps[0].copies[1].tree.as_mut().unwrap().trouble = Some("It clashes.".into());
    assert_eq!(r.left_out(), ["takes B"]);
    r.steps[0].copies[1].tree.as_mut().unwrap().gone = true;
    assert!(r.left_out().is_empty());
    assert_eq!(r.trees().len(), 1);
    assert!(r.tree_of(&t[1]).is_none());
}

#[test]
fn a_session_with_its_own_copy_is_told_so() {
    let mut a = st("a", &[]);
    a.own_copy = true;
    a.angles = vec!["one".into(), "two".into()];
    a.brief = "Do it like {angle}".into();
    let mut r = run_of(graph(vec![a]));
    let b = r.first();
    let own = r.brief(&b, 0, None, true);
    assert!(own.contains("your own copy of the project"));
    assert!(!own.contains("takes/a/"), "{own}");
    // The project isn't in git: they share the folder, each in its own corner.
    let shared = r.brief(&b, 0, None, false);
    assert!(!shared.contains("your own copy"));
    assert!(shared.contains("takes/a/"), "{shared}");
}

#[test]
fn a_method_without_copies_is_saved_as_before() {
    let v = serde_json::to_value(run_of(graph(vec![st("a", &[])]))).unwrap();
    assert!(!v.to_string().contains("ownCopy"));
}

#[test]
fn a_clash_is_still_a_clash_after_the_app_was_closed() {
    let mut r = run_of(side_by_side());
    let b = r.first();
    let at_work = go(&mut r, vec![b]);
    drop(at_work);
    let tree = crate::copies::Tree {
        sorting: true,
        ..Default::default()
    };
    r.steps[0].copies[0].state = CopyState::Done;
    r.steps[0].copies[0].tree = Some(tree);
    r.steps[0].open = false;
    let mut next = r.steps[0].clone();
    next.open = true;
    next.copies.clear();
    next.why = Some(Why::Failed);
    r.steps.push(next);
    r.found_after_restart();
    assert_eq!(r.steps[1].why, Some(Why::Failed));
    let t = r.steps[0].copies[0].tree.as_ref().unwrap();
    assert!(!t.sorting && t.trouble.as_ref().unwrap().contains("was closed"));
}

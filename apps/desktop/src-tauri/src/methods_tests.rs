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
        fixing: None,
        main: None,
        created: 0,
        updated: 0,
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
    r.steps.push(Step {
        stage: b.stage,
        round: b.round,
        copies: tasks
            .iter()
            .map(|(t, a)| Copy {
                task: t.clone(),
                state: CopyState::Running,
                angle: a.clone(),
                output: String::new(),
            })
            .collect(),
        passed: None,
        picked: None,
        note: None,
        at: 0,
    });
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
    assert_eq!(r.turn_ended(&spec[0], Ok("The spec")), None);
    assert_eq!((r.state, r.why), (RunState::Waiting, Some(Why::Gate)));

    // The plan goes on in the session that wrote the spec.
    let b = r.approve(None, "Keep it small").unwrap().unwrap();
    assert_eq!((b.stage, b.sessions.clone()), (1, Some(vec![0])));
    assert_eq!(play(&mut r, b), spec);
    r.turn_ended(&spec[0], Ok("The plan"));
    let b = r.approve(None, "").unwrap().unwrap();
    assert_eq!((b.stage, b.sessions.clone()), (2, None));

    // The builder is new and gets both results and the user's note.
    let brief = r.brief(&b, 0, None);
    for want in ["A page for a bag", "The spec", "The plan", "Keep it small"] {
        assert!(brief.contains(want), "{want}");
    }
    let build = play(&mut r, b);
    let b = r.turn_ended(&build[0], Ok("Built")).unwrap();
    assert_eq!(b.stage, 3);
    let check = play(&mut r, b);

    // Sent back: the same builder, then a new checker.
    let b = r
        .turn_ended(&check[0], Ok("1. No title\n\n**VERDICT: fix**"))
        .unwrap();
    assert_eq!(
        (b.stage, b.round, b.sessions.clone()),
        (2, 2, Some(vec![0]))
    );
    assert!(r.brief(&b, 0, Some(&build[0])).contains("No title"));
    assert_eq!(play(&mut r, b), build);
    let b = r.turn_ended(&build[0], Ok("Fixed")).unwrap();
    assert_eq!((b.stage, b.round, b.sessions.clone()), (3, 2, None));
    let check2 = play(&mut r, b);
    assert_ne!(check, check2);
    assert_eq!(
        r.turn_ended(&check2[0], Ok("All good.\nVERDICT: pass")),
        None
    );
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
        next = r.turn_ended(&t[0], Ok(say));
        if r.why == Some(Why::Gate) {
            next = r.approve(None, "").unwrap();
        }
    }
    assert_eq!(r.why, Some(Why::Rounds));
    assert_eq!(r.steps.iter().filter(|s| s.stage == 3).count(), 2);
    // One more go, with the user's own words added.
    let mut again = r.clone();
    let b = again.change(None, "Try the simple way").unwrap();
    let Message::Fix(f) = &b.message else {
        panic!()
    };
    assert!(f.contains("Broken") && f.contains("Try the simple way"));
    // Or the user takes it as it is.
    assert_eq!(r.approve(None, "").unwrap(), None);
    assert_eq!(r.state, RunState::Done);
}

#[test]
fn takes_need_a_pick_and_the_picked_session_finishes_it() {
    let mut r = run_of(named("takes"));
    let b = r.first();
    assert!(r.brief(&b, 1, None).contains("takes/b/"));
    let t = play(&mut r, b);
    assert_eq!(t.len(), 3);
    r.turn_ended(&t[2], Ok("C"));
    assert_eq!(r.state, RunState::Running);
    r.turn_ended(&t[0], Ok("A"));
    r.turn_ended(&t[1], Ok("B"));
    assert_eq!(r.why, Some(Why::Gate));
    assert!(r.approve(None, "").is_err());
    let b = r.approve(Some(1), "").unwrap().unwrap();
    assert_eq!(b.sessions, Some(vec![1]));
    assert_eq!(play(&mut r, b), vec![t[1].clone()]);
    // Only the picked take is passed on from here.
    let m = r.material(2, None);
    assert!(!m.contains("\nA\n") && m.contains("\nB\n"));
    // Finish has its own yes, but not again while the polish check loops.
    r.turn_ended(&t[1], Ok("Finished"));
    assert_eq!(r.why, Some(Why::Gate));
    let b = r.approve(None, "").unwrap().unwrap();
    let polish = play(&mut r, b);
    let b = r
        .turn_ended(&polish[0], Ok("Low contrast\nVERDICT: fix"))
        .unwrap();
    assert_eq!(b.stage, 1);
    play(&mut r, b);
    assert_eq!(r.turn_ended(&t[1], Ok("Fixed")).unwrap().stage, 2);
}

#[test]
fn three_critics_all_have_to_pass() {
    let mut r = run_of(named("critics"));
    let b = r.first();
    let maker = play(&mut r, b);
    let b = r.turn_ended(&maker[0], Ok("Made")).unwrap();
    let c = play(&mut r, b);
    r.turn_ended(&c[0], Ok("VERDICT: pass"));
    r.turn_ended(&c[1], Ok("Leaks a key\nVERDICT: fix"));
    let b = r.turn_ended(&c[2], Ok("VERDICT: pass")).unwrap();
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
    r.turn_ended(&t[0], Ok("Stuck.\nNEEDS: which folder?"));
    assert_eq!(r.why, Some(Why::Needs));
    // The user answers in the session; its next turn moves the run on.
    assert!(r.turn_ended(&t[0], Ok("Done")).is_some());

    let mut r = run_of(named("critics"));
    let b = r.first();
    let t = play(&mut r, b);
    assert_eq!(r.turn_ended(&t[0], Err("stopped")), None);
    assert_eq!(r.why, Some(Why::Failed));
    assert_eq!(r.unfinished(), vec![0]);
    // Someone else's session changes nothing.
    assert_eq!(r.turn_ended("other", Ok("hi")), None);
}

#[test]
fn a_talk_at_the_gate_updates_the_result_without_going_on() {
    let mut r = run_of(named("spec-first"));
    let b = r.first();
    let t = play(&mut r, b);
    r.turn_ended(&t[0], Ok("One"));
    assert_eq!(r.turn_ended(&t[0], Ok("Two")), None);
    assert_eq!(r.why, Some(Why::Gate));
    assert_eq!(r.steps[0].copies[0].output, "Two");
    // Changes stay in the same session and come back to the gate.
    assert!(r.change(None, " ").is_err());
    let b = r.change(None, "Shorter").unwrap();
    assert_eq!(
        (b.stage, b.round, b.sessions.clone()),
        (0, 2, Some(vec![0]))
    );
    assert!(r.brief(&b, 0, Some(&t[0])).contains("Shorter"));
}

#[test]
fn a_loop_can_take_a_new_session_each_round() {
    let mut r = run_of(named("until-done"));
    let b = r.first();
    let t = play(&mut r, b);
    r.turn_ended(&t[0], Ok("Line set"));
    let b = r.approve(None, "").unwrap().unwrap();
    let w = play(&mut r, b);
    let b = r.turn_ended(&w[0], Ok("Three done")).unwrap();
    let c = play(&mut r, b);
    let b = r.turn_ended(&c[0], Ok("Nine left\nVERDICT: fix")).unwrap();
    assert_eq!((b.stage, b.sessions.clone()), (1, None));
    let text = r.brief(&b, 0, None);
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

use super::*;

const HOUR: u64 = 60 * MINUTE;

#[test]
fn it_carries_on_when_long_or_just_before_the_cache_runs_out() {
    let k = 1_000;
    // Short ones are left alone, however long they wait.
    assert_eq!(due(120 * k, 60 * k, 55 * MINUTE, HOUR), None);
    // Long: as soon as the turn has settled, not sooner.
    assert_eq!(due(120 * k, 130 * k, 2_000, HOUR), None);
    assert_eq!(due(120 * k, 130 * k, SETTLE, HOUR), Some(Why::Size));
    // Fairly long and quiet: while asking for notes is still cheap.
    assert_eq!(due(120 * k, 95 * k, 20 * MINUTE, HOUR), None);
    assert_eq!(due(120 * k, 95 * k, 51 * MINUTE, HOUR), Some(Why::Quiet));
    // A five minute cache would mean doing it in every pause.
    assert_eq!(due(120 * k, 95 * k, 4 * MINUTE, 5 * MINUTE), None);
    // Cold: asking would cost what it's meant to save.
    assert_eq!(due(120 * k, 130 * k, HOUR, HOUR), None);
    assert!(cold(120 * k, 95 * k, HOUR, HOUR));
    assert!(!cold(120 * k, 60 * k, 30 * HOUR, HOUR));
    assert!(!cold(120 * k, 130 * k, 10 * MINUTE, HOUR));
}

fn step(tokens: u64, ts: u64) -> Value {
    json!({ "kind": "assistant", "ts": ts, "parent": null, "message": { "content": [], "usage": {
        "input_tokens": 10, "cache_read_input_tokens": tokens - 10,
        "cache_creation": { "ephemeral_1h_input_tokens": 5 } } } })
}

#[test]
fn the_size_comes_from_the_last_step_since_it_was_made_smaller() {
    let sub = json!({ "kind": "assistant", "ts": 9, "parent": "t1", "message": { "usage": { "input_tokens": 7 } } });
    let log = vec![step(90_000, 1), step(100_000, 2), sub];
    assert_eq!(from_log(&log), (100_000, HOUR, 2));
    for smaller in [
        json!({ "kind": "carry", "reason": "size" }),
        json!({ "kind": "notice", "reset": true }),
        json!({ "kind": "system", "subtype": "compact_boundary" }),
    ] {
        let mut log = log.clone();
        log.push(smaller);
        assert_eq!(from_log(&log).0, 0);
        log.push(step(30_000, 5));
        assert_eq!(from_log(&log), (30_000, HOUR, 5));
    }
}

#[test]
fn a_five_minute_cache_is_noticed() {
    let u = json!({ "usage": { "input_tokens": 1, "cache_creation": { "ephemeral_5m_input_tokens": 9, "ephemeral_1h_input_tokens": 0 } } });
    assert_eq!(usage(&u), Some((1, Some(5 * MINUTE))));
    assert_eq!(usage(&json!({ "usage": { "input_tokens": 0 } })), None);
}

#[test]
fn it_never_leaves_a_turn_a_job_or_a_planned_wake_up_behind() {
    let mut c = Track::new(false);
    assert!(c.blocked().is_none());

    c.busy = true;
    assert!(c.blocked().unwrap().contains("turn"));
    c.busy = false;

    // The exact list wins over counting starts.
    c.system(&json!({ "subtype": "task_started", "task_id": "a" }));
    assert!(c.blocked().unwrap().contains("background"));
    c.system(&json!({ "subtype": "task_notification", "task_id": "a", "status": "completed" }));
    assert!(c.blocked().is_none());
    let list = |tasks: Value| json!({ "subtype": "background_tasks_changed", "tasks": tasks });
    c.system(&list(json!([{ "task_id": "b" }, { "task_id": "c", "ambient": true }])));
    c.system(&json!({ "subtype": "task_started", "task_id": "d" }));
    assert_eq!(c.jobs, ["b"]);
    c.system(&list(json!([{ "task_id": "c", "ambient": true }])));
    assert!(c.blocked().is_none());

    c.assistant(&json!({ "content": [{ "type": "tool_use", "name": "CronCreate" }] }));
    assert!(c.blocked().unwrap().contains("wake"));

    c.wakes = false;
    c.hidden = Some(Hidden::Notes(Why::Size));
    assert!(c.blocked().is_some());
}

#[test]
fn a_subagent_that_ran_in_front_isnt_a_job() {
    let mut c = Track::new(false);
    c.system(&json!({ "subtype": "task_started", "task_id": "a", "is_backgrounded": false }));
    assert!(c.blocked().is_none());
}

fn task(more: Value) -> Task {
    let mut t = json!({ "id": "a", "name": "A", "cwd": "/tmp", "mode": "chat", "level": "ask", "createdAt": 0, "updatedAt": 0 });
    for (k, v) in more.as_object().unwrap() {
        t[k] = v.clone();
    }
    serde_json::from_value(t).unwrap()
}

#[test]
fn only_claudes_own_chats_take_part() {
    assert!(takes_part(&task(json!({}))));
    assert!(takes_part(&task(json!({ "role": "main" }))));
    for no in [
        json!({ "role": "quick" }),
        json!({ "run": "r1" }),
        json!({ "agent": "local" }),
        json!({ "mode": "terminal" }),
        json!({ "archived": true }),
    ] {
        assert!(!takes_part(&task(no.clone())), "{no}");
    }
}

#[test]
fn a_message_the_app_closed_on_is_told_again_and_only_that() {
    let p = |t: &str| json!({ "kind": "prompt", "text": t });
    let reply = json!({ "kind": "assistant", "message": { "content": [{ "type": "text", "text": "Done" }] } });
    let done = json!({ "kind": "result" });
    let start = json!({ "kind": "session_start" });
    let one = [p("a"), reply.clone(), done.clone(), p("b")];
    assert_eq!(unseen(&one, false).len(), 1, "nothing runs, so it never got an answer");
    assert!(unseen(&one, true).is_empty(), "it's only waiting its turn");
    let again = [done.clone(), p("b"), p("c"), start.clone()];
    assert_eq!(unseen(&again, true)[0], p("b"));
    assert!(unseen(&[p("a"), reply, start.clone()], false).is_empty(), "it was being answered");
    let stopped = [p("a"), json!({ "kind": "notice", "text": UNSEEN }), start];
    assert!(unseen(&stopped, false).is_empty(), "you were told to send it again");
}

/// The same work with and without carrying on, through the real decision and
/// the real text a fresh session starts from. The sizes of a step are
/// assumptions; the details panel shows the real ones.
#[test]
fn the_same_work_sends_far_less_a_step() {
    const START: u64 = 25_000; // Claude Code's own prompt and tools
    const STEP: u64 = 1_000; // a tool call, what it gave and the next words
    const TURN: u64 = 25; // steps to a message of the user
    const STEPS: u64 = 330; // from 25k to 355k when nothing is set aside

    // A long log: the longest messages and notes that go along.
    let events: Vec<Value> = (0..60)
        .flat_map(|i| {
            let long = "The photo wall loads its pictures in three sizes. ".repeat(40);
            [
                json!({ "kind": "prompt", "text": format!("{i}: {long}") }),
                json!({ "kind": "assistant", "message": { "content": [{ "type": "text", "text": long }] } }),
            ]
        })
        .collect();
    let mut notes = Notes { kept: kept::from_log(&Notes::default(), &events), ..Default::default() };
    notes.kept.push_str(&"- A fact that took work to find\n".repeat(60));
    let seed = kept::seed(&notes, &kept::latest(&events, 1, LATEST), Some("/a/history.md"), true, 0);
    let seed = seed.chars().count() as u64 / 4;
    assert!(seed < 8_000, "{seed}");

    // (tokens sent a step on average, at the end, cost as if all were new)
    let run = |carry: bool, pause: bool| {
        let (mut now, mut sent, mut cost, mut times) = (START, 0, 0.0, 0);
        for i in 0..STEPS {
            if i > 0 && i % TURN == 0 {
                let asks = carry.then(|| due(120_000, now, SETTLE, 60 * MINUTE)).flatten();
                if asks.is_some() {
                    cost += now as f64 * 0.1 + 900.0 * 5.0; // its notes, from the cache
                    now = START + seed + 15_000; // and it reads some files again
                    cost += now as f64 * 2.0;
                    times += 1;
                } else if pause && i % 75 == 0 {
                    // Back after the cache ran out.
                    if carry && cold(120_000, now, 60 * MINUTE, 60 * MINUTE) {
                        now = START + seed + 15_000;
                        times += 1;
                    }
                    cost += now as f64 * 2.0;
                }
            }
            now += STEP;
            sent += now;
            cost += now as f64 * 0.1 + STEP as f64 * 2.0;
        }
        (sent / STEPS, now, cost, times)
    };
    let (before, after) = (run(false, false), run(true, false));
    let (before_p, after_p) = (run(false, true), run(true, true));
    println!("starts from {seed} tokens; {before:?} -> {after:?}; with breaks {before_p:?} -> {after_p:?}");
    assert!(after.0 * 2 < before.0 && after.2 < before.2 * 0.7);
    assert!(after_p.2 < before_p.2 * 0.6);
}

#[test]
fn a_new_chat_always_has_room_above_where_it_starts() {
    let says = |tokens: u64| step(tokens, 1)["message"].clone();
    let mut c = Track::new(true);
    // Many tools: the first step already sends 70k.
    assert_eq!(c.assistant(&json!({ "content": [] })), None, "no counts yet");
    assert_eq!(c.assistant(&says(70_000)), Some(110_000));
    assert_eq!(c.assistant(&says(95_000)), None, "only the first one counts");
    // After /compact it starts lower.
    c.system(&json!({ "subtype": "compact_boundary" }));
    assert_eq!(c.assistant(&says(45_000)), Some(85_000));
    // One that was there before keeps the room it had.
    assert_eq!(Track::new(false).assistant(&says(95_000)), None);
}

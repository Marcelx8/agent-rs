//! Against a small stand-in for ComfyUI that answers as 0.50 does.

use super::*;
use std::sync::atomic::AtomicUsize;

struct Fake {
    url: String,
    seen: Arc<Mutex<Vec<(String, String)>>>,
    /// What the history says once the run is over, and whether it is.
    over: Arc<Mutex<Option<Value>>>,
    queue: Arc<Mutex<Value>>,
}

fn answer(body: Vec<u8>, code: u16) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    tiny_http::Response::from_data(body).with_status_code(code)
}

/// `say` goes out over the WebSocket, then the run is over.
fn fake(say: Vec<Value>, end: Value) -> Fake {
    // The app does this when it starts.
    #[cfg(not(windows))]
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}", server.server_addr().to_ip().unwrap().port());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let over = Arc::new(Mutex::new(None));
    let queue = Arc::new(Mutex::new(json!({ "queue_running": [], "queue_pending": [] })));
    let me = Fake { url, seen: seen.clone(), over: over.clone(), queue: queue.clone() };
    std::thread::spawn(move || {
        for mut r in server.incoming_requests() {
            let path = r.url().to_string();
            let mut body = Vec::new();
            if !path.starts_with("/ws") {
                r.as_reader().read_to_end(&mut body).unwrap();
            }
            seen.lock().unwrap().push((path.clone(), String::from_utf8_lossy(&body).into_owned()));
            let _ = match path.as_str() {
                p if p.starts_with("/ws") => {
                    let key = r.headers().iter().find(|h| h.field.equiv("Sec-WebSocket-Key")).unwrap().value.to_string();
                    let accept = tungstenite::handshake::derive_accept_key(key.as_bytes());
                    let hello = tiny_http::Response::empty(101)
                        .with_header(format!("Sec-WebSocket-Accept: {accept}").parse::<tiny_http::Header>().unwrap());
                    let stream = r.upgrade("websocket", hello);
                    let (say, end, over) = (say.clone(), end.clone(), over.clone());
                    std::thread::spawn(move || {
                        let mut ws = tungstenite::WebSocket::from_raw_socket(stream, tungstenite::protocol::Role::Server, None);
                        std::thread::sleep(Duration::from_millis(100));
                        for one in say {
                            ws.send(tungstenite::Message::text(one.to_string())).unwrap();
                            // A preview picture arrives between the news.
                            ws.send(tungstenite::Message::binary(vec![0u8; 9])).unwrap();
                            std::thread::sleep(Duration::from_millis(300));
                        }
                        if !end.is_null() {
                            *over.lock().unwrap() = Some(end);
                        }
                        std::thread::sleep(Duration::from_secs(3));
                    });
                    continue;
                }
                p if p.starts_with("/history/") => {
                    let id = p.rsplit('/').next().unwrap();
                    let v = over.lock().unwrap().as_ref().map_or(json!({}), |e| json!({ id: e }));
                    r.respond(answer(v.to_string().into(), 200))
                }
                "/queue" if body.is_empty() => r.respond(answer(queue.lock().unwrap().to_string().into(), 200)),
                "/upload/image" => r.respond(answer(br#"{"name":"up.png","subfolder":"","type":"input"}"#.to_vec(), 200)),
                p if p.starts_with("/view?") => r.respond(answer(b"file".to_vec(), 200)),
                p if p.starts_with("/object_info/Known") => {
                    r.respond(answer(br#"{"Known":{"input":{"required":{}}}}"#.to_vec(), 200))
                }
                p if p.starts_with("/object_info/") => r.respond(answer(b"{}".to_vec(), 200)),
                _ => r.respond(answer(b"{}".to_vec(), 200)),
            };
        }
    });
    me
}

fn a_run() -> Run {
    Run {
        id: "r1".into(),
        task_id: None,
        path: "x".into(),
        state: RunState::Waiting,
        text: String::new(),
        done: 0.0,
        node: None,
        made: Vec::new(),
        started: 0,
        began: 0,
        ended: 0,
        slow: None,
    }
}

fn two() -> Flow {
    flow::parse(
        r#"{"1": {"class_type": "Known", "inputs": {}, "_meta": {"title": "Load"}},
            "2": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}, "_meta": {"title": "Paint"}}}"#,
    )
    .unwrap()
}

fn state(node: &str, value: f64, max: f64, state: &str) -> Value {
    json!({ "type": "progress_state", "data": { "prompt_id": "r1", "nodes": {
        node: { "value": value, "max": max, "state": state, "node_id": node, "display_node_id": node } } } })
}

fn go(f: &Fake, stop: bool) -> (End, Vec<Run>) {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let server = Server::new(f.url.clone());
    let end = Arc::new(AtomicBool::new(false));
    let hears = listen(&f.url, "me", "r1".into(), end.clone());
    let (mut run, mut shown) = (a_run(), Vec::new());
    let stop = AtomicBool::new(stop);
    let out = rt.block_on(follow(&server, &two(), &mut run, hears, &stop, |r| shown.push(r.clone())));
    end.store(true, Ordering::Relaxed);
    (out, shown)
}

#[test]
fn only_an_address_on_this_computer_counts() {
    assert_eq!(address("127.0.0.1:8188").unwrap(), "http://127.0.0.1:8188");
    assert_eq!(address(" http://localhost:9000/ ").unwrap(), "http://localhost:9000");
    for bad in ["http://10.0.0.2:8188", "https://127.0.0.1", "http://127.0.0.1.example.com", "http://a@127.0.0.1", "", "file:///x"] {
        assert!(address(bad).is_err(), "{bad}");
    }
}

#[test]
fn follows_a_run_to_what_it_made() {
    let f = fake(
        vec![
            json!({ "type": "execution_cached", "data": { "prompt_id": "r1", "nodes": ["1"] } }),
            // Someone else's run says nothing about this one.
            json!({ "type": "execution_success", "data": { "prompt_id": "other" } }),
            state("2", 10.0, 20.0, "running"),
            json!({ "type": "execution_success", "data": { "prompt_id": "r1" } }),
        ],
        json!({ "status": { "status_str": "success", "messages": [] }, "outputs": {
            "2": { "images": [{ "filename": "a b.png", "subfolder": "starleap", "type": "output" }, { "filename": "t.png", "subfolder": "", "type": "temp" }] } } }),
    );
    let (end, shown) = go(&f, false);
    let End::Done(outs) = end else { panic!("{end:?}") };
    assert_eq!(outs.len(), 1, "previews stay out: {outs:?}");
    let at = shown.iter().find(|r| r.node.is_some()).unwrap();
    assert_eq!((at.text.as_str(), at.done), ("Step 2 of 2: Paint, 10 of 20", 0.75));

    // It lands beside the workflow, and never over a file that's there.
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("sea.png"), "mine").unwrap();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let made = rt.block_on(fetch(&Server::new(f.url.clone()), &outs, &d.path().join("sea.comfy.json"))).unwrap();
    assert_eq!(made, [d.path().join("sea 2.png")]);
    assert_eq!(std::fs::read(d.path().join("sea.png")).unwrap(), b"mine");
    assert!(f.seen.lock().unwrap().iter().any(|(p, _)| p == "/view?filename=a%20b.png&subfolder=starleap&type=output"));
    // A kind of file that could do something is left where it is.
    let odd = [Out { name: "x.html".into(), sub: String::new(), kind: "output".into() }];
    assert!(rt.block_on(fetch(&Server::new(f.url), &odd, &d.path().join("sea.comfy.json"))).unwrap().is_empty());
}

#[test]
fn says_why_a_run_failed() {
    let f = two();
    let end = |kind: &str, m: Value| ending(&json!({ "status": { "status_str": "error", "messages": [[kind, m]] } }), &f);
    let End::Failed(t) = end("execution_error", json!({ "node_id": "2", "exception_type": "torch.OutOfMemoryError", "exception_message": "Allocation on device" })) else {
        panic!()
    };
    assert!(t.contains("ran out of memory at \"Paint\""), "{t}");
    let End::Failed(t) = end("execution_error", json!({ "node_id": "1", "exception_type": "ValueError", "exception_message": "bad size\n" })) else {
        panic!()
    };
    assert_eq!(t, "\"Load\" failed: bad size");
    assert_eq!(end("execution_interrupted", json!({})), End::Stopped);
    let t = refused(
        &json!({ "error": { "message": "Prompt outputs failed validation" }, "node_errors": { "2": { "errors": [{ "message": "Value not in list", "details": "x" }] } } }),
        &f,
    );
    assert_eq!(t, "ComfyUI won't run this. Paint: Value not in list (x)");
}

#[test]
fn stopping_takes_it_out_and_waiting_says_how_many_are_ahead() {
    let f = fake(vec![], Value::Null);
    *f.queue.lock().unwrap() = json!({ "queue_running": [[1, "a"]], "queue_pending": [[9, "z"], [3, "r1"], [2, "b"]] });
    let q = f.queue.clone();
    let over = f.over.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1600));
        *q.lock().unwrap() = json!({ "queue_running": [], "queue_pending": [] });
        *over.lock().unwrap() = Some(json!({ "status": { "status_str": "error", "messages": [["execution_interrupted", {}]] } }));
    });
    let (_, shown) = go(&f, false);
    assert_eq!(shown[0].text, "Waiting for 2 other runs");

    let f = fake(vec![], json!({ "status": { "messages": [["execution_interrupted", {}]] } }));
    assert_eq!(go(&f, true).0, End::Stopped);
    let seen = f.seen.lock().unwrap();
    assert!(seen.iter().any(|(p, b)| p == "/queue" && b.contains("delete") && b.contains("r1")));
    assert!(seen.iter().any(|(p, b)| p == "/interrupt" && b.contains("r1")), "only its own run is interrupted");
}

#[test]
fn asks_about_nodes_and_uploads_under_a_name_of_its_own() {
    let f = fake(vec![], Value::Null);
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let s = Server::new(f.url.clone());
    let i = rt.block_on(s.info(["Known".to_string(), "Not There".to_string()].into())).unwrap();
    assert!(i["Known"].is_some() && i["Not There"].is_none());
    let d = tempfile::tempdir().unwrap();
    let p = d.path().join("My \"private\" name.PNG");
    let p = if std::fs::write(&p, b"pixels").is_ok() { p } else { d.path().join("a.PNG") };
    std::fs::write(&p, b"pixels").unwrap();
    assert_eq!(rt.block_on(s.upload(&p)).unwrap(), "up.png");
    let seen = f.seen.lock().unwrap();
    let (_, body) = seen.iter().find(|(p, _)| p == "/upload/image").unwrap();
    assert!(body.contains("pixels") && body.contains(".png\"") && !body.contains("private"));
    drop(seen);
    // Nobody there is said in words, with the address.
    let e = rt.block_on(Server::new("http://127.0.0.1:1".into()).json("/queue")).unwrap_err();
    assert!(e.contains("isn't answering at http://127.0.0.1:1"));
}

#[test]
fn every_recipe_is_whole_and_takes_what_the_main_session_sets() {
    for r in &RECIPES {
        let mut f = flow::parse(r.text).unwrap();
        apply(&mut f, &json!({ "seed": 7 })).unwrap_or_else(|e| panic!("{}: {e}", r.id));
        // Every link goes to a node that's there; a picture still to choose
        // is the only thing missing.
        let (_, problems) = flow::look(&f, None, |_| true);
        assert!(problems.iter().all(|p| p.text == "Choose your picture first."), "{}: {problems:?}", r.id);
    }
    let mut f = flow::parse(recipe("picture").unwrap().text).unwrap();
    apply(&mut f, &json!({ "loras": [{ "name": "a" }, { "name": "b", "strength": 0.5 }] })).unwrap();
    apply(&mut f, &json!({ "loras": [{ "name": "c" }], "prompt": "x" })).unwrap();
    assert_eq!(flow::loras(&f).iter().map(|l| l.name.as_str()).collect::<Vec<_>>(), ["c"]);
    assert!(apply(&mut f, &json!({ "output_folder": "/etc" })).is_err());
    assert!(recipe("nope").is_err());
}

#[test]
fn a_workflow_only_reads_pictures_in_its_own_folder() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().canonicalize().unwrap().join("proj");
    std::fs::create_dir_all(root.join("art/.keys")).unwrap();
    std::fs::write(d.path().join("out.png"), "x").unwrap();
    std::fs::write(root.join("top.png"), "x").unwrap();
    std::fs::write(root.join("art/in.png"), "x").unwrap();
    std::fs::write(root.join("art/.keys/k.png"), "x").unwrap();
    std::fs::write(root.join("art/notes.txt"), "x").unwrap();
    let b = Beside { root: root.clone(), full: root.join("art/x.comfy.json") };
    assert!(b.file("in.png").is_some() && b.file("top.png").is_some() && b.file("art/in.png").is_some());
    for no in ["", "../../out.png", ".keys/k.png", "notes.txt", "nope.png"] {
        assert!(b.file(no).is_none(), "{no}");
    }
    // A picture chosen twice is copied once; another one gets its own name.
    let a = bring(&d.path().join("out.png"), &root).unwrap();
    assert_eq!(bring(&d.path().join("out.png"), &root).unwrap(), a);
    std::fs::write(d.path().join("out.png"), "y").unwrap();
    assert_eq!(bring(&d.path().join("out.png"), &root).unwrap(), root.join("out 2.png"));
    assert!(bring(&root.join("art/notes.txt"), &root).is_err());
}

#[test]
fn keeps_the_last_runs_and_never_drops_one_that_works() {
    static N: AtomicUsize = AtomicUsize::new(0);
    let c = Comfy::default();
    let add = |state| {
        let n = N.fetch_add(1, Ordering::Relaxed);
        let run = Run { id: n.to_string(), state, started: n as u64, ..a_run() };
        c.put(run, Arc::default());
    };
    add(RunState::Running);
    for _ in 0..KEEP_RUNS + 5 {
        add(RunState::Done);
    }
    let all = c.0.lock().unwrap();
    assert_eq!(all.len(), KEEP_RUNS);
    assert!(all.contains_key("0") && !all.contains_key("1"));
}

#[test]
fn only_other_programs_count_as_others() {
    let gb = 1_000_000_000u64;
    // ComfyUI holds 9, of which 2 are spare; a language model holds 5; 2 are free.
    let card = json!({"vram_total": 16 * gb, "vram_free": 4 * gb, "torch_vram_total": 9 * gb, "torch_vram_free": 2 * gb});
    assert_eq!(others(&card), 5 * gb);
    assert_eq!(others(&json!({"vram_total": 16 * gb, "vram_free": gb})), 0);
}

#[test]
fn comfyui_isnt_blamed_for_its_own_models() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let held = |torch: &str, used: u64| {
        // What 0.50 says with a FLUX model on the card: 34 MB of its own.
        let stats = json!({
            "system": { "comfyui_version": "0.50.0", "pytorch_version": torch, "argv": ["main.py"],
                "comfy_package_versions": [{ "name": "comfy-aimdo", "installed": "0.6.2", "required": "0.6.2" }] },
            "devices": [{ "vram_total": 16_000_000_000u64, "vram_free": 16_000_000_000 - used,
                "torch_vram_total": 34_000_000, "torch_vram_free": 0 }],
        });
        rt.block_on(held_by_others(&stats, "http://127.0.0.1:1"))
    };
    assert_eq!(held("2.14.1+cu130", 8_324_000_000), 0, "nobody listens there, so Windows can't tell");
    assert_eq!(held("2.7.1+cu118", 8_324_000_000), 8_290_000_000, "an older PyTorch counts it all");
    assert_eq!(held("2.14.1+cu130", 1_034_000_000), 1_000_000_000, "too little to ask about");
}

#[test]
fn a_run_says_how_long_it_had_the_card() {
    let mut r = a_run();
    assert_eq!(r.took(), None);
    (r.began, r.ended) = (10_000, 0);
    assert_eq!(r.took(), None);
    r.ended = 51_200;
    assert_eq!(r.took().unwrap(), "42 seconds");
    r.ended = 10_000 + 83_000;
    assert_eq!(r.took().unwrap(), "1:23 minutes");
    let f = fake(vec![state("2", 1.0, 2.0, "running")], json!({ "status": {}, "outputs": {} }));
    let (_, shown) = go(&f, false);
    assert!(shown.last().unwrap().began > 0);
}

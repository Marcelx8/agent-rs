//! The part of a run that gives sessions their own copy of the project and
//! puts what they made into the folder. How a copy works is in copies.rs.

use super::*;
use crate::copies::{self, few, No, Tree};

/// Where the copies are, away from the user's projects.
pub fn place(core: &Core) -> PathBuf {
    data_dir(core).join("wt")
}

impl Run {
    fn newest(&self, task: &str) -> Option<&Copy> {
        self.steps
            .iter()
            .rev()
            .flat_map(|s| &s.copies)
            .find(|c| c.task == task)
    }

    /// The copy of the project a session works in, if it has one.
    pub(super) fn tree_of(&self, task: &str) -> Option<&Tree> {
        self.newest(task)?.tree.as_ref().filter(|t| !t.gone)
    }

    /// The sessions of a finished step whose work goes into the folder.
    /// Without a pick that's all of them.
    pub(super) fn handed_on(&self, at: usize) -> Vec<usize> {
        let s = &self.steps[at];
        // Sent back by the user, it isn't finished yet.
        if s.open || s.skipped || s.took == [s.stage] {
            return Vec::new();
        }
        (0..s.copies.len())
            .filter(|k| s.picked.is_none_or(|p| p == *k))
            .filter(|k| self.tree_of(&s.copies[*k].task).is_some_and(|t| !t.brought))
            .collect()
    }

    fn work_of(&self, at: usize, k: usize) -> String {
        let s = &self.steps[at];
        let name = &self.method.stages[s.stage].name;
        match s.copies.len() {
            1 => name.clone(),
            _ => format!("{name} {}", letter(k).to_ascii_uppercase()),
        }
    }

    /// Work that couldn't go into the folder, by name.
    pub(super) fn left_out(&self) -> Vec<String> {
        let mut out = Vec::new();
        for (i, s) in self.steps.iter().enumerate() {
            for (k, c) in s.copies.iter().enumerate() {
                if c.tree
                    .as_ref()
                    .is_some_and(|t| t.trouble.is_some() && !t.gone)
                {
                    out.push(self.work_of(i, k));
                }
            }
        }
        out.dedup();
        out
    }

    /// The copies that are still on the disk.
    pub(super) fn trees(&self) -> Vec<Tree> {
        let mut out: Vec<Tree> = Vec::new();
        for t in self
            .steps
            .iter()
            .flat_map(|s| &s.copies)
            .filter_map(|c| c.tree.as_ref())
        {
            if !t.gone && !out.iter().any(|o| o.dir == t.dir) {
                out.push(t.clone());
            }
        }
        out
    }

    /// The app closed while a session joined its work with the project's.
    pub(super) fn joining_cut_off(&mut self) {
        for t in self
            .steps
            .iter_mut()
            .flat_map(|s| &mut s.copies)
            .filter_map(|c| c.tree.as_mut())
            .filter(|t| t.sorting)
        {
            t.sorting = false;
            t.trouble = Some(format!(
                "{} was closed before its session had joined the two.",
                crate::APP
            ));
        }
    }

    fn note_tree(&mut self, task: &str, tree: Tree) {
        let mut all = self.steps.iter_mut().rev().flat_map(|s| &mut s.copies);
        if let Some(c) = all.find(|c| c.task == task) {
            c.tree = Some(tree);
        }
    }
}

/// A copy for a new session, or why it works in the folder after all.
pub(super) fn make(core: &Core, run: &Run, step: usize, k: usize) -> Result<Tree, String> {
    let name = format!("{}-{}{}", run.id, step + 1, letter(k));
    let mut dir = place(core).join(&name);
    let mut n = 1;
    while dir.exists() {
        n += 1;
        dir = place(core).join(format!("{name}{n}"));
    }
    // Under the project's own name, which is what the lists show.
    copies::make(
        &run.folder,
        dir.join(run.folder.file_name().unwrap_or("project".as_ref())),
    )
}

/// A copy no session came to work in.
pub(super) fn discard(core: &Core, run: &Run, tree: &Tree) -> Result<(), String> {
    copies::remove(&run.folder, tree, &place(core))?;
    // The folder it had to itself; nothing else is ever in there.
    if let Some(d) = tree.dir.parent().filter(|d| *d != place(core)) {
        let _ = std::fs::remove_dir(d);
    }
    Ok(())
}

/// A session goes on: its copy goes along, with what happened in the folder
/// since when that can't cost it anything.
pub(super) fn carry_on(run: &Run, task: &str) -> Option<Tree> {
    let mut t = run.tree_of(task)?.clone();
    if let Err(e) = copies::refresh(&run.folder, &mut t) {
        eprintln!("a session's copy stays as it was: {e}");
    }
    t.brought = false;
    t.trouble = None;
    t.sorting = false;
    Some(t)
}

/// Put one session's work into the folder.
fn bring(app: &AppHandle, core: &Arc<Core>, id: &str, task: &str) -> Result<usize, String> {
    let run = get(core, id)?;
    let mut tree = run
        .tree_of(task)
        .cloned()
        .ok_or("This session has no copy of its own.")?;
    let out = copies::bring(&run.folder, &mut tree).map_err(|e| match e {
        No::Clash(files) => {
            let text = format!(
                "Your project changed in the same places meanwhile, in {}.",
                few(&files)
            );
            tree.clash = files;
            text
        }
        No::Other(e) => e,
    });
    tree.sorting = false;
    tree.trouble = out.as_ref().err().cloned();
    with_run(app, core, id, |r| {
        r.note_tree(task, tree);
        Ok(())
    })?;
    let text = match &out {
        Ok(0) => return out,
        Ok(1) => "Its changes are in your project now: 1 file.".to_string(),
        Ok(n) => format!("Its changes are in your project now: {n} files."),
        Err(e) => format!("Its changes aren't in your project yet. {e}"),
    };
    core.record(app, task, json!({ "kind": "notice", "text": text }));
    out
}

/// Before a stage starts: what the stages before it made has to be there.
pub(super) fn bring_from(
    app: &AppHandle,
    core: &Arc<Core>,
    id: &str,
    step: usize,
) -> Result<(), String> {
    let run = get(core, id)?;
    let mut out = Ok(());
    for i in run
        .steps
        .get(step)
        .map(|s| s.from.clone())
        .unwrap_or_default()
    {
        for k in run.handed_on(i) {
            if let Err(e) = bring(app, core, id, &run.steps[i].copies[k].task) {
                out = out.and(Err(format!(
                    "What {} made couldn't go into your project. {e}",
                    run.work_of(i, k)
                )));
            }
        }
    }
    out
}

/// Where a path ends nothing asks for the work any more, so it goes now.
pub(super) fn bring_ends(app: &AppHandle, core: &Arc<Core>, id: &str) {
    let Ok(run) = get(core, id) else { return };
    if run.state == RunState::Stopped {
        return;
    }
    for i in (0..run.steps.len()).filter(|i| run.steps[*i].took.is_empty()) {
        for k in run.handed_on(i) {
            let task = &run.steps[i].copies[k].task;
            if run
                .tree_of(task)
                .is_some_and(|t| t.trouble.is_none() && !t.sorting)
            {
                let _ = bring(app, core, id, task);
            }
        }
    }
}

/// Start the stages that waited for this session's work.
fn go_on(app: &AppHandle, core: &Arc<Core>, id: &str, task: &str) -> Result<(), String> {
    let run = get(core, id)?;
    let waits: Vec<usize> = (0..run.steps.len())
        .filter(|i| {
            let s = &run.steps[*i];
            s.open
                && s.why == Some(Why::Failed)
                && s.copies.is_empty()
                && s.from
                    .iter()
                    .any(|f| run.steps[*f].copies.iter().any(|c| c.task == task))
        })
        .collect();
    if run.over() || run.at_limit() {
        return Ok(());
    }
    waits
        .into_iter()
        .try_for_each(|i| retry_step(app, core, id, i))
}

/// A session that was joining its work with the project's ended its turn.
/// False when this one wasn't doing that.
pub(super) fn sorted(
    app: &AppHandle,
    core: &Arc<Core>,
    id: &str,
    task: &str,
    output: Result<&str, &str>,
) -> bool {
    let Some(mut tree) = get(core, id)
        .ok()
        .and_then(|r| r.tree_of(task).filter(|t| t.sorting).cloned())
    else {
        return false;
    };
    match output {
        // It has a question first. The user answers it in the session.
        Ok(text) if needs(text).is_some() => {}
        Ok(_) => {
            if bring(app, core, id, task).is_ok() {
                let _ = go_on(app, core, id, task);
            }
        }
        Err(_) => {
            tree.sorting = false;
            tree.trouble = Some("The session ended before it had joined the two.".into());
            let _ = with_run(app, core, id, |r| {
                r.note_tree(task, tree);
                Ok(())
            });
        }
    }
    true
}

fn sort_out(app: &AppHandle, core: &Arc<Core>, id: &str, task: &str) -> Result<(), String> {
    let run = get(core, id)?;
    core.task(task)
        .map_err(|_| "That session was deleted, so it can't sort this out.")?;
    let mut tree = run
        .tree_of(task)
        .cloned()
        .ok_or("This session has no copy of its own.")?;
    if tree.sorting {
        return Err("It's sorting it out now.".into());
    }
    let (ours, theirs) = copies::mix(&run.folder, &mut tree)?;
    let list: String = tree
        .clash
        .iter()
        .take(60)
        .map(|f| format!("- {f}\n"))
        .collect();
    let text = format!(
        "While you worked, the project changed in some of the same places as you. Both versions are in your copy now: your work, and the project as it is now.\n\nThese files clash:\n{list}\nMost have both versions in them, between <<<<<<< and >>>>>>> lines: the project's first, then yours. A picture, or a file that one side removed, has no such lines. See it with git show {ours}:<path> (the project's) and git show {theirs}:<path> (yours).\n\nGo through each one, make it do what both sides meant, and leave none of those lines behind. Check that it still works. Don't commit. Then say in a few sentences how you joined them. If the two can't both be right, stop and end your message with a line that starts with NEEDS: and the question.\n"
    );
    tree.sorting = true;
    tree.trouble = None;
    let stage = run
        .step_of(task)
        .map(|at| run.method.stages[run.steps[at].stage].name.clone())
        .unwrap_or_default();
    with_run(app, core, id, |r| {
        r.note_tree(task, tree);
        Ok(())
    })?;
    core.update_task(app, task, true, |t| t.archived = false);
    before_talk(app, core, task);
    tell(app, core, id, &stage, task, &text);
    Ok(())
}

/// Take a finished run's copies off the disk.
fn clear(app: &AppHandle, core: &Arc<Core>, id: &str) -> Result<(), String> {
    let run = get(core, id)?;
    if !run.over() {
        return Err("The run still needs them. Stop it first, or let it finish.".into());
    }
    let mut out = Ok(());
    for tree in run.trees() {
        let mut tasks: Vec<&str> = run
            .steps
            .iter()
            .flat_map(|s| &s.copies)
            .filter(|c| c.tree.as_ref().is_some_and(|t| t.dir == tree.dir))
            .map(|c| c.task.as_str())
            .collect();
        tasks.sort();
        tasks.dedup();
        for t in tasks {
            if core.task(t).is_err() {
                continue;
            }
            // Its conversation belongs to that folder, for Claude Code.
            crate::stop_everything_for(core, t);
            core.update_task(app, t, false, |t| {
                t.cwd = run.folder.clone();
                t.session_id = None;
            });
            core.record(app, t, json!({ "kind": "notice", "text": "The copy of the project it worked in was removed. What you say next starts a new conversation, in the project itself." }));
        }
        // On Windows a program that was just stopped holds its folder a moment longer.
        let mut gone = discard(core, &run, &tree);
        for _ in 0..8 {
            if gone.is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(400));
            gone = discard(core, &run, &tree);
        }
        match gone {
            Ok(()) => with_run(app, core, id, |r| {
                for t in r
                    .steps
                    .iter_mut()
                    .flat_map(|s| &mut s.copies)
                    .filter_map(|c| c.tree.as_mut())
                {
                    if t.dir == tree.dir {
                        t.gone = true;
                        t.trouble = None;
                    }
                }
                Ok(())
            })?,
            Err(e) => out = out.and(Err(e)),
        }
    }
    out
}

pub(super) async fn clear_all(app: AppHandle, core: Arc<Core>, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clear(&app, &core, &id))
        .await
        .map_err(|e| e.to_string())?
}

/// Put a session's work into the project now. Gives how many files changed.
#[tauri::command]
pub async fn run_bring(
    app: AppHandle,
    core: CoreState<'_>,
    id: String,
    task: String,
) -> Result<usize, String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let run = get(&core, &id)?;
        let busy = run
            .newest(&task)
            .is_some_and(|c| c.state == CopyState::Running);
        if busy && !run.over() || run.tree_of(&task).is_some_and(|t| t.sorting) {
            return Err("It's still working. Wait for it to finish.".into());
        }
        let n = bring(&app, &core, &id, &task)?;
        go_on(&app, &core, &id, &task)?;
        Ok(n)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Let the session join its work with what changed in the project meanwhile.
#[tauri::command]
pub async fn run_sort_out(
    app: AppHandle,
    core: CoreState<'_>,
    id: String,
    task: String,
) -> Result<(), String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || sort_out(&app, &core, &id, &task))
        .await
        .map_err(|e| e.to_string())?
}

/// The room a run's copies take, in bytes.
#[tauri::command]
pub async fn run_copies_size(core: CoreState<'_>, id: String) -> Result<u64, String> {
    let trees = get(&core, &id)?.trees();
    tauri::async_runtime::spawn_blocking(move || trees.iter().map(|t| copies::size(&t.dir)).sum())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn run_clear_copies(
    app: AppHandle,
    core: CoreState<'_>,
    id: String,
) -> Result<(), String> {
    clear_all(app, core.inner().clone(), id).await
}

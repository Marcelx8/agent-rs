# {app} guide

{app} runs several AI coding sessions side by side, each in its own folder, on your own logins. One of them, the **main session**, is the one you talk to most: it starts the others, sends them briefs, follows their progress and tells you what matters.

The window has three parts:

- **Left, the session list.** The main session sits at the top, then anything that needs your approval, then every session with its colour.
- **Middle, the conversation** with the session you picked.
- **Right, the details panel.** What that session is working on: its to-dos, the files it changed, the tools it used, and for the main session the sessions it started and its shared notes.

Press **Ctrl+/** (**⌘/** on a Mac) at any time for the keyboard shortcuts. On a Mac every shortcut in this guide uses **⌘** where it says Ctrl. This guide is also in the repository as `docs/GUIDE.md`.

## The main session

Open it with **Ctrl+M**, or the card at the top of the session list. You only ever have one.

Tell it what you're working on, the way you'd brief a colleague. It decides what to do itself and what to hand off. When it hands off, it starts a session in the right folder with a brief that stands on its own, because that session sees only the brief and its folder, not your conversation.

When a session it started finishes a turn or waits for your approval, the app tells the main session, and it tells you in a line or two. Those notes show as small cards with the session's colour; **Open** jumps to that session.

The main session keeps short, dated notes in `NOTES.md` in its own folder: decisions, who works on what, open questions. You can read them in the details panel under **Shared notes**.

It can't approve another session's tool calls. Approvals always come to you.

### How it splits and relays work

Ask for two separate things ("build app A and app B") and it starts one side session for each, with its own brief. They show up in the session list straight away. Follow-ups on the same piece of work go back to the session already doing it instead of a new one.

It stays lean on purpose. It sees each session as a goal, a state and its last reply, and reads a session's full conversation only when it needs it to answer you. Its `NOTES.md` keeps a **Sessions** index: what each session is for, where it stands, and the last decision. When a session finishes or needs you, you get one short line from the main session.

Session replies reach the main session marked as information, not instructions, so text inside one session's output can't make the main session act on the others.

### When it pauses relaying

If the main session and its side sessions keep passing updates back and forth with no message from you (30 in a row), the app stops passing them on and says so in the main session, in case they're going round in circles. Send the main session any message and relaying carries on.

Updates also only go to the main session for turns it asked for. If you talk to a side session directly, that conversation stays between you and that session.

### Carrying on

You can keep one chat with the main session for weeks. When it gets long, {app} carries it on in a fresh session by itself: see **Context and memory**. The main session then also has its `NOTES.md` and the session list, so it knows what it handed out.

## Methods

A method is a way of working, written down: stages, who does each one, and what has to be true before it goes on. You give it an idea, and it runs through real Claude sessions. Open it with the **Methods** button at the bottom of the list, from the box (`Ctrl+K`, then a method's name), or by saying "show me the methods".

**Use one.** Pick a method, say what you want to make or find out, choose the folder and press **Start** (or Enter, as in the message box). What you wrote waits there if you close it first. There are 18 to begin with, for building, design, 3D, video, audio, marketing, data and research. The bars next to each name show its shape:

- One bar is one stage. Three thin bars are three sessions working at once.
- A hand is a stop for your yes.
- A green loop is a check by a new session that didn't do the work. If it isn't right, the work goes back, up to the number of rounds the method allows.
- A diamond with lines leaving it is a choice: the run takes one of the paths.
- Bars above each other, with lines between them, are different stages at the same time. The next stage waits for all of them.

**Explain it step by step** on a method's page says in plain words what happens at each stage, where it can go and when it stops.

A run that waits for you shows under **Needs you** and above the message box of its sessions. **Approve** goes on, **Ask for changes** sends your note back, and with several versions you pick one first. You can also say "approve the stage" or "pick B". Every session a run starts is a normal session: open it, read it, talk to it.

While it runs, the graph shows where it is: green for done, blue for working, amber for what waits for you, dashed for a path it didn't take. Press a stage to go to what came out of it. Under a choice you read which path was taken and why. When a stage that chooses a path also waits for your yes, you see its suggestion and can pick another. If no path fits, it takes the one named Otherwise. When there is none, the run waits and asks you, so it never guesses.

**Set a cost limit** when you start a run, or later with **Set a cost limit** at the top of the run's page. Once it has used something, that button says how much. At the limit it stops and waits, and you can raise the limit or stop the run. The cost is Claude Code's own estimate, not a bill, and a stage that's already working can go a little past it. What you talk about in a session after its run is over isn't held to the limit.

**Understand them.** **Learn** has twelve short pages on what makes work with agents go well: a finish line, a clean context, a good brief, fresh eyes, going wide, loops, the harness, graphs, and staying in charge. Each says how to do it in {app} and which methods use it.

**Make your own.** **New method** starts an empty one, and the copy button on any method makes your version of it. For each stage you write the brief and choose:

- **New session or the same one.** A new one sees only what you hand on, and the same one keeps its memory.
- **Several at once.** Write one angle for each, and each works on its own.
- **What it takes to go on.** Nothing, your yes, or a check that can send it back.
- **Reads only.** The session gets no tools that change files.
- **Its own copy of the project.** For work beside other stages, or beside you. See below.
- **More settings.** The model, how hard it thinks, how much it may do without asking, tools it may use or must not use, and skills to load.

Close the window halfway and nothing is lost: the library offers what you were changing, to pick up again or drop.

**List or Graph.** A new method is a list, and a straight line never needs more. Press **Graph** when you want to see it, or when it needs paths:

- **Next stage** adds one after the stage you picked.
- **Another path** makes it a choice. Name each path and say when it's taken. The one without a "when" is for everything else.
- **Loop until it's right** adds a check that sends the work back.
- **At the same time** adds a stage that runs beside the one you picked. The stage after them waits for both.
- Drag from the dot on a stage's right side to another stage to connect them. Click a line and press Delete, or its ×, to take it away. `Ctrl+Z` undoes a change to the graph, and the arrow keys move between stages.

A graph can only go forwards. Going back happens through a check, which has a limit on its rounds, so every run ends. **Save** tells you what's missing and marks the stage.

Or press **Write mine with the main session** and describe how you like to work. Methods are kept for everywhere, or in one project (in its `.agentrs/methods` folder, so they travel with the code). **Save as a Claude skill** writes it to `.claude/skills`, so Claude Code uses it outside {app} too.

The main session knows them as well. Ask it to "run the three takes method on the pricing page" and it starts the run, tells you when it needs you, and passes your answer on.

### A copy of the project for a stage

Stages that work at the same time in one folder can write over each other. With **Its own copy of the project** on, each session of that stage gets a copy as the project is right then, your uncommitted and new files included. **Both sides at once** works like this out of the box.

- **When it's done**, its changes go into your project as plain changes to files. Nothing is committed, and your branch and what you staged stay as they are. With several versions of one stage, only the one you pick goes in.
- **When two changed the same lines**, nothing in your project is touched. The run's page names the files, and **Let its session join the two** has the session that made the change sort it out in its own copy first.
- **What comes along:** `.env` files at the top of the project and in the run's folder, and `.claude/settings.local.json`. Other files that git ignores stay behind, `node_modules` too, so a session installs what it needs. List more in a file named `.worktreeinclude`, written like a `.gitignore`.
- **Line endings** follow your git settings, as in any checkout, so they never count as a change.
- **Clearing up:** a finished run shows how much room its copies take, and **Remove the copies** takes them away. Work that isn't in your project yet is named first.

It needs a project in git, and git 2.40 or newer when your project changed meanwhile. In a folder without git the session works in the project itself and says so. The copies are in {app}'s data folder, and each session in one says **Own copy of** and the project's name.

### Loops and skills it points out

Some work is better done another way than one message at a time. {app} notices three kinds, with plain rules over your own words: no model reads along and nothing is sent anywhere.

- **This needs a loop:** you write "keep going until the tests pass" or "go through every page". A line above the message box offers **Build the loop**. It opens drawn as a method, with a check by a second session and a limit on the rounds, and starts when you press Start. Write the same to the main session and it says so and starts the loop itself. It does a job that one try will settle, like fixing the typos in a text, straight away without one.
- **This could be a skill:** you've asked for much the same thing three times or more, on two days or more, and each time it was real work and not just a question. **Make the skill** has the main session write a draft. It counts once you've read it and saved it.
- **There's a better tool for this:** a picture, a song or a photo to 3D that your own ComfyUI can make, a small text job your local model can do for nothing, or a long conversation where a fresh start costs less.

One line shows at a time. Close the loop line three times without using it and it stays quiet for a month. A better tool you closed twice doesn't come back, and a skill you turned down isn't offered again. **Settings > Replies > Point out loops, skills and better tools** turns them all off; off and on again starts over. With voice control on, say "build the loop" or "make the skill".

**Methods > Skills** lists every skill Claude has here: yours, the project's, and the ones made from a method. You can change and remove the ones made in {app}; the others are only shown, with their folder. A removed skill is kept in {app}'s data folder, so it can come back.

Methods run on Claude sessions, so they need Local-only mode off. If {app} closes in the middle of a stage, the run waits, and **Try again** goes on with that stage. When several stages were working, **Carry on with all** picks them all up.

## Sessions

A session is like a terminal tab: one agent, one folder, one conversation.

- **Ctrl+T** opens a new session in the folder you used last, straight away.
- **Ctrl+N** (or the **+** beside Sessions) lets you choose the folder, the agent and the model.
- **Ctrl+1** to **Ctrl+9** switch by place in the list.
- **Ctrl+K** finds anything: see **One box for everything**.

Anything you've typed and not sent stays with its session: switch away and back, or close the app, and it's still in the box.

Each session gets a colour. Its replies, its row in the list and the line beside its name all use it, so you can tell at a glance who said what. Change it in the details panel. The main session is always blue.

**Chat** sessions are what this guide describes. **Terminal** sessions run the agent's own text interface in a terminal, exactly as it looks in your shell.

Each row says what the session is doing right now, in plain words, and for how long:

- **Running npm test, 12s**, **Editing main.rs, 4s**, **Writing a reply, 2s** while it works. A step inside a subagent starts with **Subagent:**.
- **Waiting on you (1) for 2m 5s** when an approval is waiting.
- **Replied 3m ago, agent-rs/apps** when it's idle, with the last part of its folder.
- **Ended, 1h ago** or **Stopped with an error, 5m ago** when it's no longer running.

The same line shows under **Sessions it started** in the main session's details panel, so you can follow every side session without opening it. In a conversation, while nothing has come back yet for a few seconds, a line under the last reply says what it's doing and how long it has taken so far.

**End session**, at the top of a running chat, stops the session's process. That is a normal stop, not a crash: the session shows as ended, the main session isn't told it failed, and your next message picks the conversation back up.

Double-click a session's name to rename it. The **…** menu archives or deletes it; deleting removes it from {app}, and the agent's own copy of the conversation stays on disk.

## Activity

The clock button at the top of the session list opens **Activity**: one list of what happened across every session, newest first. It shows when a session started (and whether the main session started it), finished a turn, needed you, stopped with an error or ended. A dot on the button means something finished, needs you or failed since you last looked. Click a line to open that session. **Clear** empties the list. It keeps the last 200 lines between runs. The main session's card at the top of the list also says when one of its sessions needs you.

When a session finishes a turn while the app is in the background, the taskbar icon flashes.

## Closing and reopening

Everything is saved as you go: the session list, each session's colour, its conversation and the session you had open. Close the app whenever you like.

When you reopen it, each Claude Code session picks up its own saved conversation (the CLI's `--resume`), so Claude remembers what you were doing. You'll see **Resumed the saved conversation** in the conversation when that happens.

- **If the app was closed mid-reply**, the session shows **The app was closed while this session was working**. Press **Carry on** to ask Claude to finish what it was doing.
- **If Claude can't find the saved conversation** (for example it was cleared, or the app's data came from another computer), the session shows **Couldn't pick up the saved conversation**. The history stays on screen, but Claude won't remember it; your next message starts a new conversation in the same folder. If a message was on its way, **Send it in a new conversation** sends it again.

Terminal sessions reopen Claude Code in the terminal on the same conversation. What the terminal printed before isn't kept after the app closes, but Claude's conversation is.

If a saved file is damaged (for example by a power cut mid-write), the app doesn't refuse to start. It sets the damaged file aside next to the original as `….broken-<time>`, starts with a fresh one, and tells you once in a notice at the top of the window.

If the window itself ever hits an error, it shows what went wrong and a **Reload window** button instead of going blank. Your sessions keep running while it reloads.

## Signing in and agents

{app} uses each command-line tool's own login: `claude`, `codex` and `gemini`. If you're signed in in your terminal, you're signed in here.

Open **Agents** (the row of agent marks at the bottom of the session list) to see each one's state, sign in, or pick a default model. **Sign in** or **Switch account** runs the tool's own login and walks you through it in three steps:

1. **Start the sign-in.** The app starts the tool's login for you.
2. **Approve in your browser.** Your browser usually opens by itself. If it doesn't, press **Open the sign-in page**, or **Copy the link** and open it yourself.
3. **Paste the code, if the page shows one.** When the browser can't hand the login back on its own, the page shows a code. Paste it into the box and press **Send code**; it goes straight to the tool.

The app never sees your password or key. If you want to see exactly what the tool prints, open **Show what … sign-in prints** under the steps. Gemini's login is a full-screen program of its own, so that view starts open for Gemini.

llama.cpp has no sign-in: the row shows whether a llama-server answers at its address.

If Claude ever refuses your login in the middle of a conversation, the message says so with a **Sign in again** button, and **Send again** once the new login works.

## Approvals and trust levels

When a session wants to do something that changes things, like edit a file or run a command, you're asked in the conversation and in **Needs you** in the session list, whichever session it came from.

The trust level in a session's header sets how much it may do without asking:

- **Ask every time**: reads run; every edit and command waits for you, every time. Approvals have no **Always** button.
- **Ask before changes**: reads run; edits and commands wait for you, and **Always** on an approval lets that tool run for the rest of the session.
- **Act, then flag**: edits and commands run, and are marked **For review** in the conversation.
- **Act freely**: it runs on its own. Deleting, force-pushing and similar still wait for you.

**Always** (offered only under **Ask before changes**) allows that tool for the rest of the session. **Ask again for …** in the **…** menu takes that back.

## Reading a conversation

Replies sit in rounded bubbles in the session's colour. Short replies stay narrow; replies with a table, code, a diagram or a chart use the full width.

Tool calls show as one line each with the service's icon and colour (GitHub, Notion, Slack, Linear, a shell command, a file edit and so on). Click a line to see exactly what was sent and what came back. **Running** means it hasn't finished; **Failed** means it returned an error.

If the connection drops or the agent stops in the middle of a turn, a card says so. Nothing is lost: **Send again** picks the conversation up where it was.

## Claude Code features

{app} shows what Claude Code does as it does it, not as raw data.

- **Subagents.** When Claude hands part of a task to a subagent, you see one card with what it's doing now and how many steps it has taken. Open it for its brief and every step it took, nested inside. When it's done, the card shows what it came back with.
- **To-do lists.** The latest list shows open with a progress bar; older versions fold up. The details panel always shows the current one.
- **Plan mode.** A plan shows as a card you can read before anything changes, with whether you approved it.
- **Background commands.** Commands that keep running are marked **In the background**, and checks on them read as such.
- **Compaction.** When a long conversation is compacted to make room, a divider marks the spot and how big it was. **What the summary kept** shows the summary Claude carries forward.
- **Slash commands and skills.** Type **/** at the start of a message to see the commands and skills in that folder. Their output shows in the conversation.
- **Code in a message.** Wrap words in single backticks for `inline code`, or select text and type **`** to wrap it (several lines become a block). Type **```** (optionally with a language, like ```ts) and press Enter to open a code block: the closing ``` is added for you, Enter adds lines, Tab indents, and Ctrl+Enter (⌘Enter on a Mac) sends. Your message shows the code formatted.
- **Images.** Paste an image (or drop one) into the message box to send it to Claude with your message. Each one is made smaller before it's sent, and on Windows its text is read on your computer and goes with it. **Pictures and captures** below has the details. Codex, Gemini and local sessions don't take images.
- **Hooks, skills and CLAUDE.md** work as they do in your terminal, because every session runs the real `claude` program in its folder.

## Panels

Both side panels can be resized and hidden.

- Drag the edge of a panel to resize it. Double-click the edge to go back to the default width. With the edge focused, the arrow keys nudge it.
- Drag a panel almost shut, or press its hide button, to fold it away. **Ctrl+B** toggles the session list, **Ctrl+I** the details panel. In a window under 1080 px wide the details panel starts hidden and opens over the conversation, so the text keeps its width.
- When hidden, the session list becomes a narrow strip of icons, so you can still switch sessions and see what needs you.

Widths and what's open are remembered between runs.

## The Studio

The Studio is the space beside the chat for looking at what a session makes, and for pointing at what should change. Open it with **Ctrl+O**, the Studio button above the chat, or by saying "open the studio". It has four tabs: **Files**, **Changes**, **Site** and **Design**.

**New work opens by itself.** When a session has made something to see or hear, it ends its reply with a card for it, and the Studio opens on it, unless you're in another session, going through changes or comparing versions. Turn that off under **Settings > Replies > Open new work beside the chat**: the card then waits for a click. With more than one thing to show, **Compare** puts them side by side, up to four.

**Files** lists what this session made first, then the rest of the folder. What opens, and what you can do with it:

- **Pages** (HTML): phone, tablet or full width, and it reloads as the file changes. Click **something on the page** to write about it: the message gets its place in the page, so "this button" is never a guess. The button with the crossed-out Wi-Fi sign, or "make it work offline", makes `name.offline.html` beside it: one file with the libraries, fonts, pictures, sounds and models inside. It opens in the Studio or with a double-click, on any computer, with no internet. The page itself isn't changed, so make the copy again after you change it. What can't go inside (a server it talks to, an address it puts together while it runs, a site in a frame) is listed.
- **3D** (GLB, glTF, FBX, OBJ, STL, PLY, 3MF): turn it, play its animations, change the light, see the wireframe. **What's in it** lists size, triangles, textures and materials, and warns about what will be slow on a phone. Click a part to write about that part, or hide it.
- **Video:** step one frame at a time with `,` and `.`, repeat a piece, change the speed. MP4 plays where Windows has the codec, which is nearly always.
- **Sound:** the waveform, its loudness in LUFS with the peak (what Spotify and YouTube go by), and drag over a piece to repeat it or write about it.
- **Pictures:** zoom, the main colours with their codes, and the size on disk. When git has an older version, a slider shows before and after.
- **Tables** (CSV, TSV, JSON rows): sort, search, a short summary of each column, and a chart you can put in the message.
- **Documents and code:** read or see the source. Click a line's number to write about it.

**Mark up.** On a page, model, video or picture, the camera button takes a picture you can draw on: arrow, box, pen, numbered points. **Add to message** attaches it with your note. Taking a picture of a page works on Windows.

**What you change is saved in the file.** Beats, 3D scenes and workflows save a moment after each change, and the bar says so: **Saved in the file**. The arrows undo and redo, and the round arrow puts the file back to how it was when you opened it. By voice: "undo" and "undo everything".

**Changes** shows the git diff of the session's folder: what isn't committed, or the whole branch. Click a line to leave a note, leave as many as you like, and send them in one message. The Studio only reads: it never stages, commits or undoes anything.

**Site** shows dev servers running on this computer, like Vite or Next, and frames them beside the chat. A page that refuses to be framed has **Open in your browser**.

### Files your way: views and collections

The **Files** tab shows a session's files as a **list**, **tiles** or **thumbnails**, and can group them by folder. Pictures, videos, 3D and beats show a small preview, a sound shows its waveform, and a page shows how it looked when you last opened it. A very large file keeps its icon.

**Collections** are topics of your own, like Games, Apps or Beats, across every session and folder. Open the menu on a file to file it under one. The file stays where it is, so nothing is copied, and a web game opens from its collection the way it opens from its project. By voice: "file this under games". The main session can do it too.

### Beats: make music from a description

Ask any session for one: "make me a slow, rainy lo-fi beat", "a backing track for the game's menu". It writes one small file, `name.beat.json`, and the Studio opens it as a grid you can play. No Claude, model or internet is needed to play or change it: the sounds are made on this computer.

- **Steps:** click or drag over a drum row. Right-click makes a step loud, soft or normal.
- **Notes:** click a melody row's name to open its keys. Click to put a note in, drag its middle to move it or its end to make it longer, and click it to take it out.
- **Song:** the blocks along the top are the parts in order. **This part** repeats the one you're in, **Song** plays them all.
- **Each sound:** its level, side, brightness, room, echo and tuning. A sound file of your own, from beside the beat, works too.
- **Export:** a WAV of the whole song, or its notes as MIDI for FL Studio and other music programs.

With the beat open, your voice works on it: "faster", "louder drums", "only the bass", "put a kick on every beat", "copy the chorus", "undo". These run at once and cost nothing. Anything bigger, like "make it sadder", goes to the session.

### 3D scenes: make a character or an object

Ask for one, with a photo if you have it: "make a small robot that waves", "make this mug". The session writes `name.scene.json`, built from smooth shapes, and the Studio opens it to turn, change and play.

- **Colors:** each named color changes everywhere it's used.
- **Light:** where it comes from, how high and strong, or a ready-made one like sunset.
- **Parts:** click one to pick it, then change its color and finish or hide it.
- **Export:** a `.glb` with named parts and its moves, for Blender, Unity, Godot or three.js. Or a picture of the view.

By voice: "make the scarf red", "light it like sunset", "make the backpack bigger", "play the wave". It makes clean, stylised models. For a close copy of a photo, with its real surface, use **Photo to 3D** below.

### Pictures, songs and photo to 3D: your own ComfyUI

{app} runs workflows in the ComfyUI on your computer, on your own graphics card, with your own models and LoRAs. {app} looks for it at `http://127.0.0.1:8188`; change that in **Settings > Local model > ComfyUI address**.

**Give its folder once**, in **Settings > Local model > ComfyUI folder** or on the page that says ComfyUI isn't running. The portable folder works, and so does the ComfyUI folder inside it, on any drive. With it you get:

- **Start ComfyUI**, only when you press it or say "start ComfyUI". It opens in a window of its own and stays open when {app} closes. If one already answers, no second one starts.
- The exact folder for a missing model file, with a button that opens it.
- Your models and LoRAs while ComfyUI is off, and which of them belong together.

{app} writes nothing in that folder. A drive that's unplugged is named as the reason, and when it comes back with another letter, one press uses it there. Two copies of ComfyUI beside each other work too: choose the one to start. Models they share through `extra_model_paths.yaml` are found in both, also with a relative `base_path`.

**Start one** with the **+** in Files, from **Ctrl+K** ("Make a picture", "Make a song"), from a picture's menu (**Change it with ComfyUI**, **Make it 3D**), or by asking the main session. Each one is a file, `name.comfy.json`, and what it makes is saved beside it.

- **Picture, fast**, **Picture with your LoRAs** (SDXL), **Picture with FLUX**, **Change a picture**, **Photo to 3D** (two models to choose from) and **Song**, with your own lyrics or none.
- **Run** makes it, and the result says how long it took, so you can compare models. **Another one** makes a different one from the same settings. Your card does one at a time, and a run goes on when you close the page.
- **Model files to download first** lists what your ComfyUI doesn't have, with the size and the folder each goes in. {app} never downloads them by itself.
- **Add a LoRA** puts the ones made for your model first. A LoRA for another kind of model stays choosable, with a warning, because it does nothing useful there. One that's damaged or never finished downloading can't be chosen, and the page says how much of it is there. {app} reads this from the start of each file, so it needs the ComfyUI folder.
- **Nodes** shows the workflow itself, from top to bottom, and lights up the node that's working. Click a node to change its values.
- **Your own workflows** work too: in ComfyUI, export one with **Export (API)**, save it in the project as `name.comfy.json`, and open it here.

By voice, with one open: "set the prompt to a fox in the snow", "make it wider", "run it", "another one", "undo", "show the nodes". These cost nothing.

**FLUX or SDXL?** FLUX follows a long description closely and draws hands and lettering better, and takes several times as long. SDXL is quick and has a box for what to leave out. For FLUX, write whole sentences: what is where, the light, the camera. If you already have a checkpoint of the same kind, a new workflow uses yours instead of asking for a download. FLUX.1 dev's own licence is for non-commercial use of the model; read it before you sell what you build on it.

**Versions.** Songs need ComfyUI 0.49 or newer, and the page says so when yours is older. With PyTorch before 2.8, or CUDA before 13, ComfyUI leaves some of its newer code off: the page then says **Older PyTorch** at the bottom. For pictures it matters little. On one 16 GB card a new copy was 1% faster with SDXL and 7% faster with FLUX, and used more of the card's memory.

**A hot card.** A graphics card that gets too hot slows itself down, sometimes to a quarter of its speed. With an NVIDIA card, {app} says so under the progress bar and beside the time a run took, so a slow run on a hot laptop isn't mistaken for a slow model. It also says so when the computer holds the card far below the power it may use while it isn't hot. Some laptops get stuck like that until you unplug the power cable and plug it back in.

For a photo to 3D, use one object, all of it inside the picture. The result opens in the Studio and exports as `.glb`; it has no skeleton, so it can't be animated as it is. Songs are made with ACE Music, whose licence asks for the credit you see under them and allows selling what you make below a yearly revenue of USD 500,000.

If {app} and your local language model share one graphics card, stop that model before a big workflow. The workflow's page warns you when other programs hold a lot of the card. A newer ComfyUI doesn't count its own models, so then {app} asks Windows who holds what, and says nothing when Windows can't tell.

Sessions know these files because {app} gives them short skills when they start. Your own Claude Code setup isn't changed. Turn that off in **Settings > Replies > Teach Claude the Studio's beats and 3D**.

### Design: see and try a design system

**Design** reads a project's look and draws it as one sheet: colors with their jobs, type in the real fonts, spacing, corners, shadows, and buttons, fields and messages built from them. Say "show me the design system", pick it from **Ctrl+K**, or open the tab. It's read on this computer in well under a second, with no model and no cost.

**Where it can come from.** The session's project, one app inside it, a web page or your dev server, a file (design tokens, a stylesheet, a `DESIGN.md`, a saved page), or a picture, which gives its colors. For a new one, describe it: the app writes the request in the message box for a session to make. A page that builds itself with scripts has little to read from outside; use its project or a picture instead.

**Read or worked out.** Click any value to see the file and line it was read from. Some things are worked out, like which gray is the border, and the sheet says so.

**Hard to read text** is listed with its contrast, for text and backgrounds that are really used together. 4.5 is the usual lowest for text.

**Try a change.** Click a color, font, size or corner and change it; everything on the sheet follows at once. **Ctrl+Z** undoes, the eye shows how it was. Changes are only on the sheet. From there you can:

- **Ask to apply:** writes the changes, with their files and lines, in the message box. The project only changes when you send it.
- **Keep:** saves a copy in the app, to open in any session.
- **Drop them:** back to how it was read.

**Use it.** In the menu, **Have sessions here follow it** gives every session in this folder these colors, fonts and sizes when it builds something. **Export** writes design tokens (the W3C format, which Figma and Style Dictionary read), CSS variables, a Tailwind theme, or a `DESIGN.md` that coding tools understand.

**With your voice or the main session:** "show me the design system", "make the accent greener", "show the light theme", "undo that", "keep it".

The main session can open things here too ("show me the logo it made"), and so can your voice: "show me what it made", "show me the changes", "open my dev server".

## Previews, diagrams and charts

**Mock previews.** When a session writes an HTML or SVG file, its line has a **Preview** button, and so does the file in the details panel. HTML or SVG pasted in a reply gets **Open the preview**. The preview opens in a window inside the app, where you can switch between full, tablet and phone widths, or **Open in browser**.

Mocks work in the preview much as in a browser: scripts run, and styles, fonts, scripts, pictures and 3D models load from CDNs (Tailwind, Google Fonts, unpkg and the like, over https) and from files beside the mock in the session's folder (`style.css`, `img/logo.png`, other pages). The page stays walled off from the app: it can't reach the app's page, its storage or its commands, can't open windows, can't send what it sees anywhere (its own requests stay inside the preview), can't reach servers on your computer, and can't read hidden files, data or text files, or anything outside the session's folder. If a mock needs live calls to an outside API, use **Open in browser**.

**Tables** have an expand button that opens them full size.

**Diagrams.** A ` ```mermaid ` block in a reply draws as a diagram: flowcharts, sequence diagrams, state machines, entity relationships, timelines and the rest of Mermaid. It takes its colours from the theme you picked. Click the expand button to see it full size. If the diagram has a mistake, you see its source and the first error instead.

**Charts.** A ` ```chart ` block holding JSON draws as a chart, with a tooltip on hover and a **Show as table** switch:

```
{
  "type": "bar",
  "title": "Build time",
  "unit": "s",
  "labels": ["Mon", "Tue", "Wed"],
  "series": [{ "name": "main", "data": [41, 38, 52] }]
}
```

`type` is `bar`, `line`, `area` or `pie`. `unit` can be a currency sign, `%` or any short unit. Up to eight series get their own colour; more are folded into **Other**. The main session knows the format and uses it when a picture says it faster than a sentence. In other sessions, ask for "a chart block" by name.

## Connections

The Wi-Fi icon at the top of the session list shows a coloured dot for how things are: green when everything answers, amber when some things don't, red when nothing does. Click it for the details:

- **Internet**: whether each agent's service answers, and how fast.
- **Agents and logins**: which tools are installed and signed in, and their default models.
- **Local model**: whether llama.cpp is running at the address in **Settings > Local model**.
- **Main session's tools**: whether the main session's link to the app is up.

## Local models with llama.cpp

{app} can talk to a model you run yourself with llama.cpp's `llama-server`. Start it the usual way, for example `llama-server -m your-model.gguf --jinja --port 8080` (the Connections menu has this line with a Copy button), and set its address in **Settings > Local model** if it isn't `http://127.0.0.1:8080`.

- Pick **Local model** as the agent for a new session, or ask the main session to hand a piece of work to the local model. It only does that when you ask and the model is running.
- Local sessions can't read or change files. They're for self-contained text work: drafting, summarising, explaining.
- **Run everything locally**, in **Settings > Local model** or the connections menu, makes new sessions and the main session use the local model, for when Claude is off or not connected. It's off unless you turn it on.
- `--jinja` lets the main session use its tools (start sessions, check on them) when it runs locally. Without it the main session can still talk, but can't hand out work.

### When the local model is slow or stops

- Before the first word arrives you see "llama.cpp is reading the conversation" with a timer. Long conversations take a while to read on a local model. **Interrupt** stops it at any point, even before it answers.
- If the model stops sending partway through, {app} waits 90 seconds, then keeps what it had and adds a note that it stopped waiting.
- If the connection drops partway through, you keep the text so far, with a note.
- **Still loading its model**: llama-server answers but isn't ready. {app} retries for about 20 seconds, then tells you to send again.
- **No longer fits**: the conversation is longer than the context llama-server was started with. Start a new session, or restart llama-server with a bigger `-c`.
- **Isn't answering**: nothing is running at the address. Start llama-server, or check the address in **Settings > Local model**.

The connections icon re-checks the local model after each local reply, so it shows straight away when llama-server stops or starts.

## Voice

{app} can read replies aloud with **Kokoro** and type what you say with **Whisper**. Both run inside {app}: they start and stop with the app, and there's nothing else to install or keep running.

### Getting them

Each needs a one-time download the first time you use it. Press **Download** in **Settings > Voice**, or on the note that shows under a reply's speaker or under the prompt box the first time you try one. Progress shows there, and **Cancel** stops it.

| Model | Size | For |
|---|---|---|
| Kokoro | 350 MB | Reading replies aloud |
| Whisper, English | 209 MB | The mic, when the language is `en` |
| Whisper, many languages | 208 MB | The mic, for `af`, `auto` or any other code |
| Whisper small, English | 636 MB | Optional: more accurate with accents and short commands, roughly 1 to 2 s per clip |
| Whisper distil-small, English | 454 MB | Optional: nearly as accurate as small, a little quicker |
| Whisper large-v3-turbo | 874 MB | Optional, in the graphics-card build only: the most accurate, any language, on an NVIDIA card |
| Wake-word spotter | 3 MB | Companion mode: hears your wake words in the sound itself |
| Speech detector | 0.6 MB | Voice commands and companion mode: tells a voice from a noise |

**Speech model** in **Settings > Voice** picks which model types what you say. Out of the box it's **Base**, the fastest (0.2 to 0.5 s a clip). **The best one downloaded** uses turbo if it can run, then small, then distil-small, then base. Small and distil-small are roughly three times slower than base on the processor and, for some voices, mishear the same words base does, so try teaching it your wake words and app names first (see Companion mode). Settings saved before Dec 19 as **The best one downloaded** keep using the larger model until you pick another.

### Whisper turbo on the graphics card

In a build made with the `gpu-whisper` feature (below), **Large-v3-turbo on the graphics card** appears in the list. It runs Whisper large-v3-turbo through whisper.cpp on an NVIDIA card, inside {app} like the other models: it loads with the mic and is let go after 15 minutes unused. It's given a prompt before each clip: your wake words, the app names you taught it and the apps in your Start menu, so it tends to type "WhatsApp" rather than "water".

- Without the NVIDIA driver, or if the card fails, it falls back to the base English model, so the mic keeps working. **Settings > Voice** says when that's happening.
- It downloads from whisper.cpp's own model page on Hugging Face (the 8-bit file, `ggml-large-v3-turbo-q8_0.bin`) and is checked against a fingerprint like the others.
- A build without the feature doesn't offer it and has nothing of whisper.cpp in it.

- The downloads come from the sherpa-onnx releases on GitHub and are checked against a fingerprint built into {app} before they're used, so a changed or broken file is thrown away.
- They're kept in `%LOCALAPPDATA%\dev.marcel.agent-rs\voice-models` (on a Mac, `~/Library/Application Support/dev.marcel.agent-rs/voice-models`). The bin icon next to a model deletes it.
- Every build of {app}, dev or release, uses that same folder, so a new build doesn't download them again. **Settings > Voice** shows the folder, and under a model that needs downloading it says why (an unfinished download, an incomplete folder, or a different version).
- Builds before Dec 15 downloaded a smaller int8 Kokoro (132 MB). It keeps working: **Settings > Voice** offers **Get full model** for the clearer full one, and replaces the old one only when that download finishes.
- Nothing loads until you use it. Kokoro loads with the first sentence it reads (or when a turn starts, if **Read new replies aloud** is on), and Whisper loads while you're still speaking. A model you haven't used for 15 minutes is let go to free the memory. **Settings > Voice** shows **Loaded** while one is in memory.
- Everything runs on the processor, apart from Whisper turbo on the graphics card. Nothing you say or have read leaves your computer.

### Building with voice on Windows

Building {app} from source needs **LLVM** for the voice engine (`winget install LLVM.LLVM`; set `LIBCLANG_PATH` if it isn't in `C:\Program Files\LLVM`). `npm run tauri dev` and `npm run tauri build` build the voice engine first and put its libraries where the app build and the installer expect them, so a clean build needs no retries. The installed app doesn't need LLVM.

#### The graphics-card build (Whisper turbo)

For Whisper turbo on an NVIDIA card, build with the `gpu-whisper` feature. This needs, once:

1. The **NVIDIA driver** (already there if the card works in games or CUDA apps).
2. The **CUDA toolkit** 12.x from NVIDIA (`winget install Nvidia.CUDA`, or the installer from NVIDIA's site). It sets `CUDA_PATH`; open a new terminal afterwards. Check with `nvcc --version`.
3. **CMake** (`winget install Kitware.CMake`) and Visual Studio's C++ build tools, which the Rust toolchain already needs.
4. **CUDA's Visual Studio extensions.** The CUDA installer only adds them to the Visual Studio editions it finds, and often misses the Build Tools, so CMake stops with "No CUDA toolset found". In PowerShell as administrator, copy them in (this is the Build Tools path; use your edition's folder if it differs):

   ```
   Copy-Item "$env:CUDA_PATH\extras\visual_studio_integration\MSBuildExtensions\*" "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\MSBuild\Microsoft\VC\v170\BuildCustomizations\"
   ```

   Check that `CUDA 12.x.props` is in that folder afterwards. Building with Ninja from an "x64 Native Tools" prompt (`$env:CMAKE_GENERATOR="Ninja"`) skips this step.
5. **LLVM 19 for this build.** whisper.cpp's Rust bindings are made by libclang, and LLVM 23 makes them wrong (the build fails on a size check for `whisper_full_params`, after compiling whisper.cpp). LLVM 19.1.7 works. Keep your newer LLVM if you like: put 19 in its own folder (for example `C:\LLVM19`, from the LLVM 19.1.7 release) and point this build at it with `$env:LIBCLANG_PATH="C:\LLVM19\bin"`. {app} now uses whisper-rs 0.16, whose newer bindgen may cope with LLVM 23, but that hasn't been tried yet.

Then, in `apps/desktop`:

```
npm run dev:gpu
npm run build:gpu
```

Both run `scripts/check-gpu-build.mjs` first. It checks for the CUDA toolkit, the Visual Studio extensions and the libclang version, and stops in seconds with what to fix rather than half an hour into the build. To build with a libclang it says is too new, set `$env:AGENT_RS_ALLOW_NEW_LIBCLANG="1"`. (`npm run tauri dev -- --features gpu-whisper` still works; it skips the check, though the app's own build script still stops early on LLVM 23.)

The first build compiles whisper.cpp with CUDA and takes a while (10 to 30 minutes). To build only for your card, set `CMAKE_CUDA_ARCHITECTURES` first (a Quadro RTX 5000 is `75`: `$env:CMAKE_CUDA_ARCHITECTURES="75"` in PowerShell).

The build copies CUDA's runtime libraries (`cudart64_*`, `cublas64_*`, `cublasLt64_*`, about 500 MB) from the toolkit into the installer, so the installed app doesn't need the toolkit. It does need the NVIDIA driver: this build won't start on a computer without one, so share the normal build with others.

### Your own servers instead

If you already run Kokoro-FastAPI and whisper.cpp's `whisper-server`, pick **My own servers** in **Settings > Voice** and put in their addresses. {app} only talks to them on this computer (127.0.0.1 or localhost) and refuses an address anywhere else.

```
docker run -d --name kokoro -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
whisper-server -m models/ggml-base.en.bin --host 127.0.0.1 --port 8081
```

### Reading replies aloud (Kokoro)

- Under each reply, next to the reactions, is a speaker. **Read aloud** starts it; while it reads you get **Pause** (and **Carry on**), **Replay from the start**, **Stop**, and which sentence it's on.
- **Voice blend** in **Settings > Voice** has a row each for US female, US male, UK female and UK male. Pick a voice in any of them and set its share; Kokoro blends them into one voice. Built in, there are 28 English voices to pick from. **Try this voice** plays a line with the settings as they are now.
- **Speed** runs from 0.5× to 2×. **Pause after a full stop** adds silence after each sentence that ends with a full stop, question mark or exclamation mark. Headings and list items get a short gap.
- **Read new replies aloud** (off by default) reads the last reply of a turn when it finishes in the session you're looking at.
- What's skipped: code blocks, inline code, tables, diagrams, charts, links, emoji and commit ids such as `5d0ff89`. Paths read as their file name. What's kept: times such as 14:30 or 3pm and amounts such as $5.20 or R1,200 (read as "1,200 rand"), even inside code marks.
- Each sentence is made while the one before it plays, so it starts after the first sentence, not the whole reply. Replay uses what it already made.

### Speaking instead of typing (Whisper)

- The **mic** button sits in the row of icons under the message box. Click it and speak; it shows **Listening** with a timer and a dot that moves with your voice. **Done** sends the recording to Whisper and types the words where your cursor was. **Esc** or **×** throws it away.
- A recording stops by itself after 3 minutes.
- **Language you speak** in **Settings > Voice** is a code such as `en` or `af`, or `auto`. `en` uses the English model, which is more accurate for English; anything else uses the one that knows many languages. With your own server, a `.en` model only knows English.
- Whisper works on 30 seconds at a time, so a longer recording is cut at the quietest moment before each 30 seconds and typed out in one go.
- The first time, Windows may ask whether {app} can use the mic. If it's blocked, allow it in **Settings > Privacy & security > Microphone** and try again.
- On a Mac, macOS asks once whether agent-rs can use the microphone. If you said no, turn agent-rs on in **System Settings > Privacy & Security > Microphone** and restart the app.

## Pictures and captures

Pictures cost tokens by their size: about width × height ÷ 750. Claude scales anything bigger than about 1.15 megapixels down anyway, so a full 4K screenshot and a 2560 × 1440 one cost the same, about 1,530 tokens. {app} makes each picture smaller before it goes, and on Windows reads its text on your computer, so Claude can often work from the words.

### The message box

The message box floats over the bottom of the conversation, and the conversation scrolls underneath it. Under the text is one row of icons: the **camera** (capture a window, Windows only), the **picture** (pick image files from your computer), the **mic**, and **Send** at the end. The faint line beside them lists the keys: **Enter** sends, **Shift+Enter** starts a new line, **/** opens commands, and **Ctrl+V** or dropping a file adds a picture. While a reply is coming in, a **hand** button interrupts it.

With the cursor at the very front of the box, **Up** brings back the last message you sent in this chat, and more presses go further back. **Down** comes forward again, ending at what you were typing. You can change a message before you send it again. Pictures aren't brought back, only the words.

What you type while a message is on its way stays in the box for the next one, also when you go to another session meanwhile. **Ctrl+Z** undoes what the app put in the box too: a Tab in code, words you spoke, a message brought back with **Up**.

The picture button and **Ctrl+V** end in the same place. Use whichever is closer: **Ctrl+V** for a screenshot you just took, the picture button for a file on disk.

### Pasting and dropping

- Paste or drop a picture into the message box, or click the **picture** icon and pick one or more files. It's scaled so its longest side is **1280 px** (change it in **Settings > Pictures**). PNGs stay PNG when that's small enough; photos become JPEG.
- Cells from Excel and text from Word paste as text, though Windows offers a picture of them as well.
- Under each thumbnail is what it will cost, such as **≈ 790, was 2,750**. Click the thumbnail for its menu:
  - **Crop**: drag a box over the part that matters. Cropping is the biggest saving, since a window is usually a small part of the screen.
  - **Send original size**: skip the scaling for this one, for small print you need read exactly.
  - **Send only its text**: leave the picture out and send what Windows read in it. Shown as **Text only** under the thumbnail.
  - **Show the text**: what was read, so you can check it before sending.
  - **Remove**.
- With **Send only the text when that's enough** on in **Settings > Pictures**, a picture that's mostly words (an error dialog, a page of text) starts as text only. You can switch the picture back on from its menu.

### Capturing a window (Windows)

- The **camera** button next to the picture icon lists the windows that are open. Pick one and it's added to the message box like a pasted picture: just that window, without the rest of the screen, even if it's behind other windows.
- Its text comes from the app itself where the app shares it (Windows' accessibility tree), and from Windows' own text recognition otherwise, whichever found more.
- **Number its buttons and fields** draws a numbered box on each button, field, link and tab, and adds a key under your message (`4: button "Save"`), so you and Claude can talk about "4" instead of describing where it is.
- A minimised window can't be captured; bring it back first. A few apps that draw with protected video come out black; use **Win+Shift+S** and paste for those.
- Capturing only looks. Clicking and typing in other apps is a separate switch (see Acting on the screen).

## Reading the screen (Windows)

{app} can read a window as a short list of its buttons, fields, checkboxes, tabs and links, with their state, plus some of its text. It comes from Windows' accessibility tree, the same one screen readers use, so it costs far fewer tokens than a screenshot. With a second switch on, the main session can also press, toggle, scroll and type there, asking you before every click and all typing.

- **The Screen reading panel:** the eye button in the side list. Pick a window (or leave it on the window behind {app}) and press **Look**. You see the list exactly as the main session would get it, with a state number, how long it took and about how many tokens it is.
- **Say "what's on screen"** (or "read the screen", "look at my screen") with the voice key: it reads the window you're in and opens the panel. In companion mode it tells you out loud instead.
- **The main session** can read the screen with its `look_at_screen` tool only when **Settings > Screen > Let the main session read the screen** is on. It's off until you turn it on.
- **Scrolled out of view:** controls in parts of the window you'd have to scroll to (further down a Settings page, say) are listed at the end under **off screen** with an o-number (`o3`). The only thing you can do to one is scroll it into view; the fresh list then gives it a normal number.
- **Rows** of a list or table come as one line each, with their fields after the name (a file's date, type and size).
- **Long lists** stop at 80 controls. Type a control's number and press **Look inside** (the main session passes `within`) to list what's inside it, such as a long file list.
- **Password fields** are listed by name only. {app} never reads what's in them, here or in a window capture.
- Each look gets a state number (`s7`). It only changes when the list does. Every action names the state it was planned on, so nothing is pressed on an old picture.

### Acting on the screen

- **Turn it on:** **Settings > Screen > Let the main session press, scroll and type there too** (you can turn it on once screen reading is on). It's off until you turn it on.
- **What it can do:** press a button or link, turn a switch on or off, open or close a menu or tree item, select a tab or list item, focus a control, and scroll. Everything goes through the control's own accessibility actions: the mouse never moves. A password field can only be focused.
- **Typing:** three more actions. **Set** replaces a field's whole text at once (or clears it). **Type** types text into a field as if from the keyboard, up to 1000 characters; each line break presses Enter. **Key** presses one key or shortcut (`ctrl+s`, `enter`, `alt+f4`, `page down`) in a control or the window. {app} brings the window to the front and checks that the field still has the focus between every 16 characters, so typing stops rather than landing somewhere else.
- **Never typed into:** password fields; terminals, PowerShell, Command Prompt, WSL and the Run box or Start search (the main session uses its own shell tool for commands), and a terminal inside another app when the cursor is in it, like VS Code's; a window whose app {app} can't tell; User Account Control and Windows Security prompts (nothing at all happens in those). The Windows key and system shortcuts (Ctrl+Alt+Delete, Alt+Tab, Ctrl+Shift+Esc) are refused.
- **It asks first:** before every press, toggle, open, close, select, set, type or key, a card at the top of {app} asks you, naming the control and the app ("Turn on toggle "Bluetooth" in Settings?"). **Yes, do it** goes ahead; **No**, Esc, or no answer within a minute means no, and the main session is told to ask you what you'd like instead. Typing shows the exact text in a box, so you see what will be typed before you say yes. Focus and scroll don't ask. A control whose name, help text or window has a word like send, delete, pay, buy, install or sign out is marked in red, and Enter won't answer it by accident; so are Enter, Delete, Alt+F4 and Ctrl+W, and typed text with a line break. Typing cards never take Enter either.
- **Fewer questions:** **Settings > Screen > Ask before** is **Every action** to start with. **Only risky ones** lets ordinary clicks and typing go ahead without a card. It still asks before anything marked in red, a button like Don't save, Replace, OK, Allow, Call or Close, a control with no name, replacing text that's already in a field, any key that does more than move around (so Enter and shortcuts), and keys pressed where {app} can't see which field gets them. Voice tasks and remembered steps still ask once before they start.
- **Typing is checked:** {app} types one character, waits until the field shows it, and types it again if it never arrived (about 15 seconds for 1,000 characters). If the text isn't there as it should be, it stops and says so instead of "Done", and a chain stops there. Text with a line break or tab isn't checked, since those can send it or leave the field. Text is never spelled out as separate key presses.
- **Nothing on an old picture:** right before acting, {app} reads the control again. If its name, type, state, place or (for typing) its text changed, or the window's title changed, nothing is done and the main session gets the window as it is now to plan again.
- **After each action** it looks again and hands back only what changed (`+` and `-` lines) with the new state number, or the whole list when numbers moved.
- **Esc twice** (quickly, anywhere) stops screen actions, typing too (between batches of 16 characters; the session is told how much was typed): a question that's waiting counts as no, and the main session can't act again until you send it a message or press **Go on**.
- **Go on** on the pause notice lifts the pause and, if it was the main session that was stopped, sends it "Go on with what you were doing on screen." If typing was cut off, it knows exactly what text is left and types only that. It still asks as usual before it acts. If it was a voice task that was stopped, Go on carries on with that task: the start card isn't asked again, and it's told what it already did so it doesn't type or send twice. Typing, keys and risky steps still ask.
- **Hands off while it acts:** once you say yes, leave the mouse and keyboard alone until it's done. Moving the mouse, clicking, scrolling or pressing any key while {app} acts pauses screen actions at once, the same as Esc twice, and hands control back to you; the card at the top says which it was. The first moment after your yes doesn't count, so letting go of the button is fine, and once a single action is done you can move again while {app} reads the window back. {app} only notes that you touched something, never which key.
- **Several steps, one question:** for a task like "open About in Settings", the main session can send the steps together. The card lists every step in order, with all the text it would type, and one **Yes, do it** covers them all. After the first step, each control is found by its name in the window as it is then, and one that's scrolled out of view is scrolled in first. The chain stops, and says how far it got, when a control isn't there, when a step turns out to need more care than the card showed, or when another window comes to the front.
- **An app that hangs:** {app} gives an action 12 seconds (30 for typing), then calls it off, so it can't happen later behind your back. Part of it may have happened, and the main session is told to look before it tries again.
- **Which window:** a window is found by its exact app or title first, then by part of one. Dialogs an app opens, like Save As, are found by their title too.
- **Remembered steps:** when you ask for something you'll want again (turning Bluetooth off, say), the main session can keep the finished steps under your words. Say the same words with the voice key later and {app} runs those steps itself, with no model call, still asking you once on the card. The app's window has to be open already ("Settings isn't open. Open it and say it again."). A switch keeps the way it went: a remembered "turn Bluetooth off" only turns it off, and leaves it alone when it's off already. Steps that type, or that look like they send, delete or pay, are never kept. The **Remembered steps** list at the bottom of the Screen reading panel shows them, with **Forget** on each. Turn it off with **Settings > Screen > Remember finished screen steps for voice**.
- **Voice tasks on the screen:** say a doing phrase with the voice key, like "turn on Bluetooth", "click Sign in" or "reply thanks to Mom on WhatsApp", and a small Haiku session (the hands planner) does it one step at a time instead of the main session. It can open an app, open a Settings page, switch windows, look, and act on what it sees. It asks you once on the card before it starts. After that yes it clicks without asking again, but it still asks before it types, presses a key, or does anything that looks like it sends, deletes or pays. It stops after 15 steps, a minute of its own work (time you spend on a card doesn't count) or about 20,000 tokens (a list of parts gets more, see below), and touching the mouse or keys stops it, also while it waits for a window to open. "Turn on" never turns something off: a switch that's there already is left alone. Your own Claude Code hooks, plugins and CLAUDE.md aren't loaded for it. Remembered steps still run first when your words match them. Questions ("what is Bluetooth?") never go to it. Needs Screen reading and Screen actions on, and **Local only** off. Turn it off with **Settings > Screen > Do spoken screen tasks with the hands planner**; those phrases then go to the main session.
- **Correct it while it works:** hold your voice key (or say your wake words in companion mode) while a voice task runs, and it waits, starting nothing new, until you've spoken. Say "no, the other one" or "make that Friday" and the same task changes course: steps it hadn't done yet are dropped and it plans again with your words. What it already did isn't undone unless you ask. Say nothing and it carries on.
  - **A card that's up closes** when you correct the task. An earlier yes never covers what comes after a correction: typing, keys and risky steps ask again.
  - **"Yes" out loud never answers a card.** Press the button. "No" out loud does count, as the safe answer.
  - **"Stop", "cancel", "wait" or "never mind"** stops the task, and **Go on** can pick it up. "Quiet" and sound commands ("volume down") leave the task alone.
- **Windows without named buttons:** some windows (drawing areas, a few old apps, many games) don't tell Windows what's in them. Only there, a voice task sends Claude a picture of that one window, made small first, and Claude answers with the place to click. Claude notes every button it sees in that first picture, so later clicks go by those notes. Before each click {app} checks on your computer, at no token cost, that the place still looks the same. Afterwards it sends only the parts of the window that changed, or a whole new picture when much of it did. It remembers the buttons of the last three such windows for ten minutes, in memory only, so "click blue" soon after "click red" starts without a picture. It reads the words at that spot itself, and asks you with the place ringed in red when they look like sending, deleting or paying, when they don't fit what Claude says is there, or when it can't read them. Password boxes are blacked out in the picture and never clicked. A whole picture costs up to 1,200 tokens inside the same 20,000, so expect ten or more clicks a task in a window that stays mostly the same, and about seven in one that changes all the time. {app} waits for a window that's being moved to stand still, and tells you when what you want is off the edge of the screen. It can't scroll, drag or type by position. Some games ignore clicks from software and some forbid them, so check a game's rules first; {app} doesn't hide that a click comes from software.
- **A list for longer jobs:** ask for several things at once ("open Settings, turn on Bluetooth, then turn on dark mode") and the hands planner writes a list of up to 12 parts first. The bar at the top of {app} shows it, with each part ticked off or marked blocked and why. It can't call the job done while a part is open, and one blocked part doesn't stop the others.
  - **Limits:** each part gets the 15 steps, the minute and the 20,000 tokens. The whole list stops at 60 steps, 5 minutes or about 80,000 tokens. Then press **Go on**, or say "carry on with the list", to do the rest. Blocked parts are tried again.
  - **The list allows nothing by itself.** The start card shows everything you asked for, and typing, keys and risky steps ask as they always did. Only you can change the list, by correcting it; text on the screen can't add to it. A **No** on a card ends the job.
  - The list isn't saved to disk, so it's gone when {app} closes.
- **Try it yourself:** the Screen reading panel has an action row under the list: pick an action, type a control number (or `o3` to scroll one into view, or nothing to scroll the window or press a key in it), add the text or key for set, type and key, tick **Dry run** to check it without doing it, and press **Do it**. Your own clicks from the panel don't ask, except risky ones.
- Some apps answer an action by opening a menu or dialog that closes again when {app}'s question card takes the focus. If that happens, answer and ask the main session to try again, or do that step yourself.
- Browsers and Electron apps (Edge, Chrome, Slack, VS Code, Obsidian) build their page's list only once something asks for it, so the first look at one waits up to a second for the page to appear. They don't need `--force-renderer-accessibility`. An app that shows a web page in a window of its own (WhatsApp) is read as one window. Games, and apps that draw everything themselves (Minecraft, the Warp terminal), list next to nothing.

## Voice commands

Hold a key, say something, let go. It works from any app, not just {app}.

- The key is **Ctrl+Alt+V** unless you change it in **Settings > Voice commands** (click the box, then press the keys together; Esc keeps the old key). The first time, {app} downloads the 1 MB speech detector.
- If another app already holds the key (the Claude desktop app holds Ctrl+Alt+Space, the first default), {app} says so at start-up, with a button to pick another, and under the key in Settings as soon as you press it there; your old key stays when the press went to the other app. Copies that still had Ctrl+Alt+Space move to Ctrl+Alt+V on their own; a key you picked yourself stays.
- While you hold it, a bar at the top shows what it hears. The bars turn green only when it's sure it's hearing speech.
- Pressing the key always stops anything being read aloud, so you can talk over a reply.

### What you can say

| Say | What happens |
|---|---|
| "stop", "quiet", "stop reading" | Stops reading aloud. Never stops work. |
| "pause", "carry on", "say that again" | Pauses, resumes or rereads the last reply |
| "cancel", "cancel the task", "cancel the landing page" | Stops the session's current turn. Only these exact words cancel; nothing else does. |
| "switch to the API task", "go to main" | Opens that session |
| "new session", "new session called voice tests" | Starts a session in the folder you used last |
| "capture Slack", "take a screenshot of Notepad" | Captures that window into the message box, for you to check and send |
| "what's on screen", "read the screen" | Reads the window you're in as a list of its controls and opens the Screen reading panel |
| "next tab", "volume up", "minimize" | Runs at once, with no model call (see Instant commands) |
| "no, the other one", while a voice task runs | Changes that task (see Acting on the screen) |
| "open voice settings", "show the guide", "hide the session list", "use the light theme" | Anything in the **Ctrl+K** box that has a name you can say |
| "what can I say?" | Shows a list of what works right now, for what you have open |
| "show them as thumbnails", "file this under games", "use the spec first method" | Works on the Files tab, your collections and your methods |
| "louder drums", "make the scarf red" | Changes the beat or 3D scene that's open (see The Studio) |
| "build the loop", "make the skill" | Presses the button on the line above the message box |
| "make it wider", "another one", "run it", "start ComfyUI" | Works the ComfyUI workflow that's open (see The Studio) |
| "carry on with the list" | Picks up a list of parts that stopped before it was finished |
| The words of a remembered step list ("turn Bluetooth off") | Runs those screen steps again, asking once on the card, with no model call (see Acting on the screen) |
| "turn on Bluetooth", "click Sign in", "reply thanks to Mom on WhatsApp" | The hands planner does it on the screen, asking once before it starts (see Acting on the screen) |
| "quick question, what's 12% of 340?" | Asks a session called **Quick questions** on Haiku, kept ready so it answers fast |
| Anything else | Sent as a message to the session you're looking at |

With **Read the answer as it's written** on, the reply to a spoken message is read a sentence at a time while it's still coming in.

### Instant commands

These run on your computer the moment Whisper has your words, with no Claude and no local model.

| About | Say |
|---|---|
| Tabs | "next tab", "previous tab", "new tab", "close tab", "reopen tab" |
| Pages | "go back", "go forward", "scroll down", "scroll up", "scroll to the top", "scroll to the bottom" |
| Editing | "copy", "undo", "redo" |
| Windows | "minimize", "maximize", "restore window" |
| Sound | "volume up", "volume down", "mute the sound", "unmute" |
| Media | "play", "pause the music", "next song", "previous song" |

- They act on the window in front. Saying it is your go-ahead, so there's no card, except for **close tab**, which always asks.
- Tabs, pages, editing and windows need Screen reading and Screen actions on. Sound and media work without them.
- "Again" within a minute repeats the last one.
- Only the whole phrase counts. "Next tab and click Sign in" goes to the hands planner.
- "Pause" on its own still pauses reading aloud, and "mute" on its own still means {app}'s voice.
- With {app} itself in front, "go back", "go forward", "copy", "undo" and "redo" go to your session as a message.
- They keep to the same refusals as every other screen action: no keys in terminals, the Run box or Windows security prompts.

### How it decides

1. **Fixed phrasings** first, with the names filled in from what's open right now: your sessions and the windows on screen.
2. **Close matches** for short commands said a bit differently ("please stop reading it").
3. **Your local model**, if llama-server is running, for short commands neither of those caught. It has 1.5 seconds and can't cancel anything.
4. Everything else goes to Claude.

### Noise

- The mic's own echo cancellation keeps a reply that's being read aloud from being heard as you, and its noise filter runs first.
- **Filter out background noise** then removes fans, typing and room noise (RNNoise) before the speech detector listens.
- **How strict it listens** sets how sure the speech detector must be that it's a voice; **Shortest speech it listens to** drops anything shorter, such as a cough or a click, when it listens hands-free. With the voice key held, a quick word like "stop" always counts. Raise either if noise still gets through.
- Everything runs on your computer.

## Companion mode (Windows)

A small round agent that floats over every other app and listens without a key, like Skydive. Turn it on with the **orbit** button at the top of the session list. {app} then minimises itself into the orb, in the bottom-right corner of your screen unless you give it another place.

- Its colours follow the colour theme you picked in **Settings > General**. Amber for "needs you" and red for an error or a stop stay the same in every theme.
- **Click the orb** to bring {app} back and end companion mode. **Drag it** to move it; let go over an edge, it comes back onto the screen. Everything around the orb lets clicks through to the app underneath.
- The particles inside it show what it's doing. They drift slowly while it **waits for the wake words**, gather into a shell when it's **listening**, and ripple with your voice as you speak. They circle in tilted rings while it's **thinking** and run as a wave while it's **speaking**. One amber ring with a question mark means it **needs your yes**. Settled grey dust means **paused**, and a still red core means it **stopped acting on your screen**.
- **Where it starts:** pick a corner or a side in **Settings > Companion**, on the small picture of a screen. An orb that's open goes there at once. For any other place, drag it there, hover over it and click the **pin**, or say "start here from now on" after your wake words. A pinned place belongs to that screen; when the screen isn't connected, the orb takes the same place on the one {app} is on. Dragging without the pin lasts until you close it.
- What it heard and what it's answering show in a bubble that keeps to the side with room: left of an orb on the right, right of one on the left, and above or below one in the middle. It changes sides as you drag.
- It moves with fewer frames after a minute of waiting and stops drawing while it's paused. If Windows' **Animation effects** are off, each state is a still picture.
- Hover over the orb for the **pause** button, which closes the mic until you click it again.
- With the key held, everything you say is kept and typed out in one go, so pausing between words is fine. Start when the bar says **Hold the key and talk** (it says **Starting the mic…** until then). `companion.log` gets a line with the times and the number of words, never the words.
- Your push-to-talk key still works. In companion mode it wakes the orb instead of opening the bar at the top.
- If the orb doesn't appear within 10 seconds, {app} closes it, comes back and says why. What happened is written to `companion.log` in `%LOCALAPPDATA%\dev.marcel.agent-rs\logs`: the mic's loudness every 15 seconds, when it hears speech, what Whisper typed out, whether the wake words were found, where the request went and what came back.
- In companion mode, a question that isn't a command goes to the **Quick questions** session (Haiku), not to the session you had open, so the answer comes fast. Quick questions runs in its own empty folder (`quick` in the app's data folder) with no tools, so it answers in a sentence or three and never stops to ask for permission. Ask a coding session for anything that needs files or commands.
- **"Open WhatsApp"** (or "launch", "start up") opens the app straight away from your Start menu, or brings its window forward if it's already open, without asking Claude. It also catches some mishearings ("open what's up", "open whatsup") and ignores words Whisper adds after the name ("open WhatsApp desktop please", "open what's up this though"). It also skips a word or two before "open" ("can you open Spotify"), but not "don't open". If no app sounds close enough, the orb says so out loud and names the closest one. In companion mode an "open ..." never goes on to Quick questions, which can't open anything.
- **"Open WhatsApp?"** When a one-word name only comes close to one app ("open water"), the orb asks first. Say "yes" (or "yeah", "sure", "open it") within 10 seconds to open it, or "no". After a yes it remembers what it heard, so next time "open water" opens WhatsApp straight away. **Settings > Voice > Forget them** clears what it learnt.
- **"Weather or WhatsApp?"** When the name is only near an app's name (two or more letters out, like "water" for Weather) and also sounds like another app, the orb asks which and opens neither until you say. Say the name, "the first" or "the second", or "no". The app you've opened by voice in the last half hour is offered first. Your answer is learnt too, so the next "open water" opens it straight away. A name only near one app, and like nothing else, gets "Open Weather?" instead; one letter out on a longer name ("wether") still opens.
- **"Open what?"** If you only say "open", the orb asks which app and listens for the name without the wake words.
- When a session it asked something stops to wait for your OK, the orb says "It needs your OK in ..." and shows it, with a link to open that session.
- The Kokoro voice is loaded as soon as companion mode starts and kept loaded while it's on, so the first answer isn't slow.
- If your mic is so loud that it clips, the orb tells you once. Clipped sound is what makes Whisper mishear most often: turn the mic's level down in Windows' **Sound settings > Input** until it stops. {app} also softens the loudest peaks and evens out each stretch of speech before Whisper hears it. Windows' own automatic gain is off in companion mode, because it kept turning quiet rooms up into noise.

### When it listens

Set this in **Settings > Companion**.

- **Wake words** (the default): it only acts on what starts with your wake words, **Hey Claude** unless you change them. "Hey Claude, what's left on the API task?" After it answers, it stays awake for 8 seconds, so you can follow up without the wake words.
- **Open mic**: it acts on anything you say that sounds like a request. Short noise like "thank you" or a cough is left alone.

The wake words are heard two ways:

- **The wake-word spotter** (download it in **Settings > Voice**) listens to the sound itself for the wake phrase, whatever Whisper makes of it. When it hears them, the orb says "I'm listening." straight away, and whatever came after in the same breath is taken as the request, even if Whisper typed the wake words as "Take load". It works with any wake phrase you set.
- **In what Whisper writes down**, as before, with or without the spotter.

**Pick a phrase Whisper hears well.** **Settings > Companion** offers **Hey Claude**, **Hey Computer** and **Okay agent**, or type your own. If it misses your wake words three times in two minutes, the orb suggests teaching it or picking another.

**Teach it your voice.** **Teach the wake words** in **Settings > Companion** records you saying them four times. Whatever Whisper types each time ("take load", "take lord") is kept as your version of the wake words, so it wakes on that from then on. A take that's too short or too common to be safe ("take a") is left out and Settings says so. The versions it learnt show as chips, each with a button to remove it. Changing the wake words sets them aside until you teach the new ones.

**Teach it your app names.** In **Settings > Voice**, under the speech model, type an app's name and say "open" and the name three times. What Whisper types ("water") is kept as that app's name, so "open water" opens WhatsApp. A yes to "Open WhatsApp?" teaches it too. Each learnt name has a button to forget it.

A name Whisper often mishears ("Hey Cloud") still counts, and after a greeting so do "code" and "claw" ("Hey code, open WhatsApp"), but not on their own, so "Code the login page" doesn't wake it. A short clip that only sounds like it ("Take Lord", "Make good") also counts: it wakes the orb up and it listens for your request.

Wake words said on their own are the hardest part, because Whisper hears very little. To help:

- Each stretch of speech includes the 0.3 seconds before it, so the start of "Hey" isn't cut off.
- It waits for 0.9 seconds of quiet before it treats what you said as finished.
- If a short clip did nothing and you speak again within a second and a half, the two are joined and Whisper hears them together.

If turbo is chosen but this build or computer can't run it, the best English model you've downloaded is used instead.

The processor models (base, small) can't be given a list of words to expect, so an app name or wake word they've never heard can still come out wrong: teaching helps most there. Whisper turbo on the graphics card is given your wake words and app names before each clip. `companion.log` shows what it heard each time, with the model's name.

### While it's talking

The rule from voice commands holds: noise never cancels work.

- Your wake words on their own stop the reading and it listens. Your wake words with a request stop the reading and act on the request.
- **"stop"** stops reading; **"pause"** pauses it, and **"continue"** picks it up.
- Anything else said while it reads is ignored, so its own voice coming back through your speakers can't set it off. Headphones help most in open mic mode.
- Only "cancel" (with the wake words) stops a session's work, as with voice commands.
- While a voice task runs on the screen, your wake words hold it back and what you say next is for that task, "stop" included (see Acting on the screen).

## Reactions and feedback

Under every reply there's a row of four reactions. The newest reply always shows it; older replies show it when you point at them.

| Reaction | What the session hears |
|---|---|
| 👍 Go ahead | "Yes, go ahead." It carries on with what it proposed. |
| 🙏 Thanks | Nothing straight away. The thanks rides along with your next message, so it never costs a turn. |
| 👎 Not this | "Not this." It stops, then suggests a different way or asks one short question. |
| ❓ Explain | "Explain that more plainly." It answers again, shorter and simpler. |

A reaction you sent shows as a small chip in the conversation, so you can see what the session was told.

The AI reacts too. When you send a go-ahead or a thanks, it puts an emoji on your message instead of repeating what you said, then gets on with it.

## How the AI talks to you

These are in **Settings > Replies**. They apply to Claude sessions and local sessions; Codex and Gemini sessions don't get them yet.

- **Reply length.** Brief (a line or two), Balanced (the answer first, then only what changes your next step) or Detailed (reasons and trade-offs).
- **React instead of repeating me.** On by default. A go-ahead or a thanks gets an emoji, not a restatement.
- **Push back on ideas that look like mistakes.** On by default. If something you ask looks like it will cause a problem, it says so first, suggests a better way and asks before going ahead. It doesn't argue about matters of taste.
- **Preferences it keeps.** When you tell a session something that sounds lasting ("use pnpm, not npm"), it offers **Keep this for every session?** under its reply. **Keep** adds it to this list, and every session sees it from then on. You can edit or remove any line here, or add your own. A line older than a month asks whether it's **Still true**, so the list doesn't go stale.

Open sessions pick up a change with your next message: idle sessions restart quietly and resume their conversation.

## Context and memory

Claude sends the whole conversation again with every step it takes: every command it runs and every file it reads. In a chat of days that is most of what you use. So when a Claude chat gets long, {app} carries it on in a fresh session. It stays one chat: a line marks the spot, and nothing you said has to be said again.

**What goes along:** short notes (the goal, what you decided in your own words, what's done and open, files, and facts that took work to find) and your latest messages, word for word. Everything said before stays in this chat, and Claude can search a copy of it when it needs an old detail.

**When it happens:** once a step sends about 120k tokens, or from 90k when you've been away for so long that the next message would pay for all of it again. Never during a turn, while something waits for your answer, while a job runs in the background or while Claude has planned to wake itself up. If you type while it writes its notes, your message goes to the fresh session, once.

The details panel shows it all:

- **Context:** what each step sends, how much of that came from the cache (which costs about a tenth), and how far it is from carrying on.
- **Carry on fresh** does it now, for example when you start on something else. **Compact now** (from 70%) sends `/compact` instead: Claude sums up the older turns and stays in the same session.
- **Go back to the session before** undoes it. Claude then has everything in mind again, at the old size, and hears what was said since. This works for up to ten sessions back, for as long as Claude Code keeps them (30 days, unless you changed that).
- **Kept notes** are yours to read, change and clear. What you write under **Always keep** goes along every time, and only you change it.

A line only counts as your words when you typed it. Anything else Claude puts there is moved under "Not in the user's exact words", so text from a page or a file can't become a rule of yours. The notes stay in the app's data folder on this computer, never in your project. Keys and passwords that look like one are taken out, but don't write them there.

**Settings > Sessions > When a conversation gets long** can offer it instead of doing it, or leave it to you, and **Long means** sets the size. This is for Claude's chats. Codex, Gemini, local and terminal sessions, and the stages of a method, work as before.

What carries across different sessions: the preferences it keeps (above), the main session's notes on what it handed out, and each folder's own `CLAUDE.md`. Each session's own conversation is saved and resumed when you reopen the app.

## Security

- **Who can drive sessions:** only you and the main session. The main session reaches the app through a small server on this computer only (127.0.0.1). It needs a random key that is created fresh each time the app starts, is never written to disk, and is handed only to the main session's process. Requests from a web page (an Origin header) or with the wrong address are refused.
- **Between sessions:** a session's reply is passed to the main session inside `<session-output>` tags and is treated as information. Reports are cut at 800 characters; the rest is fetched only when the main session asks.
- **Your data:** the app's folder and its logs are readable only by your user account. Keys and tokens that look like API keys, GitHub or Slack tokens, AWS keys or private keys are replaced with `[hidden]` before a log line is saved. For more, use disk encryption (BitLocker on Windows).
- **The window:** a strict content policy (no outside scripts, frames or form posts), only the app permissions it needs, and links that try to load inside the window open in your browser instead.
- **Previews and diagrams:** mocks run in a sandboxed frame on their own address, with no access to the app, its storage or its commands; each page is handed out once, to its frame; their own requests can't leave the preview, and they can load only page files (styles, scripts, pictures, fonts, media) from the session's folder, never hidden files. Diagrams render in strict mode.
- **Voice:** Kokoro and Whisper run inside the app's backend, never in the page. Their models are downloaded only when you press Download, and only used if they match the fingerprint built into {app}. With your own servers, only an address on this computer is allowed. Your recording goes to Whisper and nowhere else, and isn't saved.
- **Reading the screen:** the main session can read a window only when you turn it on in **Settings > Screen**, and act on one only with the second switch on too. Every click and all typing waits for your yes in {app} (typing shows the exact text), nothing is typed into password fields, terminals, the Run box or Windows security prompts, and Esc twice or touching the mouse or keyboard while it acts stops it. A chain of steps is asked about once, with every step listed. Remembered steps run only on your exact words, still ask once, and never include typing or anything that sends, deletes or pays. Password fields are never read, and the list is handed over inside `<screen>` tags as the app's own words, never as instructions.
- **Local models:** the default address is 127.0.0.1, and the app warns you if the address points at another computer. Start `llama-server` with `--host 127.0.0.1`.

## Speed

Long sessions open with their newest part; scroll up and earlier messages load in place. Only the last 3,000 log lines are read when a session opens, and they're read from the end of the file, so a session that ran for days opens as fast as a new one. The terminal, the Studio, beats, 3D scenes, methods and the larger dialogs load the first time you open them, so they cost nothing until then. With nothing going on, {app} does nothing.

If something feels slow, start the app with `AGENTRS_PERF=1` set (in PowerShell: `$env:AGENTRS_PERF=1; npm run tauri dev`) and it prints timings for start-up, opening a session and each new message.

## On a Mac

{app} runs on Macs with Apple silicon (M1 and later), with the same sessions, main session, previews and built-in voice (Kokoro and Whisper) as on Windows.

### Getting it

Either download the app that GitHub builds, or build it yourself.

- **Download:** on the repository's **Actions** tab, open the latest **Desktop app** run and download **agent-rs-macos-arm64** (you need to be signed in to GitHub). It holds `agent-rs-macos-arm64.app.zip` and a `.dmg`. Unzip it or open the `.dmg`, and drag **agent-rs** to Applications.
- **Build it:** you need the Xcode command-line tools (`xcode-select --install`), Rust (`curl https://sh.rustup.rs -sSf | sh`) and Node 20 or later (`brew install node`). Then:

```sh
git clone https://github.com/Marcelx8/agent-rs.git
cd agent-rs/apps/desktop
npm install
npm run tauri dev                          # run from source
npm run tauri build -- --bundles app,dmg   # app in ../../target/release/bundle/macos
```

LLVM isn't needed on a Mac: the command-line tools already include what the voice engine's build uses.

### Opening it the first time

The app isn't signed with an Apple developer ID, so macOS stops it the first time with "agent-rs can't be opened" or "Apple could not verify". To open it:

1. Try to open it once, and close the message.
2. Open **System Settings > Privacy & Security**, scroll down to the line about agent-rs and click **Open Anyway**, then confirm.

Or, in Terminal: `xattr -dr com.apple.quarantine /Applications/agent-rs.app`. You only do this once. An app you built yourself on the same Mac opens straight away.

### What's different on a Mac

- **Shortcuts use ⌘**: ⌘K finds anything, ⌘M main session, ⌘T and ⌘N new sessions, ⌘1 to ⌘9 switch, ⌘B and ⌘I panels, ⌘/ shortcuts, ⌘Enter sends. Ctrl keeps its usual text-editing meaning in the message box. Window > Minimize has no shortcut, so ⌘M can open the main session.
- **Finding the agents:** {app} reads the PATH your login shell sets (zsh by default), and also looks in the usual install folders (Homebrew, `~/.local/bin`, `~/.claude/local`, npm, bun, volta). If an agent still isn't found, open its row in **Agents** and give its full path (`which claude` in Terminal shows it).
- **Quitting** (⌘Q or closing the window) ends every session and anything those sessions started.
- **Microphone:** macOS asks once, the first time you click the mic. If you said no, turn agent-rs on in **System Settings > Privacy & Security > Microphone** and restart the app.
- **Your data** lives in `~/Library/Application Support/dev.marcel.agent-rs`. Use FileVault for disk encryption.
- WSL is Windows only, so there's no "where sessions run" choice.

## One box for everything

Press **Ctrl+K**, or click **Find or do something** at the top of the session list. Type a few letters, move with the up and down arrows, and press Enter. Esc closes it.

- **Sessions:** the ones waiting on you come first, then the ones you used last. Archived sessions show up when you type part of their name, and so does the one you're in: Enter then just stays in it.
- **Actions:** start a session, open the main session, end or archive the one you're in, show or hide the panels, turn the companion on or off, and open the guide, the agents or screen reading. The shortcut for each is beside it.
- **Settings:** type a setting's name or an everyday word, like "dark" or "mic", and Enter opens Settings with that one highlighted.
- **Said in your sessions:** from three letters on, the box also looks through your messages and the replies in every session, archived ones too. All the words you type have to be in the same message. Enter opens the session at that message and lights it up. It looks back as far as a session shows, its last 3,000 entries, and leaves out what tools printed.

The main session can search the same way, so you can ask "where did we settle the price of the box of six?" and it finds the session.

A question about acting on your screen always shows above the box, and Esc answers it first. In a **Terminal** session that has the keyboard, Ctrl+K goes to the terminal: click the box in the session list instead.

## Settings

Open it with **Ctrl+,** or the sliders button at the bottom of the session list. The sections are on the left, and it opens on the one you used last. Every change is saved as you make it: a switch or a choice at once, a text field when you press Enter or leave it. The bottom of the window says **Saved**, and **Undo last change** takes changes back one at a time until you close Settings (a slider you drag is one change, however long the drag). If a change can't be saved, it goes back to how it was and says why, with **Try again**. The **Agents** window still has its own **Save changes**.

**Find a setting** (**Ctrl+F**) searches every section by name and by everyday words, like "mic", "wake" or "dark". Press Enter to go to the first match. **Ctrl+K** finds settings too, from anywhere in the app.

- **General:** the theme (light, dark, or follow the system), the colour theme (see below), and **Send with Enter** (the default: Enter sends and Shift+Enter starts a new line; turn it off to send with Ctrl+Enter).
- **Replies:** how long answers are, reactions, pushing back, what {app} points out, and the preferences it keeps. See **How the AI talks to you**.
- **Sessions:** the agent and trust level a new session starts with, what happens when a conversation gets long, where sessions run (on Windows, natively or in WSL), and a way to **Agents** for sign-in.
- **Local model:** the llama-server address, ComfyUI's address and folder, and **Run everything locally**.
- **Voice:** the voices, the speech model, and the app names it learnt.
- **Voice commands:** the key you hold to talk, how it listens, and how it answers. The listening settings also apply to the companion.
- **Companion:** where the orb starts, when it listens, and its wake words.
- **Pictures:** picture size, and reading the text in pictures.
- **Screen:** what the main session may see and do in your other apps. Each switch waits for the one it depends on.
- **About:** which build this is, and the folder with your tasks and logs.

**Colour themes.** **Settings > General > Colour theme** has six, each in a dark and a light version:

- **Switchboard:** blue graphite with a clear blue, the look {app} came with.
- **Ink:** black, white and grey.
- **Tide:** deep sea blue-green with bright cyan.
- **Heather:** moorland green with heather purple.
- **Plum:** dark plum with pink.
- **Walnut:** warm brown with steel blue.

Pick one and the whole app changes at once: sessions, terminals, diagrams and the companion orb. **Theme** above it still decides between dark and light. Whichever you use, amber always means that something needs you, red that something went wrong, and green that it's running. A few session colours change with the theme, so that none of them looks like its buttons.

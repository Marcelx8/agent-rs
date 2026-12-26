import { useEffect, useRef, useState, type ReactNode } from "react";
import { Lightbulb, RefreshCw, Sparkles, X } from "lucide-react";
import { api, on, type Habit, type Skill } from "../api";
import { clearBox } from "../box";
import { homeOf } from "../methods";
import { newFlow } from "../comfy/make";
import { getImages } from "../compose";
import { setNudge } from "../nudge";
import { askForSkill, betterTool, closed, loopMethod, may, needsLoop, said, subject, used, type Loop, type Memory, type Tip } from "../notice";
import { getState, openMethods, selectTask, useApp } from "../state";
import { contextUse } from "./ContextPanel";
import { Button, IconButton } from "./ui";

const KEY = "agentrs.notices";
const recall = (): Memory => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Memory;
  } catch {
    return {};
  }
};
const remember = (f: (m: Memory) => Memory) => localStorage.setItem(KEY, JSON.stringify(f(recall())));

type Card = { kind: "loop"; loop: Loop } | { kind: "tip"; tip: Tip } | { kind: "habit"; habit: Habit } | { kind: "draft"; skill: Skill };
const nameOf = (c: Card) => (c.kind === "tip" ? c.tip.kind : c.kind);

/** Asked at most once a minute: whether ComfyUI is up, and what it can make. */
let comfy: { at: number; ready: string[] | null } = { at: 0, ready: null };
async function comfyReady(): Promise<string[] | null> {
  if (Date.now() - comfy.at > 60_000) {
    const c = await api.comfyStatus().catch(() => null);
    comfy = { at: Date.now(), ready: c?.running ? c.recipes.filter((r) => r.ready).map((r) => r.id) : null };
  }
  return comfy.ready;
}
const RECIPE = { picture: ["picture-fast", "picture-flux", "picture"], photo3d: ["photo-3d", "photo-3d-trellis"], song: ["song"] };

/** What your message, or what you keep asking for, calls for. */
async function look(taskId: string, text: string): Promise<Card | null> {
  const { tasks, settings, logs, connections } = getState();
  const task = tasks[taskId];
  const claude = task.agent === "claude" && !settings?.localOnly;
  const pictures = getImages(taskId).length;
  // The main session says it itself, and starts the run.
  if (claude && task.role !== "main" && !pictures) {
    const loop = needsLoop(text);
    if (loop) return { kind: "loop", loop };
  }
  if (!claude) return null;
  const log = logs[taskId] ?? [];
  const tip = betterTool(text, {
    pictures,
    comfy: true,
    local: !!connections?.local.running,
    tokens: contextUse(log, task.model)?.used ?? 0,
    quietMs: log.length ? Date.now() - log[log.length - 1].ts : 0,
  });
  if (tip && tip.kind in RECIPE) {
    const ready = await comfyReady();
    if (!ready?.some((r) => RECIPE[tip.kind as keyof typeof RECIPE].includes(r))) return null;
  }
  return tip && { kind: "tip", tip };
}

/** One quiet line above the message box, one at a time, and only when it's worth it. */
export function Nudge({ taskId, text, pictures, onError }: { taskId: string; text: string; pictures: number; onError: (e: string) => void }) {
  const [card, setCard] = useState<Card | null>(null);
  const [habit, setHabit] = useState<Habit | null>(null);
  const [drafts, setDrafts] = useState<Skill[]>([]);
  const [busy, setBusy] = useState(false);
  /** Closed for this message, whatever else is typed in it. */
  const hushed = useRef<string | null>(null);
  const shown = useRef<string | null>(null);
  const main = useApp((s) => s.tasks[taskId]?.role === "main");
  const empty = !text.trim();

  useEffect(() => {
    const read = () => void api.skillsList().then((l) => setDrafts(l.filter((s) => s.draft)), () => {});
    read();
    void api.habitNow().then(setHabit, () => {});
    const off = [on<Habit | null>("habit", setHabit), on("skills", read)];
    return () => off.forEach((o) => void o.then((f) => f()));
  }, []);

  useEffect(() => {
    if (empty) {
      hushed.current = null;
      shown.current = null;
      setCard(null);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      const c = text.trim().length > 11 ? await look(taskId, text) : null;
      if (!live) return;
      const name = c && nameOf(c);
      const fine = name && name !== hushed.current && (name === shown.current || may(recall(), name as "loop", Date.now()));
      if (fine && name !== shown.current) remember((m) => said(m, name, Date.now()));
      shown.current = fine ? name : null;
      setCard(fine ? c : null);
    }, 600);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [taskId, text, pictures]);

  // Yours to look at first; then what your message needs; then the habit, where it was noticed.
  const seen = (s: Skill) => sessionStorage.getItem(`agentrs.draft.${s.name}`) === "1";
  const draft = drafts.find((s) => !seen(s));
  const at: Card | null = card ?? (draft && empty ? { kind: "draft", skill: draft } : habit && empty && (habit.task === taskId || main) ? { kind: "habit", habit } : null);

  const close = () => {
    if (!at) return;
    if (at.kind === "habit") {
      setHabit(null);
      void api.habitSettle(at.habit.id).catch(() => {});
    } else if (at.kind === "draft") {
      sessionStorage.setItem(`agentrs.draft.${at.skill.name}`, "1");
      setDrafts([...drafts]);
    } else {
      const name = nameOf(at);
      hushed.current = name;
      shown.current = null;
      remember((m) => closed(m, name, Date.now()));
      setCard(null);
    }
  };
  const act = async () => {
    if (!at || busy) return;
    setBusy(true);
    try {
      if (at.kind === "loop" || at.kind === "tip") remember((m) => used(m, nameOf(at)));
      if (at.kind === "loop") openMethods({ page: "try", method: loopMethod(at.loop), idea: text.trim(), folder: homeOf(getState().tasks[taskId], getState().runs), from: taskId });
      else if (at.kind === "tip") await go(at.tip.kind, taskId, text);
      else if (at.kind === "draft") openMethods({ page: "skills", id: `draft/${at.skill.name}` });
      else {
        const t = await api.openMainSession();
        await api.send(t.id, askForSkill(at.habit));
        await api.habitSettle(at.habit.id);
        setHabit(null);
      }
      if (at.kind === "loop" || at.kind === "tip") {
        hushed.current = nameOf(at);
        shown.current = null;
        setCard(null);
      }
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const press = useRef(act);
  press.current = act;
  const kind = at?.kind;
  useEffect(() => {
    if (!kind) return;
    const does = { loop: ["build the loop", "build a loop", "build that loop"], habit: ["make the skill", "make a skill", "make that skill", "build the skill"], draft: ["look at the skill", "show the skill"], tip: ["use the better tool", "do it there"] }[kind];
    const done = { loop: "The loop is drawn. Look at it, then press Start.", habit: "I'm asking the main session to write it.", draft: "Here's the skill.", tip: "On it." }[kind];
    setNudge({ label: "The line above the message box", does, done, run: () => void press.current() });
    return () => setNudge(null);
  }, [kind]);

  if (!at) return null;
  const [icon, line, label]: [ReactNode, ReactNode, string] =
    at.kind === "loop"
      ? [
          <RefreshCw />,
          at.loop.kind === "until" ? (
            <>
              This needs a loop: do it, check it, go again until <b className="font-medium text-text">{at.loop.line}</b>.
            </>
          ) : (
            <>
              This needs a loop: list the <b className="font-medium text-text">{at.loop.line}</b>, do a few at a time, check, go on until none are left.
            </>
          ),
          "Build the loop",
        ]
      : at.kind === "tip"
        ? [<Lightbulb />, at.tip.text, at.tip.act]
        : at.kind === "habit"
          ? [
              <Sparkles />,
              <>
                You've asked for this {at.habit.asks.length} times on {at.habit.days} days: “{at.habit.asks[0].text.replace(/\s+/g, " ").slice(0, 90)}”. It could be a skill.
              </>,
              "Make the skill",
            ]
          : [<Sparkles />, <>The skill <b className="font-medium text-text">{at.skill.name}</b> is written. It counts once you've looked and saved it.</>, "Look at it"];
  return (
    <div role="status" className="mb-2 flex items-center gap-2.5 rounded-xl border border-line bg-panel pl-3 pr-1.5 py-1.5 text-[13px] text-muted shadow-[0_8px_24px_-14px_rgba(0,0,0,0.5)]">
      <span className="text-accent shrink-0 [&_svg]:size-4">{icon}</span>
      <p className="flex-1 min-w-0 leading-snug line-clamp-2">{line}</p>
      <Button small disabled={busy} onClick={() => void act()} className="shrink-0">
        {label}
      </Button>
      <IconButton label={at.kind === "habit" ? "Not this one" : "Close"} onClick={close} className="size-7 shrink-0">
        <X />
      </IconButton>
    </div>
  );
}

async function go(kind: Tip["kind"], taskId: string, text: string) {
  const task = getState().tasks[taskId];
  if (kind === "fresh") return task.role === "main" ? api.freshStart(taskId) : api.newConversation(taskId);
  if (kind === "local") {
    const t = await api.createTask({ name: `${task.name}, local`, cwd: task.cwd, agent: "local", mode: "chat", backend: { kind: "native" }, model: null, level: task.level });
    await api.send(t.id, text);
    clearBox(taskId, text);
    return selectTask(t.id);
  }
  const ready = (await comfyReady()) ?? [];
  const recipe = RECIPE[kind].find((r) => ready.includes(r)) ?? RECIPE[kind][0];
  const photo = kind === "photo3d" ? getImages(taskId)[0] : undefined;
  await newFlow(taskId, recipe, photo ? { pasted: { mediaType: photo.mediaType, data: photo.data } } : { words: subject(text) });
}

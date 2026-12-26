import { useEffect, useRef, useState, type ReactNode } from "react";
import { Blocks, Boxes, ImagePlus, MessageSquareText, Pencil, Plus, RotateCcw, Shapes, Trash2, WandSparkles, X } from "lucide-react";
import { AGENT_INFO } from "../agents";
import { api, type Builder } from "../api";
import { addToBox } from "../box";
import { askFor, BUILT_IN, drawingWords, wrongWith, type BuiltIn, type Makes } from "../builders/builders";
import { STARTERS, type Starter } from "../builders/starters";
import { newFlow, startRecipe } from "../comfy/make";
import { DEFAULT_MAX_SIDE, readImage, type Attachment } from "../compose";
import { folderName } from "../format";
import { closeBuild, openFile, useApp, type BuildAt } from "../state";
import { nameOf } from "../studio";
import { focusBox, KindIcon } from "./studio/parts";
import { Button, Dialog, Field, IconButton, inputClass, Segments } from "./ui";

const area = `${inputClass} !h-auto py-2 resize-y leading-[1.5]`;

/** What was typed stays while the app runs, so closing the window by accident costs nothing. */
const kept: { words: Record<string, string>; form: Form | null } = { words: {}, form: null };
interface Form {
  taskId: string;
  builder: Builder;
  /** The builder as it was, when one is being changed. */
  was: Builder | null;
}
const fresh = (own?: BuildAt["own"]): Builder => ({ id: "", name: own?.name ?? "", about: "", makes: own?.makes ?? "character", start: own?.start ?? "", rules: "", source: "mine" });
const keyOf = (b: Builder) => `${b.source}/${b.id}`;

/** Makes something in 3D: pick a builder, say what you want, and it's in the message box. */
export function BuilderDialog({ at }: { at: BuildAt }) {
  const { taskId } = at;
  const task = useApp((s) => s.tasks[taskId]);
  const [own, setOwn] = useState<Builder[]>([]);
  const [picked, setPicked] = useState<string>("character");
  const [form, setFormState] = useState<Form | null>(() => (at.own ? { taskId, builder: fresh(at.own), was: null } : kept.form?.taskId === taskId ? kept.form : null));
  const [gone, setGone] = useState<Builder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const setForm = (f: Form | null) => setFormState((kept.form = f));
  const fail = (e: unknown) => setError(String(e instanceof Error ? e.message : e));

  const load = () => api.buildersList(taskId).then(setOwn, fail);
  useEffect(() => void load(), [taskId]);

  if (!task) return null;
  const mine = own.find((b) => keyOf(b) === picked);
  const builtIn = BUILT_IN.find((b) => b.id === picked) ?? BUILT_IN[0];
  const go = (id: string) => (setError(null), setForm(null), setPicked(id));
  const remove = (b: Builder) =>
    void api.builderDelete(taskId, b.id, b.source).then(() => {
      setGone(b);
      setPicked("character");
      void load();
    }, fail);

  const row = (id: string, icon: ReactNode, name: string, line: string) => (
    <button
      key={id}
      type="button"
      aria-current={picked === id && !form ? "page" : undefined}
      onClick={() => go(id)}
      className="flex items-center gap-2.5 rounded-lg p-2 text-left hover:bg-raised/70 aria-[current=page]:bg-raised"
    >
      <span className="grid place-items-center size-10 shrink-0 rounded-md bg-base text-muted overflow-hidden [&_svg]:size-[18px]">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium truncate">{name}</span>
        <span className="block text-[12px] text-muted leading-snug line-clamp-2">{line}</span>
      </span>
    </button>
  );
  const face = (makes: Makes) => <img src={STARTERS.find((s) => s.makes === makes)!.picture} alt="" className="size-full object-cover object-top" />;

  return (
    <Dialog title="Make something in 3D" icon={<Boxes />} onClose={closeBuild} panes>
      <div className="h-full grid grid-cols-[232px_minmax(0,1fr)]">
        <nav aria-label="Builders" className="flex flex-col gap-0.5 min-h-0 overflow-y-auto border-r border-line p-3">
          {BUILT_IN.map((b) => row(b.id, b.makes ? face(b.makes) : <ImagePlus />, b.name, b.line))}
          {own.length > 0 && <p className="px-2 pt-3 pb-1 text-[12px] text-muted">Your own</p>}
          {own.map((b) => row(keyOf(b), <KindIcon kind={b.makes} />, b.name, b.about || (b.source === "project" ? "From this project" : "Made by you")))}
          <span className="flex-1" />
          <Button small tone="quiet" className="mt-3" onClick={() => (setError(null), setForm({ taskId, builder: fresh(), was: null }))}>
            <Plus />
            New builder
          </Button>
        </nav>
        <div className="min-h-0 min-w-0 flex flex-col">
          {gone && (
            <p className="flex items-center gap-2 px-6 py-2 border-b border-line text-[13px]">
              <span className="flex-1 min-w-0 truncate">{gone.name} is deleted.</span>
              <Button
                small
                tone="quiet"
                onClick={() =>
                  void api.builderSave(taskId, gone).then((b) => {
                    setGone(null);
                    void load().then(() => go(keyOf(b)));
                  }, fail)
                }
              >
                <RotateCcw />
                Bring it back
              </Button>
              <IconButton label="Fine" onClick={() => setGone(null)}>
                <X />
              </IconButton>
            </p>
          )}
          {error && <p className="px-6 py-2 border-b border-line text-[13px] text-err-ink">{error}</p>}
          {form ? (
            <OwnForm
              form={form}
              folder={task.cwd}
              onChange={(builder) => setForm({ ...form, builder })}
              onCancel={() => setForm(null)}
              onSaved={(b) => {
                setForm(null);
                setError(null);
                void load().then(() => setPicked(keyOf(b)));
              }}
              onError={fail}
            />
          ) : (
            <Make
              key={picked}
              at={at}
              builder={mine ?? builtIn}
              own={mine}
              claude={task.agent === "claude"}
              agent={AGENT_INFO[task.agent].label}
              onEdit={() => mine && setForm({ taskId, builder: mine, was: mine })}
              onDelete={() => mine && remove(mine)}
              onError={fail}
            />
          )}
        </div>
      </div>
    </Dialog>
  );
}

interface MakeProps {
  at: BuildAt;
  builder: BuiltIn | Builder;
  own?: Builder;
  claude: boolean;
  agent: string;
  onEdit: () => void;
  onDelete: () => void;
  onError: (e: unknown) => void;
}
/** One builder: what it does, your words, and where they go. */
function Make({ at, builder, own, claude, agent, onEdit, onDelete, onError }: MakeProps) {
  const { taskId } = at;
  const key = own ? keyOf(own) : builder.id;
  const says = own ? BUILT_IN.find((b) => b.makes === own.makes)! : (builder as BuiltIn);
  const { makes } = builder;
  const [words, setWordsState] = useState(kept.words[key] ?? "");
  const setWords = (w: string) => setWordsState((kept.words[key] = w));
  const [name, setName] = useState("");
  const [drawings, setDrawings] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const side = useApp((s) => s.settings?.images.maxSide ?? DEFAULT_MAX_SIDE);
  const draws = makes === "character" && claude;

  const add = async (list: File[]) => {
    try {
      const more = await Promise.all(list.filter((f) => f.type.startsWith("image/")).map((f) => readImage(f, side)));
      setDrawings((was) => [...was, ...more].slice(0, 6));
    } catch (e) {
      onError(e);
    }
  };
  useEffect(() => {
    if (!at.picture || !draws) return;
    const { url, name } = at.picture;
    let live = true;
    fetch(url)
      .then((r) => r.blob())
      .then((b) => (live ? add([new File([b], name, { type: b.type })]) : undefined))
      .catch(onError);
    return () => void (live = false);
  }, [at.picture]);

  const run = (what: () => Promise<unknown>) => {
    setBusy(true);
    void what().then((done) => (done === false ? setBusy(false) : closeBuild()), (e) => (onError(e), setBusy(false)));
  };
  /** A copy of a finished file in the session's folder, open to change by hand. */
  const copy = async (as: string, text: string) => {
    const path = await api.studioNew(taskId, as, makes!, text);
    openFile({ taskId, path, name: nameOf(path) }, { taskId });
    return path;
  };
  const ask = () =>
    run(async () => {
      // Another agent has no lesson about these files, so it gets one to change.
      const start = own?.start.trim() || (claude ? "" : STARTERS.find((s) => s.makes === makes)!.text);
      const file = start ? await copy(name.trim() || own?.name || "new", start) : undefined;
      addToBox(taskId, askFor({ makes: makes!, words, name, pictures: drawings.length, file, own, skill: claude }), drawings);
      delete kept.words[key];
      focusBox();
    });

  const starters = own ? [] : STARTERS.filter((s) => s.makes === makes);
  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5">
        <div>
          <div className="flex items-center gap-1">
            <h3 className="flex-1 min-w-0 truncate text-[17px] font-semibold">{builder.name}</h3>
            {own && (
              <>
                <IconButton label="Change this builder" onClick={onEdit}>
                  <Pencil />
                </IconButton>
                <IconButton label="Delete this builder" onClick={onDelete}>
                  <Trash2 />
                </IconButton>
              </>
            )}
          </div>
          {(own ? own.about : says.about) && <p className="mt-1 max-w-[62ch] text-[13.5px] text-muted">{own ? own.about : says.about}</p>}
        </div>
        {makes && (
          <>
            <Field label="What do you want to make?">
              <textarea autoFocus rows={4} value={words} onChange={(e) => setWords(e.target.value)} placeholder={`${says.like}…`} className={area} />
            </Field>
            {draws && (
              <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void add([...e.dataTransfer.files]))}>
                <p className="text-[13px] font-medium mb-1.5">Drawings to work from, if you have them</p>
                <div className="flex flex-wrap items-center gap-2">
                  {drawings.map((d) => (
                    <span key={d.id} className="relative">
                      <img src={d.thumb} alt={d.name} title={d.name} className="h-16 max-w-28 rounded-md border border-line object-cover" />
                      <button
                        type="button"
                        aria-label={`Leave out ${d.name}`}
                        onClick={() => setDrawings((was) => was.filter((x) => x.id !== d.id))}
                        className="absolute -right-1.5 -top-1.5 grid place-items-center size-[18px] rounded-full border border-line bg-panel text-muted hover:text-text [&_svg]:size-3"
                      >
                        <X />
                      </button>
                    </span>
                  ))}
                  <Button small onClick={() => files.current?.click()}>
                    <ImagePlus />
                    Add a drawing
                  </Button>
                  <Button small tone="quiet" title="Opens a picture workflow with the words for a front, side and back view filled in" disabled={busy} onClick={() => run(() => newFlow(taskId, "picture-fast", { words: drawingWords(words) }))}>
                    <WandSparkles />
                    Draw it first with ComfyUI
                  </Button>
                  <input ref={files} type="file" accept="image/*" multiple hidden onChange={(e) => (void add([...(e.target.files ?? [])]), (e.target.value = ""))} />
                </div>
                <p className="mt-1.5 text-[12px] text-muted">Front, side and back views on one wide sheet work best.</p>
              </div>
            )}
            <div className="max-w-[300px]">
              <Field label="Name of the file" hint={own?.start ? "It starts from this builder's own file." : undefined}>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder={own?.start || !claude ? (own?.name ?? "new") : `Leave it to ${agent}`} className={inputClass} />
              </Field>
            </div>
            {own?.rules && (
              <div>
                <p className="text-[13px] font-medium mb-1">Rules it always follows</p>
                <p className="whitespace-pre-wrap text-[13px] text-muted max-w-[62ch]">{own.rules}</p>
              </div>
            )}
            {starters.length > 0 && <Starters list={starters} busy={busy} onPick={(s) => run(() => copy(name.trim() || s.name, s.text))} />}
          </>
        )}
        <p className="text-[12.5px] text-muted max-w-[62ch]">{says.gives}</p>
      </div>
      <div className="flex items-center gap-3 border-t border-line px-6 py-3">
        <span className="flex-1 min-w-0 text-[12.5px] text-muted">{makes ? "Nothing is sent until you press Send there." : "Choose a photo, then press Run."}</span>
        {makes ? (
          <Button tone="primary" disabled={busy || (!words.trim() && !drawings.length && !own?.rules.trim())} onClick={ask}>
            <MessageSquareText />
            Put it in the message box
          </Button>
        ) : (
          <Button tone="primary" disabled={busy} onClick={() => run(() => startRecipe(taskId, "photo-3d"))}>
            <ImagePlus />
            Choose a photo
          </Button>
        )}
      </div>
    </>
  );
}

function Starters({ list, busy, onPick }: { list: Starter[]; busy: boolean; onPick: (s: Starter) => void }) {
  return (
    <div>
      <p className="text-[13px] font-medium mb-1.5">Or open one that's done and change it by hand</p>
      <div className="flex flex-wrap gap-2">
        {list.map((s) => (
          <button key={s.name} type="button" disabled={busy} title={`Puts a copy of ${s.name} in this session's folder`} onClick={() => onPick(s)} className="w-[104px] rounded-lg border border-line overflow-hidden text-left hover:border-accent disabled:opacity-50">
            <img src={s.picture} alt="" className="h-[128px] w-full object-cover object-top bg-base" />
            <span className="block px-2 py-1.5 text-[13px]">{s.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const NONE = "none";
const KEEP = "keep";
/** A builder of your own: what it starts from and the rules it always follows. */
function OwnForm({ form, folder, onChange, onCancel, onSaved, onError }: { form: Form; folder: string; onChange: (b: Builder) => void; onCancel: () => void; onSaved: (b: Builder) => void; onError: (e: unknown) => void }) {
  const { builder: b, was, taskId } = form;
  const [busy, setBusy] = useState(false);
  // The file it came with stays on the list, whatever else gets picked.
  const [first] = useState(b.start);
  const put = (change: Partial<Builder>) => onChange({ ...b, ...change });
  const wrong = wrongWith(b);
  const options = STARTERS.filter((s) => s.makes === b.makes);
  const start = !b.start ? NONE : (options.find((s) => s.text === b.start)?.name ?? KEEP);
  const save = async () => {
    setBusy(true);
    try {
      const moved = was && was.source !== b.source;
      const saved = await api.builderSave(taskId, { ...b, id: "" }, moved ? null : was?.id);
      if (moved) await api.builderDelete(taskId, was.id, was.source);
      onSaved(saved);
    } catch (e) {
      onError(e);
      setBusy(false);
    }
  };
  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
        <div>
          <h3 className="text-[17px] font-semibold">{was ? `Change ${was.name}` : "A builder of your own"}</h3>
          <p className="mt-1 max-w-[62ch] text-[13.5px] text-muted">For things you make more than once in the same style. It goes along with your words each time.</p>
        </div>
        <Field label="Name">
          <input autoFocus value={b.name} onChange={(e) => put({ name: e.target.value })} maxLength={60} placeholder="Shopkeepers for my game" className={inputClass} />
        </Field>
        <Field label="What it's for">
          <input value={b.about} onChange={(e) => put({ about: e.target.value })} maxLength={200} placeholder="People behind a counter, all from the same town" className={inputClass} />
        </Field>
        <div>
          <p className="text-[13px] font-medium mb-1">It makes</p>
          <Segments
            label="It makes"
            value={b.makes}
            options={[
              { value: "character", label: "Characters", icon: <KindIcon kind="character" /> },
              { value: "scene", label: "Figures and props", icon: <Shapes /> },
            ]}
            onChange={(makes) => makes !== b.makes && put({ makes, start: "" })}
          />
        </div>
        <Field label="Starts from" hint="Each new one begins as a copy of this, so proportions and colors stay the same.">
          <select
            value={start}
            onChange={(e) => put({ start: e.target.value === NONE ? "" : e.target.value === KEEP ? first : options.find((s) => s.name === e.target.value)!.text })}
            className={`${inputClass} max-w-[300px]`}
          >
            <option value={NONE}>Nothing, only the rules</option>
            {options.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
            {(start === KEEP || (first && !options.some((s) => s.text === first))) && <option value={KEEP}>{was ? "The file it has now" : "The file you had open"}</option>}
          </select>
        </Field>
        <Field label="Rules it always follows">
          <textarea rows={6} value={b.rules} onChange={(e) => put({ rules: e.target.value })} placeholder={"Four heads tall.\nOnly the colors sand, rust and dark green.\nEveryone wears an apron with a different badge."} className={area} />
        </Field>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-6 py-3">
        <Segments
          label="Where to keep it"
          value={b.source === "project" ? "project" : "mine"}
          options={[
            { value: "mine", label: "Everywhere" },
            { value: "project", label: `Only in ${folderName(folder)}` },
          ]}
          onChange={(source) => put({ source })}
        />
        <span className="flex-1 min-w-0 text-[12px] text-muted text-right">{b.name || b.rules || b.start ? wrong : ""}</span>
        <Button tone="quiet" onClick={onCancel}>
          Cancel
        </Button>
        <Button tone="primary" disabled={busy || !!wrong} onClick={() => void save()}>
          <Blocks />
          Save
        </Button>
      </div>
    </>
  );
}

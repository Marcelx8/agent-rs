import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Plus, Trash2 } from "lucide-react";
import { api, type Method, type Stage, type StageGate } from "../api";
import { folderName } from "../format";
import { emptyStage, GOOD_FOR, moveStage, stageId, tidyChecks } from "../methods";
import { StageMap } from "./StageLine";
import { Button, Field, IconButton, inputClass, Segments, Toggle } from "./ui";

const area = `${inputClass} !h-auto py-2 leading-relaxed resize-y`;

const GATES: { value: StageGate; label: string }[] = [
  { value: "none", label: "Goes straight on" },
  { value: "you", label: "Waits for your yes" },
  { value: "check", label: "Checks an earlier stage" },
];

/** Write a method, or change one: what it's for and what each stage does. */
export function MethodEditor({
  start,
  was,
  folder,
  onClose,
  onSaved,
}: {
  start: Method;
  /** The id it has now, when it's being changed rather than made. */
  was: string | null;
  folder: string;
  onClose: () => void;
  onSaved: (m: Method) => void;
}) {
  const [m, setM] = useState(start);
  const [open, setOpen] = useState(start.name ? -1 : 0);
  const [where, setWhere] = useState<"mine" | "project">(start.source === "project" ? "project" : "mine");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);

  const put = (p: Partial<Method>) => setM((x) => ({ ...x, ...p }));
  const stages = (f: (s: Stage[]) => Stage[]) => setM((x) => ({ ...x, stages: tidyChecks(f(x.stages)) }));
  const change = (i: number, p: Partial<Stage>) => stages((all) => all.map((s, n) => (n === i ? { ...s, ...p } : s)));

  const add = () => {
    stages((all) => [...all, { ...emptyStage(all.length + 1), id: stageId(`stage ${all.length + 1}`, all.map((s) => s.id)) }]);
    setOpen(m.stages.length);
    requestAnimationFrame(() => list.current?.lastElementChild?.scrollIntoView({ block: "nearest" }));
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const inProject = where === "project";
      const saved = await api.methodSave({ ...m, source: where }, inProject ? folder : null, was);
      // Changed from yours to the project's, or back: it moves instead of being there twice.
      if (was && start.source !== where) await api.methodDelete(was, start.source, folder).catch(() => {});
      onSaved(saved);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
        <h3 className="text-[17px] font-semibold">{was ? `Change ${start.name}` : start.name ? "Your own version" : "A method of your own"}</h3>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Name">
            <input autoFocus value={m.name} onChange={(e) => put({ name: e.target.value })} className={inputClass} placeholder="Landing page, my way" />
          </Field>
          <Field label="In one line">
            <input value={m.line} onChange={(e) => put({ line: e.target.value })} className={inputClass} placeholder="What it does for you" />
          </Field>
        </div>
        <Field label="When to use it">
          <input value={m.when} onChange={(e) => put({ when: e.target.value })} className={inputClass} placeholder="The kind of idea it suits. The main session reads this to choose." />
        </Field>
        <div>
          <p className="text-[13px] mb-1.5">Good for</p>
          <div role="group" aria-label="Good for" className="flex flex-wrap gap-1.5">
            {GOOD_FOR.map((g) => (
              <button
                key={g.value}
                type="button"
                aria-pressed={m.goodFor.includes(g.value)}
                onClick={() => put({ goodFor: m.goodFor.includes(g.value) ? m.goodFor.filter((x) => x !== g.value) : [...m.goodFor, g.value] })}
                className="rounded-md border border-line px-2.5 h-7 text-[12.5px] text-muted hover:text-text aria-pressed:border-accent aria-pressed:bg-accent/15 aria-pressed:text-text"
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>

        <div className="pt-2 pb-3">
          <StageMap stages={m.stages} at={open >= 0 ? open : undefined} onPick={(i) => setOpen(open === i ? -1 : i)} />
        </div>

        <ol ref={list} className="space-y-2">
          {m.stages.map((s, i) => {
            const isOpen = open === i;
            return (
              <li key={i} className="rounded-xl border border-line bg-base">
                <div className="flex items-center gap-1 pl-2 pr-1.5 h-10">
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? -1 : i)} className="flex-1 min-w-0 flex items-center gap-1.5 text-left">
                    <ChevronRight className={`size-4 text-muted shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                    <span className="font-medium truncate">{s.name || "No name yet"}</span>
                    {!s.brief.trim() && <span className="text-[12px] text-wait whitespace-nowrap">needs a brief</span>}
                  </button>
                  <IconButton label="Move it earlier" disabled={i === 0} onClick={() => (stages((all) => moveStage(all, i, -1)), setOpen(isOpen ? i - 1 : open))}>
                    <ArrowUp />
                  </IconButton>
                  <IconButton label="Move it later" disabled={i === m.stages.length - 1} onClick={() => (stages((all) => moveStage(all, i, 1)), setOpen(isOpen ? i + 1 : open))}>
                    <ArrowDown />
                  </IconButton>
                  <IconButton label="Remove this stage" disabled={m.stages.length === 1} onClick={() => (stages((all) => all.filter((_, n) => n !== i)), setOpen(-1))}>
                    <Trash2 />
                  </IconButton>
                </div>
                {isOpen && (
                  <div className="px-4 pb-4 pt-1 space-y-3.5">
                    <div className="grid grid-cols-2 gap-4">
                      <Field label="Stage name">
                        <input value={s.name} onChange={(e) => change(i, { name: e.target.value })} className={inputClass} />
                      </Field>
                      <Field label="Why it's there">
                        <input value={s.why} onChange={(e) => change(i, { why: e.target.value })} className={inputClass} placeholder="Shown while it runs" />
                      </Field>
                    </div>
                    <Field label="Brief" hint="What the session is told. It also gets your idea and what came out of the earlier stages.">
                      <textarea rows={5} value={s.brief} onChange={(e) => change(i, { brief: e.target.value })} className={area} placeholder="Say what to do, what to leave alone and what to hand back." />
                    </Field>
                    <div>
                      <p className="text-[13px] mb-1.5">Afterwards</p>
                      <Segments
                        label="Afterwards"
                        value={s.gate}
                        options={i === 0 ? GATES.slice(0, 2) : GATES}
                        onChange={(gate) => change(i, { gate, rounds: gate === "check" ? s.rounds || 3 : s.rounds, readsOnly: gate === "check" ? true : s.readsOnly })}
                      />
                    </div>
                    {s.gate === "check" && (
                      <div className="grid grid-cols-2 gap-4">
                        <Field label="If it isn't right, back to">
                          <select value={s.backTo ?? ""} onChange={(e) => change(i, { backTo: e.target.value })} className={inputClass}>
                            {m.stages.slice(0, i).map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                        </Field>
                        <Field label="Rounds before it asks you">
                          <input
                            type="number"
                            min={1}
                            max={10}
                            value={s.rounds || 3}
                            onChange={(e) => change(i, { rounds: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })}
                            className={inputClass}
                          />
                        </Field>
                      </div>
                    )}
                    <Field label="Angles" hint="One per line. Each line gets its own session, all at the same time. Leave it empty for one session.">
                      <textarea rows={s.angles.length > 2 ? s.angles.length : 2} value={s.angles.join("\n")} onChange={(e) => change(i, { angles: e.target.value.split("\n").slice(0, 6) })} className={area} />
                    </Field>
                    <div className="divide-y divide-line border-t border-line">
                      {i > 0 && s.gate !== "check" && (
                        <Toggle
                          label="Carry on in the same session"
                          hint="It remembers the stage before. Off gives it a new session that starts from the results alone."
                          checked={s.session === "previous"}
                          onChange={(v) => change(i, { session: v ? "previous" : "fresh" })}
                        />
                      )}
                      <Toggle label="Can't change files" hint="It gets no tools for editing. Good for research, plans and checks." checked={s.readsOnly} onChange={(readsOnly) => change(i, { readsOnly })} />
                      {m.stages.some((x) => x.gate === "check" && x.backTo === s.id) && (
                        <Toggle
                          label="New session every round"
                          hint="When a check sends work back, someone new takes it on. Good for long loops."
                          checked={s.newEachRound}
                          onChange={(newEachRound) => change(i, { newEachRound })}
                        />
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <Button small onClick={add} disabled={m.stages.length >= 12}>
          <Plus />
          Add a stage
        </Button>
        <Field label="Notes on it">
          <textarea rows={3} value={m.about} onChange={(e) => put({ about: e.target.value })} className={area} placeholder="How it works and why, for whoever uses it next." />
        </Field>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-6 py-3">
        {folder && (
          <Segments
            label="Where to keep it"
            value={where}
            options={[
              { value: "mine", label: "Everywhere" },
              { value: "project", label: `Only in ${folderName(folder)}` },
            ]}
            onChange={setWhere}
          />
        )}
        <span className="flex-1 min-w-0 text-[12.5px] text-err text-right">{error}</span>
        <Button tone="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button tone="primary" disabled={busy || !m.name.trim()} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
}

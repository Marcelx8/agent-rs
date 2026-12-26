import { useEffect, useState } from "react";
import { ArrowLeft, Check, Pencil, Trash2 } from "lucide-react";
import { api, on, type Skill } from "../api";
import { openMethods, useApp } from "../state";
import { Md } from "./Rich";
import { area } from "./StageForm";
import { Button, Field, inputClass } from "./ui";

export const idOf = (s: Skill) => (s.draft ? `draft/${s.name}` : s.name);
const whose = (s: Skill) => (s.draft ? "Waiting for your look" : s.method ? "From a method" : s.ours ? "Yours, made here" : "Added outside this app");

/** Instructions Claude picks up by itself when they fit, or when you type their name after a slash. */
export function SkillsPage({ at }: { at?: string }) {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const wsl = useApp((s) => s.settings?.defaultBackend.kind === "wsl");
  useEffect(() => {
    const read = () => void api.skillsList().then(setSkills, (e) => setError(String(e)));
    read();
    const off = on("skills", read);
    return () => void off.then((f) => f());
  }, []);
  const open = skills?.find((s) => idOf(s) === at);
  if (open) return <SkillForm key={idOf(open)} skill={open} onSaid={setSaid} />;
  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <h3 className="text-[17px] font-semibold">What Claude knows how to do your way</h3>
      <p className="text-muted text-[13.5px] mt-1 mb-4 max-w-[64ch]">
        A skill is a short set of instructions. Claude reads one by itself when your request fits it, or when you type its name after a slash. When you keep asking for the same thing, you're offered one here.
      </p>
      {said && <p role="status" className="mb-3 text-[13px] text-run [overflow-wrap:anywhere]">{said}</p>}
      {error && <p className="mb-3 text-[13px] text-err-ink">{error}</p>}
      <ul className="border-t border-line">
        {skills?.map((s) => (
          <li key={idOf(s)} className="border-b border-line">
            <button
              type="button"
              onClick={() => {
                setSaid(null);
                openMethods({ page: "skills", id: idOf(s) });
              }}
              className="text-left px-2 -mx-2 py-3 rounded-lg hover:bg-raised/70"
              style={{ width: "calc(100% + 16px)" }}
            >
              <span className="flex items-baseline gap-2">
                <span className="font-medium">/{s.name}</span>
                <span className={`text-[12px] ${s.draft ? "text-wait" : s.ours ? "text-accent-ink" : "text-muted"}`}>{whose(s)}</span>
              </span>
              <span className="block text-[13px] text-muted leading-snug mt-0.5 line-clamp-2">{s.about}</span>
            </button>
          </li>
        ))}
      </ul>
      {skills?.length === 0 && (
        <p className="text-muted text-[13px] py-4 max-w-[60ch]">None yet. Ask the main session: “make a skill of how I write release notes”. It reads how you did it before and puts it here for you to look at.</p>
      )}
      {wsl && <p className="text-muted text-[12px] mt-4">These are for sessions on Windows. Sessions in WSL have a skills folder of their own.</p>}
    </div>
  );
}

function SkillForm({ skill, onSaid }: { skill: Skill; onSaid: (s: string) => void }) {
  const [s, setS] = useState(skill);
  const [error, setError] = useState<string | null>(null);
  const yours = (skill.ours && !skill.method) || skill.draft;
  const back = () => openMethods({ page: "skills" });
  const act = async (f: () => Promise<string>) => {
    setError(null);
    try {
      onSaid(await f());
      back();
    } catch (e) {
      setError(String(e));
    }
  };
  const save = () => act(async () => ((await api.skillSave(s, skill.name)), `Saved. New sessions know it, and /${s.name.trim()} asks for it.`));
  const remove = () =>
    act(async () => {
      const kept = await api.skillRemove(skill.name, skill.draft);
      return skill.draft ? "Thrown away." : `Removed. A copy is kept in ${kept}`;
    });
  return (
    <form
      className="h-full flex flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <button type="button" onClick={back} className="flex items-center gap-1 text-[12.5px] text-muted hover:text-text mb-2 -ml-0.5">
          <ArrowLeft className="size-3.5" />
          All skills
        </button>
        {yours ? (
          <div className="grid gap-4 max-w-[720px]">
            {skill.draft && <p className="text-[13.5px]">The main session wrote this from what you asked for before. Change what you like: nothing uses it until you save it.</p>}
            <Field label="Name" hint="What you type after the slash.">
              <input className={inputClass} value={s.name} maxLength={60} onChange={(e) => setS({ ...s, name: e.target.value })} />
            </Field>
            <Field label="When Claude should use it" hint="Claude decides by this line alone, so use the words you use.">
              <textarea className={area} rows={3} value={s.about} onChange={(e) => setS({ ...s, about: e.target.value })} />
            </Field>
            <Field label="What it should do">
              <textarea className={`${area} font-mono !text-[12.5px]`} rows={16} spellCheck={false} value={s.body} onChange={(e) => setS({ ...s, body: e.target.value })} />
            </Field>
          </div>
        ) : (
          <div className="max-w-[720px] text-[13.5px]">
            <h3 className="text-[19px] font-semibold leading-tight">/{skill.name}</h3>
            <p className="mt-1.5 mb-1">{skill.about}</p>
            <p className="text-[12px] text-muted mb-4 [overflow-wrap:anywhere]">
              {skill.method ? "Written from a method. Change the method and save it as a skill again." : "Added outside this app, so it's only shown here."} {skill.path}
            </p>
            <div className="rounded-xl border border-line bg-base px-4 py-3">
              <Md text={skill.body} />
            </div>
          </div>
        )}
      </div>
      {(yours || skill.method) && (
        <div className="border-t border-line px-6 py-3.5 flex items-center gap-2">
          {skill.ours && !skill.draft && (
            <Button tone="danger" onClick={() => void remove()}>
              <Trash2 />
              Remove
            </Button>
          )}
          {skill.draft && (
            <Button tone="quiet" onClick={() => void remove()}>
              Throw it away
            </Button>
          )}
          <span role="alert" className="flex-1 min-w-0 text-[12.5px] text-err-ink">{error}</span>
          {skill.method ? (
            <Button onClick={() => openMethods({ page: "library", id: skill.name })}>
              <Pencil />
              Open the method
            </Button>
          ) : (
            <Button type="submit" tone="primary" disabled={!s.name.trim() || !s.about.trim() || !s.body.trim()}>
              <Check />
              {skill.draft ? "Save the skill" : "Save"}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}

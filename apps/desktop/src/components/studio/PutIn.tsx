import { useState } from "react";
import { Check, Library, Plus } from "lucide-react";
import { api, type Collection } from "../../api";
import { idOf, type Found } from "../../files";
import { Button, Dialog, inputClass } from "../ui";

/** Which collections something is in: press one to put it in or take it out. */
export function PutIn({ file, collections, onClose }: { file: Found; collections: Collection[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const has = (c: Collection) => c.items.some((i) => idOf(i) === idOf(file));
  const put = (into: string) => api.collectionPut(file.taskId!, file.path, into).then(() => setError(null), (e) => setError(String(e)));
  const make = async () => {
    if (!name.trim()) return;
    await put(name);
    setName("");
  };
  return (
    <Dialog title={`Put ${file.name} in`} icon={<Library />} onClose={onClose} footer={<Button tone="primary" onClick={onClose}>Done</Button>}>
      <ul className="grid grid-cols-2 gap-2">
        {collections.map((c) => (
          <li key={c.name}>
            <button
              type="button"
              aria-pressed={has(c)}
              onClick={() => (has(c) ? api.collectionTake(c.name, file.taskId, file.path).catch((e) => setError(String(e))) : put(c.name))}
              className={`w-full flex items-center gap-2 rounded-lg border px-3 h-10 text-left ${has(c) ? "border-accent bg-raised" : "border-line hover:bg-raised"}`}
            >
              <span className="flex-1 truncate">{c.name}</span>
              {has(c) ? <Check className="size-4 text-accent" /> : <span className="text-[12px] text-muted tabular-nums">{c.items.length || ""}</span>}
            </button>
          </li>
        ))}
      </ul>
      <form className="flex gap-2 mt-3" onSubmit={(e) => (e.preventDefault(), void make())}>
        <input aria-label="Name of a new collection" placeholder="A new collection" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        <Button type="submit" disabled={!name.trim()}>
          <Plus />
          Add
        </Button>
      </form>
      {error && <p className="text-err-ink text-[13px] mt-2">{error}</p>}
    </Dialog>
  );
}

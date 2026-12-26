import { Mic } from "lucide-react";
import { useSyncExternalStore } from "react";
import { controls, watchControls } from "../controls";
import { useApp } from "../state";
import { Dialog } from "./ui";

const AREAS: { title: string; note?: string; says: string[] }[] = [
  { title: "Get around", says: ["open settings", "open voice settings", "show the guide", "hide the session list", "open the Studio", "close this", "switch to the login session", "new session"] },
  { title: "Files", says: ["show them as thumbnails", "group by folder", "only the pictures", "open the newest one", "file this under games"] },
  { title: "Beats and 3D, while one is open", says: ["louder drums", "loop the chorus", "make the scarf red", "light it like sunset", "export it"], note: "Anything bigger, like “make it sadder” or “give it a hat”, goes to the session that made it." },
  { title: "Pictures, songs and photo to 3D", says: ["make a picture", "set the prompt to a fox in the snow", "make it wider", "run it", "another one"], note: "They run in ComfyUI on this computer, so it has to be started." },
  { title: "Pages and games, while one is open", says: ["make it work offline", "phone width", "start it again", "point at something"] },
  { title: "Methods", says: ["use the spec first method", "show my method runs", "show the learn page", "build the loop", "make the skill"], note: "The last two answer what it points out above the message box." },
  { title: "Looks", says: ["use the light theme", "switch to the tide colours"] },
  { title: "Reading aloud", says: ["stop", "pause", "carry on", "say that again"] },
  { title: "Other apps", says: ["open Notepad", "capture Chrome", "quick question, what's a monad?"] },
];

const Phrases = ({ says }: { says: string[] }) => (
  <ul className="flex flex-wrap gap-1.5">
    {says.map((s) => (
      <li key={s} className="rounded-md bg-raised px-2 py-1 text-[12.5px]">{s}</li>
    ))}
  </ul>
);

/** Everything the voice understands on its own, what's open in front of you first. */
export function SayDialog({ onClose }: { onClose: () => void }) {
  const here = useSyncExternalStore(watchControls, controls);
  const key = useApp((s) => s.settings?.voice.hotkey);
  const on = useApp((s) => s.settings?.voice.commands);
  return (
    <Dialog title="What can I say?" icon={<Mic />} onClose={onClose} wide>
      <p className="text-[13px] text-muted mb-4">
        {on ? (
          <>
            Hold <kbd>{key}</kbd> and say it. These work at once and cost nothing. Anything else goes to Claude.
          </>
        ) : (
          "Voice commands are off. Turn them on in Settings, under Voice commands."
        )}
      </p>
      {here && (
        <section className="tint rounded-lg p-3 mb-4">
          <h3 className="text-[13px] font-medium mb-2">Open now: {here.what}</h3>
          <Phrases says={here.says} />
        </section>
      )}
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4">
        {AREAS.map((a) => (
          <section key={a.title}>
            <h3 className="text-[13px] font-medium mb-1.5">{a.title}</h3>
            <Phrases says={a.says} />
            {a.note && <p className="text-[12px] text-muted mt-1.5">{a.note}</p>}
          </section>
        ))}
      </div>
    </Dialog>
  );
}

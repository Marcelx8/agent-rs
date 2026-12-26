// Asks for a character's shape and gets it back when it's ready. While one is
// being made only the newest question waits, so a dial never builds up a queue.
import type { Character } from "./character.ts";
import type { Shape } from "./shape.ts";

type Answer = { id: number; shape?: Shape; error?: string };
interface Ask { character: Character; rough: boolean; done: (s: Shape | null) => void; fail: (e: Error) => void }

export class Shapes {
  private worker: Worker;
  private now: Ask | null = null;
  private next: Ask | null = null;
  private id = 0;
  constructor(worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })) {
    this.worker = worker;
    worker.onmessage = (e: MessageEvent<Answer>) => {
      const ask = this.now;
      if (!ask || e.data.id !== this.id) return;
      this.now = null;
      if (e.data.shape) ask.done(e.data.shape);
      else ask.fail(new Error(e.data.error));
      this.send();
    };
    worker.onerror = (e) => {
      this.now?.fail(new Error(e.message || "The character couldn't be made."));
      this.now = null;
      this.send();
    };
  }
  /** The shape, or nothing when a newer question took its place. */
  ask(character: Character, rough = false): Promise<Shape | null> {
    return new Promise((done, fail) => {
      this.next?.done(null);
      this.next = { character, rough, done, fail };
      this.send();
    });
  }
  private send() {
    if (this.now || !this.next) return;
    this.now = this.next;
    this.next = null;
    this.worker.postMessage({ id: ++this.id, character: this.now.character, rough: this.now.rough });
  }
  stop() {
    this.worker.terminate();
    this.next?.done(null);
    this.now?.done(null);
    this.now = this.next = null;
  }
}

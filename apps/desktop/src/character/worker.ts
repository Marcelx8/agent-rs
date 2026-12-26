// Makes shapes beside the window, so it never waits for one.
import type { Character } from "./character.ts";
import { buffersOf, Shaper } from "./shape.ts";

const shaper = new Shaper();
self.onmessage = (e: MessageEvent<{ id: number; character: Character; rough: boolean }>) => {
  const { id, character, rough } = e.data;
  try {
    const shape = shaper.make(character, rough);
    (self as unknown as Worker).postMessage({ id, shape }, buffersOf(shape));
  } catch (error) {
    self.postMessage({ id, error: (error as Error).message });
  }
};

import { measure } from "./sound";
self.onmessage = (e: MessageEvent<{ channels: Float32Array[]; rate: number }>) => self.postMessage(measure(e.data.channels, e.data.rate));

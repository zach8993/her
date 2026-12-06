// Runs her brain off the main thread so the app stays smooth.
import { WebWorkerMLCEngineHandler } from './lib/web-llm.js';
const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg) => handler.onmessage(msg);

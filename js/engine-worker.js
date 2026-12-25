// Web Worker: runs the goal-aware search and the fun presets off the main thread.
import { analyzeGoal } from "./engine.js";
import { analyzeFun } from "./fun.js";

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.type !== "analyze") return;
  const t0 = Date.now();
  try {
    let result;
    if (msg.kind === "fun") {
      result = analyzeFun(msg);
    } else {
      result = analyzeGoal(msg.fen, msg.weights, {
        us: msg.us,
        depth: msg.depth,
        timeMs: msg.timeMs,
        multiPV: msg.multiPV || 3,
      });
    }
    self.postMessage({ type: "result", id: msg.id, ms: Date.now() - t0, ...result });
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, message: String((err && err.message) || err) });
  }
};
self.postMessage({ type: "ready" });

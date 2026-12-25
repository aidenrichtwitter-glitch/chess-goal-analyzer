// Web Worker: built-in fast engine fallback, and deep stalemate search.
import { Chess } from "../vendor/chess.js/chess.js";
import { analyzeGoal } from "./engine.js";
import { analyzeFun } from "./fun.js";
import { Board, Search, moveUci, M_FROM, M_TO, WHITE, BLACK } from "./fast-engine.js";

function sideOf(us) { return us === "b" ? BLACK : WHITE; }

function legalCount(board) {
  return board.legalMoves().length;
}

function stalemateEvalFactory(usColor) {
  const them = usColor ^ 1;
  return {
    goalEval(b) {
      // score from us perspective
      let s = 0;
      // opponent mobility if opponent to move
      if (b.side === them) {
        const n = legalCount(b);
        const chk = b.inCheck();
        if (!chk) s += Math.max(0, 24 - n) * 35;
        else s -= 250;
      } else {
        const n = legalCount(b);
        s += Math.max(0, 16 - n) * 6;
      }
      return s;
    },
    terminalFn(b, ply, kind) {
      if (kind === "stalemate") return 1000000 - ply;
      if (kind === "mate") return -1000000 + ply;
      return 0;
    },
  };
}

function pvSan(fen, pvUci) {
  const c = new Chess(fen);
  const sans = [];
  for (const u of pvUci) {
    try {
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
      sans.push(mv.san);
    } catch (e) { break; }
  }
  return sans;
}

function runFast(msg) {
  const board = new Board(msg.fen);
  const search = new Search(board, { timeMs: msg.timeMs || 3000, maxDepth: msg.depth || 12 });
  const res = search.run();
  const lines = res.lines.slice(0, 3).map((r) => {
    const pv = r.pv.map(moveUci);
    const sans = pvSan(msg.fen, pv);
    return {
      uci: pv[0], from: pv[0].slice(0, 2), to: pv[0].slice(2, 4), promotion: pv[0][4] || null,
      san: sans[0] || pv[0], score: Math.round(r.score), pv: sans, pvText: sans.join(" "),
      reason: "Built-in engine (Stockfish unavailable).",
    };
  });
  return { lines, depth: res.depth, nodes: res.nodes, ms: res.ms, label: "engine: custom" };
}

function runStalemate(msg) {
  const usColor = sideOf(msg.us);
  const hooks = stalemateEvalFactory(usColor);
  const board = new Board(msg.fen);
  const search = new Search(board, {
    timeMs: msg.timeMs || 2000,
    maxDepth: 14,
    us: usColor,
    goalEval: hooks.goalEval,
    terminalFn: hooks.terminalFn,
  });
  const res = search.run();
  const sf = msg.sfResult || { lines: [] };
  const forced = res.lines.filter((r) => r.score > 900000);
  if (!forced.length) {
    return { ...sf, depthCustom: res.depth, nodesCustom: res.nodes, stalemateDepth: res.depth };
  }
  forced.sort((a, b) => b.score - a.score);
  const lines = forced.slice(0, 3).map((r) => {
    const pv = r.pv.map(moveUci);
    const sans = pvSan(msg.fen, pv);
    return {
      uci: pv[0], from: pv[0].slice(0, 2), to: pv[0].slice(2, 4), promotion: pv[0][4] || null,
      san: sans[0] || pv[0], score: Math.round(r.score), pv: sans, pvText: sans.join(" "),
      reason: "Forced stalemate line found by deep search (depth " + res.depth + ").",
      sfText: "",
    };
  });
  // keep other sf lines after
  for (const l of sf.lines || []) {
    if (lines.length >= 3) break;
    if (!lines.some((x) => x.uci === l.uci)) lines.push(l);
  }
  return { ...sf, lines, depthCustom: res.depth, nodesCustom: res.nodes, notes: (sf.notes || []).concat(["Deep search found a forced stalemate."]) };
}

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.type !== "analyze") return;
  const t0 = Date.now();
  try {
    let result;
    if (msg.kind === "fun") result = analyzeFun(msg);
    else if (msg.kind === "fast") result = runFast(msg);
    else if (msg.kind === "stalemate") result = runStalemate(msg);
    else {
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

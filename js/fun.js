// Fun / Chaos presets: special evaluations, hard move filters and history-based rules.
import { Chess } from "../vendor/chess.js/chess.js";
import {
  GoalSearch, scanPosition, standardEvalWhite, goalEval, makeContext, isPassed,
  pvToSan, formatPV, PIECE_NAMES, genMoves,
} from "./engine.js";

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
const FILES = "abcdefgh";
const fIdx = (sq) => FILES.indexOf(sq[0]);
const rIdx = (sq) => parseInt(sq[1], 10) - 1;
const other = (c) => (c === "w" ? "b" : "w");
const uciOf = (m) => m.from + m.to + (m.promotion || "");
const isCapture = (m) => !!(m.captured || (m.flags && m.flags.includes("e")));

function stdUs(chess, us) {
  const w = standardEvalWhite(chess);
  return us === "w" ? w : -w;
}

function material(scan, color) {
  let t = 0;
  for (const pc of scan.pieces) if (pc.color === color && pc.type !== "k") t += VAL[pc.type];
  return t;
}

function countType(scan, color, type) {
  return scan.pieces.filter((p) => p.color === color && p.type === type).length;
}

function kingOf(scan, color) {
  return scan.pieces.find((p) => p.color === color && p.type === "k");
}

// attacked & poorly defended own pieces: returns total value in danger
function dangerValue(scan, color) {
  const enemy = other(color);
  let d = 0;
  for (const pc of scan.pieces) {
    if (pc.color !== color || pc.type === "k") continue;
    const att = scan.attackers[enemy][pc.r][pc.f];
    if (!att.length) continue;
    const def = scan.attackers[color][pc.r][pc.f];
    const cheapest = Math.min(...att.map((t) => VAL[t]));
    if (!def.length) d += VAL[pc.type];
    else if (cheapest < VAL[pc.type]) d += VAL[pc.type] - cheapest;
  }
  return d;
}

// Static exchange evaluation for a capture (approximate, standard piece values).
export function seeCapture(chess, m) {
  if (!isCapture(m)) return 0;
  const c = new Chess(chess.fen());
  const target = m.to;
  const gain = [m.captured ? VAL[m.captured] : VAL.p];
  c.move({ from: m.from, to: m.to, promotion: m.promotion });
  let occupant = m.promotion ? VAL[m.promotion] : VAL[m.piece];
  let depth = 0;
  while (depth < 12) {
    const caps = genMoves(c).filter((x) => x.to === target && isCapture(x));
    if (!caps.length) break;
    caps.sort((a, b) => VAL[a.piece] - VAL[b.piece]);
    const cap = caps[0];
    depth++;
    gain[depth] = occupant - gain[depth - 1];
    occupant = cap.promotion ? VAL[cap.promotion] : VAL[cap.piece];
    c.move({ from: cap.from, to: cap.to, promotion: cap.promotion });
  }
  for (let d = depth - 1; d >= 0; d--) gain[d] = -Math.max(-gain[d], gain[d + 1]);
  // if the first capture is a promotion, add the promotion gain
  let first = gain[0];
  if (m.promotion) first += VAL[m.promotion] - VAL.p;
  return first;
}

function legalMovesFor(chess, color) {
  if (chess.turn() === color) return genMoves(chess);
  const parts = chess.fen().split(" ");
  parts[1] = color;
  parts[3] = "-";
  try { return genMoves(new Chess(parts.join(" "))); } catch (e) { return []; }
}

function cheby(a, b) {
  return Math.max(Math.abs(fIdx(a) - fIdx(b)), Math.abs(rIdx(a) - rIdx(b)));
}

// ------------------------------------------------------------------ main
export function analyzeFun(msg) {
  const fen = msg.fen;
  const chess = new Chess(fen);
  const us = msg.us;
  const them = other(us);
  const id = msg.preset;
  const w = msg.weights;
  const history = msg.history || []; // [{color, piece, from, to, promotion, captured, flags, san}]
  const priorFens = msg.priorFens || []; // position keys that occurred earlier in the game
  const depth = Math.max(1, Math.min(6, msg.depth || 3));
  const timeMs = msg.timeMs || 2500;
  const multiPV = 3;
  const moverIsUs = chess.turn() === us;
  const notes = [];
  const scanRoot = scanPosition(chess);
  const legal = genMoves(chess);
  const stdWhite = standardEvalWhite(chess, scanRoot);

  if (!legal.length) {
    return { lines: [], depth: 0, nodes: 0, stdWhite, moverIsUs, gameOver: true, notes };
  }

  const key = (c) => c.fen().split(" ").slice(0, 4).join(" ");
  const seen = {};
  for (const k of priorFens) seen[k] = (seen[k] || 0) + 1;

  // ---- evaluation per preset (score from "us" point of view)
  let evalFn = null;
  let terminalFn = null;
  let ignoreDraws = false;
  const rootKing = kingOf(scanRoot, us);
  const rootKingSq = rootKing ? rootKing.sq : null;
  const ownRootMaterial = material(scanRoot, us);

  switch (id) {
    case "queenhoarder": {
      ignoreDraws = true;
      const q = (c) => {
        const s = scanPosition(c);
        const own = countType(s, us, "q");
        let drive = 0;
        for (const pc of s.pieces) if (pc.color === us && pc.type === "p") {
          const adv = us === "w" ? pc.r : 7 - pc.r;
          drive += adv * adv * 3 + (isPassed(s.grid, pc.f, pc.r, us) ? 20 : 0);
        }
        return own * 100000 + countType(s, us, "p") * 300 + drive + stdUs(c, us) * 0.01;
      };
      evalFn = q;
      terminalFn = (c) => q(c);
      break;
    }
    case "sacall": {
      ignoreDraws = true;
      const f = (c) => {
        const s = scanPosition(c);
        const own = material(s, us);
        let bonus = 0;
        // extra credit for having lost the queen / rooks
        bonus += (countType(scanRoot, us, "q") - countType(s, us, "q")) * 600;
        bonus += (countType(scanRoot, us, "r") - countType(s, us, "r")) * 250;
        // own pieces that can be captured
        let offered = 0;
        for (const pc of s.pieces) {
          if (pc.color !== us || pc.type === "k") continue;
          if (s.attackers[them][pc.r][pc.f].length) offered += VAL[pc.type] * 0.6;
        }
        // being able to be captured next move is good; small normal term to avoid instant self-mate loops
        return -own * 10 + bonus + offered - dangerValue(s, them) * 0.2;
      };
      evalFn = f;
      terminalFn = (c) => f(c) - 3000; // game over: no more chances to give pieces away
      break;
    }
    case "stalemate": {
      const f = (c) => {
        let s = 0;
        // opponent mobility when it is the opponent's turn
        const oppMoves = legalMovesFor(c, them);
        const oppInCheck = c.turn() === them ? c.inCheck() : false;
        if (!oppInCheck) s += Math.max(0, 30 - oppMoves.length) * 40;
        else s -= 300;
        const ownMoves = legalMovesFor(c, us);
        s += Math.max(0, 20 - ownMoves.length) * 10;
        s += stdUs(c, us) * 0.05;
        // keep opponent material? no: reward removing their checking potential slightly
        return s;
      };
      evalFn = f;
      terminalFn = (c) => {
        if (c.isStalemate()) return 1000000;
        if (c.isCheckmate()) return -1000000;
        return f(c);
      };
      break;
    }
    case "kingwalk": {
      const f = (c) => {
        const s = scanPosition(c);
        const k = kingOf(s, us);
        let score = stdUs(c, us) * 0.3;
        if (k && rootKingSq) {
          const dist = cheby(k.sq, rootKingSq);
          const advNow = us === "w" ? k.r : 7 - k.r;
          score += dist * 60 + advNow * 45;
          // central files are nicer for a walking king
          score -= Math.abs(3.5 - k.f) * 4;
        }
        return score;
      };
      evalFn = f;
      break;
    }
    case "hoarder": {
      const f = (c) => {
        let s = stdUs(c, us);
        const scan = scanPosition(c);
        // penalize own pieces that can be traded off (attacked and defended, or attacked by cheaper)
        let tradeRisk = 0;
        for (const pc of scan.pieces) {
          if (pc.color !== us || pc.type === "k" || pc.type === "p") continue;
          const att = scan.attackers[them][pc.r][pc.f];
          if (att.length) tradeRisk += 25 + att.length * 10;
        }
        for (const pc of scan.pieces) {
          if (pc.color !== them || pc.type === "k" || pc.type === "p") continue;
          const att = scan.attackers[us][pc.r][pc.f];
          if (att.length) tradeRisk += 8; // attacking enemy pieces invites trades too
        }
        s -= tradeRisk;
        s -= dangerValue(scan, us) * 0.5;
        return s;
      };
      evalFn = f;
      break;
    }
    case "timewaster": {
      const f = (c) => {
        const scan = scanPosition(c);
        let s = -dangerValue(scan, us) * 1.5;
        s += stdUs(c, us) * 0.15;
        // fewer pawns left means pawn moves already happened: neutral
        const half = parseInt(c.fen().split(" ")[4], 10) || 0;
        s += half * 3;
        // king safety modestly
        return s;
      };
      evalFn = f;
      terminalFn = (c) => {
        if (c.isCheckmate()) return c.turn() === us ? -500000 : -200000; // mating ends the fun too
        if (c.isStalemate()) return -200000;
        return f(c);
      };
      break;
    }
    case "drawish": {
      const f = (c) => {
        const scan = scanPosition(c);
        const e = stdUs(c, us);
        let s = -Math.abs(e) * 0.8;
        const pieces = scan.pieces.filter((p) => p.type !== "p" && p.type !== "k").length;
        s += (14 - pieces) * 15;
        // opposite-colored bishops
        const wb = scan.pieces.filter((p) => p.type === "b" && p.color === "w");
        const bb = scan.pieces.filter((p) => p.type === "b" && p.color === "b");
        if (wb.length === 1 && bb.length === 1) {
          const col = (p) => (p.f + p.r) % 2;
          if (col(wb[0]) !== col(bb[0])) s += 60;
        }
        // symmetrical pawns: compare pawn counts per file for both colors
        let sym = 0;
        for (let f2 = 0; f2 < 8; f2++) {
          let wp = 0, bp = 0;
          for (let r = 0; r < 8; r++) { const pc = scan.grid[r][f2]; if (pc && pc.type === "p") { if (pc.color === "w") wp++; else bp++; } }
          if (wp === bp) sym += 8;
        }
        s += sym;
        const k = key(c);
        if (seen[k]) s += 250 * seen[k];
        if (c.isThreefoldRepetition() || c.isDrawByFiftyMoves()) s += 800;
        return s;
      };
      evalFn = f;
      terminalFn = (c) => {
        if (c.isCheckmate()) return -500000;
        return 2000; // stalemate / draw
      };
      ignoreDraws = false;
      break;
    }
    default:
      evalFn = null; // normal goal evaluation
  }

  // ---- root filters
  let rootFilter = null;
  let filterText = "";
  const ourKingMoves = legal.filter((m) => m.piece === "k");
  if (moverIsUs) {
    if (id === "pawnstorm") { rootFilter = (m) => m.piece === "p"; filterText = "no legal pawn move"; }
    if (id === "berserker") {
      if (legal.some(isCapture)) { rootFilter = (m) => isCapture(m); filterText = ""; }
    }
    if (id === "underpromoter") { rootFilter = (m) => m.promotion !== "q"; filterText = "only queen promotions were possible"; }
    if (id === "turtle") {
      rootFilter = (m) => { const r = rIdx(m.to) + 1; return us === "w" ? r <= 4 : r >= 5; };
      filterText = "no legal move stays on its own side of the 4th rank";
    }
    if (id === "kingwalk") {
      if (ourKingMoves.length) { rootFilter = (m) => m.piece === "k"; }
    }
    if (id === "hoarder") {
      rootFilter = (m) => !isCapture(m) || seeCapture(chess, m) > 0;
      filterText = "every legal move is a trade";
    }
  }

  const ctx = makeContext(chess, us, w);
  // underpromoter: use goal eval with promotion drive
  let treeFilter = null;
  if (id === "underpromoter") treeFilter = (m) => m.promotion !== "q";
  if (id === "pawnstorm") treeFilter = (m) => m.piece === "p";
  if (id === "turtle") treeFilter = (m) => { const r = rIdx(m.to) + 1; return us === "w" ? r <= 4 : r >= 5; };
  const search = new GoalSearch(chess, w, ctx, {
    treeFilter,
    depth, timeMs, multiPV: 50,
    evalFn: evalFn || (id === "underpromoter" ? null : null),
    terminalFn, ignoreDraws, rootFilter,
  });
  const res = search.run();
  let results = res.lines.slice(); // sorted best-first for the mover
  const fallback = search.filterNote === "fallback";
  if (fallback) notes.push("No move satisfies this preset's rule (" + filterText + "), so the best normal move is shown instead.");
  if (id === "kingwalk" && moverIsUs && !ourKingMoves.length) notes.push("The king has no legal move, so other pieces are allowed to move.");

  // For presets scored from the mover's perspective: convert to "higher = better for mover"
  const moverSign = res.maximizing === false ? -1 : 1;
  const forMover = (r) => r.score * moverSign;

  // ---- post-processing of root moves
  const tags = new Map(); // uci -> extra reason text
  const addTag = (m, t) => { const k = uciOf(m); tags.set(k, (tags.get(k) ? tags.get(k) + ", " : "") + t); };

  const afterMove = (m) => { const c = new Chess(fen); c.move({ from: m.from, to: m.to, promotion: m.promotion }); return c; };

  if (moverIsUs && (id === "style" || id === "annoyance" || id === "chaos")) {
    const tol = id === "chaos" ? (msg.chaosTolerance ?? 150) : (msg.tolerance ?? (id === "style" ? 150 : 100));
    const bestScore = Math.max(...results.map(forMover));
    const styleOf = (r) => {
      const m = r.move;
      const c = afterMove(m);
      let pts = 0;
      const why = [];
      const givesCheck = c.inCheck();
      if (id === "style") {
        if (givesCheck) { pts += 60; why.push("gives check"); }
        if (m.promotion && m.promotion !== "q") { pts += 120; why.push("underpromotes to " + PIECE_NAMES[m.promotion]); }
        const d = cheby(m.from, m.to);
        if (d >= 3) { pts += d * 15; why.push("long-distance move (" + d + " squares)"); }
        if (m.flags.includes("k") || m.flags.includes("q")) { pts += 70; why.push("castles"); }
        if (m.flags.includes("e")) { pts += 120; why.push("captures en passant"); }
        if (givesCheck && !c.attackers(findKing(c, them), us).includes(m.to)) { pts += 80; why.push("discovered check"); }
        // sacrifice: SEE negative capture, or leaves moved piece attacked and undefended for more than it gained
        if (isCapture(m) && seeCapture(chess, m) < 0) { pts += 60; why.push("speculative capture"); }
        const scan = scanPosition(c);
        const tf = fIdx(m.to), tr = rIdx(m.to);
        const pc = scan.grid[tr][tf];
        if (pc && pc.type !== "k" && scan.attackers[them][tr][tf].length && !scan.attackers[us][tr][tf].length && VAL[pc.type] >= 300 && !(isCapture(m) && seeCapture(chess, m) >= 0)) {
          pts += 90; why.push("offers a " + PIECE_NAMES[pc.type] + " as a sacrifice");
        }
      } else if (id === "annoyance") {
        if (givesCheck) { pts += 60; why.push("annoying check"); }
        // pins: enemy pieces pinned to their king
        const pins = countPins(c, them);
        const pinsBefore = countPins(chess, them);
        if (pins > pinsBefore) { pts += 50 * (pins - pinsBefore); why.push("pins an enemy piece"); }
        if (m.piece === "n" && (m.to[0] === "a" || m.to[0] === "h")) { pts += 45; why.push("knight to the rim"); }
        const odd = (fIdx(m.to) + rIdx(m.to)) % 2 === 1;
        if (odd && m.piece !== "p") { pts += 15; why.push("parks on an odd square"); }
        const advFrom = us === "w" ? rIdx(m.from) : 7 - rIdx(m.from);
        const advTo = us === "w" ? rIdx(m.to) : 7 - rIdx(m.to);
        if (advTo < advFrom && m.piece !== "p") { pts += 40; why.push("retreats"); }
        const replies = genMoves(c);
        if (replies.length <= 8) { pts += (9 - replies.length) * 10; why.push("leaves only " + replies.length + " replies"); }
        // enemy pieces attacked
        const scan = scanPosition(c);
        let attacked = 0;
        for (const pc of scan.pieces) if (pc.color === them && pc.type !== "p" && pc.type !== "k" && scan.attackers[us][pc.r][pc.f].length) attacked++;
        if (attacked) { pts += attacked * 12; why.push("pesters " + attacked + " enemy piece" + (attacked > 1 ? "s" : "")); }
      }
      return { pts, why };
    };
    if (id === "chaos") {
      const N = Math.max(2, Math.min(10, msg.chaosN || 5));
      let pool = results.slice(0, N).filter((r) => forMover(r) >= bestScore - tol);
      if (!pool.length) pool = results.slice(0, 1);
      // weight toward least engine-like: rank from the bottom of the pool
      const weightsArr = pool.map((r, i) => i + 1); // pool is best-first, so later = weirder = heavier
      const total = weightsArr.reduce((a, b) => a + b, 0);
      let rnd = msg.seed != null ? seeded(msg.seed) : Math.random();
      let x = rnd * total;
      let pick = pool.length - 1;
      for (let i = 0; i < pool.length; i++) { x -= weightsArr[i]; if (x <= 0) { pick = i; break; } }
      const chosen = pool[pick];
      results = [chosen].concat(pool.filter((r) => r !== chosen), results.filter((r) => !pool.includes(r)));
      notes.push("Chaos picked " + (pvToSan(fen, [chosen.move])[0] || {}).san + " at random from " + pool.length + " candidate move" + (pool.length > 1 ? "s" : "") + " (top " + N + ", within " + tol + " cp). Press Reroll for a different pick.");
      for (const r of pool) addTag(r.move, "chaos candidate");
    } else {
      const scored = results.map((r) => {
        const st = styleOf(r);
        const sound = forMover(r) >= bestScore - tol || forMover(r) > 900000;
        return { r, st, sound };
      });
      scored.sort((a, b) => {
        if (a.sound !== b.sound) return a.sound ? -1 : 1;
        if (a.sound) return (b.st.pts - a.st.pts) || (forMover(b.r) - forMover(a.r));
        return forMover(b.r) - forMover(a.r);
      });
      results = scored.map((s) => {
        s.r.styleScore = s.st.pts;
        if (s.st.why.length) addTag(s.r.move, s.st.why.join(", "));
        if (!s.sound) addTag(s.r.move, "too unsound for this preset");
        return s.r;
      });
      notes.push("Stays within " + tol + " cp of the best normal move, then picks the " + (id === "style" ? "flashiest" : "most annoying") + " move.");
    }
  }

  // ---- Copycat
  if (id === "copycat" && moverIsUs) {
    let lastOpp = null;
    for (let i = history.length - 1; i >= 0; i--) if (history[i].color === them) { lastOpp = history[i]; break; }
    if (!lastOpp) {
      notes.push("No last move by the opponent is known (only a FEN was loaded, or the opponent hasn't moved yet), so Copycat plays a normal move.");
    } else {
      const mirror = (sq) => sq[0] + (9 - parseInt(sq[1], 10));
      const mf = mirror(lastOpp.from), mt = mirror(lastOpp.to);
      const exact = legal.find((m) => m.from === mf && m.to === mt && m.piece === lastOpp.piece && (!lastOpp.promotion || m.promotion === lastOpp.promotion))
        || legal.find((m) => m.from === mf && m.to === mt && m.piece === lastOpp.piece);
      const label = PIECE_NAMES[lastOpp.piece];
      if (exact) {
        results = [results.find((r) => uciOf(r.move) === uciOf(exact))].concat(results.filter((r) => uciOf(r.move) !== uciOf(exact)));
        addTag(exact, "exact mirror of the opponent's " + (lastOpp.san || label + " move") + " (" + lastOpp.from + "-" + lastOpp.to + " → " + mf + "-" + mt + ")");
        notes.push("Opponent's last move: " + (lastOpp.san || lastOpp.from + "-" + lastOpp.to) + ". Mirrored: " + mf + "-" + mt + ".");
      } else {
        let best = null, bestSim = 0;
        for (const r of results) {
          const m = r.move;
          let sim = 0;
          if (m.piece === lastOpp.piece) sim += 4;
          if (m.to[0] === mt[0]) sim += 2;
          if (m.to[1] === mt[1]) sim += 2;
          if (m.from[0] === mf[0]) sim += 1;
          if (sim > bestSim) { bestSim = sim; best = r; }
        }
        if (best && bestSim >= 2) {
          results = [best].concat(results.filter((r) => r !== best));
          addTag(best.move, "closest analogue of the opponent's " + (lastOpp.san || label) + " (mirror " + mf + "-" + mt + " is illegal)");
          notes.push("The mirror move " + mf + "-" + mt + " is not legal, so Copycat chose the closest analogue.");
        } else {
          notes.push("The mirror move " + mf + "-" + mt + " is not legal and no close analogue exists, so Copycat plays normally.");
        }
      }
    }
  } else if (id === "copycat" && !moverIsUs) {
    notes.push("It is the opponent's turn, so Copycat shows the opponent's normal best replies.");
  }

  // Tie-breaks: prefer promoting right now when scores are equal
  if (moverIsUs && (id === "queenhoarder" || id === "underpromoter" || id === "maxqueens")) {
    const bestNow = results.length ? results[0].score : 0;
    const idx = results.findIndex((r) => r.move.promotion && r.score >= bestNow - 1 && (id !== "queenhoarder" || r.move.promotion === "q"));
    if (idx > 0) { const [pr] = results.splice(idx, 1); results.unshift(pr); }
  }

  // ---- build output lines
  const lines = results.slice(0, multiPV).map((r) => {
    const sans = pvToSan(fen, r.pv);
    const base = funReason(id, fen, r, us, chess, fallback, moverIsUs);
    const extra = tags.get(uciOf(r.move));
    let reason = extra ? (base ? extra + "; " + base : extra) : base;
    if (fallback) reason = "rule can't be followed (" + filterText + "), best normal move" + (reason ? ": " + reason : "");
    return {
      uci: uciOf(r.move), from: r.move.from, to: r.move.to, promotion: r.move.promotion || null,
      san: sans.length ? sans[0].san : r.move.san,
      score: Math.round(r.score),
      pv: sans.map((s) => s.san),
      pvText: formatPV(fen, sans),
      reason,
    };
  });
  return { lines, depth: res.depth, nodes: res.nodes, stdWhite, moverIsUs, notes, allRoot: results.map((r) => ({ uci: uciOf(r.move), san: r.move.san, score: Math.round(r.score) })) };
}

function seeded(seed) {
  let x = (seed >>> 0) || 123456789;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  return ((x >>> 0) % 100000) / 100000;
}

function findKing(c, color) {
  const b = c.board();
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const pc = b[r][f];
    if (pc && pc.type === "k" && pc.color === color) return FILES[f] + (8 - r);
  }
  return "a1";
}

// Count enemy (color) non-king pieces that are pinned to their king by a slider.
function countPins(c, color) {
  const scan = scanPosition(c);
  const k = kingOf(scan, color);
  if (!k) return 0;
  const enemy = other(color);
  let pins = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (const [df, dr] of dirs) {
    let ff = k.f + df, rr = k.r + dr;
    let blocker = null;
    while (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) {
      const pc = scan.grid[rr][ff];
      if (pc) {
        if (!blocker) {
          if (pc.color === color && pc.type !== "k") blocker = pc; else break;
        } else {
          if (pc.color === enemy) {
            const diag = df !== 0 && dr !== 0;
            if (pc.type === "q" || (diag && pc.type === "b") || (!diag && pc.type === "r")) pins++;
          }
          break;
        }
      }
      ff += df; rr += dr;
    }
  }
  return pins;
}

function funReason(id, fen, r, us, rootChess, fallback, moverIsUs) {
  const m = r.move;
  const c = new Chess(fen);
  c.move({ from: m.from, to: m.to, promotion: m.promotion });
  const them = other(us);
  const out = [];
  const scanAfter = scanPosition(c);
  const scanBefore = scanPosition(rootChess);
  if (c.isCheckmate()) out.push(m.color === us ? "checkmate" : "gets checkmated");
  if (c.isStalemate()) out.push("stalemate");
  switch (id) {
    case "queenhoarder": {
      const q0 = countType(scanBefore, us, "q"), q1 = countType(scanAfter, us, "q");
      if (m.promotion === "q") out.push("promotes to a new queen");
      else if (m.promotion) out.push("underpromotes (no new queen)");
      if (q1 > q0 && m.promotion !== "q") out.push("gains a queen");
      if (m.captured === "q") out.push("captures a queen");
      const adv = m.piece === "p" ? (us === "w" ? rIdx(m.to) : 7 - rIdx(m.to)) : 0;
      if (m.piece === "p" && !m.promotion) out.push(adv >= 5 ? "pawn close to promotion" : "pushes a pawn toward promotion");
      if (c.isCheckmate() && m.color !== us) out.push("ignores being mated");
      if (!out.length) out.push("keeps the queen hunt going (" + q1 + " queen" + (q1 === 1 ? "" : "s") + ")");
      break;
    }
    case "sacall": {
      const lost = material(scanBefore, us) - material(scanAfter, us);
      const scan = scanAfter;
      let offered = [];
      for (const pc of scan.pieces) if (pc.color === us && pc.type !== "k" && scan.attackers[them][pc.r][pc.f].length) offered.push(PIECE_NAMES[pc.type]);
      if (lost > 0) out.push("gives away material");
      if (m.piece === "q" && offered.includes("queen")) out.push("offers the queen");
      if (offered.length) out.push("leaves " + offered.slice(0, 2).join(" and ") + " where it can be taken");
      if (!out.length) out.push("sets up a future sacrifice");
      break;
    }
    case "stalemate": {
      if (c.isStalemate()) break;
      if (c.turn() === them) {
        const n = c.moves().length;
        out.push(c.inCheck() ? "gives check (avoided if possible)" : "opponent has " + n + " legal move" + (n === 1 ? "" : "s"));
      }
      if (c.isCheckmate()) out.push("checkmate is heavily penalized");
      break;
    }
    case "kingwalk": {
      if (m.piece === "k" && !m.flags.includes("k") && !m.flags.includes("q")) {
        const d = cheby(m.from, m.to);
        out.push("king walks " + d + " square" + (d > 1 ? "s" : ""));
        const adv = us === "w" ? rIdx(m.to) : 7 - rIdx(m.to);
        out.push("king reaches rank " + (rIdx(m.to) + 1) + (adv >= 3 ? " (advanced)" : ""));
      } else if (m.flags.includes("k") || m.flags.includes("q")) out.push("king moves by castling");
      else out.push("king can't make this move, so another piece moves");
      break;
    }
    case "pawnstorm":
      if (m.piece === "p") out.push(m.promotion ? "pawn promotes to " + PIECE_NAMES[m.promotion] : "pawn move" + (isCapture(m) ? " that captures" : ""));
      break;
    case "underpromoter":
      if (m.promotion) out.push("underpromotes to " + PIECE_NAMES[m.promotion] + " (never a queen)");
      else if (m.piece === "p") out.push("pushes a pawn toward promotion");
      else out.push("normal strong move");
      break;
    case "hoarder":
      if (isCapture(m)) out.push("capture wins material (no trade)");
      else out.push("avoids trades");
      break;
    case "turtle": {
      const rr = rIdx(m.to) + 1;
      out.push("stays at or behind its 4th rank (to rank " + rr + ")");
      break;
    }
    case "berserker":
      if (isCapture(m)) out.push("forced to capture: best available capture" + (m.captured ? " (takes a " + PIECE_NAMES[m.captured] + ")" : ""));
      else out.push("no capture available, plays a normal move");
      break;
    case "timewaster":
      if (isCapture(m)) out.push("capture (only if nothing quieter is safe)");
      else if (m.piece === "p") out.push("pawn move (resets the 50-move count)");
      else out.push("quiet shuffle that keeps the game going");
      if (c.inCheck()) out.push("gives check");
      break;
    case "drawish":
      if (c.isThreefoldRepetition()) out.push("repeats the position for a draw claim");
      if (isCapture(m)) out.push("simplifies with a trade");
      if (!out.length) out.push("keeps the position balanced");
      break;
    default:
      break;
  }
  if (!moverIsUs) out.unshift("opponent's move");
  if (!out.length || (out.length === 1 && out[0] === "opponent's move")) out.push("normal strong move");
  return out.join(", ");
}

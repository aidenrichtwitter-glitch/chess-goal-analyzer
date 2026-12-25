// Goal-aware chess engine (plain JavaScript, runs inside a Web Worker).
// Alpha-beta search with iterative deepening, quiescence, move ordering and a
// customizable evaluation whose weights come from the selected goal preset.
import { Chess } from "../vendor/chess.js/chess.js";

export const PIECE_NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

// Fast legal move generation: uses chess.js internal move list and skips SAN/FEN
// construction that the verbose public API does for every move (much faster in search).
const ALG = (sq) => "abcdefgh"[(sq & 7)] + "87654321"[(sq >> 4)];
export function genMoves(chess, legal = true) {
  const raw = chess._moves({ legal });
  const out = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i];
    const f = m.flags;
    let flags = "";
    if (f & 1) flags += "n";
    if (f & 2) flags += "c";
    if (f & 4) flags += "b";
    if (f & 8) flags += "e";
    if (f & 16) flags += "p";
    if (f & 32) flags += "k";
    if (f & 64) flags += "q";
    out[i] = { color: m.color, from: ALG(m.from), to: ALG(m.to), piece: m.piece, captured: m.captured, promotion: m.promotion, flags, _raw: m };
  }
  return out;
}

const MATE = 1000000;
const INF = 10000000;

// Piece-square tables (from White's point of view, a8 = index 0 ... h1 = index 63)
const PST = {
  p: [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
     5,  5, 10, 25, 25, 10,  5,  5,
     0,  0,  0, 20, 20,  0,  0,  0,
     5, -5,-10,  0,  0,-10, -5,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0],
  n: [
    -50,-40,-30,-30,-30,-30,-40,-50,
    -40,-20,  0,  0,  0,  0,-20,-40,
    -30,  0, 10, 15, 15, 10,  0,-30,
    -30,  5, 15, 20, 20, 15,  5,-30,
    -30,  0, 15, 20, 20, 15,  0,-30,
    -30,  5, 10, 15, 15, 10,  5,-30,
    -40,-20,  0,  5,  5,  0,-20,-40,
    -50,-40,-30,-30,-30,-30,-40,-50],
  b: [
    -20,-10,-10,-10,-10,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5, 10, 10,  5,  0,-10,
    -10,  5,  5, 10, 10,  5,  5,-10,
    -10,  0, 10, 10, 10, 10,  0,-10,
    -10, 10, 10, 10, 10, 10, 10,-10,
    -10,  5,  0,  0,  0,  0,  5,-10,
    -20,-10,-10,-10,-10,-10,-10,-20],
  r: [
     0,  0,  0,  0,  0,  0,  0,  0,
     5, 10, 10, 10, 10, 10, 10,  5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
     0,  0,  0,  5,  5,  0,  0,  0],
  q: [
    -20,-10,-10, -5, -5,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5,  5,  5,  5,  0,-10,
     -5,  0,  5,  5,  5,  5,  0, -5,
      0,  0,  5,  5,  5,  5,  0, -5,
    -10,  5,  5,  5,  5,  5,  0,-10,
    -10,  0,  5,  0,  0,  0,  0,-10,
    -20,-10,-10, -5, -5,-10,-10,-20],
  k: [
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -20,-30,-30,-40,-40,-30,-30,-20,
    -10,-20,-20,-20,-20,-20,-20,-10,
     20, 20,  0,  0,  0,  0, 20, 20,
     20, 30, 10,  0,  0, 10, 30, 20],
};
// King endgame table: centralize
const PST_K_END = [
    -50,-40,-30,-20,-20,-30,-40,-50,
    -30,-20,-10,  0,  0,-10,-20,-30,
    -30,-10, 20, 30, 30, 20,-10,-30,
    -30,-10, 30, 40, 40, 30,-10,-30,
    -30,-10, 30, 40, 40, 30,-10,-30,
    -30,-10, 20, 30, 30, 20,-10,-30,
    -30,-30,  0,  0,  0,  0,-30,-30,
    -50,-30,-30,-30,-30,-30,-30,-50];

const FILES = "abcdefgh";
export function sqName(f, r) { return FILES[f] + (r + 1); }
function fileOf(sq) { return FILES.indexOf(sq[0]); }
function rankOf(sq) { return parseInt(sq[1], 10) - 1; }

// Knight / king attack offsets
const KNIGHT_D = [[1,2],[2,1],[2,-1],[1,-2],[-1,-2],[-2,-1],[-2,1],[-1,2]];
const KING_D = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
const BISHOP_D = [[1,1],[1,-1],[-1,1],[-1,-1]];
const ROOK_D = [[1,0],[-1,0],[0,1],[0,-1]];

// Returns list of squares attacked by the piece at (f, r)
function attacksFrom(grid, f, r, piece) {
  const out = [];
  const add = (ff, rr) => { if (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) out.push([ff, rr]); };
  const slide = (dirs) => {
    for (const [df, dr] of dirs) {
      let ff = f + df, rr = r + dr;
      while (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) {
        out.push([ff, rr]);
        if (grid[rr][ff]) break;
        ff += df; rr += dr;
      }
    }
  };
  switch (piece.type) {
    case "p": { const dr = piece.color === "w" ? 1 : -1; add(f - 1, r + dr); add(f + 1, r + dr); break; }
    case "n": for (const [df, dr] of KNIGHT_D) add(f + df, r + dr); break;
    case "k": for (const [df, dr] of KING_D) add(f + df, r + dr); break;
    case "b": slide(BISHOP_D); break;
    case "r": slide(ROOK_D); break;
    case "q": slide(BISHOP_D); slide(ROOK_D); break;
  }
  return out;
}

// Build a helper structure for a position: grid[rank][file] (rank 0 = rank 1), attack maps.
export function scanPosition(chess) {
  const b = chess.board(); // b[0] is rank 8
  const grid = [];
  for (let r = 0; r < 8; r++) {
    grid.push([]);
    for (let f = 0; f < 8; f++) {
      const pc = b[7 - r][f];
      grid[r].push(pc ? { type: pc.type, color: pc.color } : null);
    }
  }
  // attackers[color][r][f] = list of attacking piece types
  const attackers = { w: [], b: [] };
  for (const c of ["w", "b"]) for (let r = 0; r < 8; r++) { attackers[c].push([]); for (let f = 0; f < 8; f++) attackers[c][r].push([]); }
  const pieces = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const pc = grid[r][f];
    if (!pc) continue;
    pieces.push({ ...pc, f, r, sq: sqName(f, r) });
    for (const [af, ar] of attacksFrom(grid, f, r, pc)) attackers[pc.color][ar][af].push(pc.type);
  }
  return { grid, attackers, pieces };
}

function pstIndex(f, r, color) { return color === "w" ? (7 - r) * 8 + f : r * 8 + f; }

export function isPassed(grid, f, r, color) {
  const dir = color === "w" ? 1 : -1;
  const enemy = color === "w" ? "b" : "w";
  for (let rr = r + dir; rr >= 0 && rr < 8; rr += dir) {
    for (let ff = f - 1; ff <= f + 1; ff++) {
      if (ff < 0 || ff > 7) continue;
      const pc = grid[rr][ff];
      if (pc && pc.type === "p" && pc.color === enemy) return false;
    }
  }
  return true;
}

export function countMaterial(scan, color, w) {
  let total = 0;
  const counts = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  for (const pc of scan.pieces) if (pc.color === color) { counts[pc.type]++; if (pc.type !== "k") total += w[pc.type]; }
  return { total, counts };
}

// Standard (Stockfish-style) static evaluation from White's point of view, in centipawns.
export function standardEvalWhite(chess, scan) {
  scan = scan || scanPosition(chess);
  const std = { p: 100, n: 320, b: 330, r: 500, q: 900 };
  let score = 0;
  let nonPawnMaterial = 0;
  for (const pc of scan.pieces) if (pc.type !== "p" && pc.type !== "k") nonPawnMaterial += std[pc.type];
  const endgame = nonPawnMaterial <= 2600;
  for (const pc of scan.pieces) {
    const sign = pc.color === "w" ? 1 : -1;
    const idx = pstIndex(pc.f, pc.r, pc.color);
    if (pc.type !== "k") score += sign * std[pc.type];
    if (pc.type === "k") score += sign * (endgame ? PST_K_END[idx] : PST.k[idx]);
    else score += sign * PST[pc.type][idx];
    if (pc.type === "p" && isPassed(scan.grid, pc.f, pc.r, pc.color)) {
      const adv = pc.color === "w" ? pc.r : 7 - pc.r;
      score += sign * (10 + adv * adv * 4);
    }
  }
  for (const c of ["w", "b"]) {
    const sign = c === "w" ? 1 : -1;
    const bishops = scan.pieces.filter((p) => p.color === c && p.type === "b").length;
    if (bishops >= 2) score += sign * 30;
  }
  // tempo
  score += chess.turn() === "w" ? 8 : -8;
  return score;
}

/**
 * Goal evaluation. Returns a score from the point of view of "us" (the side being analyzed for).
 * w: weights, ctx: { us, rootOwn, rootOwnPawns, rootQueens, rootOppQueens, phase }
 */
export function goalEval(chess, w, ctx, scan) {
  scan = scan || scanPosition(chess);
  const us = ctx.us, them = us === "w" ? "b" : "w";
  const val = (t) => (t === "k" ? 20000 : w[t]);
  let score = 0;

  // --- material and piece placement
  let ownMat = 0, oppMat = 0;
  let ownPawns = 0, ownQueens = 0, oppQueens = 0, nonPawn = 0;
  let kingSq = { w: null, b: null };
  for (const pc of scan.pieces) {
    if (pc.type === "k") { kingSq[pc.color] = pc; continue; }
    if (pc.type !== "p") nonPawn += val(pc.type);
    const idx = pstIndex(pc.f, pc.r, pc.color);
    const pst = PST[pc.type][idx] * 0.6;
    if (pc.color === us) { ownMat += val(pc.type); score += val(pc.type) + pst; }
    else { oppMat += val(pc.type); score -= val(pc.type) + pst; }
    if (pc.type === "p" && pc.color === us) ownPawns++;
    if (pc.type === "q") { if (pc.color === us) ownQueens++; else oppQueens++; }
  }
  const endgame = nonPawn <= 2600;
  for (const c of ["w", "b"]) {
    const k = kingSq[c];
    if (!k) continue;
    const idx = pstIndex(k.f, k.r, c);
    const v = (endgame ? PST_K_END[idx] : PST.k[idx]) * 0.6;
    score += c === us ? v : -v;
  }

  // --- own material lost since the root (strict preservation)
  const lost = Math.max(0, ctx.rootOwn - ownMat);
  if (lost > 0) score -= lost * w.ownLoss;
  const pawnsLost = Math.max(0, ctx.rootOwnPawns - ownPawns);
  if (pawnsLost > 0) score -= pawnsLost * (w.pawnKeep || 0);

  // --- hanging / endangered own pieces (risk)
  const riskFactor = (100 - w.risk) / 50; // risk 0 -> 2, 50 -> 1, 100 -> 0
  const hangScale = (0.35 + 0.65 * Math.min(3, w.ownLoss) / 3) * riskFactor;
  let hangingValue = 0;
  for (const pc of scan.pieces) {
    if (pc.color !== us || pc.type === "k") continue;
    const att = scan.attackers[them][pc.r][pc.f];
    if (!att.length) continue;
    const def = scan.attackers[us][pc.r][pc.f];
    const cheapest = Math.min(...att.map(val));
    let danger = 0;
    if (!def.length) danger = val(pc.type);
    else if (cheapest < val(pc.type)) danger = (val(pc.type) - cheapest) * 0.8;
    if (danger > 0) {
      hangingValue += danger;
      score -= danger * hangScale;
    }
  }

  // --- passed pawns and promotion drive
  for (const pc of scan.pieces) {
    if (pc.type !== "p") continue;
    const adv = pc.color === "w" ? pc.r : 7 - pc.r; // 1..6
    if (isPassed(scan.grid, pc.f, pc.r, pc.color)) {
      const bonus = w.passed * (0.5 + adv * 0.5) + (adv >= 5 ? w.promotion * 0.25 : 0) + (adv >= 4 ? w.promotion * 0.08 : 0);
      score += pc.color === us ? bonus : -bonus * 0.8;
    } else if (pc.color === us && adv >= 4) {
      score += w.promotion * 0.03 * (adv - 3);
    }
  }

  // --- queens on the board / promotions achieved
  score += w.queenPresence * ownQueens;
  const extraQueens = ownQueens - ctx.rootQueens;
  if (extraQueens > 0) score += w.promotion * extraQueens;
  // underpromoted pieces: small credit only if promotion bonus is set (never preferred over a queen)
  // --- queen sacrifice goal
  if (w.queenSac && ctx.rootQueens > 0) {
    if (ownQueens > 0) {
      // still have the queen: reward positions where the queen is attacked / offered, and queen trades
      score -= w.queenSacPush;
      const q = scan.pieces.find((p) => p.color === us && p.type === "q");
      if (q && scan.attackers[them][q.r][q.f].length) score += w.queenSacPush * 0.25;
    } else {
      score += w.queenSacPush; // queen is gone: mission accomplished (then normal winning eval applies)
    }
  }

  // --- king safety
  const ks = w.kingSafety / 10;
  for (const c of ["w", "b"]) {
    const k = kingSq[c];
    if (!k) continue;
    const enemy = c === "w" ? "b" : "w";
    let danger = 0;
    for (const [df, dr] of KING_D.concat([[0, 0]])) {
      const ff = k.f + df, rr = k.r + dr;
      if (ff < 0 || ff > 7 || rr < 0 || rr > 7) continue;
      for (const t of scan.attackers[enemy][rr][ff]) danger += t === "q" ? 3 : t === "p" ? 0.5 : 2;
    }
    // pawn shield
    const dir = c === "w" ? 1 : -1;
    let shield = 0;
    for (let ff = k.f - 1; ff <= k.f + 1; ff++) {
      if (ff < 0 || ff > 7) continue;
      for (const step of [1, 2]) {
        const rr = k.r + dir * step;
        if (rr < 0 || rr > 7) continue;
        const pc = scan.grid[rr][ff];
        if (pc && pc.type === "p" && pc.color === c) { shield += step === 1 ? 1 : 0.5; break; }
      }
    }
    const homeRank = c === "w" ? 0 : 7;
    const shieldWeight = endgame ? 0 : (k.r === homeRank ? 6 : 2);
    const safety = shield * shieldWeight - danger * 7;
    // our safety counts positively; enemy king danger counts as aggression
    if (c === us) score += safety * ks;
    else score -= safety * ks * 0.6 + (-(shield * shieldWeight - danger * 7) + safety) * 0 - (danger * 7) * (w.aggression / 100) * 1.2;
  }

  // --- mobility (attacked squares count, cheap)
  if (w.mobility > 0) {
    let mobUs = 0, mobThem = 0;
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      if (scan.attackers[us][r][f].length) mobUs++;
      if (scan.attackers[them][r][f].length) mobThem++;
    }
    score += (mobUs - mobThem) * w.mobility * 0.5;
  }

  // --- aggression: pressure on enemy pieces
  if (w.aggression > 0) {
    let pressure = 0;
    for (const pc of scan.pieces) {
      if (pc.color !== them || pc.type === "k") continue;
      const att = scan.attackers[us][pc.r][pc.f];
      if (att.length) pressure += Math.min(val(pc.type), 900) * 0.06;
    }
    score += pressure * (w.aggression / 50);
  }

  // --- defensive: trade pieces when ahead, keep things simple
  if (w.defensive) {
    const lead = ownMat - oppMat;
    if (lead > 150) {
      const piecesLeft = scan.pieces.filter((p) => p.type !== "p" && p.type !== "k").length;
      score += (14 - piecesLeft) * 12;
    }
  }

  // tempo
  score += chess.turn() === us ? 5 : -5;
  return score;
}

// ---------------------------------------------------------------- search
class SearchAbort extends Error {}

export class GoalSearch {
  constructor(chess, weights, ctx, options) {
    this.chess = chess;
    this.w = weights;
    this.ctx = ctx;
    this.maxDepth = options.depth;
    this.timeMs = options.timeMs;
    this.multiPV = options.multiPV || 3;
    this.nodes = 0;
    this.start = Date.now();
    this.killers = [];
    this.onProgress = options.onProgress || null;
    this.evalFn = options.evalFn || null; // optional custom evaluation (chess) -> score for ctx.us
    this.terminalFn = options.terminalFn || null; // optional terminal scoring
    this.rootFilter = options.rootFilter || null; // optional (move) => bool, applied to our own root moves only
    this.treeFilter = options.treeFilter || null; // optional (move) => bool, applied to all of our own moves in the tree
    this.ignoreDraws = !!options.ignoreDraws;
  }

  ownMoves(c) {
    let moves = genMoves(c);
    if (this.treeFilter && c.turn() === this.ctx.us && moves.length) {
      const kept = moves.filter((m) => this.treeFilter(m, c));
      // keep the rule strict, except when it would leave no legal reply to a check
      if (kept.length) moves = kept; // otherwise fall back to all legal moves
    }
    return moves;
  }

  checkTime() {
    if ((this.nodes & 1023) === 0 && Date.now() - this.start > this.timeMs) throw new SearchAbort();
  }

  terminalScore(ply) {
    if (this.terminalFn) return this.terminalFn(this.chess, ply);
    const c = this.chess;
    if (c.isCheckmate()) {
      // side to move is mated
      return c.turn() === this.ctx.us ? -MATE + ply : MATE - ply;
    }
    return 0; // stalemate or draw
  }

  isTerminal() {
    const c = this.chess;
    if (this.ignoreDraws) return c.isCheckmate() || c.isStalemate();
    return c.isCheckmate() || c.isStalemate() || c.isDraw() || c.isInsufficientMaterial() || c.isThreefoldRepetition();
  }

  orderMoves(moves, ply, ttMove) {
    const val = (t) => (t === "k" ? 100 : { p: 1, n: 3, b: 3, r: 5, q: 9 }[t]);
    const killers = this.killers[ply] || [];
    for (const m of moves) {
      let s = 0;
      const key = m.from + m.to + (m.promotion || "");
      if (ttMove && key === ttMove) s = 100000;
      else if (m.promotion) s = 9000 + (m.promotion === "q" ? 800 : 0) + (m.captured ? val(m.captured) * 10 : 0);
      else if (m.captured) s = 5000 + val(m.captured) * 100 - val(m.piece);
      else if (killers.includes(key)) s = 4000;
      m._order = s;
      m._key = key;
    }
    moves.sort((a, b) => b._order - a._order);
    return moves;
  }

  evaluate() {
    if (this.evalFn) return this.evalFn(this.chess);
    return goalEval(this.chess, this.w, this.ctx);
  }

  quiesce(alpha, beta, ply, qdepth) {
    this.nodes++;
    this.checkTime();
    const c = this.chess;
    if (c.isCheckmate() || c.isStalemate()) return this.terminalScore(ply);
    const maximizing = c.turn() === this.ctx.us;
    const inCheck = c.inCheck();
    let moves;
    if (inCheck) {
      moves = this.ownMoves(c);
    } else {
      const stand = this.evaluate();
      if (maximizing) { if (stand >= beta) return stand; if (stand > alpha) alpha = stand; }
      else { if (stand <= alpha) return stand; if (stand < beta) beta = stand; }
      if (qdepth <= 0) return stand;
      moves = this.ownMoves(c).filter((m) => m.captured || m.promotion);
      if (!moves.length) return stand;
      this.orderMoves(moves, ply, null);
      let best = stand;
      for (const m of moves) {
        c.move(m);
        const s = this.quiesce(alpha, beta, ply + 1, qdepth - 1);
        c.undo();
        if (maximizing) {
          if (s > best) best = s;
          if (best > alpha) alpha = best;
        } else {
          if (s < best) best = s;
          if (best < beta) beta = best;
        }
        if (alpha >= beta) break;
      }
      return best;
    }
    // in check: consider all evasions
    if (qdepth <= -4) return this.evaluate();
    this.orderMoves(moves, ply, null);
    let best = maximizing ? -INF : INF;
    for (const m of moves) {
      c.move(m);
      const s = this.quiesce(alpha, beta, ply + 1, qdepth - 1);
      c.undo();
      if (maximizing) { if (s > best) best = s; if (best > alpha) alpha = best; }
      else { if (s < best) best = s; if (best < beta) beta = best; }
      if (alpha >= beta) break;
    }
    return best;
  }

  search(depth, alpha, beta, ply) {
    this.nodes++;
    this.checkTime();
    const c = this.chess;
    if (this.isTerminal()) return { score: this.terminalScore(ply), pv: [] };
    if (depth <= 0) return { score: this.quiesce(alpha, beta, ply, 8), pv: [] };
    const maximizing = c.turn() === this.ctx.us;
    const moves = this.orderMoves(this.ownMoves(c), ply, null);
    let best = maximizing ? -INF : INF;
    let bestPV = [];
    for (const m of moves) {
      c.move(m);
      let r;
      try { r = this.search(depth - 1, alpha, beta, ply + 1); }
      finally { c.undo(); }
      const s = r.score;
      if (maximizing ? s > best : s < best) {
        best = s;
        bestPV = [m].concat(r.pv);
      }
      if (maximizing) { if (best > alpha) alpha = best; }
      else { if (best < beta) beta = best; }
      if (alpha >= beta) {
        if (!m.captured && !m.promotion) {
          const k = this.killers[ply] || (this.killers[ply] = []);
          if (!k.includes(m._key)) { k.unshift(m._key); if (k.length > 2) k.pop(); }
        }
        break;
      }
    }
    return { score: best, pv: bestPV };
  }

  run() {
    const c = this.chess;
    let rootMoves = this.ownMoves(c);
    this.filterNote = null;
    if (this.rootFilter && rootMoves.length && c.turn() === this.ctx.us) {
      const kept = rootMoves.filter((m) => this.rootFilter(m, c));
      if (kept.length) rootMoves = kept;
      else this.filterNote = "fallback";
    }
    if (!rootMoves.length) return { lines: [], depth: 0, nodes: 0, gameOver: true };
    let results = rootMoves.map((m) => ({ move: m, score: 0, pv: [m] }));
    let completedDepth = 0;
    const maximizing = c.turn() === this.ctx.us;
    for (let depth = 1; depth <= this.maxDepth; depth++) {
      const iter = [];
      try {
        // search each root move with a full window so every move gets an exact goal score
        for (const r of results) {
          c.move(r.move);
          let s;
          try {
            const res = this.search(depth - 1, -INF, INF, 1);
            s = { score: res.score, pv: [r.move].concat(res.pv) };
          } finally { c.undo(); }
          iter.push({ move: r.move, score: s.score, pv: s.pv });
        }
      } catch (e) {
        if (e instanceof SearchAbort) break;
        throw e;
      }
      iter.sort((a, b) => maximizing ? b.score - a.score : a.score - b.score);
      results = iter;
      completedDepth = depth;
      if (this.onProgress) this.onProgress(depth, results);
      // stop early if a forced mate for the mover is found at reasonable depth
      if (Date.now() - this.start > this.timeMs) break;
    }
    if (completedDepth === 0) {
      // time too short even for depth 1: evaluate root moves statically
      results = rootMoves.map((m) => { c.move(m); const s = this.isTerminal() ? this.terminalScore(1) : this.evaluate(); c.undo(); return { move: m, score: s, pv: [m] }; });
      results.sort((a, b) => maximizing ? b.score - a.score : a.score - b.score);
    }
    return { lines: results, depth: completedDepth, nodes: this.nodes, maximizing };
  }
}

// ---------------------------------------------------------------- explanations
function materialOf(chess, color, w) {
  return countMaterial(scanPosition(chess), color, w);
}

export function describeLine(fen, pvMoves, us, w, ctx) {
  // pvMoves: array of verbose move objects (replayed)
  const c = new Chess(fen);
  const them = us === "w" ? "b" : "w";
  const first = pvMoves[0];
  const reasons = [];
  const mover = first.color;
  const std = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  c.move({ from: first.from, to: first.to, promotion: first.promotion });
  if (c.isCheckmate()) return mover === us ? "checkmate!" : "opponent checkmates";
  if (first.promotion) reasons.push("promotes to " + PIECE_NAMES[first.promotion]);
  // material after our move and after the reply in the PV
  const before = new Chess(fen);
  const ownBefore = materialOf(before, us, std).total;
  const oppBefore = materialOf(before, them, std).total;
  const countsBeforeUs = materialOf(before, us, std).counts;
  // follow the PV up to 4 plies to see the net result
  const cc = new Chess(fen);
  let sawQueenGone = false;
  let promoLater = null;
  const sans = [];
  for (let i = 0; i < pvMoves.length && i < 6; i++) {
    const m = pvMoves[i];
    const mv = cc.move({ from: m.from, to: m.to, promotion: m.promotion });
    sans.push(mv.san);
    const cu = materialOf(cc, us, std).counts;
    if (cu.q < countsBeforeUs.q) sawQueenGone = true;
    if (i > 0 && m.color === us && m.promotion === "q") promoLater = true;
  }
  const ownAfter = materialOf(cc, us, std).total;
  const oppAfter = materialOf(cc, them, std).total;
  const gain = (oppBefore - oppAfter) - (ownBefore - ownAfter);
  const lostOwn = ownBefore - ownAfter;
  if (first.captured && !first.promotion) {
    reasons.push("captures a " + PIECE_NAMES[first.captured]);
  }
  if (gain >= 100) {
    const g = oppBefore - oppAfter;
    reasons.push("wins material (+" + (gain / 100).toFixed(gain % 100 ? 1 : 0) + ")");
  } else if (lostOwn > 0 && gain < 0) {
    reasons.push("gives up material");
  }
  if (sawQueenGone && countsBeforeUs.q > 0) {
    reasons.push(w.queenSac ? "gets rid of the queen" : "loses the queen");
  }
  if (promoLater && !first.promotion) reasons.push("leads to a promotion");
  // safety after our move
  const afterFirst = new Chess(fen);
  afterFirst.move({ from: first.from, to: first.to, promotion: first.promotion });
  const scan = scanPosition(afterFirst);
  let hanging = [];
  for (const pc of scan.pieces) {
    if (pc.color !== us || pc.type === "k") continue;
    const att = scan.attackers[them][pc.r][pc.f];
    if (!att.length) continue;
    const def = scan.attackers[us][pc.r][pc.f];
    const cheapest = Math.min(...att.map((t) => std[t] || 100));
    if (!def.length || cheapest < std[pc.type]) hanging.push(PIECE_NAMES[pc.type]);
  }
  if (lostOwn === 0 && hanging.length === 0) reasons.push("keeps all material safe");
  else if (hanging.length) reasons.push("leaves " + hanging[0] + " attacked");
  if (afterFirst.inCheck() && afterFirst.turn() === them) reasons.push("gives check");
  if (first.flags.includes("k") || first.flags.includes("q")) reasons.push("castles, king safer");
  if (first.piece === "p" && !first.promotion) {
    const f = fileOf(first.to), r = rankOf(first.to);
    if (isPassed(scan.grid, f, r, us)) reasons.push("pushes a passed pawn");
    else if ((us === "w" ? r : 7 - r) >= 5) reasons.push("advances a pawn toward promotion");
  }
  if ((first.piece === "n" || first.piece === "b") && (first.from[1] === (mover === "w" ? "1" : "8"))) reasons.push("develops a piece");
  if (first.piece === "k" && !first.flags.includes("k") && !first.flags.includes("q")) reasons.push("moves the king");
  if (!reasons.length) reasons.push("improves the position for this goal");
  return reasons.slice(0, 3).join(", ");
}

export function pvToSan(fen, pv) {
  const c = new Chess(fen);
  const out = [];
  for (const m of pv) {
    try {
      const mv = c.move({ from: m.from, to: m.to, promotion: m.promotion });
      out.push({ san: mv.san, color: mv.color, number: 0 });
    } catch (e) { break; }
  }
  return out;
}

export function formatPV(fen, sans) {
  const c = new Chess(fen);
  let num = c.moveNumber();
  let turn = c.turn();
  const parts = [];
  sans.forEach((s, i) => {
    if (turn === "w") parts.push(num + ". " + s.san);
    else { parts.push(i === 0 ? num + "... " + s.san : s.san); num++; }
    turn = turn === "w" ? "b" : "w";
  });
  return parts.join(" ");
}

export function makeContext(chess, us, w) {
  const scan = scanPosition(chess);
  const std = { p: w.p, n: w.n, b: w.b, r: w.r, q: w.q };
  const own = countMaterial(scan, us, std);
  const opp = countMaterial(scan, us === "w" ? "b" : "w", std);
  return { us, rootOwn: own.total, rootOwnPawns: own.counts.p, rootQueens: own.counts.q, rootOppQueens: opp.counts.q };
}

export function analyzeGoal(fen, weights, options) {
  const chess = new Chess(fen);
  const us = options.us;
  const ctx = makeContext(chess, us, weights);
  const search = new GoalSearch(chess, weights, ctx, options);
  const res = search.run();
  // Max Queens: if an immediate queen promotion ties for best, show it first
  if (weights.promotion >= 1000 && res.lines.length > 1 && chess.turn() === us) {
    const best = res.lines[0].score;
    // (a promotion later in the line counts the same, so prefer doing it now unless it is clearly worse)
    const idx = res.lines.findIndex((r) => r.move.promotion === "q" && r.score >= best - 300 && r.score > -500000);
    if (idx > 0) { const [pr] = res.lines.splice(idx, 1); res.lines.unshift(pr); }
  }
  const lines = res.lines.slice(0, options.multiPV || 3).map((r) => {
    const sans = pvToSan(fen, r.pv);
    return {
      uci: r.move.from + r.move.to + (r.move.promotion || ""),
      from: r.move.from, to: r.move.to, promotion: r.move.promotion || null,
      san: sans.length ? sans[0].san : r.move.san,
      score: Math.round(r.score),
      pv: sans.map((s) => s.san),
      pvText: formatPV(fen, sans),
      reason: describeLine(fen, r.pv, us, weights, ctx),
    };
  });
  const scan = scanPosition(chess);
  const stdWhite = standardEvalWhite(chess, scan);
  return { lines, depth: res.depth, nodes: res.nodes, ctx, stdWhite, moverIsUs: chess.turn() === us, gameOver: !!res.gameOver };
}

// Fast built-in chess engine: 0x88 board, alpha-beta with iterative deepening,
// transposition table, null-move pruning, late move reductions, killer/history
// ordering, aspiration windows, check extensions and quiescence with SEE pruning.
// Used as a fallback when Stockfish cannot run, and for goals Stockfish cannot
// express (for example forced stalemate), where it searches with a goal evaluation.

const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
const WHITE = 0, BLACK = 1;
const INF = 1000000;
const MATE = 100000;
const MATE_BOUND = MATE - 1000;

const KNIGHT_OFF = [31, 33, 14, 18, -31, -33, -14, -18];
const BISHOP_OFF = [15, 17, -15, -17];
const ROOK_OFF = [1, -1, 16, -16];
const KING_OFF = [1, -1, 16, -16, 15, 17, -15, -17];

const VAL = [0, 100, 320, 330, 500, 900, 20000];

// piece-square tables, a8 first for white (index 0 = a8)
const PST = [
  null,
  [ // pawn
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
     5,  5, 10, 25, 25, 10,  5,  5,
     0,  0,  0, 20, 20,  0,  0,  0,
     5, -5,-10,  0,  0,-10, -5,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0],
  [ // knight
    -50,-40,-30,-30,-30,-30,-40,-50,
    -40,-20,  0,  0,  0,  0,-20,-40,
    -30,  0, 10, 15, 15, 10,  0,-30,
    -30,  5, 15, 20, 20, 15,  5,-30,
    -30,  0, 15, 20, 20, 15,  0,-30,
    -30,  5, 10, 15, 15, 10,  5,-30,
    -40,-20,  0,  5,  5,  0,-20,-40,
    -50,-40,-30,-30,-30,-30,-40,-50],
  [ // bishop
    -20,-10,-10,-10,-10,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5, 10, 10,  5,  0,-10,
    -10,  5,  5, 10, 10,  5,  5,-10,
    -10,  0, 10, 10, 10, 10,  0,-10,
    -10, 10, 10, 10, 10, 10, 10,-10,
    -10,  5,  0,  0,  0,  0,  5,-10,
    -20,-10,-10,-10,-10,-10,-10,-20],
  [ // rook
     0,  0,  0,  0,  0,  0,  0,  0,
     5, 10, 10, 10, 10, 10, 10,  5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
     0,  0,  0,  5,  5,  0,  0,  0],
  [ // queen
    -20,-10,-10, -5, -5,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5,  5,  5,  5,  0,-10,
     -5,  0,  5,  5,  5,  5,  0, -5,
      0,  0,  5,  5,  5,  5,  0, -5,
    -10,  5,  5,  5,  5,  5,  0,-10,
    -10,  0,  5,  0,  0,  0,  0,-10,
    -20,-10,-10, -5, -5,-10,-10,-20],
  [ // king
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -20,-30,-30,-40,-40,-30,-30,-20,
    -10,-20,-20,-20,-20,-20,-20,-10,
     20, 20,  0,  0,  0,  0, 20, 20,
     20, 30, 10,  0,  0, 10, 30, 20],
];
const PST_K_END = [
  -50,-40,-30,-20,-20,-30,-40,-50,
  -30,-20,-10,  0,  0,-10,-20,-30,
  -30,-10, 20, 30, 30, 20,-10,-30,
  -30,-10, 30, 40, 40, 30,-10,-30,
  -30,-10, 30, 40, 40, 30,-10,-30,
  -30,-10, 20, 30, 30, 20,-10,-30,
  -30,-30,  0,  0,  0,  0,-30,-30,
  -50,-30,-30,-30,-30,-30,-30,-50];

// Precomputed PST indexed by 0x88 square for each color: PSTSQ[color][piece][sq]
const PSTSQ = [[], []];
const PSTKSQ = [[], []];
for (let c = 0; c < 2; c++) {
  for (let p = 1; p <= 6; p++) {
    PSTSQ[c][p] = new Int16Array(128);
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) continue;
      const f = sq & 7, r = sq >> 4; // r 0 = rank 8
      const idx = c === WHITE ? r * 8 + f : (7 - r) * 8 + f;
      PSTSQ[c][p][sq] = PST[p][idx];
      if (p === KING) {
        PSTKSQ[c][sq] = PST_K_END[idx];
      }
    }
  }
}

// Zobrist
let zseed = 0x12345678;
function zrand() {
  zseed ^= zseed << 13; zseed ^= zseed >>> 17; zseed ^= zseed << 5;
  return zseed | 0;
}
const ZP = []; // [color][piece][sq]
for (let c = 0; c < 2; c++) { ZP[c] = []; for (let p = 0; p <= 6; p++) { ZP[c][p] = new Int32Array(128); for (let s = 0; s < 128; s++) ZP[c][p][s] = zrand(); } }
const ZSIDE = zrand();
const ZCASTLE = new Int32Array(16);
for (let i = 0; i < 16; i++) ZCASTLE[i] = zrand();
const ZEP = new Int32Array(8);
for (let i = 0; i < 8; i++) ZEP[i] = zrand();

// move encoding: from | to << 7 | promo << 14 | flag << 17
// flags: 1 capture, 2 ep, 4 castle, 8 double pawn
const M_FROM = (m) => m & 127;
const M_TO = (m) => (m >> 7) & 127;
const M_PROMO = (m) => (m >> 14) & 7;
const M_CAP = (m) => m & (1 << 17);
const M_EP = (m) => m & (1 << 18);
const M_CASTLE = (m) => m & (1 << 19);
const M_DOUBLE = (m) => m & (1 << 20);

const FILES = "abcdefgh";
export function sqName(sq) { return FILES[sq & 7] + (8 - (sq >> 4)); }
export function nameSq(s) { return (8 - parseInt(s[1], 10)) * 16 + FILES.indexOf(s[0]); }
const PROMO_CH = { 2: "n", 3: "b", 4: "r", 5: "q" };
const CH_PROMO = { n: 2, b: 3, r: 4, q: 5 };
export function moveUci(m) { return sqName(M_FROM(m)) + sqName(M_TO(m)) + (M_PROMO(m) ? PROMO_CH[M_PROMO(m)] : ""); }

export class Board {
  constructor(fen) {
    this.sq = new Int8Array(128); // signed: positive white, negative black
    this.side = WHITE;
    this.castle = 0; // 1 WK, 2 WQ, 4 BK, 8 BQ
    this.ep = -1;
    this.half = 0;
    this.full = 1;
    this.king = [0, 0];
    this.key = 0;
    this.hist = []; // undo stack
    this.keys = []; // repetition keys
    if (fen) this.load(fen);
  }

  load(fen) {
    this.sq.fill(0);
    const parts = fen.trim().split(/\s+/);
    let sq = 0;
    for (const ch of parts[0]) {
      if (ch === "/") { sq += 8; continue; }
      if (ch >= "1" && ch <= "8") { sq += parseInt(ch, 10); continue; }
      const lower = ch.toLowerCase();
      const type = { p: PAWN, n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING }[lower];
      const color = ch === lower ? BLACK : WHITE;
      this.sq[sq] = color === WHITE ? type : -type;
      if (type === KING) this.king[color] = sq;
      sq++;
    }
    this.side = parts[1] === "b" ? BLACK : WHITE;
    this.castle = 0;
    const c = parts[2] || "-";
    if (c.includes("K")) this.castle |= 1;
    if (c.includes("Q")) this.castle |= 2;
    if (c.includes("k")) this.castle |= 4;
    if (c.includes("q")) this.castle |= 8;
    this.ep = parts[3] && parts[3] !== "-" ? nameSq(parts[3]) : -1;
    this.half = parseInt(parts[4] || "0", 10) || 0;
    this.full = parseInt(parts[5] || "1", 10) || 1;
    this.hist = [];
    this.keys = [];
    this.computeKey();
  }

  computeKey() {
    let k = 0;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const pc = this.sq[s];
      if (pc > 0) k ^= ZP[WHITE][pc][s];
      else if (pc < 0) k ^= ZP[BLACK][-pc][s];
    }
    if (this.side === BLACK) k ^= ZSIDE;
    k ^= ZCASTLE[this.castle];
    if (this.ep >= 0) k ^= ZEP[this.ep & 7];
    this.key = k | 0;
  }

  attacked(sq, by) {
    const b = this.sq;
    // pawns
    if (by === WHITE) {
      if (!((sq + 15) & 0x88) && b[sq + 15] === PAWN) return true;
      if (!((sq + 17) & 0x88) && b[sq + 17] === PAWN) return true;
    } else {
      if (!((sq - 15) & 0x88) && b[sq - 15] === -PAWN) return true;
      if (!((sq - 17) & 0x88) && b[sq - 17] === -PAWN) return true;
    }
    const sign = by === WHITE ? 1 : -1;
    for (let i = 0; i < 8; i++) {
      const t = sq + KNIGHT_OFF[i];
      if (!(t & 0x88) && b[t] === sign * KNIGHT) return true;
    }
    for (let i = 0; i < 8; i++) {
      const t = sq + KING_OFF[i];
      if (!(t & 0x88) && b[t] === sign * KING) return true;
    }
    for (let i = 0; i < 4; i++) {
      const off = BISHOP_OFF[i];
      let t = sq + off;
      while (!(t & 0x88)) {
        const pc = b[t];
        if (pc !== 0) { if (pc === sign * BISHOP || pc === sign * QUEEN) return true; break; }
        t += off;
      }
    }
    for (let i = 0; i < 4; i++) {
      const off = ROOK_OFF[i];
      let t = sq + off;
      while (!(t & 0x88)) {
        const pc = b[t];
        if (pc !== 0) { if (pc === sign * ROOK || pc === sign * QUEEN) return true; break; }
        t += off;
      }
    }
    return false;
  }

  inCheck() { return this.attacked(this.king[this.side], this.side ^ 1); }

  // Generate pseudo-legal moves. If capturesOnly, only captures and promotions.
  genMoves(capturesOnly = false) {
    const moves = [];
    const b = this.sq;
    const us = this.side, them = us ^ 1;
    const sign = us === WHITE ? 1 : -1;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const pc = b[s];
      if (pc === 0 || (pc > 0) !== (us === WHITE)) continue;
      const type = pc * sign;
      if (type === PAWN) {
        const fwd = us === WHITE ? -16 : 16;
        const startRank = us === WHITE ? 6 : 1; // 0x88 rank index (0 = rank 8)
        const promoRank = us === WHITE ? 0 : 7;
        const one = s + fwd;
        if (!capturesOnly && b[one] === 0) {
          if ((one >> 4) === promoRank) {
            moves.push(s | (one << 7) | (QUEEN << 14), s | (one << 7) | (ROOK << 14), s | (one << 7) | (BISHOP << 14), s | (one << 7) | (KNIGHT << 14));
          } else {
            moves.push(s | (one << 7));
            const two = s + fwd * 2;
            if ((s >> 4) === startRank && b[two] === 0) moves.push(s | (two << 7) | (1 << 20));
          }
        } else if (capturesOnly && b[one] === 0 && (one >> 4) === promoRank) {
          moves.push(s | (one << 7) | (QUEEN << 14), s | (one << 7) | (ROOK << 14), s | (one << 7) | (BISHOP << 14), s | (one << 7) | (KNIGHT << 14));
        }
        for (const d of [fwd - 1, fwd + 1]) {
          const t = s + d;
          if (t & 0x88) continue;
          const tp = b[t];
          if (tp !== 0 && (tp > 0) !== (us === WHITE)) {
            if ((t >> 4) === promoRank) {
              moves.push(s | (t << 7) | (QUEEN << 14) | (1 << 17), s | (t << 7) | (ROOK << 14) | (1 << 17), s | (t << 7) | (BISHOP << 14) | (1 << 17), s | (t << 7) | (KNIGHT << 14) | (1 << 17));
            } else {
              moves.push(s | (t << 7) | (1 << 17));
            }
          } else if (t === this.ep && tp === 0) {
            moves.push(s | (t << 7) | (1 << 17) | (1 << 18));
          }
        }
      } else if (type === KNIGHT || type === KING) {
        const offs = type === KNIGHT ? KNIGHT_OFF : KING_OFF;
        for (let i = 0; i < 8; i++) {
          const t = s + offs[i];
          if (t & 0x88) continue;
          const tp = b[t];
          if (tp === 0) { if (!capturesOnly) moves.push(s | (t << 7)); }
          else if ((tp > 0) !== (us === WHITE)) moves.push(s | (t << 7) | (1 << 17));
        }
        if (type === KING && !capturesOnly) {
          if (us === WHITE && s === 0x74) {
            if ((this.castle & 1) && b[0x75] === 0 && b[0x76] === 0 && b[0x77] === ROOK &&
                !this.attacked(0x74, BLACK) && !this.attacked(0x75, BLACK) && !this.attacked(0x76, BLACK)) moves.push(s | (0x76 << 7) | (1 << 19));
            if ((this.castle & 2) && b[0x73] === 0 && b[0x72] === 0 && b[0x71] === 0 && b[0x70] === ROOK &&
                !this.attacked(0x74, BLACK) && !this.attacked(0x73, BLACK) && !this.attacked(0x72, BLACK)) moves.push(s | (0x72 << 7) | (1 << 19));
          } else if (us === BLACK && s === 0x04) {
            if ((this.castle & 4) && b[0x05] === 0 && b[0x06] === 0 && b[0x07] === -ROOK &&
                !this.attacked(0x04, WHITE) && !this.attacked(0x05, WHITE) && !this.attacked(0x06, WHITE)) moves.push(s | (0x06 << 7) | (1 << 19));
            if ((this.castle & 8) && b[0x03] === 0 && b[0x02] === 0 && b[0x01] === 0 && b[0x00] === -ROOK &&
                !this.attacked(0x04, WHITE) && !this.attacked(0x03, WHITE) && !this.attacked(0x02, WHITE)) moves.push(s | (0x02 << 7) | (1 << 19));
          }
        }
      } else {
        const offs = type === BISHOP ? BISHOP_OFF : type === ROOK ? ROOK_OFF : KING_OFF;
        for (let i = 0; i < offs.length; i++) {
          const off = offs[i];
          let t = s + off;
          while (!(t & 0x88)) {
            const tp = b[t];
            if (tp === 0) { if (!capturesOnly) moves.push(s | (t << 7)); }
            else { if ((tp > 0) !== (us === WHITE)) moves.push(s | (t << 7) | (1 << 17)); break; }
            t += off;
          }
        }
      }
    }
    return moves;
  }

  make(m) {
    const b = this.sq;
    const from = M_FROM(m), to = M_TO(m);
    const us = this.side, them = us ^ 1;
    const pc = b[from];
    let captured = b[to];
    const undo = { m, captured, castle: this.castle, ep: this.ep, half: this.half, key: this.key, capSq: to };
    let key = this.key;
    key ^= ZCASTLE[this.castle];
    if (this.ep >= 0) key ^= ZEP[this.ep & 7];
    if (M_EP(m)) {
      const capSq = us === WHITE ? to + 16 : to - 16;
      captured = b[capSq];
      undo.captured = captured;
      undo.capSq = capSq;
      b[capSq] = 0;
      key ^= ZP[them][PAWN][capSq];
    } else if (captured !== 0) {
      key ^= ZP[them][Math.abs(captured)][to];
    }
    b[to] = pc;
    b[from] = 0;
    const type = Math.abs(pc);
    key ^= ZP[us][type][from];
    const promo = M_PROMO(m);
    if (promo) { b[to] = us === WHITE ? promo : -promo; key ^= ZP[us][promo][to]; }
    else key ^= ZP[us][type][to];
    if (type === KING) {
      this.king[us] = to;
      if (M_CASTLE(m)) {
        let rf, rt;
        if (to === from + 2) { rf = from + 3; rt = from + 1; } else { rf = from - 4; rt = from - 1; }
        const rook = b[rf];
        b[rt] = rook; b[rf] = 0;
        key ^= ZP[us][ROOK][rf] ^ ZP[us][ROOK][rt];
      }
      this.castle &= us === WHITE ? ~3 : ~12;
    }
    if (type === ROOK) {
      if (from === 0x77) this.castle &= ~1;
      else if (from === 0x70) this.castle &= ~2;
      else if (from === 0x07) this.castle &= ~4;
      else if (from === 0x00) this.castle &= ~8;
    }
    if (captured === ROOK || captured === -ROOK) {
      if (to === 0x77) this.castle &= ~1;
      else if (to === 0x70) this.castle &= ~2;
      else if (to === 0x07) this.castle &= ~4;
      else if (to === 0x00) this.castle &= ~8;
    }
    this.ep = -1;
    if (M_DOUBLE(m)) {
      const epSq = us === WHITE ? from - 16 : from + 16;
      // only set if an enemy pawn can capture (keeps keys consistent with FEN rules loosely; fine either way)
      this.ep = epSq;
    }
    this.half = (type === PAWN || captured !== 0) ? 0 : this.half + 1;
    if (us === BLACK) this.full++;
    key ^= ZCASTLE[this.castle];
    if (this.ep >= 0) key ^= ZEP[this.ep & 7];
    key ^= ZSIDE;
    this.key = key | 0;
    this.side = them;
    this.hist.push(undo);
    this.keys.push(undo.key);
  }

  unmake() {
    const undo = this.hist.pop();
    this.keys.pop();
    const m = undo.m;
    const from = M_FROM(m), to = M_TO(m);
    const them = this.side; // side that just moved is the other one
    const us = them ^ 1;
    this.side = us;
    const b = this.sq;
    let pc = b[to];
    if (M_PROMO(m)) pc = us === WHITE ? PAWN : -PAWN;
    b[from] = pc;
    b[to] = 0;
    if (M_EP(m)) b[undo.capSq] = undo.captured;
    else b[to] = undo.captured;
    if (Math.abs(pc) === KING) {
      this.king[us] = from;
      if (M_CASTLE(m)) {
        let rf, rt;
        if (to === from + 2) { rf = from + 3; rt = from + 1; } else { rf = from - 4; rt = from - 1; }
        b[rf] = b[rt]; b[rt] = 0;
      }
    }
    this.castle = undo.castle;
    this.ep = undo.ep;
    this.half = undo.half;
    if (us === BLACK) this.full--;
    this.key = undo.key;
  }

  makeNull() {
    const undo = { m: 0, ep: this.ep, half: this.half, key: this.key };
    let key = this.key ^ ZSIDE;
    if (this.ep >= 0) key ^= ZEP[this.ep & 7];
    this.ep = -1;
    this.key = key | 0;
    this.side ^= 1;
    this.half++;
    this.hist.push(undo);
    this.keys.push(undo.key);
  }
  unmakeNull() {
    const undo = this.hist.pop();
    this.keys.pop();
    this.side ^= 1;
    this.ep = undo.ep;
    this.half = undo.half;
    this.key = undo.key;
  }

  legalMoves() {
    const out = [];
    const us = this.side;
    for (const m of this.genMoves(false)) {
      this.make(m);
      if (!this.attacked(this.king[us], us ^ 1)) out.push(m);
      this.unmake();
    }
    return out;
  }

  repetition() {
    // count occurrences of current key in history (same side, etc.) within halfmove clock
    let count = 0;
    const n = this.keys.length;
    for (let i = n - 2; i >= 0 && i >= n - this.half - 1; i -= 2) {
      if (this.keys[i] === this.key) { count++; if (count >= 1) return true; }
    }
    return false;
  }

  insufficientMaterial() {
    let minors = 0;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const t = Math.abs(this.sq[s]);
      if (t === PAWN || t === ROOK || t === QUEEN) return false;
      if (t === KNIGHT || t === BISHOP) minors++;
    }
    return minors <= 1;
  }

  perft(depth) {
    if (depth === 0) return 1;
    let nodes = 0;
    const us = this.side;
    for (const m of this.genMoves(false)) {
      this.make(m);
      if (!this.attacked(this.king[us], us ^ 1)) nodes += this.perft(depth - 1);
      this.unmake();
    }
    return nodes;
  }

  // Static evaluation from the side to move's perspective.
  evaluate() {
    const b = this.sq;
    let score = 0; // white perspective
    let phase = 0;
    const pawns = [[], []];
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const pc = b[s];
      if (pc === 0) continue;
      const c = pc > 0 ? WHITE : BLACK;
      const t = Math.abs(pc);
      const sgn = c === WHITE ? 1 : -1;
      if (t !== KING) score += sgn * VAL[t];
      if (t !== PAWN && t !== KING) phase += t === QUEEN ? 4 : t === ROOK ? 2 : 1;
      if (t === PAWN) pawns[c].push(s);
      if (t !== KING) score += sgn * PSTSQ[c][t][s];
    }
    const endgame = phase <= 6;
    for (let c = 0; c < 2; c++) {
      const sgn = c === WHITE ? 1 : -1;
      score += sgn * (endgame ? PSTKSQ[c][this.king[c]] : PSTSQ[c][KING][this.king[c]]);
    }
    // bishop pair
    let wb = 0, bb = 0;
    for (let s = 0; s < 128; s++) { if (s & 0x88) { s += 7; continue; } if (b[s] === BISHOP) wb++; else if (b[s] === -BISHOP) bb++; }
    if (wb >= 2) score += 30;
    if (bb >= 2) score -= 30;
    // passed pawns
    for (let c = 0; c < 2; c++) {
      const sgn = c === WHITE ? 1 : -1;
      for (const s of pawns[c]) {
        if (this.isPassed(s, c)) {
          const adv = c === WHITE ? 7 - (s >> 4) : (s >> 4);
          score += sgn * (10 + adv * adv * 4);
        }
      }
    }
    score += this.side === WHITE ? 8 : -8;
    return this.side === WHITE ? score : -score;
  }

  isPassed(s, c) {
    const f = s & 7;
    const enemy = c === WHITE ? -PAWN : PAWN;
    const dir = c === WHITE ? -16 : 16;
    for (let t = s + dir; !(t & 0x88) && t >= 0 && t < 128; t += dir) {
      for (const df of [-1, 0, 1]) {
        const u = t + df;
        if (df !== 0 && ((t & 7) + df < 0 || (t & 7) + df > 7)) continue;
        if (this.sq[u] === enemy) return false;
      }
    }
    return true;
  }
}

// Static exchange evaluation for a capture move (returns expected material gain in cp)
function see(board, m) {
  // simple: play the capture, then alternate cheapest captures on the target square
  const to = M_TO(m);
  const b = board;
  const gain = [];
  const capturedType = M_EP(m) ? PAWN : Math.abs(b.sq[to]);
  gain.push(VAL[capturedType] + (M_PROMO(m) ? VAL[M_PROMO(m)] - VAL[PAWN] : 0));
  b.make(m);
  let depth = 0;
  const target = to;
  while (depth < 16) {
    // find cheapest attacker of target by side to move
    let best = 0, bestVal = 99;
    const caps = b.genMoves(true);
    for (const c of caps) {
      if (M_TO(c) !== target) continue;
      const v = Math.abs(b.sq[M_FROM(c)]);
      if (v < bestVal) {
        // legality
        const us = b.side;
        b.make(c);
        const ok = !b.attacked(b.king[us], us ^ 1);
        b.unmake();
        if (ok) { bestVal = v; best = c; }
      }
    }
    if (!best) break;
    depth++;
    const occ = Math.abs(b.sq[target]);
    gain.push(VAL[occ] - gain[depth - 1] + (M_PROMO(best) ? VAL[M_PROMO(best)] - VAL[PAWN] : 0));
    b.make(best);
  }
  for (let i = 0; i < depth; i++) b.unmake();
  b.unmake();
  for (let d = depth; d > 0; d--) gain[d - 1] = -Math.max(-gain[d - 1], gain[d]);
  return gain[0];
}

const TT_EXACT = 0, TT_LOWER = 1, TT_UPPER = 2;

export class Search {
  constructor(board, options = {}) {
    this.b = board;
    this.timeMs = options.timeMs || 3000;
    this.maxDepth = options.maxDepth || 64;
    this.evalFn = options.evalFn || null; // (board, ply) => score from side to move? we use us-perspective variant below
    this.goalEval = options.goalEval || null; // (board) => score from options.us perspective
    this.us = options.us != null ? options.us : board.side;
    this.terminalFn = options.terminalFn || null; // (board, ply, kind) => score from us perspective, kind: 'mate'|'stalemate'
    this.rootMoves = options.rootMoves || null; // allowed root moves (uci strings)
    this.moveFilter = options.moveFilter || null; // (board, move) => bool for side us
    this.onIter = options.onIter || null;
    this.nodes = 0;
    this.start = 0;
    this.stop = false;
    this.tt = new Map();
    this.killers = [];
    this.history = new Int32Array(2 * 128 * 128);
    this.pvTable = [];
  }

  checkTime() {
    if ((this.nodes & 2047) === 0 && Date.now() - this.start > this.timeMs) this.stop = true;
  }

  evaluate() {
    if (this.goalEval) {
      const s = this.goalEval(this.b);
      return this.b.side === this.us ? s : -s;
    }
    return this.b.evaluate();
  }

  // terminal score from side-to-move perspective
  terminal(ply, kind) {
    if (this.terminalFn) {
      const s = this.terminalFn(this.b, ply, kind);
      return this.b.side === this.us ? s : -s;
    }
    if (kind === "mate") return -MATE + ply;
    return 0;
  }

  filteredMoves(capturesOnly) {
    let moves = this.b.genMoves(capturesOnly);
    if (this.moveFilter && this.b.side === this.us) {
      const kept = moves.filter((m) => this.moveFilter(this.b, m));
      if (kept.length) moves = kept;
    }
    return moves;
  }

  scoreMoves(moves, ttMove, ply) {
    const b = this.b;
    const killers = this.killers[ply] || [];
    const scores = new Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      let s;
      if (m === ttMove) s = 1 << 26;
      else if (M_CAP(m) || M_PROMO(m)) {
        const victim = M_CAP(m) ? (M_EP(m) ? PAWN : Math.abs(b.sq[M_TO(m)])) : 0;
        const attacker = Math.abs(b.sq[M_FROM(m)]);
        s = (1 << 24) + victim * 16 - attacker + (M_PROMO(m) ? VAL[M_PROMO(m)] : 0);
        if (M_CAP(m) && victim < attacker) {
          // losing captures go after killers
          if (see(b, m) < 0) s = (1 << 20) + victim * 16 - attacker;
        }
      } else if (killers[0] === m) s = (1 << 23);
      else if (killers[1] === m) s = (1 << 23) - 1;
      else s = this.history[(b.side * 128 + M_FROM(m)) * 128 + M_TO(m)];
      scores[i] = s;
    }
    return scores;
  }

  pickMove(moves, scores, i) {
    let best = i;
    for (let j = i + 1; j < moves.length; j++) if (scores[j] > scores[best]) best = j;
    if (best !== i) {
      let t = moves[i]; moves[i] = moves[best]; moves[best] = t;
      t = scores[i]; scores[i] = scores[best]; scores[best] = t;
    }
  }

  qsearch(alpha, beta, ply) {
    this.nodes++;
    this.checkTime();
    const b = this.b;
    const inCheck = b.inCheck();
    let best;
    if (!inCheck) {
      best = this.evaluate();
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
    } else {
      best = -INF;
    }
    let moves = inCheck ? this.filteredMoves(false) : this.filteredMoves(true);
    const scores = this.scoreMoves(moves, 0, ply);
    let legal = 0;
    const us = b.side;
    for (let i = 0; i < moves.length; i++) {
      this.pickMove(moves, scores, i);
      const m = moves[i];
      if (!inCheck && M_CAP(m) && !M_PROMO(m)) {
        // delta pruning
        const victim = M_EP(m) ? PAWN : Math.abs(b.sq[M_TO(m)]);
        if (best + VAL[victim] + 200 < alpha) continue;
        if (see(b, m) < 0) continue;
      }
      b.make(m);
      if (b.attacked(b.king[us], us ^ 1)) { b.unmake(); continue; }
      legal++;
      const s = -this.qsearch(-beta, -alpha, ply + 1);
      b.unmake();
      if (this.stop) return 0;
      if (s > best) {
        best = s;
        if (s > alpha) {
          alpha = s;
          if (alpha >= beta) break;
        }
      }
    }
    if (inCheck && legal === 0) return this.terminal(ply, "mate");
    return best;
  }

  search(depth, alpha, beta, ply, allowNull) {
    const b = this.b;
    this.pvTable[ply] = null;
    if (depth <= 0) return this.qsearch(alpha, beta, ply);
    this.nodes++;
    this.checkTime();
    if (this.stop) return 0;
    const isRoot = ply === 0;
    if (!isRoot) {
      if (b.repetition() || b.half >= 100) return 0;
      // mate distance pruning
      const a = Math.max(alpha, -MATE + ply);
      const bb = Math.min(beta, MATE - ply - 1);
      if (a >= bb) return a;
      alpha = a; beta = bb;
    }
    const inCheck = b.inCheck();
    if (inCheck) depth++; // check extension

    const alphaOrig = alpha;
    let ttMove = 0;
    const tte = isRoot ? undefined : this.tt.get(b.key);
    if (tte && tte.depth >= depth) {
      let s = tte.score;
      if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply;
      if (tte.flag === TT_EXACT) return s;
      if (tte.flag === TT_LOWER && s > alpha) alpha = s;
      else if (tte.flag === TT_UPPER && s < beta) beta = s;
      if (alpha >= beta) return s;
    }
    if (tte) ttMove = tte.move;

    const pvNode = beta - alpha > 1;
    const staticEval = inCheck ? 0 : this.evaluate();

    // null move pruning
    if (allowNull && !pvNode && !inCheck && depth >= 3 && staticEval >= beta && this.hasNonPawnMaterial()) {
      b.makeNull();
      const R = 2 + (depth > 6 ? 1 : 0);
      const s = -this.search(depth - 1 - R, -beta, -beta + 1, ply + 1, false);
      b.unmakeNull();
      if (this.stop) return 0;
      if (s >= beta && s < MATE_BOUND) return s;
    }

    let moves = this.filteredMoves(false);
    if (isRoot && this.rootMoves) {
      const allow = new Set(this.rootMoves);
      const kept = moves.filter((m) => allow.has(moveUci(m)));
      if (kept.length) moves = kept;
    }
    const scores = this.scoreMoves(moves, ttMove, ply);
    let best = -INF;
    let bestMove = 0;
    let legal = 0;
    const us = b.side;
    for (let i = 0; i < moves.length; i++) {
      this.pickMove(moves, scores, i);
      const m = moves[i];
      b.make(m);
      if (b.attacked(b.king[us], us ^ 1)) { b.unmake(); continue; }
      legal++;
      let s;
      const quiet = !M_CAP(m) && !M_PROMO(m);
      if (legal === 1) {
        s = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
      } else {
        let red = 0;
        if (depth >= 3 && legal > 3 && quiet && !inCheck && !b.inCheck()) {
          red = 1 + (legal > 8 && depth > 5 ? 1 : 0);
          if (red >= depth) red = depth - 1;
        }
        s = -this.search(depth - 1 - red, -alpha - 1, -alpha, ply + 1, true);
        if (s > alpha && red > 0) s = -this.search(depth - 1, -alpha - 1, -alpha, ply + 1, true);
        if (s > alpha && s < beta) s = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
      }
      b.unmake();
      if (this.stop) return 0;
      if (s > best) {
        best = s;
        bestMove = m;
        if (s > alpha) {
          alpha = s;
          const child = this.pvTable[ply + 1];
          this.pvTable[ply] = [m].concat(child || []);
          if (alpha >= beta) {
            if (quiet) {
              const k = this.killers[ply] || (this.killers[ply] = [0, 0]);
              if (k[0] !== m) { k[1] = k[0]; k[0] = m; }
              this.history[(us * 128 + M_FROM(m)) * 128 + M_TO(m)] += depth * depth;
            }
            break;
          }
        }
      }
    }
    if (legal === 0) {
      if (isRoot && this.moveFilter) {
        // root filter removed everything: shouldn't happen
      }
      return inCheck ? this.terminal(ply, "mate") : this.terminal(ply, "stalemate");
    }
    if (!isRoot) {
      let store = best;
      if (store > MATE_BOUND) store += ply; else if (store < -MATE_BOUND) store -= ply;
      const flag = best <= alphaOrig ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
      if (this.tt.size > 1500000) this.tt.clear();
      this.tt.set(b.key, { depth, score: store, flag, move: bestMove });
    }
    return best;
  }

  hasNonPawnMaterial() {
    const b = this.b;
    const sign = b.side === WHITE ? 1 : -1;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const pc = b.sq[s] * sign;
      if (pc >= KNIGHT && pc <= QUEEN) return true;
    }
    return false;
  }

  // Search each root move separately so every root move gets an exact score.
  run() {
    const b = this.b;
    this.start = Date.now();
    let rootMoves = b.legalMoves();
    if (this.rootMoves) {
      const allow = new Set(this.rootMoves);
      const kept = rootMoves.filter((m) => allow.has(moveUci(m)));
      if (kept.length) rootMoves = kept;
    }
    let filterFallback = false;
    if (this.moveFilter && b.side === this.us) {
      const kept = rootMoves.filter((m) => this.moveFilter(b, m));
      if (kept.length) rootMoves = kept; else filterFallback = rootMoves.length > 0;
    }
    if (!rootMoves.length) return { lines: [], depth: 0, nodes: 0, filterFallback };
    let results = rootMoves.map((m) => ({ move: m, score: 0, pv: [m] }));
    let completed = 0;
    for (let depth = 1; depth <= this.maxDepth; depth++) {
      const iter = [];
      let alpha = -INF, beta = INF;
      // aspiration around previous best (from root side perspective)
      if (depth >= 4 && results.length) {
        alpha = results[0].score - 40;
        beta = results[0].score + 40;
      }
      let retry = 0;
      while (true) {
        iter.length = 0;
        let fail = false;
        for (const r of results) {
          b.make(r.move);
          this.pvTable[1] = null;
          let s = -this.search(depth - 1, -beta, -alpha, 1, true);
          b.unmake();
          if (this.stop) { fail = true; break; }
          iter.push({ move: r.move, score: s, pv: [r.move].concat(this.pvTable[1] || []) });
        }
        if (this.stop) break;
        iter.sort((x, y) => y.score - x.score);
        const bestScore = iter[0].score;
        if ((bestScore <= alpha && alpha > -INF) || (bestScore >= beta && beta < INF)) {
          retry++;
          if (retry > 3) { alpha = -INF; beta = INF; continue; }
          alpha = -INF; beta = INF;
          continue;
        }
        break;
      }
      if (this.stop) break;
      results = iter.slice();
      completed = depth;
      if (this.onIter) this.onIter(depth, results, this.nodes, Date.now() - this.start);
      if (Math.abs(results[0].score) > MATE_BOUND && depth >= 4) break;
      if (Date.now() - this.start > this.timeMs) break;
    }
    if (completed === 0) {
      results = rootMoves.map((m) => { b.make(m); const s = -this.evaluate(); b.unmake(); return { move: m, score: s, pv: [m] }; });
      results.sort((x, y) => y.score - x.score);
    }
    return { lines: results, depth: completed, nodes: this.nodes, filterFallback, ms: Date.now() - this.start };
  }
}

export const PIECE = { PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING };
export { M_FROM, M_TO, M_PROMO, M_CAP, M_EP, M_CASTLE, WHITE, BLACK, MATE, MATE_BOUND };

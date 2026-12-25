// Re-ranks Stockfish MultiPV candidates with preset goal terms.
// Goal terms are computed on the position after the move and along the candidate PV.
import { Chess } from "../vendor/chess.js/chess.js";

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

export function uciOf(m) { return m.from + m.to + (m.promotion || ""); }

export function sfToCp(info) {
  if (info.mate != null) {
    const n = Math.abs(info.mate);
    const v = 100000 - n * 100;
    return info.mate > 0 ? v : -v;
  }
  return info.cp == null ? 0 : info.cp;
}

function materialOf(chess, color) {
  let s = 0;
  for (const row of chess.board()) for (const pc of row) if (pc && pc.color === color && pc.type !== "k") s += VAL[pc.type];
  return s;
}
function countType(chess, color, type) {
  let n = 0;
  for (const row of chess.board()) for (const pc of row) if (pc && pc.color === color && pc.type === type) n++;
  return n;
}
function kingSq(chess, color) {
  for (const row of chess.board()) for (const pc of row) if (pc && pc.color === color && pc.type === "k") return pc.square;
  return null;
}
function cheby(a, b) {
  if (!a || !b) return 0;
  return Math.max(Math.abs(a.charCodeAt(0) - b.charCodeAt(0)), Math.abs(parseInt(a[1], 10) - parseInt(b[1], 10)));
}
function rankOf(sq) { return parseInt(sq[1], 10); }
function fileOf(sq) { return sq.charCodeAt(0) - 97; }

function playUci(chess, u) {
  try { return chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined }); }
  catch (e) { return null; }
}

export function pvToSans(fen, pv) {
  const c = new Chess(fen);
  const sans = [];
  const moves = [];
  for (const u of pv) {
    const mv = playUci(c, u);
    if (!mv) break;
    sans.push(mv.san);
    moves.push(mv);
  }
  return { sans, moves, end: c };
}

export function formatPV(fen, sans) {
  const parts = fen.split(" ");
  let num = parseInt(parts[5] || "1", 10) || 1;
  let white = parts[1] !== "b";
  const out = [];
  sans.forEach((san, i) => {
    if (white) out.push(num + ". " + san);
    else out.push(i === 0 ? num + "... " + san : san);
    if (!white) num++;
    white = !white;
  });
  return out.join(" ");
}

function keyOf(fen) { return fen.split(" ").slice(0, 4).join(" "); }


function cloneChess(chess) {
  return new Chess(chess.fen());
}

function legalCapturesTo(chess, sq) {
  return chess.moves({ verbose: true }).filter((m) => m.to === sq && m.captured);
}

function pieceVal(chess, sq) {
  const pc = chess.get(sq);
  return pc ? (VAL[pc.type] || 0) : 0;
}

// Material SEE for the side to move capturing on sq. Positive means the capture wins material.
function seeCapture(chess, sq) {
  const caps = legalCapturesTo(chess, sq);
  if (!caps.length) return 0;
  caps.sort((a, b) => (VAL[a.piece] || 0) - (VAL[b.piece] || 0));
  const mv = caps[0];
  const gained = VAL[mv.captured] || 0;
  const next = cloneChess(chess);
  next.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
  const reply = seeCapture(next, sq);
  return gained - Math.max(0, reply);
}

function pawnCount(chess, color) {
  return countType(chess, color, "p");
}

// After the opponent captures on sq, does our pawn count stay the same once recaptures settle?
function pawnCountAfterExchange(chess, sq, us) {
  // chess is the position after the opponent has captured on sq, so it is our turn.
  const before = pawnCount(chess, us);
  const recaps = legalCapturesTo(chess, sq);
  if (!recaps.length) return before;
  // Prefer a pawn recapture, which puts one of our pawns back on the square.
  recaps.sort((a, b) => (a.piece === "p" ? 0 : 1) - (b.piece === "p" ? 0 : 1) || (VAL[a.piece] || 0) - (VAL[b.piece] || 0));
  const mv = recaps[0];
  const next = cloneChess(chess);
  next.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
  // If the opponent can profitably continue, assume they do.
  if (seeCapture(next, sq) > 0) {
    const caps = legalCapturesTo(next, sq);
    caps.sort((a, b) => (VAL[a.piece] || 0) - (VAL[b.piece] || 0));
    const cont = cloneChess(next);
    cont.move({ from: caps[0].from, to: caps[0].to, promotion: caps[0].promotion || undefined });
    return pawnCountAfterExchange(cont, sq, us);
  }
  return pawnCount(next, us);
}

function staticSafety(after, us) {
  const them = us === "w" ? "b" : "w";
  const unsafePawns = [];
  let unsafePieces = 0;
  if (after.turn() === us) {
    return { unsafePawns, unsafePieces, checked: false };
  }
  const squares = [];
  for (const row of after.board()) for (const pc of row) {
    if (pc && pc.color === us && pc.type !== "k") squares.push({ sq: pc.square, type: pc.type });
  }
  for (const item of squares) {
    const caps = legalCapturesTo(after, item.sq);
    if (!caps.length) continue;
    if (item.type === "p") {
      let lost = false;
      for (const cap of caps) {
        const next = cloneChess(after);
        next.move({ from: cap.from, to: cap.to, promotion: cap.promotion || undefined });
        const kept = pawnCountAfterExchange(next, item.sq, us);
        const start = pawnCount(after, us);
        // Opponent only takes if the exchange does not lose them material.
        const oppGain = (VAL.p) - Math.max(0, seeCapture(next, item.sq));
        if (kept < start && oppGain >= 0) lost = true;
      }
      if (lost) unsafePawns.push(item.sq);
    } else {
      const see = seeCapture(after, item.sq);
      if (see > 0) unsafePieces += 1;
    }
  }
  return { unsafePawns, unsafePieces, checked: true };
}

// Features of one candidate, from the analyzed side "us".
export function features(fen, cand, us, priorKeys) {
  const root = new Chess(fen);
  const mover = root.turn();
  const them = us === "w" ? "b" : "w";
  const startOwn = materialOf(root, us);
  const startThem = materialOf(root, them);
  const startOwnQ = countType(root, us, "q");
  const startThemQ = countType(root, them, "q");
  const rootKing = kingSq(root, us);
  const c = new Chess(fen);
  const pv = cand.pv && cand.pv.length ? cand.pv : [cand.uci];
  let ownMin = startOwn;
  let balMin = startOwn - startThem;
  let ownQPromo = 0, ownUnder = 0, themQPromo = 0;
  const startOwnPawns = countType(root, us, "p");
  let minOwnPawns = startOwnPawns;
  let ownPromotions = 0;
  let queenGoneEarly = false;
  let ownCaptures = 0, ownChecks = 0, ownPawnMoves = 0, ownKingMoves = 0;
  let capturedValueByUs = 0;
  let first = null;
  let stalemate = false, checkmate = false, mateByUs = false;
  let ply = 0;
  const sans = [];
  let repetition = false;
  const seen = {};
  for (const k of priorKeys || []) seen[k] = (seen[k] || 0) + 1;
  for (const u of pv.slice(0, 16)) {
    const mv = playUci(c, u);
    if (!mv) break;
    ply++;
    sans.push(mv.san);
    if (!first) first = mv;
    const byUs = mv.color === us;
    if (mv.captured) {
      if (byUs) { ownCaptures++; capturedValueByUs += VAL[mv.captured] || 0; }
    }
    if (mv.promotion) {
      if (byUs) { ownPromotions++; if (mv.promotion === "q") ownQPromo++; else ownUnder++; }
      else if (mv.promotion === "q") themQPromo++;
    }
    if (byUs && mv.piece === "p") ownPawnMoves++;
    if (byUs && mv.piece === "k") ownKingMoves++;
    if (byUs && (mv.san.includes("+") || mv.san.includes("#"))) ownChecks++;
    if (ply <= 5 && countType(c, us, "q") < startOwnQ) queenGoneEarly = true;
    const pawnsNow = countType(c, us, "p") + ownPromotions;
    if (pawnsNow < minOwnPawns) minOwnPawns = pawnsNow;
    const own = materialOf(c, us);
    const opp = materialOf(c, them);
    if (own < ownMin) ownMin = own;
    if (own - opp < balMin) balMin = own - opp;
    const k = keyOf(c.fen());
    if (seen[k]) repetition = true;
    seen[k] = (seen[k] || 0) + 1;
    if (c.isStalemate()) stalemate = true;
    if (c.isCheckmate()) { checkmate = true; mateByUs = c.turn() !== us; }
  }
  const after = new Chess(fen);
  const firstMove = playUci(after, cand.uci || pv[0]);
  const endOwn = materialOf(c, us);
  const endThem = materialOf(c, them);
  const endOwnQ = countType(c, us, "q");
  const afterOwn = materialOf(after, us);
  const afterThem = materialOf(after, them);

  // opponent mobility after our move (if opponent to move)
  let oppMobility = 0;
  let oppInCheck = false;
  if (after.turn() === them) {
    oppMobility = after.moves().length;
    oppInCheck = after.inCheck();
  } else {
    oppMobility = after.moves().length;
  }
  // hanging own pieces right after the move: own non-king pieces attacked and not defended, or attacked by cheaper
  let hanging = 0;
  for (const row of after.board()) for (const pc of row) {
    if (!pc || pc.color !== us || pc.type === "k") continue;
    const att = after.attackers(pc.square, them);
    if (!att.length) continue;
    const def = after.attackers(pc.square, us);
    if (!def.length) hanging += VAL[pc.type];
    else {
      let cheapest = 9999;
      for (const a of att) { const p = after.get(a); if (p) cheapest = Math.min(cheapest, VAL[p.type]); }
      if (cheapest < VAL[pc.type]) hanging += VAL[pc.type] - cheapest;
    }
  }
  let hangingPawns = 0;
  let attackedPawns = 0;
  let undefendedPawns = 0;
  for (const row of after.board()) for (const pc of row) {
    if (!pc || pc.color !== us || pc.type !== "p") continue;
    const att = after.attackers(pc.square, them);
    const def = after.attackers(pc.square, us);
    if (att.length) attackedPawns++;
    if (att.length && !def.length) hangingPawns++;
    else if (att.length && def.length) {
      let cheapest = 9999;
      for (const a of att) { const ap = after.get(a); if (ap) cheapest = Math.min(cheapest, VAL[ap.type]); }
      if (cheapest <= 100) hangingPawns += 0; // defended, not counted as hanging
    }
    if (!def.length && !att.length) undefendedPawns++;
  }
  const afterOwnPawns = countType(after, us, "p");
  const pawnAdvance = (firstMove && firstMove.piece === "p") ? (us === "w" ? rankOf(firstMove.to) - rankOf(firstMove.from) : rankOf(firstMove.from) - rankOf(firstMove.to)) : 0;
  let passedOwn = 0;
  // rough passed pawn count at end of PV
  const endBoard = c.board();
  const pawnSquares = [];
  for (let ri = 0; ri < 8; ri++) for (let fi = 0; fi < 8; fi++) {
    const pc = endBoard[ri][fi];
    if (pc && pc.type === "p") pawnSquares.push({ color: pc.color, f: fi, r: 8 - ri });
  }
  for (const pw of pawnSquares) {
    if (pw.color !== us) continue;
    let blocked = false;
    for (const epw of pawnSquares) {
      if (epw.color === us) continue;
      if (Math.abs(epw.f - pw.f) > 1) continue;
      if (us === "w" ? epw.r > pw.r : epw.r < pw.r) blocked = true;
    }
    if (!blocked) passedOwn++;
  }
  const pawnsLeftToPromote = countType(c, us, "p");

  const endKing = kingSq(c, us);
  const kingDist = cheby(rootKing, firstMove && firstMove.piece === "k" ? firstMove.to : rootKing);
  let kingAdv = 0;
  if (firstMove && firstMove.piece === "k") {
    const r0 = rankOf(rootKing), r1 = rankOf(firstMove.to);
    kingAdv = us === "w" ? r1 - r0 : r0 - r1;
  }
  const moveLen = firstMove ? cheby(firstMove.from, firstMove.to) : 0;
  const castle = !!(firstMove && (firstMove.flags.includes("k") || firstMove.flags.includes("q")));
  const ep = !!(firstMove && firstMove.flags.includes("e"));
  const isCapture = !!(firstMove && firstMove.captured);
  const isCheck = !!(firstMove && (firstMove.san.includes("+") || firstMove.san.includes("#")));
  const isPawn = !!(firstMove && firstMove.piece === "p");
  const isKing = !!(firstMove && firstMove.piece === "k");
  const promo = firstMove ? firstMove.promotion || null : null;
  let passedPush = 0;
  if (firstMove && firstMove.piece === "p") {
    const adv = us === "w" ? rankOf(firstMove.to) : 9 - rankOf(firstMove.to);
    passedPush = adv;
  }
  // pieces count
  let pieceCountEnd = 0;
  for (const row of c.board()) for (const pc of row) if (pc && pc.type !== "k" && pc.type !== "p") pieceCountEnd++;

  return {
    first: firstMove, sans, ply,
    moverIsUs: mover === us,
    startOwn, startThem, startOwnQ, startThemQ,
    ownLost: Math.max(0, startOwn - ownMin),
    balanceDrop: Math.max(0, (startOwn - startThem) - balMin),
    materialGain: (endOwn - endThem) - (startOwn - startThem),
    endOwnQ, ownQPromo, ownUnder, themQPromo,
    queenLostInPv: endOwnQ < startOwnQ || (startOwnQ > 0 && countType(after, us, "q") < startOwnQ && endOwnQ < startOwnQ),
    ownQueensGone: Math.max(0, startOwnQ - endOwnQ),
    queenGoneEarly,
    ownCaptures, ownChecks, ownPawnMoves, ownKingMoves,
    capturedValueByUs,
    stalemate, checkmate, mateByUs,
    repetition,
    oppMobility, oppInCheck,
    hanging,
    kingDist, kingAdv, moveLen, castle, ep, isCapture, isCheck, isPawn, isKing, promo,
    passedPush,
    afterOwn, afterThem,
    endOwn, endThem,
    simplified: ownCaptures,
    pieceCountEnd,
    halfmove: parseInt(c.fen().split(" ")[4] || "0", 10) || 0,
    startOwnPawns, pawnsLost: Math.max(0, startOwnPawns - minOwnPawns),
    hangingPawns, attackedPawns, afterOwnPawns, pawnAdvance, passedOwn, pawnsLeftToPromote, ownPromotions,
    ...staticFields(after, us, firstMove, root),
  };
}


function staticFields(after, us, firstMove, root) {
  const safety = staticSafety(after, us);
  let enemyPawnCaptured = 0;
  let capturedByPiece = false;
  if (firstMove && firstMove.captured === "p") {
    enemyPawnCaptured = 1;
    capturedByPiece = firstMove.piece !== "p";
  }
  // If the capturing piece is itself lost immediately, the capture is not safe.
  let captureUnsafe = false;
  if (firstMove && firstMove.captured && after.turn() !== us) {
    const caps = legalCapturesTo(after, firstMove.to);
    if (caps.length && seeCapture(after, firstMove.to) > 0) captureUnsafe = true;
  }
  return {
    staticUnsafePawns: safety.unsafePawns.length,
    staticUnsafeSquares: safety.unsafePawns,
    staticUnsafePieces: safety.unsafePieces,
    enemyPawnCaptured,
    capturedByPiece,
    captureUnsafe,
  };
}

function sfUsOf(cand, moverIsUs) {
  const cp = sfToCp(cand);
  return moverIsUs ? cp : -cp;
}

function scoreText(cp, mate) {
  if (mate != null) return (mate > 0 ? "+M" : "-M") + Math.abs(mate);
  return (cp >= 0 ? "+" : "") + (cp / 100).toFixed(2);
}

function mirrorSq(sq) { return sq[0] + (9 - parseInt(sq[1], 10)); }

export function copycatTarget(history, us, chess) {
  // opponent's last move is the last move in history if it was played by the opponent
  if (!history || !history.length) return { none: true };
  const last = history[history.length - 1];
  if (last.color === us) return { none: true, ours: true };
  const from = mirrorSq(last.from), to = mirrorSq(last.to);
  const legal = chess.moves({ verbose: true });
  const exact = legal.find((m) => m.from === from && m.to === to && m.piece === last.piece && (!last.promotion || m.promotion === last.promotion || m.promotion));
  if (exact) return { move: exact, kind: "mirror", from, to };
  const samePiece = legal.filter((m) => m.piece === last.piece);
  const analogue = samePiece.find((m) => m.to[0] === to[0]) || samePiece.find((m) => m.to[1] === to[1]) || samePiece.find((m) => m.from === from);
  if (analogue) return { move: analogue, kind: "analogue", from, to };
  return { kind: "none", from, to };
}

function allowedMoves(preset, chess, us, history) {
  const legal = chess.moves({ verbose: true });
  const notes = [];
  let allowed = null;
  let fallback = false;
  const mover = chess.turn();
  if (mover !== us && ["pawnstorm", "turtle", "berserker", "kingwalk", "underpromoter", "copycat"].includes(preset)) {
    return { allowed: null, notes, fallback: false, copy: null };
  }
  if (preset === "pawnstorm") {
    const k = legal.filter((m) => m.piece === "p");
    if (k.length) allowed = k; else { fallback = true; notes.push("No pawn can move, so the best other move is shown."); }
  } else if (preset === "turtle") {
    const k = legal.filter((m) => us === "w" ? rankOf(m.to) <= 4 : rankOf(m.to) >= 5);
    if (k.length) allowed = k; else { fallback = true; notes.push("No move stays on its own side of the board, so the best other move is shown."); }
  } else if (preset === "berserker") {
    const k = legal.filter((m) => m.captured);
    if (k.length) allowed = k; else notes.push("No capture is available, so Berserker plays a normal move.");
  } else if (preset === "kingwalk") {
    const k = legal.filter((m) => m.piece === "k");
    if (k.length) allowed = k; else { fallback = true; notes.push("The king cannot move, so another piece moves."); }
  } else if (preset === "underpromoter") {
    const k = legal.filter((m) => m.promotion !== "q");
    if (k.length) allowed = k; else { fallback = true; notes.push("Only queen promotions are legal, so one is shown."); }
  }
  let copy = null;
  if (preset === "copycat") {
    copy = copycatTarget(history, us, chess);
    if (copy.none) notes.push(copy.ours ? "The last move was yours, so there is nothing to copy. Showing normal best moves." : "No move history, so there is no last move to copy. Showing normal best moves.");
    else if (copy.kind === "mirror") notes.push("Mirrors the opponent's last move.");
    else if (copy.kind === "analogue") notes.push("The mirror move " + copy.from + "-" + copy.to + " is not legal, so Copycat chose the closest analogue.");
    else notes.push("The mirror move " + copy.from + "-" + copy.to + " is not legal and no close analogue exists, so Copycat plays normally.");
  }
  return { allowed: allowed ? allowed.map(uciOf) : null, notes, fallback, copy };
}

export function searchPlan(preset, fen, us, history) {
  const chess = new Chess(fen);
  const plan = allowedMoves(preset, chess, us, history);
  const legal = chess.moves({ verbose: true }).map(uciOf);
  return { ...plan, legalCount: legal.length, legal };
}

function goalScore(preset, f, sfUs, ctx) {
  const w = ctx.weights || {};
  const mateAgainstUs = f.checkmate && !f.mateByUs;
  switch (preset) {
    case "standard":
      return sfUs;
    case "maxqueens": {
      // Farm queens: pawn safety first, then promotion progress, then safe captures.
      const losesGame = (f.checkmate && !f.mateByUs) || sfUs < -100 || sfUs < -50000;
      const promotesSoon = f.promo === "q" || (f.ownQPromo || 0) > 0 || (f.endOwnQ - f.startOwnQ) > 0;
      const staticLoss = (f.staticUnsafePawns || 0) + (f.staticUnsafePieces || 0) + (f.captureUnsafe ? 1 : 0);
      const pvLoss = f.pawnsLost || 0;
      let s = 0;
      if (losesGame) s -= 10000000;
      // Immediate safety is the first priority. A later PV pawn loss is secondary,
      // because the PV can miss a capture the opponent has available now, and can
      // also show a later loss on a move that keeps every pawn safe right now.
      if (staticLoss > 0 && !promotesSoon) s -= 2000000 * staticLoss;
      else if (staticLoss > 0) s -= 20000 * staticLoss;
      if (pvLoss > 0 && !promotesSoon) s -= 250 * pvLoss;
      else if (pvLoss > 0) s -= 80 * pvLoss;
      const canFarm = (f.startOwnPawns || 0) > 0;
      const immediateMate = !!(f.first && f.first.san && f.first.san.includes("#"));
      if (immediateMate && canFarm && !promotesSoon) s -= 500000;
      if (f.stalemate && canFarm) s -= 400000;
      s += (f.ownQPromo || 0) * 12000;
      s += Math.max(0, (f.endOwnQ || 0) - (f.startOwnQ || 0)) * 10000;
      if (f.promo === "q") s += 14000;
      if (f.promo && f.promo !== "q") s -= 400;
      // Safe capture of an enemy pawn, including by a queen, rook, or bishop.
      if (f.enemyPawnCaptured && !f.captureUnsafe && staticLoss === 0) s += 2500;
      else if (f.first && f.first.captured && !f.captureUnsafe && staticLoss === 0) s += 400;
      s += (f.pawnAdvance || 0) * 20;
      s += (f.passedOwn || 0) * 30;
      s += Math.max(-250, Math.min(250, sfUs)) * 0.05;
      return s;
    }
    case "nopieces": {
      let s = sfUs;
      const loss = Math.max(f.balanceDrop, f.ownLost > 80 ? f.ownLost - 50 : 0);
      // A winning capture can leave the capturing piece attacked, but the line still gains material.
      if (loss > 80 && f.materialGain < 80) s -= 4000 + loss * 3;
      if (f.materialGain < 80) s -= f.hanging * 0.35;
      return s;
    }
    case "queensac": {
      if (ctx.phase2) return sfUs;
      let s = sfUs * 0.25;
      const gave = f.queenGoneEarly || (f.first && f.first.piece === "q" && f.first.captured === "q");
      if (gave && sfUs > -350 && !mateAgainstUs) s += 1800 + Math.max(sfUs, -300) * 0.2;
      else if (gave) s += 200 + sfUs;
      else s -= 150;
      if (mateAgainstUs) s -= 5000;
      return s;
    }
    case "aggressive": {
      let s = sfUs;
      s += f.ownCaptures * 12;
      s += f.ownChecks * 8;
      s += Math.max(0, f.materialGain) * 0.08;
      return s;
    }
    case "defensive": {
      let s = sfUs;
      if (f.materialGain < 80) {
        s -= f.balanceDrop * 0.6;
        s -= f.hanging * 0.15;
      }
      if (sfUs > 120 && f.ownCaptures) s += 20;
      return s;
    }
    case "custom": {
      let s = sfUs;
      s += (w.promotion || 0) * 0.4 * (f.ownQPromo + f.ownUnder);
      s += (w.queenPresence || 0) * 0.3 * f.endOwnQ;
      s -= Math.max(0, (w.ownLoss || 1) - 1) * f.balanceDrop * 0.8;
      s += (w.aggression || 0) * 0.6 * f.ownCaptures;
      s += (w.passed || 0) * 0.3 * f.passedPush;
      const risk = w.risk == null ? 50 : w.risk;
      s -= f.hanging * ((100 - risk) / 100) * 0.6;
      if (w.queenSac && !ctx.phase2) {
        if (f.ownQueensGone > 0 && sfUs > -350) s += (w.queenSacPush || 700);
      }
      if (w.defensive) { s -= f.hanging * 0.4; s -= f.balanceDrop * 0.5; }
      return s;
    }
    case "queenhoarder": {
      let s = f.endOwnQ * 100000 + f.ownQPromo * 20000 + f.endOwn * 0.01;
      if (f.promo === "q") s += 50000;
      s += f.passedPush * 30;
      s += sfUs * 0.001;
      return s;
    }
    case "sacall": {
      let s = f.ownLost * 12 + Math.max(0, f.startOwn - f.endOwn) * 8;
      s += f.hanging * 2;
      if (f.first && f.first.piece === "q") s += 80;
      s -= sfUs * 0.01;
      if (f.checkmate && f.mateByUs) s -= 500; // giving mate ends the fun, mild
      return s;
    }
    case "stalemate": {
      let s = 0;
      if (f.stalemate) s += 1000000;
      if (f.checkmate) s -= 1000000;
      if (!f.oppInCheck) s += Math.max(0, 30 - f.oppMobility) * 40;
      else s -= 200;
      s += sfUs * 0.02;
      return s;
    }
    case "kingwalk": {
      let s = sfUs * 0.15;
      if (f.isKing) s += 5000 + f.kingDist * 80 + f.kingAdv * 60;
      return s;
    }
    case "pawnstorm":
      return sfUs + (f.isPawn ? 0 : -1);
    case "underpromoter": {
      let s = sfUs;
      if (f.promo && f.promo !== "q") s += 200000;
      if (f.ownQPromo) s -= 4000;
      s += f.passedPush * 4;
      return s;
    }
    case "copycat":
      return sfUs;
    case "hoarder": {
      let s = sfUs;
      if (f.isCapture && f.balanceDrop > 40) s -= 800;
      if (f.isCapture && f.materialGain < 50 && f.first && f.first.captured) {
        // trade-ish capture
        if (VAL[f.first.captured] <= VAL[f.first.piece] + 30) s -= 250;
      }
      s -= f.balanceDrop * 2;
      s -= f.ownCaptures * 15;
      return s;
    }
    case "annoyance": {
      let s = sfUs * 0.15;
      s += f.ownChecks * 80;
      s += f.isCheck ? 60 : 0;
      if (f.first && f.first.piece === "n" && (f.first.to[0] === "a" || f.first.to[0] === "h")) s += 70;
      if (f.first) {
        const back = usBack(f.first, ctx.us);
        if (back) s += 40;
      }
      s += Math.max(0, 12 - f.oppMobility) * 8;
      return s;
    }
    case "turtle": {
      let s = sfUs;
      return s;
    }
    case "berserker":
      return sfUs;
    case "style": {
      let s = 0;
      if (f.isCheck) s += 80;
      if (f.ownChecks) s += 30 * f.ownChecks;
      if (f.castle) s += 70;
      if (f.ep) s += 90;
      if (f.promo && f.promo !== "q") s += 120;
      if (f.moveLen >= 4) s += 40;
      if (f.isCapture && f.hanging > 0) s += 20;
      // sacrifice: own material drops but we still choose it
      if (f.ownLost > 150) s += 60;
      s += sfUs * 0.05;
      return s;
    }
    case "timewaster": {
      let s = Math.max(-400, Math.min(400, sfUs)) * 0.25;
      if (f.isCapture) s -= 180;
      if (f.isCheck) s -= 160;
      if (f.isPawn) s -= 140;
      if (f.checkmate) s -= 800;
      if (f.promo) s -= 120;
      s += Math.min(f.halfmove, 40) * 2;
      if (!f.isCapture && !f.isCheck && !f.isPawn) s += 80;
      return s;
    }
    case "drawish": {
      let s = -Math.min(Math.abs(sfUs), 600) * 0.6;
      if (f.repetition) s += 250;
      s += f.ownCaptures * 20;
      if (Math.abs(sfUs) < 40) s += 60;
      return s;
    }
    default:
      return sfUs;
  }
}

function usBack(mv, us) {
  const r0 = rankOf(mv.from), r1 = rankOf(mv.to);
  return us === "w" ? r1 < r0 : r1 > r0;
}

function reasonFor(preset, f, sfUs, extra) {
  const ev = (sfUs > 50000 ? "mate" : (sfUs / 100).toFixed(2));
  const bits = [];
  switch (preset) {
    case "standard": bits.push("Stockfish's choice"); break;
    case "maxqueens":
      if (f.promo === "q") bits.push("promotes to a queen now");
      else if (f.ownQPromo) bits.push("the line promotes to a queen");
      if (f.enemyPawnCaptured && !f.captureUnsafe && !(f.staticUnsafePawns > 0)) {
        bits.push(f.capturedByPiece ? "safely captures an enemy pawn" : "captures an enemy pawn and keeps its own pawns safe");
      }
      if (f.staticUnsafePawns) bits.push("leaves the " + (f.staticUnsafeSquares || []).join(", ") + " pawn open to capture");
      else if (f.staticUnsafePieces) bits.push("leaves a piece where it can be won");
      else if (f.pawnsLost) bits.push("loses " + f.pawnsLost + " pawn" + (f.pawnsLost === 1 ? "" : "s") + " later along the line");
      else if (!bits.length) bits.push("keeps every pawn safe");
      else if (!f.pawnsLost && !(f.staticUnsafePawns > 0) && !(f.staticUnsafePieces > 0) && !bits.some((b) => b.includes("keeps"))) bits.push("keeps every pawn safe");
      if (f.first && f.first.san && f.first.san.includes("#")) bits.push("checkmate ends the queen farm");
      break;
    case "nopieces":
      if (f.balanceDrop > 80 || f.ownLost > 130) bits.push("this line loses material");
      else bits.push("the line does not lose material");
      if (f.hanging > 80) bits.push("a piece is loose");
      break;
    case "queensac":
      if (extra && extra.phase2) bits.push("phase 2: full-strength Stockfish");
      else if (f.queenGoneEarly) bits.push(sfUs > -350 ? "gives up the queen while the evaluation stays acceptable" : "gives up the queen but the evaluation is poor");
      else bits.push("keeps the queen");
      break;
    case "aggressive": bits.push(f.ownCaptures ? "captures along the line" : "active play"); break;
    case "defensive": bits.push(f.balanceDrop > 80 ? "material can be lost" : "solid, material stays safe"); break;
    case "custom": bits.push("Stockfish evaluation adjusted by your sliders"); break;
    case "queenhoarder": bits.push("ends with " + f.endOwnQ + " queen" + (f.endOwnQ === 1 ? "" : "s")); break;
    case "sacall": bits.push(f.ownLost > 50 ? "loses material along the line" : (f.hanging > 50 ? "leaves material where it can be taken" : "offers little material")); break;
    case "stalemate":
      if (f.stalemate) bits.push("the line reaches stalemate");
      else if (f.checkmate) bits.push("the line ends in checkmate");
      else bits.push("opponent has " + f.oppMobility + " legal moves");
      break;
    case "kingwalk": bits.push(f.isKing ? "king move" : "king cannot do better"); break;
    case "pawnstorm": bits.push(f.isPawn ? "pawn move" : "no pawn move available"); break;
    case "underpromoter": bits.push(f.promo && f.promo !== "q" ? "underpromotes to " + f.promo.toUpperCase() : "normal move, no queen promotion"); break;
    case "copycat": bits.push(extra && extra.copyNote ? extra.copyNote : "reply"); break;
    case "hoarder": bits.push(f.isCapture ? "capture" : "avoids trades"); break;
    case "annoyance": bits.push(f.isCheck ? "annoying check" : "awkward move"); break;
    case "turtle": bits.push("stays on its own side"); break;
    case "berserker": bits.push(f.isCapture ? "forced capture" : "no capture available"); break;
    case "style": bits.push(f.isCheck ? "stylish check" : (f.castle ? "castles" : "stylish move")); break;
    case "timewaster": bits.push(!f.isCapture && !f.isCheck && !f.isPawn ? "quiet shuffle" : "less quiet"); break;
    case "drawish": bits.push(f.repetition ? "repeats a position" : "keeps the game balanced"); break;
    default: bits.push("goal move");
  }
  bits.push("Stockfish eval " + ev);
  return bits.join(". ") + ".";
}

export function rerank(opts) {
  const { fen, us, preset, candidates, weights, history, priorKeys, seed } = opts;
  const chess = new Chess(fen);
  const moverIsUs = chess.turn() === us;
  const plan = searchPlan(preset, fen, us, history);
  const hasQueen = countType(chess, us, "q") > 0;
  const phase2 = preset === "queensac" && !hasQueen;
  const ctx = { weights: weights || {}, phase2, us };
  let list = candidates.filter((c) => c.pv && c.pv.length);
  if (plan.allowed) {
    const allow = new Set(plan.allowed);
    const kept = list.filter((c) => allow.has(c.pv[0]));
    if (kept.length) list = kept;
  }
  const scored = list.map((c) => {
    const uci = c.pv[0];
    const f = features(fen, { ...c, uci }, us, priorKeys);
    const sfUs = sfUsOf(c, moverIsUs);
    let g = goalScore(preset, f, sfUs, ctx);
    return { cand: c, uci, f, sfUs, goal: g };
  });

  // tolerance presets: style and annoyance stay within tolerance of best sf
  if (preset === "style" || preset === "annoyance") {
    const tol = (weights && weights.tolerance != null) ? weights.tolerance : (preset === "style" ? 150 : 100);
    const bestSf = Math.max(...scored.map((s) => s.sfUs));
    for (const s of scored) {
      if (s.sfUs < bestSf - tol) s.goal -= 100000;
    }
  }

  // copycat: force mirror/analogue to the front if present
  if (preset === "copycat" && plan.copy && plan.copy.move) {
    const want = uciOf(plan.copy.move);
    const hit = scored.find((s) => s.uci === want);
    if (hit) hit.goal += 1e7;
  }

  scored.sort((a, b) => b.goal - a.goal || b.sfUs - a.sfUs);

  if (preset === "chaos" && scored.length) {
    const n = Math.max(2, Math.min(10, (weights && weights.chaosN) || 5));
    const tol = (weights && weights.chaosTolerance != null) ? weights.chaosTolerance : 150;
    const bySf = scored.slice().sort((a, b) => b.sfUs - a.sfUs);
    const bestSf = bySf[0].sfUs;
    const pool = bySf.filter((s) => s.sfUs >= bestSf - tol).slice(0, n);
    let x = (seed >>> 0) || 123456789;
    const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 100000) / 100000; };
    // weight toward least engine-like: lower sf rank gets higher weight
    const weightsR = pool.map((s, i) => i + 1);
    const total = weightsR.reduce((a, b) => a + b, 0);
    let pick = rnd() * total;
    let chosen = pool[pool.length - 1];
    for (let i = 0; i < pool.length; i++) { pick -= weightsR[i]; if (pick <= 0) { chosen = pool[i]; break; } }
    const rest = scored.filter((s) => s !== chosen);
    scored.length = 0;
    scored.push(chosen, ...rest);
  }

  const top = scored.slice(0, 3);
  const lines = top.map((s) => {
    const sans = s.f.sans.length ? s.f.sans : pvToSans(fen, s.cand.pv).sans;
    const first = s.f.first;
    const mateMover = s.cand.mate;
    return {
      uci: s.uci,
      from: s.uci.slice(0, 2),
      to: s.uci.slice(2, 4),
      promotion: s.uci[4] || null,
      san: sans[0] || (first && first.san) || s.uci,
      score: Math.round(s.goal),
      scoreText: preset === "standard" || preset === "queensac" && phase2 ? undefined : undefined,
      sfText: s.cand.mate != null ? ((moverIsUs ? s.cand.mate : -s.cand.mate) > 0 ? "+M" : "-M") + Math.abs(s.cand.mate) : ((s.sfUs >= 0 ? "+" : "") + (s.sfUs / 100).toFixed(2)),
      pv: sans,
      pvText: formatPV(fen, sans.slice(0, 10)),
      reason: reasonFor(preset, s.f, s.sfUs, { phase2, copyNote: plan.copy && plan.copy.kind === "mirror" && plan.copy.move && uciOf(plan.copy.move) === s.uci ? "mirrors the opponent's last move" : "" }),
      sfUs: Math.round(s.sfUs),
      depth: s.cand.depth || 0,
    };
  });
  // show goal score, but for standard show eval
  for (const l of lines) {
    if (preset === "standard" || (preset === "queensac" && phase2)) l.scoreText = l.sfText;
  }
  const notes = plan.notes.slice();
  if (preset === "queensac") notes.unshift(phase2 ? "Phase 2: queen is gone, full-strength Stockfish." : "Phase 1: looking for a queen sacrifice.");
  return { lines, notes, phase2, moverIsUs, allowed: plan.allowed, fallback: plan.fallback };
}

// Chess Goal Analyzer - main UI logic (runs in the browser, no backend).
import { Chess, validateFen } from "../vendor/chess.js/chess.js";
import { Chessboard, COLOR, INPUT_EVENT_TYPE, BORDER_TYPE, Arrows, Markers } from "../vendor/cm-chessboard/cm-chessboard.bundle.js";
import { PRESETS, SLIDERS, FUN_SLIDERS, DEFAULT_WEIGHTS, getPreset } from "./presets.js";
import { rerank, searchPlan } from "./rerank.js";

const $ = (id) => document.getElementById(id);
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const STORE_KEY = "chessGoalAnalyzer.savedPresets.v1";
const STATE_KEY = "chessGoalAnalyzer.lastState.v1";

const ARROW = {
  best: { class: "arrow-best" },
  second: { class: "arrow-second" },
  third: { class: "arrow-third" },
};
const DOT = { class: "marker-dot" };
const RING = { class: "marker-circle" };
const LAST = { class: "marker-square" };

// ------------------------------------------------------------------ state
const state = {
  positions: [START_FEN],
  moves: [],
  sans: [],
  index: 0,
  presetId: "standard",
  weights: Object.assign({}, DEFAULT_WEIGHTS),
  modified: false,
  customName: null,
  side: "auto",
  orientation: "w",
  auto: true,
  editor: false,
  editorPiece: "wq",
  lastResult: null,
  analyzing: false,
  search: { depth: 0, time: 0, multipv: 0 },
};

const currentFen = () => state.positions[state.index];
const game = () => new Chess(currentFen());
function sideToAnalyze() {
  if (state.side === "auto") return game().turn();
  return state.side;
}
function historyMoves() { return state.moves.slice(0, state.index); }
function priorKeys() {
  return state.positions.slice(0, state.index + 1).map((f) => f.split(" ").slice(0, 4).join(" "));
}

// ------------------------------------------------------------------ board
const board = new Chessboard($("board"), {
  position: START_FEN,
  orientation: COLOR.white,
  assetsUrl: "./vendor/cm-chessboard/assets/",
  assetsCache: true,
  style: { cssClass: "default", borderType: BORDER_TYPE.none, showCoordinates: true, animationDuration: 200 },
  extensions: [
    { class: Arrows },
    { class: Markers, props: { autoMarkers: null } },
  ],
});

function syncBoard(animated = true) {
  const c = game();
  board.setPosition(c.fen().split(" ")[0], animated);
  $("fenInput").value = currentFen();
  drawLastMove();
  renderMoveList();
  updateNavButtons();
}

function drawLastMove() {
  board.removeMarkers(LAST);
  if (state.index > 0) {
    const m = state.moves[state.index - 1];
    board.addMarker(LAST, m.from);
    board.addMarker(LAST, m.to);
  }
}

function clearArrows() {
  board.removeArrows();
  board.removeMarkers(DOT);
  board.removeMarkers(RING);
}

function legalSuggestion(line, chess) {
  if (!line || !line.uci || line.uci.length < 4) return false;
  const from = line.uci.slice(0, 2);
  const to = line.uci.slice(2, 4);
  const promo = line.uci[4] || undefined;
  const pc = chess.get(from);
  if (!pc || pc.color !== chess.turn()) return false;
  return chess.moves({ square: from, verbose: true }).some((m) => m.to === to && (!promo || m.promotion === promo) && (promo || !m.promotion));
}

// Drop any suggestion that is not a legal move for the side to move in the current position.
function filterLegalLines(lines, fen) {
  const chess = new Chess(fen || currentFen());
  const kept = [];
  for (const l of lines || []) {
    if (legalSuggestion(l, chess)) kept.push(l);
    else console.warn("Dropped illegal suggestion", l && l.uci, "in", chess.fen());
  }
  return kept;
}

function drawArrows(lines) {
  board.removeArrows();
  const types = [ARROW.best, ARROW.second, ARROW.third];
  const safe = filterLegalLines(lines, currentFen()).slice(0, 3);
  for (let i = safe.length - 1; i >= 0; i--) {
    const l = safe[i];
    const from = l.uci.slice(0, 2);
    const to = l.uci.slice(2, 4);
    board.addArrow(types[i], from, to);
  }
}

// ------------------------------------------------------------ move input
function legalTargets(from) {
  return game().moves({ square: from, verbose: true });
}

function showDots(from) {
  board.removeMarkers(DOT);
  board.removeMarkers(RING);
  const ts = legalTargets(from);
  const seen = new Set();
  for (const m of ts) {
    if (seen.has(m.to)) continue;
    seen.add(m.to);
    const occupied = game().get(m.to) || m.flags.includes("e");
    board.addMarker(occupied ? RING : DOT, m.to);
  }
}

function tryMove(from, to, promotion) {
  const options = legalTargets(from).filter((m) => m.to === to);
  if (!options.length) return false;
  if (options.some((m) => m.promotion) && !promotion) {
    const color = game().get(from).color;
    askPromotion(color, (p) => { if (p) { commitMove(from, to, p); } syncBoard(true); });
    return true;
  }
  return commitMove(from, to, promotion);
}

function commitMove(from, to, promotion) {
  const c = game();
  let mv;
  try { mv = c.move({ from, to, promotion: promotion || undefined }); } catch (e) { return false; }
  state.moves = state.moves.slice(0, state.index);
  state.sans = state.sans.slice(0, state.index);
  state.positions = state.positions.slice(0, state.index + 1);
  state.moves.push(mv);
  state.sans.push(mv.san);
  state.positions.push(c.fen());
  state.index++;
  board.removeMarkers(DOT);
  board.removeMarkers(RING);
  positionChanged();
  return true;
}

function moveHandler(event) {
  if (state.editor) return false;
  switch (event.type) {
    case INPUT_EVENT_TYPE.moveInputStarted: {
      const pc = game().get(event.squareFrom);
      if (!pc || pc.color !== game().turn()) { board.removeMarkers(DOT); board.removeMarkers(RING); return false; }
      showDots(event.squareFrom);
      return true;
    }
    case INPUT_EVENT_TYPE.validateMoveInput: {
      const ok = legalTargets(event.squareFrom).some((m) => m.to === event.squareTo);
      if (!ok) { board.removeMarkers(DOT); board.removeMarkers(RING); return false; }
      return tryMove(event.squareFrom, event.squareTo);
    }
    case INPUT_EVENT_TYPE.moveInputFinished: {
      board.removeMarkers(DOT);
      board.removeMarkers(RING);
      syncBoard(true);
      return true;
    }
    default:
      return true;
  }
}
board.enableMoveInput(moveHandler);

// Touch scrolling vs. piece dragging.
// The board library used to call preventDefault() on touchstart over a piece, which
// stopped the page from scrolling when a swipe began on a piece. That call is removed
// in the vendored bundle, so swipes scroll the page. To keep drag-to-move on touch,
// a short hold (about 160 ms without moving) switches the gesture into drag mode:
// touchmove is then cancelled so the page does not scroll and the piece follows the finger.
(function enableTouchDragAfterHold() {
  const el = $("board");
  let holdTimer = null;
  let dragMode = false;
  let sx = 0, sy = 0, moved = false;
  const clear = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };
  el.addEventListener("touchstart", (e) => {
    clear();
    dragMode = false;
    moved = false;
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY;
    const target = e.target;
    const sqEl = target && target.closest ? target.closest("[data-square]") : null;
    if (!sqEl) return;
    holdTimer = setTimeout(() => { holdTimer = null; if (!moved) dragMode = true; }, 160);
  }, { passive: true });
  el.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!moved && (Math.abs(t.clientX - sx) > 8 || Math.abs(t.clientY - sy) > 8)) {
      moved = true;
      if (!dragMode) clear();
    }
    if (dragMode && e.cancelable) e.preventDefault();
  }, { passive: false });
  const end = () => { clear(); dragMode = false; };
  el.addEventListener("touchend", end, { passive: true });
  el.addEventListener("touchcancel", end, { passive: true });
})();

$("board").addEventListener("click", (e) => {
  const sqEl = e.target.closest("[data-square]");
  if (!sqEl) return;
  if (state.editor) editorPlace(sqEl.getAttribute("data-square"));
});

function askPromotion(color, cb) {
  const dlg = $("promoDialog");
  dlg.innerHTML = "";
  for (const p of ["q", "r", "b", "n"]) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", "Promote to " + p);
    b.innerHTML = pieceSvg(color + p);
    b.onclick = () => { dlg.hidden = true; cb(p); };
    dlg.appendChild(b);
  }
  const rect = $("board").getBoundingClientRect();
  dlg.hidden = false;
  dlg.style.left = Math.max(8, rect.left + rect.width / 2 - 120) + "px";
  dlg.style.top = Math.max(8, rect.top + rect.height / 2 - 32) + "px";
}

function pieceSvg(code) {
  return '<svg viewBox="0 0 40 40"><use href="#' + code + '"></use></svg>';
}

// ------------------------------------------------------------------ navigation
function undo() { if (state.index > 0) { state.index--; syncBoard(true); positionChanged(); } }
function redo() { if (state.index < state.moves.length) { state.index++; syncBoard(true); positionChanged(); } }
function updateNavButtons() {
  $("btnUndo").disabled = state.index === 0;
  $("btnRedo").disabled = state.index >= state.moves.length;
}

function renderMoveList() {
  const el = $("moveList");
  if (!state.moves.length) { el.innerHTML = '<span class="muted">No moves yet.</span>'; return; }
  const parts = state.positions[0].split(" ");
  let num = parseInt(parts[5], 10) || 1;
  let turn = parts[1];
  let html = "";
  if (turn === "b") html += '<span class="num">' + num + "...</span>";
  state.moves.forEach((m, i) => {
    if (turn === "w") html += '<span class="num">' + num + ".</span>";
    html += '<span class="mv' + (i + 1 === state.index ? " current" : "") + '" data-ply="' + (i + 1) + '">' + state.sans[i] + "</span>";
    if (turn === "b") num++;
    turn = turn === "w" ? "b" : "w";
  });
  el.innerHTML = html;
  el.querySelectorAll(".mv").forEach((n) => n.addEventListener("click", () => {
    state.index = parseInt(n.dataset.ply, 10);
    syncBoard(true);
    positionChanged();
  }));
}

function loadFen(fen, silent) {
  fen = (fen || "").trim().replace(/\s+/g, " ");
  const parts = fen.split(" ");
  if (parts.length === 1 && parts[0]) fen += " w - - 0 1";
  else if (parts.length === 2) fen += " - - 0 1";
  else if (parts.length === 3) fen += " - 0 1";
  else if (parts.length === 4) fen += " 0 1";
  const v = validateFen(fen);
  let err = v.ok ? null : v.error;
  if (!err) {
    try {
      new Chess(fen);
      const pc = fen.split(" ")[0];
      if ((pc.match(/K/g) || []).length !== 1 || (pc.match(/k/g) || []).length !== 1) err = "The position needs exactly one white king and one black king.";
      else {
        const t = fen.split(" ");
        t[1] = t[1] === "w" ? "b" : "w";
        t[3] = "-";
        try { const o = new Chess(t.join(" ")); if (o.inCheck()) err = "Illegal position: the side that is not to move is in check."; } catch (e) { /* ignore */ }
      }
    } catch (e) { err = e.message; }
  }
  if (err) { showMsg("fenMsg", "Can't load this FEN: " + err, "err"); return false; }
  state.positions = [new Chess(fen).fen()];
  state.moves = [];
  state.sans = [];
  state.index = 0;
  syncBoard(false);
  if (!silent) showMsg("fenMsg", "Position loaded.", "ok");
  positionChanged();
  return true;
}

function showMsg(id, text, kind) {
  const el = $(id);
  el.hidden = !text;
  el.textContent = text || "";
  el.className = "msg " + (kind || "");
}

// ------------------------------------------------------------------ editor
const PALETTE = ["wq", "wr", "wb", "wn", "wp", "wk", "bq", "br", "bb", "bn", "bp", "bk"];
function buildPalette() {
  const el = $("palette");
  el.innerHTML = "";
  for (const code of PALETTE) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.piece = code;
    b.title = (code[0] === "w" ? "White " : "Black ") + code[1];
    b.innerHTML = pieceSvg(code);
    b.addEventListener("click", () => { state.editorPiece = code; updatePalette(); });
    el.appendChild(b);
  }
  const e = document.createElement("button");
  e.type = "button";
  e.dataset.piece = "erase";
  e.className = "eraser";
  e.textContent = "Erase";
  e.addEventListener("click", () => { state.editorPiece = "erase"; updatePalette(); });
  el.appendChild(e);
  updatePalette();
}
function updatePalette() {
  $("palette").querySelectorAll("button").forEach((b) => b.classList.toggle("selected", b.dataset.piece === state.editorPiece));
}

let editorBoard = null; // rows from rank 8 to rank 1
function fenToGrid(fen) {
  const rows = fen.split(" ")[0].split("/");
  return rows.map((row) => {
    const out = [];
    for (const ch of row) {
      if (/\d/.test(ch)) { for (let i = 0; i < +ch; i++) out.push(null); }
      else out.push((ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase());
    }
    return out;
  });
}
function gridToPlacement(g) {
  return g.map((row) => {
    let s = "", empty = 0;
    for (const pc of row) {
      if (!pc) empty++;
      else { if (empty) { s += empty; empty = 0; } s += pc[0] === "w" ? pc[1].toUpperCase() : pc[1]; }
    }
    if (empty) s += empty;
    return s;
  }).join("/");
}
function editorFen() {
  let cast = "";
  if ($("castleWK").checked) cast += "K";
  if ($("castleWQ").checked) cast += "Q";
  if ($("castleBK").checked) cast += "k";
  if ($("castleBQ").checked) cast += "q";
  return gridToPlacement(editorBoard) + " " + $("editorTurn").value + " " + (cast || "-") + " - 0 1";
}
function editorRefresh() {
  board.setPosition(gridToPlacement(editorBoard), false);
  $("fenInput").value = editorFen();
}
function editorPlace(sq) {
  const f = "abcdefgh".indexOf(sq[0]);
  const r = 8 - parseInt(sq[1], 10);
  const cur = editorBoard[r][f];
  if (state.editorPiece === "erase") editorBoard[r][f] = null;
  else if (cur === state.editorPiece) editorBoard[r][f] = null;
  else editorBoard[r][f] = state.editorPiece;
  editorRefresh();
}
function setEditor(on) {
  state.editor = on;
  $("editorCard").hidden = !on;
  $("btnEditor").setAttribute("aria-pressed", on ? "true" : "false");
  $("board").classList.toggle("editor-mode", on);
  if (on) {
    stopAnalysis();
    clearArrows();
    showMsg("editorMsg", "", "");
    editorBoard = fenToGrid(currentFen());
    const parts = currentFen().split(" ");
    $("editorTurn").value = parts[1];
    const cast = parts[2] || "-";
    $("castleWK").checked = cast.includes("K");
    $("castleWQ").checked = cast.includes("Q");
    $("castleBK").checked = cast.includes("k");
    $("castleBQ").checked = cast.includes("q");
    board.disableMoveInput();
    setStatus("Setup mode: tap a piece below, then tap squares. Press Done when finished.");
    if (window.innerWidth <= 860) $("editorCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}
function editorDone() {
  const at = (sq) => { const f = "abcdefgh".indexOf(sq[0]); const r = 8 - +sq[1]; return editorBoard[r][f]; };
  if (at("e1") !== "wk") { $("castleWK").checked = false; $("castleWQ").checked = false; }
  if (at("h1") !== "wr") $("castleWK").checked = false;
  if (at("a1") !== "wr") $("castleWQ").checked = false;
  if (at("e8") !== "bk") { $("castleBK").checked = false; $("castleBQ").checked = false; }
  if (at("h8") !== "br") $("castleBK").checked = false;
  if (at("a8") !== "br") $("castleBQ").checked = false;
  // pawns on first/last rank are illegal
  for (let f = 0; f < 8; f++) {
    for (const r of [0, 7]) {
      const pc = editorBoard[r][f];
      if (pc && pc[1] === "p") { showMsg("editorMsg", "Pawns can't stand on the 1st or 8th rank.", "err"); return; }
    }
  }
  const ok = loadFen(editorFen(), true);
  if (!ok) {
    showMsg("editorMsg", $("fenMsg").textContent, "err");
    showMsg("fenMsg", "", "");
    return;
  }
  showMsg("editorMsg", "", "");
  state.editor = false;
  $("editorCard").hidden = true;
  $("btnEditor").setAttribute("aria-pressed", "false");
  $("board").classList.remove("editor-mode");
  board.enableMoveInput(moveHandler);
  setStatus("Position set.");
}

// ------------------------------------------------------------------ presets UI
function buildPresetButtons() {
  const el = $("presetButtons");
  el.innerHTML = "";
  const groups = [["goal", "Goal presets"], ["fun", "Fun / Chaos"]];
  for (const [g, label] of groups) {
    const h = document.createElement("div");
    h.className = "preset-group";
    h.textContent = label;
    el.appendChild(h);
    for (const p of PRESETS.filter((x) => x.group === g)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "preset-btn" + (g === "fun" ? " fun" : "");
      b.dataset.preset = p.id;
      b.innerHTML = "<span>" + p.name + '</span><span class="ps">' + p.short + "</span>";
      b.addEventListener("click", () => selectPreset(p.id));
      el.appendChild(b);
    }
  }
}

function selectPreset(id) {
  const p = getPreset(id);
  state.presetId = id;
  state.customName = null;
  state.weights = Object.assign({}, DEFAULT_WEIGHTS, p.weights);
  if (p.chaosN) state.weights.chaosN = p.chaosN;
  if (p.chaosTolerance) state.weights.chaosTolerance = p.chaosTolerance;
  if (p.tolerance != null) state.weights.tolerance = p.tolerance;
  state.modified = false;
  updatePresetUI();
  renderSavedHighlight();
  positionChanged(true);
  showBoardAfterPreset();
}

// Picking a preset (which sits below the board on phones) must leave the board fully visible.
function showBoardAfterPreset() {
  const active = document.activeElement;
  if (active && active.classList && active.classList.contains("preset-btn")) active.blur();
  const boardEl = $("board");
  const topbar = document.querySelector(".topbar");
  const reveal = () => {
    const r = boardEl.getBoundingClientRect();
    const bar = topbar ? topbar.getBoundingClientRect().height : 0;
    const fullyVisible = r.top >= bar - 1 && r.bottom <= window.innerHeight + 1;
    if (!fullyVisible) window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  };
  reveal();
  requestAnimationFrame(reveal);
}

function updatePresetUI() {
  document.querySelectorAll(".preset-btn").forEach((b) => b.classList.toggle("selected", b.dataset.preset === state.presetId && !state.customName));
  const p = getPreset(state.presetId);
  let desc = state.customName ? "Saved preset “" + state.customName + "”. " : "";
  desc += p.help;
  if (state.modified) desc += " (Modified: using your slider changes.)";
  $("presetDesc").textContent = desc;
  $("modifiedBadge").hidden = !state.modified;
  $("btnReroll").hidden = !(state.presetId === "chaos" && !state.modified);
  updateSliders();
  updatePhase();
}

function updatePhase() {
  const el = $("phaseBadge");
  if (state.presetId !== "queensac" || state.modified) { el.hidden = true; return; }
  const c = game();
  const us = sideToAnalyze();
  const hasQ = c.board().flat().some((pc) => pc && pc.type === "q" && pc.color === us);
  el.hidden = false;
  el.className = "phase " + (hasQ ? "sac" : "hard");
  el.textContent = hasQ ? "Phase 1: Queen sacrifice phase (still has the queen)" : "Phase 2: Hard mode (queen is gone, playing to win)";
}

// ------------------------------------------------------------------ sliders
function buildSliders() {
  const el = $("sliders");
  el.innerHTML = "";
  for (const s of SLIDERS) el.appendChild(makeSlider(s, false));
  const f = $("funSliders");
  f.innerHTML = "";
  for (const s of FUN_SLIDERS) f.appendChild(makeSlider(s, true));
}
function makeSlider(s, fun) {
  const row = document.createElement("label");
  row.className = "slider";
  row.dataset.key = s.key;
  if (fun) row.dataset.presets = s.presets.join(",");
  row.innerHTML = "<span>" + s.label + '</span><input type="range" min="' + s.min + '" max="' + s.max + '" step="' + s.step + '" data-key="' + s.key + '"><output></output>';
  const input = row.querySelector("input");
  input.addEventListener("input", () => {
    state.weights[s.key] = parseFloat(input.value);
    row.querySelector("output").textContent = input.value;
    const affectsSearchOnly = s.key === "depth" || s.key === "time";
    if (!fun && !affectsSearchOnly) state.modified = true;
    updatePresetUI();
    renderSavedHighlight();
    positionChanged();
  });
  input.addEventListener("change", () => {});
  return row;
}
function updateSliders() {
  document.querySelectorAll(".slider").forEach((row) => {
    const k = row.dataset.key;
    const input = row.querySelector("input");
    let v = state.weights[k];
    if (v == null) v = k === "chaosN" ? 5 : k === "chaosTolerance" ? 150 : k === "tolerance" ? 150 : 0;
    input.value = v;
    row.querySelector("output").textContent = v;
    if (row.dataset.presets) row.hidden = !row.dataset.presets.split(",").includes(state.presetId);
  });
}

// ------------------------------------------------------------------ saved presets
function loadSaved() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || "[]"); } catch (e) { return []; }
}
function storeSaved(list) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(list)); } catch (e) { showMsg("presetMsg", "Could not save in this browser's storage.", "err"); }
}
function renderSavedHighlight() {
  document.querySelectorAll(".saved-item").forEach((b) => b.classList.toggle("selected", !!state.customName && b.dataset.name === state.customName));
}
function renderSaved() {
  const list = loadSaved();
  const el = $("savedList");
  el.innerHTML = "";
  if (!list.length) { el.innerHTML = '<span class="muted small">No saved presets yet.</span>'; return; }
  for (const item of list) {
    const row = document.createElement("div");
    row.className = "saved-item";
    row.dataset.name = item.name;
    const name = document.createElement("span");
    name.textContent = item.name;
    const btns = document.createElement("span");
    const use = document.createElement("button");
    use.className = "btn small"; use.type = "button"; use.textContent = "Use";
    use.onclick = () => {
      state.presetId = item.base && PRESETS.some((p) => p.id === item.base) ? item.base : "custom";
      state.weights = Object.assign({}, DEFAULT_WEIGHTS, item.weights);
      state.customName = item.name;
      state.modified = state.presetId !== "custom" && state.presetId !== "standard" ? false : false;
      // a saved fun preset keeps its rules; mark modified only if it was saved from a goal preset with changed weights
      updatePresetUI();
      renderSavedHighlight();
      positionChanged(true);
    };
    const del = document.createElement("button");
    del.className = "btn small"; del.type = "button"; del.textContent = "Delete";
    del.onclick = () => { storeSaved(loadSaved().filter((x) => x.name !== item.name)); renderSaved(); };
    btns.append(use, del);
    row.append(name, btns);
    el.appendChild(row);
  }
  renderSavedHighlight();
}
function savePreset() {
  const name = $("saveName").value.trim();
  if (!name) { showMsg("presetMsg", "Type a name first.", "err"); return; }
  const list = loadSaved().filter((x) => x.name !== name);
  list.push({ name, base: state.modified && getPreset(state.presetId).engine !== "fun" ? "custom" : state.presetId, weights: state.weights });
  storeSaved(list);
  $("saveName").value = "";
  renderSaved();
  showMsg("presetMsg", "Saved “" + name + "”.", "ok");
}
function exportPresets() {
  const data = { app: "chess-goal-analyzer", version: 1, current: { preset: state.presetId, weights: state.weights }, saved: loadSaved() };
  const text = JSON.stringify(data, null, 2);
  $("jsonBox").value = text;
  try {
    const blob = new Blob([text], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "chess-goal-presets.json";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  } catch (e) { /* textarea still has it */ }
  showMsg("presetMsg", "Exported. The JSON is in the box below (and downloaded as a file).", "ok");
}
function importPresets(text) {
  try {
    const data = JSON.parse(text);
    let saved = Array.isArray(data) ? data : data.saved;
    if (!Array.isArray(saved)) saved = [];
    const list = loadSaved();
    let n = 0;
    for (const item of saved) {
      if (!item || !item.name || !item.weights) continue;
      const i = list.findIndex((x) => x.name === item.name);
      if (i >= 0) list[i] = item; else list.push(item);
      n++;
    }
    storeSaved(list);
    if (data && data.current && data.current.weights) {
      state.presetId = getPreset(data.current.preset).id;
      state.weights = Object.assign({}, DEFAULT_WEIGHTS, data.current.weights);
      state.modified = false;
      updatePresetUI();
      positionChanged(true);
    }
    renderSaved();
    showMsg("presetMsg", "Imported " + n + " preset" + (n === 1 ? "" : "s") + ".", "ok");
  } catch (e) {
    showMsg("presetMsg", "That doesn't look like valid preset JSON.", "err");
  }
}

// ------------------------------------------------------------------ engines
let goalWorker = null;
let sfWorker = null;
let sfReady = false;
let sfFailed = false;
let sfPending = null;
let sfIgnoreBest = 0;
let sfSearching = false;
let requestId = 0;
let debounceTimer = null;
let pendingLabel = "";

function getGoalWorker() {
  if (!goalWorker) {
    goalWorker = new Worker("./js/engine-worker.js", { type: "module" });
    goalWorker.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ready") { window.__goalWorkerReady = true; return; }
      if (m.id !== requestId) return;
      if (m.type === "error") { finishAnalysis(null, "Engine error: " + m.message); return; }
      finishAnalysis(m, null);
    };
    goalWorker.onerror = (e) => { finishAnalysis(null, "Engine error: " + (e.message || "worker failed")); };
  }
  return goalWorker;
}

function startStockfish() {
  if (sfWorker || sfFailed) return;
  try {
    sfWorker = new Worker("./vendor/stockfish/stockfish-lite-single-embedded.js");
  } catch (e) { sfFailed = true; return; }
  sfWorker.onerror = () => { sfFailed = true; window.__sfFailed = true; if (sfPending) { const p = sfPending; sfPending = null; p.fallback("Stockfish failed to load"); } };
  sfWorker.onmessage = (e) => {
    const line = typeof e.data === "string" ? e.data : "";
    if (line === "uciok") { sfWorker.postMessage("isready"); return; }
    if (line === "readyok") { sfReady = true; window.__sfReady = true; if (sfPending && sfPending.waitingReady) { sfPending.waitingReady = false; if (sfIgnoreBest > 0) sfPending.waitingStop = true; else sfSendGo(sfPending); } return; }
    if (!sfPending) return;
    if (line.startsWith("info ")) {
      // Ignore output from a search that was stopped, or from before the current go was sent.
      if (sfIgnoreBest > 0 || !sfPending || !sfPending.goSent) return;
      const nps = / nps (\d+)/.exec(line);
      const nodes = / nodes (\d+)/.exec(line);
      const d = /depth (\d+)/.exec(line);
      if (nps) sfPending.nps = +nps[1];
      if (nodes) sfPending.nodes = +nodes[1];
      if (d && line.includes(" pv ")) sfPending.depth = Math.max(sfPending.depth || 0, +d[1]);
      if (line.includes(" pv ")) {
        const mpv = /multipv (\d+)/.exec(line);
        const idx = mpv ? parseInt(mpv[1], 10) : 1;
        const cp = /score cp (-?\d+)/.exec(line);
        const mate = /score mate (-?\d+)/.exec(line);
        const pv = line.split(" pv ")[1].trim().split(/\s+/);
        const bound = line.includes(" lowerbound") || line.includes(" upperbound");
        if (!bound || !sfPending.infos[idx]) sfPending.infos[idx] = { depth: d ? +d[1] : 0, cp: cp ? +cp[1] : null, mate: mate ? +mate[1] : null, pv };
        sfPending.dirty = true;
      }
      scheduleLive();
    } else if (line.startsWith("bestmove")) {
      if (sfIgnoreBest > 0) {
        sfIgnoreBest--;
        if (sfPending && sfPending.waitingStop) { sfPending.waitingStop = false; if (sfReady) sfSendGo(sfPending); }
        return;
      }
      const p = sfPending;
      sfPending = null;
      p.done(p.infos, p);
    }
  };
  sfWorker.postMessage("uci");
}

let liveTimer = null;
function scheduleLive() {
  if (liveTimer) return;
  liveTimer = setTimeout(() => {
    liveTimer = null;
    const p = sfPending;
    if (!p || !p.dirty || p.id !== requestId) return;
    p.dirty = false;
    try { p.live(p.infos, p); } catch (e) { console.error(e); }
  }, 180);
}

function positionCommand(fen) {
  const moves = historyMoves();
  if (moves.length && state.positions[0]) {
    try {
      const replay = new Chess(state.positions[0]);
      for (const m of moves) replay.move({ from: m.from, to: m.to, promotion: m.promotion || undefined });
      if (replay.fen() === fen) {
        return "position fen " + state.positions[0] + " moves " + moves.map((m) => m.from + m.to + (m.promotion || "")).join(" ");
      }
    } catch (e) { /* fall through to the current FEN */ }
  }
  return "position fen " + fen;
}

function sfSendGo(p) {
  p.goSent = true;
  p.infos = {};
  sfWorker.postMessage("setoption name MultiPV value " + p.multipv);
  sfWorker.postMessage(p.position || ("position fen " + p.fen));
  let go = "go depth " + p.depth + " movetime " + p.movetime;
  if (p.searchmoves && p.searchmoves.length) go += " searchmoves " + p.searchmoves.join(" ");
  sfWorker.postMessage(go);
}

function stopAnalysis() {
  requestId++;
  if (goalWorker) { goalWorker.terminate(); goalWorker = null; }
  if (sfPending && sfWorker) {
    if (!sfPending.waitingReady && !sfPending.waitingStop) sfIgnoreBest++;
    try { sfWorker.postMessage("stop"); } catch (e) {}
    sfPending = null;
  }
  state.analyzing = false;
}

function searchSettings() {
  const phone = window.innerWidth <= 860 || (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  const depth = state.search.depth || (phone ? 16 : 18);
  const time = state.search.time || (phone ? 2.5 : 4);
  const multipv = state.search.multipv || (phone ? 16 : 24);
  return { depth, timeMs: Math.round(time * 1000), multipv, phone };
}

function engineLabelFor(preset, plan, fallback) {
  if (fallback) return "engine: custom";
  const hard = ["pawnstorm", "turtle", "berserker", "kingwalk", "underpromoter"].includes(preset);
  if (preset === "standard") return "engine: Stockfish";
  if (hard && plan && plan.allowed) return "engine: Stockfish + goal (searchmoves)";
  return "engine: Stockfish + goal";
}

function historyPayload() {
  return historyMoves().map((m) => ({ color: m.color, piece: m.piece, from: m.from, to: m.to, promotion: m.promotion, captured: m.captured, flags: m.flags, san: m.san }));
}

function candidatesFromInfos(infos) {
  return Object.keys(infos).map(Number).sort((a, b) => a - b).map((k) => infos[k]).filter((x) => x && x.pv && x.pv.length);
}

function whiteEvalFromInfos(infos, fen) {
  const best = infos[1];
  if (!best) return null;
  const mover = fen.split(" ")[1] === "b" ? "b" : "w";
  if (best.mate != null) return { mate: mover === "w" ? best.mate : -best.mate };
  if (best.cp == null) return null;
  return { cp: mover === "w" ? best.cp : -best.cp };
}

function buildSfResult(fen, infos, us, preset, seed, meta) {
  const cands = candidatesFromInfos(infos);
  const hist = historyPayload();
  const ranked = rerank({ fen, us, preset, candidates: cands, weights: state.weights, history: hist, priorKeys: priorKeys(), seed });
  const depth = meta.depth || (cands[0] && cands[0].depth) || 0;
  return {
    lines: ranked.lines,
    notes: ranked.notes,
    depth,
    nodes: meta.nodes || 0,
    nps: meta.nps || 0,
    ms: meta.ms,
    sfWhite: whiteEvalFromInfos(infos, fen),
    moverIsUs: ranked.moverIsUs,
    engine: meta.label,
    fen,
  };
}

function showLive(result, meta) {
  if (result) result.lines = filterLegalLines(result.lines, currentFen());
  const el = $("liveSearch");
  if (el) {
    const nps = meta.nps ? (meta.nps >= 1000000 ? (meta.nps / 1000000).toFixed(1) + "M" : Math.round(meta.nps / 1000) + "k") : "-";
    const ev = result.sfWhite ? (result.sfWhite.mate != null ? "M" + result.sfWhite.mate : (result.sfWhite.cp / 100).toFixed(2)) : "-";
    el.hidden = false;
    el.textContent = "depth " + (result.depth || 0) + " | " + nps + " n/s | eval " + ev;
  }
  if (!result.lines || !result.lines.length) return;
  state.lastResult = result;
  const ol = $("recommendations");
  ol.innerHTML = result.lines.map((l, i) => {
    const score = l.scoreText ? l.scoreText : formatGoalScore(l.score);
    return '<li class="rec r' + (i + 1) + '" data-uci="' + l.uci + '"><span class="rank">' + (i + 1) + '</span><div><div><span class="san">' + escapeHtml(l.san) + '</span> <span class="muted small">SF ' + escapeHtml(l.sfText || "") + '</span></div><div class="reason">' + escapeHtml(l.reason || "") + '</div><div class="pv">' + escapeHtml(l.pvText || "") + '</div></div><span class="score" title="Goal score">' + score + "</span></li>";
  }).join("");
  drawArrows(result.lines);
  updateEvalBar(result);
  $("engineLabel").textContent = "· " + (meta.label || "");
}

function analyze(seed) {
  if (state.editor) return;
  stopAnalysis();
  const id = ++requestId;
  const fen = currentFen();
  const c = game();
  clearArrows();
  if (c.isCheckmate() || c.isStalemate() || c.moves().length === 0) {
    $("recommendations").innerHTML = '<li class="muted">Game over: ' + (c.isCheckmate() ? "checkmate." : "draw.") + "</li>";
    $("notes").hidden = true;
    setStatus("Game over.");
    updateEvalBar(null);
    window.__lastAnalysis = { preset: state.presetId, lines: [], gameOver: true, fen };
    return;
  }
  state.analyzing = true;
  window.__lastAnalysis = null;
  const preset = state.modified && getPreset(state.presetId).engine !== "fun" ? "custom" : state.presetId;
  const p = getPreset(state.presetId);
  const us = sideToAnalyze();
  const ss = searchSettings();
  setStatus("Analyzing… (" + (state.customName || p.name) + (state.modified ? ", modified" : "") + ")");
  $("recommendations").innerHTML = '<li class="muted">Thinking…</li>';
  const live = $("liveSearch");
  if (live) { live.hidden = false; live.textContent = "depth 0 | starting"; }

  const hist = historyPayload();
  const plan = searchPlan(preset, fen, us, hist);
  const searchmoves = plan.allowed;
  const legalN = plan.legalCount || 20;
  const multipv = preset === "maxqueens" ? Math.max(1, Math.min(64, Math.max(ss.multipv, legalN))) : Math.max(1, Math.min(64, Math.max(ss.multipv, Math.min(legalN, 40))));
  const label = engineLabelFor(preset, plan, false);
  const t0 = Date.now();

  const fallback = () => {
    if (id !== requestId) return;
    runCustomFallback(id, fen, us, preset, ss, seed);
  };

  startStockfish();
  if (!sfWorker || sfFailed) { fallback(); return; }
  sfPending = {
    id, fen, depth: ss.depth, movetime: ss.timeMs, multipv, infos: {}, us, searchmoves,
    position: positionCommand(fen),
    waitingReady: !sfReady,
    live: (infos, pend) => {
      const result = buildSfResult(fen, infos, us, preset, seed, { depth: pend.depth, nodes: pend.nodes, nps: pend.nps, label });
      showLive(result, { nps: pend.nps, label });
      setStatus("Analyzing… depth " + (pend.depth || 0) + (pend.nps ? " | " + Math.round(pend.nps / 1000) + "k n/s" : ""));
    },
    done: (infos, pend) => {
      if (id !== requestId) return;
      const result = buildSfResult(fen, infos, us, preset, seed, { depth: pend.depth, nodes: pend.nodes, nps: pend.nps, ms: Date.now() - t0, label });
      result.label = label;
      if (preset === "stalemate") {
        refineStalemate(id, fen, us, result, label);
        return;
      }
      finishAnalysis(result, null, label);
    },
    fallback,
  };
  if (sfIgnoreBest > 0) sfPending.waitingStop = true;
  else if (sfReady) sfSendGo(sfPending);
  setTimeout(() => { if (sfPending && sfPending.id === id && !sfReady) { sfFailed = true; const pp = sfPending; sfPending = null; pp.fallback(); } }, 15000);
}

function refineStalemate(id, fen, us, sfResult, label) {
  pendingLabel = label;
  getGoalWorker().postMessage({ type: "analyze", kind: "stalemate", id, fen, us, timeMs: Math.min(2500, searchSettings().timeMs), sfResult });
}

function runCustomFallback(id, fen, us, preset, ss, seed) {
  pendingLabel = "engine: custom";
  const p = getPreset(state.presetId);
  if (p.engine === "fun" && preset !== "custom") {
    getGoalWorker().postMessage({
      type: "analyze", kind: "fun", id, fen, us, preset: p.id, weights: state.weights,
      depth: 8, timeMs: ss.timeMs,
      history: historyPayload(), priorFens: priorKeys(), seed: seed != null ? seed : Math.floor(Math.random() * 1e9),
      chaosN: state.weights.chaosN || 5, chaosTolerance: state.weights.chaosTolerance ?? 150, tolerance: state.weights.tolerance,
    });
    return;
  }
  getGoalWorker().postMessage({ type: "analyze", kind: "fast", id, fen, us, weights: state.weights, depth: 12, timeMs: ss.timeMs, preset });
}

function runGoalWorker(id, fen, us, depth, timeMs, label) {
  pendingLabel = label;
  getGoalWorker().postMessage({ type: "analyze", kind: "goal", id, fen, us, weights: state.weights, depth, timeMs, multiPV: 3 });
}

function stockfishResult(fen, infos, us) {
  const c = new Chess(fen);
  const mover = c.turn();
  const lines = [];
  const keys = Object.keys(infos).map(Number).sort((a, b) => a - b);
  for (const k of keys) {
    const info = infos[k];
    const cc = new Chess(fen);
    const sans = [];
    let first = null;
    for (const u of info.pv.slice(0, 8)) {
      try {
        const mv = cc.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
        if (!first) first = mv;
        sans.push(mv);
      } catch (e) { break; }
    }
    if (!first) continue;
    let whiteScore;
    if (info.mate != null) whiteScore = { mate: mover === "w" ? info.mate : -info.mate };
    else whiteScore = { cp: mover === "w" ? info.cp : -info.cp };
    lines.push({
      uci: info.pv[0], from: first.from, to: first.to, promotion: first.promotion || null,
      san: first.san, score: info.mate != null ? (info.mate > 0 ? 100000 - info.mate : -100000 - info.mate) : info.cp,
      scoreText: info.mate != null ? (info.mate > 0 ? "+M" + info.mate : "-M" + Math.abs(info.mate)) : ((info.cp >= 0 ? "+" : "") + (info.cp / 100).toFixed(2)),
      pv: sans.map((s) => s.san), pvText: formatPv(fen, sans.map((s) => s.san)),
      reason: stockfishReason(fen, sans, us), whiteScore, depth: info.depth,
    });
  }
  return { lines, depth: lines.length ? lines[0].depth : 0, stdWhite: null, moverIsUs: mover === us, sfWhite: lines.length ? lines[0].whiteScore : null };
}

function formatPv(fen, sans) {
  const c = new Chess(fen);
  let num = c.moveNumber();
  let turn = c.turn();
  const parts = [];
  sans.forEach((s, i) => {
    if (turn === "w") parts.push(num + ". " + s);
    else { parts.push(i === 0 ? num + "... " + s : s); num++; }
    turn = turn === "w" ? "b" : "w";
  });
  return parts.join(" ");
}

const PN = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const PV_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function stockfishReason(fen, sans) {
  const first = sans[0];
  const out = [];
  const c = new Chess(fen);
  for (const m of sans) c.move(m.san);
  if (c.isCheckmate()) out.push("checkmate");
  const count = (ch) => { let w = 0, b = 0; for (const row of ch.board()) for (const pc of row) if (pc && pc.type !== "k") { if (pc.color === "w") w += PV_VAL[pc.type]; else b += PV_VAL[pc.type]; } return { w, b }; };
  const b0 = count(new Chess(fen));
  const b1 = count(c);
  const mover = first.color;
  const diff = mover === "w" ? (b1.w - b0.w) - (b1.b - b0.b) : (b1.b - b0.b) - (b1.w - b0.w);
  if (first.promotion) out.push("promotes to " + PN[first.promotion]);
  if (first.captured) out.push("captures a " + PN[first.captured]);
  if (diff >= 1) out.push("wins material");
  if (first.san.includes("+")) out.push("gives check");
  if (first.flags.includes("k") || first.flags.includes("q")) out.push("castles");
  if ((first.piece === "n" || first.piece === "b") && first.from[1] === (mover === "w" ? "1" : "8")) out.push("develops a piece");
  if (!out.length) out.push("best normal move");
  return "Stockfish: " + out.slice(0, 3).join(", ");
}

function finishAnalysis(result, error, label) {
  state.analyzing = false;
  if (error) { setStatus(error); $("recommendations").innerHTML = '<li class="muted">' + escapeHtml(error) + "</li>"; window.__lastAnalysis = { error }; return; }
  if (result.fen && result.fen !== currentFen()) {
    console.warn("Dropped stale analysis for", result.fen, "current", currentFen());
    return;
  }
  result.lines = filterLegalLines(result.lines, currentFen());
  state.lastResult = result;
  const lines = result.lines || [];
  $("engineLabel").textContent = "· " + (label || pendingLabel || "Built-in goal engine");
  const us = sideToAnalyze();
  const noteList = (result.notes || []).slice();
  if (currentFen().split(" ")[1] !== us) noteList.unshift("It's " + (us === "w" ? "Black" : "White") + " to move, not " + (us === "w" ? "White" : "Black") + ". The arrows show the opponent's replies, scored for " + (us === "w" ? "White" : "Black") + "'s goal. Play the opponent's reply on the board to get your own move.");
  const notes = $("notes");
  notes.hidden = !noteList.length;
  notes.innerHTML = noteList.map((n) => "<div>" + escapeHtml(n) + "</div>").join("");
  const ol = $("recommendations");
  if (!lines.length) { ol.innerHTML = '<li class="muted">No legal moves.</li>'; }
  else {
    ol.innerHTML = lines.map((l, i) => {
      const score = l.scoreText ? l.scoreText : formatGoalScore(l.score);
      return '<li class="rec r' + (i + 1) + '" data-uci="' + l.uci + '"><span class="rank">' + (i + 1) + '</span><div><div><span class="san">' + escapeHtml(l.san) + '</span></div><div class="reason">' + escapeHtml(l.reason || "") + '</div><div class="pv">' + escapeHtml(l.pvText || "") + '</div></div><span class="score" title="Goal score">' + score + "</span></li>";
    }).join("");
    ol.querySelectorAll("li.rec").forEach((li) => li.addEventListener("click", () => playUci(li.dataset.uci)));
  }
  drawArrows(lines);
  updateEvalBar(result);
  updatePhase();
  const depthTxt = result.depth ? " depth " + result.depth : "";
  setStatus("Done." + depthTxt + (result.ms != null ? " (" + (result.ms / 1000).toFixed(1) + " s)" : "") + ". Analyzing for " + (us === "w" ? "White" : "Black") + ".");
  window.__lastAnalysis = { preset: state.presetId, lines, notes: noteList, fen: currentFen(), label: $("engineLabel").textContent, depth: result.depth, nps: result.nps || 0, nodes: result.nodes || 0, depthCustom: result.depthCustom || 0 };
  const live = $("liveSearch");
  if (live) {
    const nps = result.nps ? (result.nps >= 1000000 ? (result.nps / 1000000).toFixed(1) + "M" : Math.round(result.nps / 1000) + "k") : "";
    live.hidden = false;
    live.textContent = "depth " + (result.depth || 0) + (nps ? " | " + nps + " n/s" : "") + (result.depthCustom ? " | stalemate search depth " + result.depthCustom : "");
  }
  if (pendingPlayBest) { pendingPlayBest = false; }
}

function formatGoalScore(s) {
  if (s >= 900000) return "Top";
  if (s <= -900000) return "Worst";
  if (s > 500000) return "+M";
  if (s < -500000) return "-M";
  return (s > 0 ? "+" : "") + (s / 100).toFixed(2);
}

function updateEvalBar(result) {
  const white = $("evalWhite");
  const text = $("evalText");
  let pct = 50, label = "0.0";
  if (result) {
    if (result.sfWhite) {
      if (result.sfWhite.mate != null) { pct = result.sfWhite.mate > 0 ? 100 : 0; label = (result.sfWhite.mate > 0 ? "M" : "-M") + Math.abs(result.sfWhite.mate); }
      else { const cp = result.sfWhite.cp; pct = 50 + 50 * (2 / (1 + Math.exp(-cp / 400)) - 1); label = (cp > 0 ? "+" : "") + (cp / 100).toFixed(1); }
    } else if (result.stdWhite != null) {
      const cp = result.stdWhite;
      pct = 50 + 50 * (2 / (1 + Math.exp(-cp / 400)) - 1); label = (cp > 0 ? "+" : "") + (cp / 100).toFixed(1);
    }
  } else {
    label = "–";
  }
  pct = Math.max(0, Math.min(100, pct));
  white.style.height = pct + "%";
  text.textContent = label.replace("-", "−");
  const whiteAtBottom = state.orientation === "w";
  // label sits at the bottom of the bar; if that part is dark (black winning shown at bottom), use light text
  const bottomIsWhite = whiteAtBottom ? pct >= 10 : pct <= 90;
  text.classList.toggle("top", false);
  text.style.bottom = "";
  text.style.top = "";
  if (!bottomIsWhite) text.style.color = "#eee"; else text.style.color = "#111";
  $("evalBar").classList.toggle("flipped", state.orientation === "b");
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch])); }
function setStatus(t) { $("status").textContent = t; }

function playUci(uci) {
  if (!uci) return;
  const ok = commitMove(uci.slice(0, 2), uci.slice(2, 4), uci[4]);
  if (ok) syncBoard(true);
}

let pendingPlayBest = false;
function playBest() {
  const r = state.lastResult;
  if (!r || !r.lines || !r.lines.length) { setStatus("Wait for the analysis to finish, then press Play best move."); return; }
  playUci(r.lines[0].uci);
}

function positionChanged(force) {
  clearArrows();
  $("recommendations").innerHTML = '<li class="muted">Thinking…</li>';
  state.lastResult = null;
  window.__lastAnalysis = null;
  updatePhase();
  saveLastState();
  if (state.editor) return;
  if (state.auto || force) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => analyze(), 150);
  } else {
    stopAnalysis();
    setStatus("Position changed. Press Analyze.");
    $("recommendations").innerHTML = '<li class="muted">Press Analyze.</li>';
  }
}

function saveLastState() {
  try { localStorage.setItem(STATE_KEY, JSON.stringify({ side: state.side, sideUserChosen: state.sideUserChosen === true })); } catch (e) {}
}

// ------------------------------------------------------------------ help
function buildHelp() {
  const goalRows = PRESETS.filter((p) => p.group === "goal").map((p) => "<tr><td><b>" + p.name + "</b></td><td>" + p.help + "</td></tr>").join("");
  const funRows = PRESETS.filter((p) => p.group === "fun").map((p) => "<tr><td><b>" + p.name + "</b></td><td>" + p.help + "</td></tr>").join("");
  $("helpContent").innerHTML =
    "<h3>Use it with Duolingo Chess or any game</h3>" +
    "<ol>" +
    "<li>Look at your game and copy the position. If you have a FEN, paste it into the <b>Position (FEN)</b> box and press <b>Load</b>. If not, press <b>Setup</b>, place the pieces by tapping, choose who moves next, and press <b>Done</b>.</li>" +
    "<li>Leave <b>Analyze for</b> on <b>Side to move</b> so the arrows always show the next move for whoever is to move. You can also pick White or Black. Press <b>Flip</b> if you want your side at the bottom.</li>" +
    "<li>Tap a <b>goal preset</b>, for example “Max Queens / Promotions”.</li>" +
    "<li>Look at the arrows. The thick green arrow is the best move for that goal, then blue, then thin orange. Play the green move in your real game.</li>" +
    "<li>When your opponent replies, play that reply on this board too (drag the piece). New arrows appear for your next move.</li>" +
    "<li>Repeat until the game ends. <b>Undo</b> takes back a move if you make a mistake.</li>" +
    "</ol>" +
    "<h3>Goal presets</h3><table>" + goalRows + "</table>" +
    "<h3>Fun / Chaos presets</h3><table>" + funRows + "</table>" +
    "<h3>Tuning sliders</h3>" +
    "<ul>" +
    "<li><b>Piece values</b>: how much each piece is worth. Raise the queen value to protect or collect queens.</li>" +
    "<li><b>Own-material-loss penalty</b>: higher means it hates losing its own pieces more.</li>" +
    "<li><b>Promotion bonus</b>: higher means it tries harder to promote pawns.</li>" +
    "<li><b>Passed-pawn bonus</b>: higher means it pushes passed pawns more.</li>" +
    "<li><b>Queen-presence bonus / penalty</b>: positive keeps its queen, negative encourages getting rid of it.</li>" +
    "<li><b>King safety</b>, <b>Mobility</b>, <b>Aggression</b>: how much it cares about a safe king, active pieces, and attacking.</li>" +
    "<li><b>Risk tolerance</b>: 0 = very careful about hanging pieces, 100 = ignores danger.</li>" +
    "<li><b>Search depth / time</b>: higher is stronger but slower.</li>" +
    "<li>Moving an evaluation slider switches to <b>Custom</b> (or “modified”). Save it under <b>Saved presets</b>, or use Export / Import JSON to keep or share it.</li>" +
    "</ul>" +
    "<h3>Scores</h3>" +
    "<p>The number next to each move is the <b>goal score</b> for the chosen preset, from the point of view of the side being analyzed. Higher is better for that goal. For Standard Winning it is Stockfish's evaluation for the side to move. Fun presets can show very large scores because they chase unusual goals. The bar beside the board is a normal evaluation: the white part grows when White is better.</p>";
}

// ------------------------------------------------------------------ wiring
function init() {
  buildPresetButtons();
  buildSliders();
  buildPalette();
  buildHelp();
  renderSaved();

  $("btnFlip").onclick = () => {
    state.orientation = state.orientation === "w" ? "b" : "w";
    board.setOrientation(state.orientation === "w" ? COLOR.white : COLOR.black, true);
    if (state.lastResult) updateEvalBar(state.lastResult);
  };
  $("btnUndo").onclick = undo;
  $("btnRedo").onclick = redo;
  $("btnStart").onclick = () => {
    if (state.editor) { editorBoard = fenToGrid(START_FEN); $("editorTurn").value = "w"; ["WK", "WQ", "BK", "BQ"].forEach((k) => ($("castle" + k).checked = true)); editorRefresh(); return; }
    loadFen(START_FEN, true);
  };
  $("btnEditor").onclick = () => { if (state.editor) editorDone(); else setEditor(true); };
  $("btnEditorDone").onclick = editorDone;
  $("btnClearBoard").onclick = () => { editorBoard = fenToGrid("8/8/8/8/8/8/8/8 w - - 0 1"); editorRefresh(); };
  $("btnEditorStart").onclick = () => { editorBoard = fenToGrid(START_FEN); $("editorTurn").value = "w"; ["WK", "WQ", "BK", "BQ"].forEach((k) => ($("castle" + k).checked = true)); editorRefresh(); };
  $("editorTurn").onchange = editorRefresh;
  ["WK", "WQ", "BK", "BQ"].forEach((k) => ($("castle" + k).onchange = editorRefresh));
  $("btnPlayBest").onclick = playBest;
  $("btnAnalyze").onclick = () => analyze();
  $("btnReroll").onclick = () => analyze(Math.floor(Math.random() * 1e9));
  $("autoAnalyze").onchange = (e) => { state.auto = e.target.checked; };
  $("sideSelect").onchange = (e) => {
    state.side = e.target.value;
    state.sideUserChosen = true;
    if (state.side !== "auto" && state.orientation !== state.side) {
      state.orientation = state.side;
      board.setOrientation(state.orientation === "w" ? COLOR.white : COLOR.black, true);
    }
    positionChanged(true);
  };
  $("btnLoadFen").onclick = () => loadFen($("fenInput").value);
  $("fenInput").addEventListener("keydown", (e) => { if (e.key === "Enter") loadFen($("fenInput").value); });
  $("btnCopyFen").onclick = async () => {
    const fen = currentFen();
    try { await navigator.clipboard.writeText(fen); showMsg("fenMsg", "FEN copied.", "ok"); }
    catch (e) { $("fenInput").select(); try { document.execCommand("copy"); showMsg("fenMsg", "FEN copied.", "ok"); } catch (e2) { showMsg("fenMsg", "Copy failed. Select the text and copy it manually.", "err"); } }
  };
  $("btnResetSliders").onclick = () => { selectPreset(state.presetId); };
  $("btnSavePreset").onclick = savePreset;
  $("btnExport").onclick = exportPresets;
  $("btnImport").onclick = () => {
    const txt = $("jsonBox").value.trim();
    if (txt) importPresets(txt); else $("importFile").click();
  };
  $("importFile").onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { $("jsonBox").value = reader.result; importPresets(reader.result); };
    reader.readAsText(f);
  };
  $("btnHelp").onclick = () => {
    const h = $("helpPanel");
    h.open = !h.open;
    $("btnHelp").setAttribute("aria-expanded", h.open ? "true" : "false");
    if (h.open) h.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  try {
    const last = JSON.parse(localStorage.getItem(STATE_KEY) || "null");
    if (last && last.side && last.sideUserChosen) {
      state.side = last.side; $("sideSelect").value = last.side;
      if (last.side === "b") { state.orientation = "b"; board.setOrientation(COLOR.black, false); }
    }
  } catch (e) {}

  const phone = window.innerWidth <= 860 || (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  if (phone) { $("setDepth").value = "16"; $("setTime").value = "2.5"; $("setMpv").value = "16"; }
  const readSearch = () => {
    state.search.depth = Math.max(8, Math.min(30, parseInt($("setDepth").value, 10) || 0));
    state.search.time = Math.max(1, Math.min(20, parseFloat($("setTime").value) || 0));
    state.search.multipv = Math.max(3, Math.min(40, parseInt($("setMpv").value, 10) || 0));
  };
  ["setDepth", "setTime", "setMpv"].forEach((id) => $(id).addEventListener("change", () => { readSearch(); positionChanged(true); }));
  readSearch();

  syncBoard(false);
  selectPreset("standard");
  startStockfish();
  window.__cga = { state, analyze, loadFen, board, commitMove: (u) => { playUci(u); }, undo, redo };
}

init();

// Preset definitions: each preset is a set of evaluation weights plus optional rules.
// Weights are in centipawns (100 = one pawn).

export const DEFAULT_WEIGHTS = {
  p: 100, n: 320, b: 330, r: 500, q: 900,
  ownLoss: 1,          // own-material-loss penalty multiplier
  promotion: 0,        // promotion bonus
  passed: 20,          // passed-pawn bonus
  queenPresence: 0,    // queen-presence bonus (+) / penalty (-) per own queen
  kingSafety: 10,      // king safety weight
  mobility: 2,         // mobility weight
  aggression: 0,       // aggression / capture bonus
  risk: 50,            // risk tolerance (0 = very careful, 100 = ignore danger)
  depth: 4,            // search depth
  time: 2.5,           // search time in seconds
  // internal tuning knobs used by some presets (not shown as sliders)
  pawnKeep: 0, queenSac: false, queenSacPush: 0, defensive: false,
};

export const SLIDERS = [
  { key: "p", label: "Pawn value", min: 0, max: 300, step: 5 },
  { key: "n", label: "Knight value", min: 0, max: 800, step: 10 },
  { key: "b", label: "Bishop value", min: 0, max: 800, step: 10 },
  { key: "r", label: "Rook value", min: 0, max: 1200, step: 10 },
  { key: "q", label: "Queen value", min: 0, max: 2000, step: 10 },
  { key: "ownLoss", label: "Own-material-loss penalty (x)", min: 0, max: 10, step: 0.5 },
  { key: "promotion", label: "Promotion bonus", min: 0, max: 3000, step: 25 },
  { key: "passed", label: "Passed-pawn bonus", min: 0, max: 300, step: 5 },
  { key: "queenPresence", label: "Queen-presence bonus / penalty", min: -2000, max: 2000, step: 25 },
  { key: "kingSafety", label: "King safety", min: 0, max: 50, step: 1 },
  { key: "mobility", label: "Mobility", min: 0, max: 20, step: 1 },
  { key: "aggression", label: "Aggression / capture bonus", min: 0, max: 100, step: 1 },
  { key: "risk", label: "Risk tolerance", min: 0, max: 100, step: 1 },
  { key: "depth", label: "Search depth", min: 1, max: 6, step: 1 },
  { key: "time", label: "Search time (seconds)", min: 0.5, max: 10, step: 0.5 },
];

// Extra knobs that only some fun presets use
export const FUN_SLIDERS = [
  { key: "chaosN", label: "Chaos: number of candidate moves (N)", min: 2, max: 10, step: 1, presets: ["chaos"] },
  { key: "chaosTolerance", label: "Chaos: tolerance (centipawns)", min: 0, max: 600, step: 10, presets: ["chaos"] },
  { key: "tolerance", label: "Soundness tolerance (centipawns)", min: 0, max: 500, step: 10, presets: ["annoyance", "style"] },
];

const W = (o) => Object.assign({}, DEFAULT_WEIGHTS, o);

export const PRESETS = [
  {
    id: "standard", group: "goal", name: "Standard Winning", engine: "stockfish",
    short: "Normal best play, powered by Stockfish.",
    help: "Plays like a normal strong engine: it tries to win, using the Stockfish 19 engine (lite version). If Stockfish cannot start in your browser, the built-in engine plays normal best play instead.",
    weights: W({}),
  },
  {
    id: "maxqueens", group: "goal", name: "Max Queens / Promotions", engine: "goal",
    short: "Get as many queens as possible: push pawns, promote, keep pawns.",
    help: "Saves its pawns and tries to promote as many of them as possible to queens, without losing the game or its pieces. It keeps the game going so more pawns can become queens, and it does not chase checkmate while pawns can still promote. It only takes a mate when no pawns are left to promote, or when it must avoid danger. It will not walk into mate, and it avoids stalemating the opponent while pawns remain.",
    weights: W({ q: 1300, promotion: 1500, passed: 90, queenPresence: 500, ownLoss: 0.5, pawnKeep: 70, risk: 60 }),
  },
  {
    id: "nopieces", group: "goal", name: "Lose No Pieces", engine: "goal",
    short: "Keep every piece safe, even if it costs winning chances.",
    help: "Very heavy penalty for losing any of your own material and for leaving pieces hanging. It picks safe moves first, even at the cost of winning chances.",
    weights: W({ ownLoss: 8, risk: 0, kingSafety: 18, aggression: 0 }),
  },
  {
    id: "queensac", group: "goal", name: "Queen Sac then Hard Mode", engine: "goal",
    short: "Give the queen away early, then switch to full-strength winning play.",
    help: "While you still have your queen, it is rewarded for getting rid of it (a trade, or giving it away for any compensation, while not walking into mate). As soon as the queen is gone, it switches to full-strength winning play. The phase is shown above the recommendations.",
    weights: W({ queenSac: true, queenSacPush: 700, promotion: 0 }),
  },
  {
    id: "aggressive", group: "goal", name: "Aggressive Material Grab", engine: "goal",
    short: "Grab material and attack the enemy king.",
    help: "Rewards captures and material gains, and adds pressure on the enemy king. Accepts more risk than normal play.",
    weights: W({ p: 110, n: 340, b: 350, r: 530, q: 950, aggression: 70, risk: 80, ownLoss: 0.5, kingSafety: 6 }),
  },
  {
    id: "defensive", group: "goal", name: "Defensive / Fortress", engine: "goal",
    short: "King safety first, trade pieces when ahead, avoid risk.",
    help: "Rewards king safety and trading pieces when ahead, and penalizes risky or loose moves.",
    weights: W({ kingSafety: 35, risk: 10, ownLoss: 3, defensive: true, aggression: 0, mobility: 1 }),
  },
  {
    id: "custom", group: "goal", name: "Custom", engine: "goal",
    short: "Your own mix: every slider is yours to set.",
    help: "Starts from the current slider values. Move any slider to shape the evaluation yourself, then save it as your own preset.",
    weights: W({}),
  },

  // ---------------- Fun / Chaos ----------------
  {
    id: "queenhoarder", group: "fun", name: "Queen Hoarder Extreme", engine: "fun",
    short: "Only cares about how many queens it has. Will lose the game to get one more.",
    help: "The only goal is the number of queens on its side, including promotions. It ignores king safety and mate threats and will lose the game to get one more queen.",
    weights: W({ depth: 3 }),
  },
  {
    id: "chaos", group: "fun", name: "Chaos Mode", engine: "fun",
    short: "Picks randomly among the top N reasonable moves, favouring the weird ones. Reroll!",
    help: "Takes the top N moves (about 5, adjustable) that are within a tolerance of the best move, then picks one at random, weighted toward the least engine-like moves. Press Reroll to pick again.",
    weights: W({}), chaosN: 5, chaosTolerance: 150,
  },
  {
    id: "sacall", group: "fun", name: "Sacrifice Everything", engine: "fun",
    short: "Wants to lose its own material as fast as possible, queen and rooks first.",
    help: "Rewards losing its own material as fast as possible, queen and rooks first. Hanging pieces and moving into captures is good.",
    weights: W({ depth: 3 }),
  },
  {
    id: "stalemate", group: "fun", name: "Stalemate Hunter", engine: "fun",
    short: "Tries to stalemate: few opponent moves, no checks, no mates.",
    help: "Rewards positions where the opponent has few legal moves and is not in check. A stalemate for either side is a huge bonus, and checkmate for either side is heavily penalized.",
    weights: W({ depth: 3 }),
  },
  {
    id: "kingwalk", group: "fun", name: "King Walk", engine: "fun",
    short: "Moves the king whenever it can, marching it forward.",
    help: "Strongly prefers king moves, with a bonus for the distance the king travels and for its advancement. Other pieces move only if the king can't.",
    weights: W({ depth: 3 }),
  },
  {
    id: "pawnstorm", group: "fun", name: "Pawn Storm Only", engine: "fun",
    short: "Only pawn moves (falls back if no pawn can move).",
    help: "Hard filter: only pawn moves are allowed. If no legal pawn move exists, it falls back to the best-scoring legal move and says so.",
    weights: W({}),
  },
  {
    id: "underpromoter", group: "fun", name: "Underpromoter", engine: "fun",
    short: "Promotes to knight, bishop or rook, never to a queen.",
    help: "When promoting, always chooses a knight, bishop or rook (whichever is best) and never a queen. Otherwise plays normally, with a bonus for pushing pawns toward promotion.",
    weights: W({ promotion: 300, passed: 50 }),
  },
  {
    id: "copycat", group: "fun", name: "Copycat", engine: "fun",
    short: "Mirrors the opponent's last move.",
    help: "Mirrors the opponent's last move (same piece type, squares flipped to your side). If that is illegal, it chooses the closest analogue (same piece type, or same destination file or rank), otherwise plays normally. It needs the moves from the move list; with only a FEN it says there is no last move.",
    weights: W({}),
  },
  {
    id: "hoarder", group: "fun", name: "Maximum Material Hoarder", engine: "fun",
    short: "Never trades. Captures only when it clearly wins material.",
    help: "Never trades. Captures are allowed only when the expected net material gain is positive. Strongly penalizes exchanges and positions where its pieces can be traded off.",
    weights: W({}),
  },
  {
    id: "annoyance", group: "fun", name: "Annoyance Engine", engine: "fun",
    short: "Annoying but roughly sound: random checks, pins, rim knights, retreats.",
    help: "Bonus for unnecessary checks, pins, knights on the rim, pieces on odd squares, retreats, and moves that leave the opponent few good replies, while staying roughly sound (within a tolerance).",
    weights: W({}), tolerance: 100,
  },
  {
    id: "turtle", group: "fun", name: "Turtle", engine: "fun",
    short: "No piece goes past its own 4th rank. Compact and defensive.",
    help: "Hard filter: no piece may go past its own 4th rank (rank 4 for White, rank 5 for Black), plus a bonus for compact defense and staying close to the king. Falls back if no move stays inside.",
    weights: W({}),
  },
  {
    id: "berserker", group: "fun", name: "Berserker", engine: "fun",
    short: "Must capture whenever a capture is possible, even a bad one.",
    help: "If any capture is legal, it must capture. It chooses the best capture by evaluation, even when the capture is bad.",
    weights: W({}),
  },
  {
    id: "style", group: "fun", name: "Style Points", engine: "fun",
    short: "Flashy moves: checks, sacs, underpromotions, long moves, castling, en passant.",
    help: "Bonus for checks, sacrifices, underpromotions, long-distance moves, castling, en passant and discovered checks. Accepts being up to about 1.5 pawns worse (adjustable).",
    weights: W({}), tolerance: 150,
  },
  {
    id: "timewaster", group: "fun", name: "Time Waster", engine: "fun",
    short: "Quiet shuffles that drag the game out.",
    help: "Prefers moves that prolong the game. Avoids captures, checks, mates and pawn moves (because of the 50-move rule), and makes quiet shuffles while staying safe.",
    weights: W({ depth: 3 }),
  },
  {
    id: "drawish", group: "fun", name: "Drawish", engine: "fun",
    short: "Heads for a draw: repetitions, simplification, balanced positions.",
    help: "Prefers repetitions (using the move history), simplification, opposite-colored bishops, symmetrical pawns, and an evaluation near 0. Gives a bonus for a claimable draw.",
    weights: W({ depth: 3 }),
  },
];

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || PRESETS[0];
}

# Chess Goal Analyzer

A chess analysis board, similar to the Lichess analysis board, where **you choose the goal**. Pick a preset such as "Max Queens / Promotions" or "Lose No Pieces", and the top 3 moves for that goal are drawn as arrows on the board.

It is a plain web page: HTML, CSS and JavaScript only. There is no backend, no build step, and nothing is loaded from other websites. It works on GitHub Pages and Vercel, on a computer or a phone.

## Use it with Duolingo Chess (or any game)

1. **Copy the position.** If your game gives you a FEN (a text code for a position), paste it into the **Position (FEN)** box and press **Load**. If not, press **Setup**, tap a piece in the palette, then tap squares to place it. Choose who moves next, then press **Done**.
2. **Choose your side** in **Analyze for**: White or Black. The board flips to put your side at the bottom. (**Flip** turns it back.)
3. **Tap a preset**, for example **Max Queens / Promotions**.
4. **Look at the arrows.** The thick green arrow is the best move for your goal, blue is second, and thin orange is third. The list under the board explains each move. Play the green move in your real game.
5. **Play your opponent's reply** on this board too, by dragging the piece. New arrows appear for your next move.
6. Repeat until the game ends. **Undo** takes back a move if you make a mistake. Tap a move in the **Moves** list to jump back to that point.

Tip: if it says "It's Black to move, not White", the arrows show the opponent's replies. Play the opponent's move on the board and you will get your own suggestion.

## Goal presets

| Preset | What it does |
|---|---|
| Standard Winning | Normal best play, using the Stockfish 19 engine (lite version). |
| Max Queens / Promotions | Saves its pawns and promotes as many as possible to queens, without losing the game or pieces. Keeps the game going to farm queens instead of chasing checkmate while pawns can still promote. Takes mate only when no pawns remain or to avoid danger, and does not walk into mate. |
| Lose No Pieces | Very heavy penalty for losing any of your own material and for leaving pieces hanging. Safe moves first, even at the cost of winning chances. |
| Queen Sac then Hard Mode | While you still have your queen, it tries to get rid of it (trade it or give it away for compensation) without walking into mate. Once the queen is gone, it switches to full-strength winning play. The current phase is shown above the recommendations. |
| Aggressive Material Grab | Rewards captures and material gains, plus pressure on the enemy king. |
| Defensive / Fortress | Rewards king safety and trading pieces when ahead, and penalizes risky moves. |
| Custom | Your own mix of all the sliders. |

## Fun / Chaos presets

| Preset | What it does |
|---|---|
| Queen Hoarder Extreme | The only goal is the number of queens on its side, including promotions. It ignores king safety and mate threats and will lose the game to get one more queen. |
| Chaos Mode | Takes the top N moves (about 5, adjustable) within a tolerance and picks randomly, weighted toward the least engine-like ones. Press **Reroll** to pick again. |
| Sacrifice Everything | Rewards losing its own material as fast as possible, queen and rooks first. Hanging pieces and moving into captures is good. |
| Stalemate Hunter | Rewards positions where the opponent has few legal moves and is not in check. A stalemate for either side is a huge bonus, and checkmate for either side is heavily penalized. |
| King Walk | Strongly prefers king moves, with a bonus for the distance the king travels and for its advancement. Other pieces move only if the king can't. |
| Pawn Storm Only | Hard filter: pawn moves only. If there is no legal pawn move, it falls back to the best normal move and says so. |
| Underpromoter | When promoting, always chooses a knight, bishop or rook (whichever is best) and never a queen. Otherwise plays normally, with a bonus for pushing toward promotion. |
| Copycat | Mirrors the opponent's last move (squares flipped to your side, same piece type). If that is illegal, it picks the closest analogue (same piece type, or same destination file or rank), otherwise plays normally. It uses the Moves list, so if you only pasted a FEN it says there is no last move. |
| Maximum Material Hoarder | Never trades. Allows captures only when the expected net material gain is positive, and penalizes exchanges and positions where its pieces can be traded off. |
| Annoyance Engine | Bonus for unnecessary checks, pins, knights on the rim, pieces on odd squares, retreats, and moves that leave the opponent few good replies, while staying roughly sound (within a tolerance). |
| Turtle | Hard filter: no piece may go past its own 4th rank (rank 4 for White, rank 5 for Black), plus a bonus for compact defense. Falls back if no move stays inside. |
| Berserker | If any capture is legal, it must capture. It picks the best capture, even if the capture is bad. |
| Style Points | Bonus for checks, sacrifices, underpromotions, long-distance moves, castling, en passant and discovered checks. Accepts being up to about 1.5 pawns worse (adjustable). |
| Time Waster | Prefers moves that prolong the game. Avoids captures, checks, mates and pawn moves (because of the 50-move rule), and makes quiet shuffles while staying safe. |
| Drawish | Prefers repetitions (using the move history), simplification, opposite-colored bishops, symmetrical pawns, and an evaluation near 0. Gives a bonus for a claimable draw. |

## Tuning sliders

Open **Tune the evaluation**. The sliders are visible for every preset. Moving an evaluation slider marks the preset as **modified** and re-ranks the Stockfish candidates with your slider values.

- **Piece values** (pawn, knight, bishop, rook, queen): how much each piece is worth.
- **Own-material-loss penalty**: higher means it hates losing its own pieces more.
- **Promotion bonus**: higher means it tries harder to promote.
- **Passed-pawn bonus**: higher means it pushes passed pawns more.
- **Queen-presence bonus / penalty**: positive keeps its queen, negative encourages getting rid of it.
- **King safety**, **Mobility**, **Aggression / capture bonus**: how much it cares about each.
- **Risk tolerance**: 0 = very careful about hanging pieces, 100 = ignores danger.
- **Search depth** and **Search time**: higher is stronger but slower.
- **Depth**, **Time (s)** and **MultiPV** next to Analyze set how deep Stockfish searches, how long it may think, and how many candidate moves it compares. Defaults: depth 18, 4 seconds and MultiPV 24 on desktop; depth 16, 2.5 seconds and MultiPV 16 on phones.
- Fun presets add their own knobs: Chaos N and tolerance, and the soundness tolerance for Annoyance and Style Points.

**Saved presets:** type a name and press **Save**. Saved presets stay in your browser (localStorage). **Export JSON** downloads them and shows the JSON in the box. To import, paste JSON into the box and press **Import JSON**, or press Import with an empty box to choose a file.

## Scores

The number next to each move is the **goal score** for the chosen preset, from the point of view of the side being analyzed. Higher is better for that goal. For Standard Winning it is Stockfish's evaluation for the side to move (+1.00 means about one pawn better). Fun presets can show very large scores because they chase unusual goals. The bar beside the board is a normal evaluation: the white part grows when White is better.

## Put it online for free

### Option A: GitHub Pages (upload in the browser, no tools)

1. Unzip the site zip on your computer so you can see index.html and the folders css, js and vendor.
2. Sign in at https://github.com and click **+** (top right), then **New repository**.
3. Name it chess-goal-analyzer, choose **Public**, and click **Create repository**.
4. Click **Add file**, then **Upload files**.
5. Drag index.html, README.md, and the css, js and vendor folders into the upload area. Also include .nojekyll (on a Mac press Cmd+Shift+. to see hidden files; on Windows turn on "Hidden items" in the View menu). If you can't upload .nojekyll, create it later: **Add file**, **Create new file**, type .nojekyll, and click **Commit changes**.
6. Click **Commit changes**.
7. Open the repository's **Settings** tab, then **Pages** in the left menu.
8. Under **Build and deployment**, set **Source** to **Deploy from a branch**, **Branch** to **main** and folder **/ (root)**, then click **Save**.
9. Wait a minute and refresh. Your site is at https://aidenrichtwitter-glitch.github.io/chess-goal-analyzer/

Every file is plain text, so the site can also be uploaded by tools that push text files.

### Option B: Vercel

1. Do Option A steps 1-6 first so the files are in a GitHub repository.
2. Sign in at https://vercel.com with GitHub, click **Add New...**, then **Project**.
3. Find chess-goal-analyzer and click **Import**.
4. Leave the settings as they are (Framework Preset: **Other**, no build command) and click **Deploy**.
5. Vercel gives you a link like https://chess-goal-analyzer.vercel.app

Alternative without GitHub, using the Vercel command line (needs Node.js installed):

1. Open a terminal in the unzipped folder.
2. Run: npx vercel
   Answer the questions (log in if asked, accept the defaults).
3. Run: npx vercel --prod
   to publish it.

No vercel.json is needed.

### Open it on your own computer

Double-clicking index.html may not work because browsers block background workers for local files. Instead, open a terminal in the folder, run: python3 -m http.server 8000
and visit http://localhost:8000

## Files

- index.html: the page (piece images are included inside it)
- css/style.css: styling, dark theme
- js/app.js: board, controls, presets, saved presets
- js/presets.js: preset definitions and slider ranges
- js/engine.js: earlier built-in goal-aware search, kept as a fallback
- js/fast-engine.js: faster built-in engine (0x88, transposition table, pruning) used when Stockfish cannot run and for forced-stalemate search
- js/rerank.js: re-ranks Stockfish candidates with each preset's goal
- js/fun.js: Fun / Chaos preset rules
- js/engine-worker.js: runs the built-in engine in the background so the page doesn't freeze
- vendor/chess.js/chess.js: chess rules (chess.js 1.4.0, BSD-2-Clause)
- vendor/cm-chessboard/cm-chessboard.bundle.js: board, arrows and markers (cm-chessboard 8.15.8, MIT; piece graphics CC BY-SA 3.0, Wikimedia Commons / Cburnett)
- vendor/stockfish/stockfish-lite-single-embedded.js: Stockfish 19 lite, single-threaded (GPLv3), with its engine data embedded as text so no binary file is needed
- vendor/stockfish/COPYING.txt: GPLv3 license text for Stockfish
- .nojekyll: tells GitHub Pages to serve the files as they are

## Engine approach

- **Every preset** uses Stockfish 19 lite (single-threaded) by default. It does not need special server headers, so it works on GitHub Pages. The WebAssembly data is embedded as base64 text inside the .js file, so the site has no binary files.
- Standard Winning plays Stockfish's best moves. Goal and fun presets re-rank Stockfish's MultiPV candidates with a goal score: Stockfish's evaluation plus goal terms measured on the position after the move and along each candidate's principal variation (material lost or won, queens and promotions, king moves, checks, captures, repetitions, opponent mobility).
- Hard-rule presets (Pawn Storm Only, Turtle, Berserker, King Walk, Underpromoter) use Stockfish searchmoves so the deep search only considers allowed moves. Copycat puts the mirror move first when it is legal and shows its evaluation.
- Stalemate Hunter also runs the built-in engine with a stalemate evaluation to look for forced stalemates.
- The label next to Recommended moves says which engine was used: engine Stockfish, engine Stockfish + goal, engine Stockfish + goal (searchmoves), or engine custom if Stockfish cannot start.
- Results stream while the search deepens: the live line shows depth, nodes per second and evaluation, and the arrows update.
- The built-in JavaScript engine is the fallback. It uses a 0x88 board, a transposition table, null-move pruning, late move reductions, killer and history ordering, aspiration windows and check extensions.
- Both engines run in Web Workers in the background.
- Multi-threaded Stockfish is not used. GitHub Pages cannot send the cross-origin isolation headers it needs, and a service-worker shim would reload the page and is not reliable enough for this text-only site. The single-threaded engine already reaches about depth 18 in a few seconds.

## Limitations

- At the default settings Stockfish usually reaches about depth 16-18. The built-in fallback engine reaches about depth 7-10 in a few seconds, versus depth 2-4 before this update.
- Goal re-ranking follows Stockfish's principal variations. A goal that depends on a line Stockfish would not play can be missed if that line is not among the MultiPV candidates.
- On a phone, swiping on the board scrolls the page. To drag a piece, hold it briefly (about a sixth of a second) and then drag. Tapping a piece and then its destination still works.
- Choosing a preset scrolls back so the whole board is visible.
- Copycat and Drawish use the Moves list. If you paste a FEN or use Setup, there is no earlier history.
- Fun presets are for fun. Their scores are not normal chess evaluations.

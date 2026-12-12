// Config stuff
const BOARD_CONFIG = {
    rows: 8,
    columns: 8,
    minesCount: 10
};
const RISKY_TILE_CONFIG = {
    // Minimum nearby bombs required to qualify as a risky tile. 3, 4, and 5+ nearby bombs all reward risk; 4 and 5+ give massive bonuses.
    // Change to 4 if 4+ bomb tiles to count.
    threshold: 3,
    // Risky score payout table by adjacent mine count
    payouts: {
        3: 3,    // Moderate risk (3 bombs nearby)
        4: 10,   // High risk (4 bombs nearby)
        5: 25,   // Extreme risk (5 bombs nearby)
        6: 50,   // Jackpot (6 bombs nearby)
        7: 75,   // Mega Jackpot (7 bombs nearby)
        8: 100   // Ultimate Jackpot (8 bombs nearby)
    }
};

const IMAGE_ASSETS = {
    tileHidden: "",  
    tileRevealed: "",   
    flag: "",         
    mine: "",           
    mineExploded: "",  
    riskyTileBadge: "",  
    flagButtonIcon: "", 
    trophyVictory: "", 
    gambleIcon: ""   
};

const SOUND_ASSETS = {
    tileSelect: "",      
    riskyTile: "",        
    tileFlag: "",        
    victory: "",  
    mineExplosion: "" 
};

// When SOUND_ASSETS[key] is "", plays a subtle Web Audio API placeholder tone.
// Set to false if you want silence until you add your own sound files.
const USE_SYNTH_SOUND_FALLBACK = true;


// Game State:
const HIGH_STAKES_MULTIPLIER = 2;
const METRICS_STORAGE_KEY = "riskyMinesweeperMetrics_v1";

let board = [];
let rows = 8;
let columns = 8;

let minesCount = 10;
let minesLocation = []; // "2-2", "3-4", "2-1"

let tilesClicked = 0; //goal to click all tiles except the ones containing mines
let flagEnabled = false;

let gameOver = false;

// Gambling & Score state
let riskyTilesCount = 0; // Count of risky tiles uncovered this round
let riskyScore = 0;      // Score value accumulated from risky tiles
let totalScore = 0;      // riskyScore + tilesClicked
let highStakesMode = false;
// Audio state
let soundEnabled = true;
let audioContext = null;
// Persistent session metrics (survive across New Game rounds)
let sessionMetrics = {
    successCount: 0,
    failCount: 0,
    lastCompletionTimestamp: "Not yet completed"
};

window.onload = function () {
    loadSessionMetrics();
    bindUIEvents();
    renderStaticAssetPlaceholders();
    startGame();
};
// Refresh prevention: warns the player before reloading or closing
// whenever they have board progress so they do not lose their round.
window.addEventListener("beforeunload", function (event) {
    if (hasActiveProgress()) {
        event.preventDefault();
        // Required by standard browsers to trigger the confirmation dialog
        event.returnValue = "";
    }
});
function hasActiveProgress() {
    return tilesClicked > 0 || flagsPlaced > 0 || gameOver;
}
function bindUIEvents() {
    document.getElementById("flag-button").addEventListener("click", setFlag);
    document.getElementById("gamble-button").addEventListener("click", toggleGambleMode);
    document.getElementById("sound-button").addEventListener("click", toggleSound);
    document.getElementById("reset-button").addEventListener("click", resetGame);
    document.getElementById("reset-stats-button").addEventListener("click", resetSessionMetrics);
}

// please dont touch this gabriel
function setMines() {
    let minesLeft = minesCount;
    while (minesLeft > 0) { 
        let r = Math.floor(Math.random() * rows);
        let c = Math.floor(Math.random() * columns);
        let id = r.toString() + "-" + c.toString();

        if (!minesLocation.includes(id)) {
            minesLocation.push(id);
            minesLeft -= 1;
        }
    }
}


function startGame() {
    document.getElementById("mines-count").innerText = minesCount;
    setMines();

    const boardElement = document.getElementById("board");
    boardElement.innerHTML = "";
    board = [];

    // Populate the board grid
    for (let r = 0; r < rows; r++) {
        let row = [];
        for (let c = 0; c < columns; c++) {
            let tile = document.createElement("div");
            tile.id = r.toString() + "-" + c.toString();
            tile.dataset.flagged = "false";

            applyTileBackground(tile, false);

            tile.addEventListener("click", clickTile);
            tile.addEventListener("contextmenu", rightClickTile);

            boardElement.append(tile);
            row.push(tile);
        }
        board.push(row);
    }

    updateScoreUI();
    updateMetricsUI();
    updateControlsUI();
}

function resetGame() {
    tilesClicked = 0;
    flagsPlaced = 0;
    riskyTilesCount = 0;
    riskyScore = 0;
    totalScore = 0;
    flagEnabled = false;
    gameOver = false;

    document.getElementById("flag-button").style.backgroundColor = "lightgray";
    document.getElementById("result-screen").classList.add("hidden");
    document.getElementById("result-screen").classList.remove("victory-theme", "bust-theme");
    showStatusMessage("New round started! Uncover tiles or gamble on high-mine zones.");

    startGame();
}

// Guarantees the player's very first click of a round never hits a mine
function relocateMineFromFirstClick(clickedId) {
    const index = minesLocation.indexOf(clickedId);
    if (index === -1) {
        return;
    }

    minesLocation.splice(index, 1);

    while (minesLocation.length < minesCount) {
        let r = Math.floor(Math.random() * rows);
        let c = Math.floor(Math.random() * columns);
        let candidateId = r.toString() + "-" + c.toString();

        if (candidateId !== clickedId && !minesLocation.includes(candidateId)) {
            minesLocation.push(candidateId);
        }
    }
}

/* =========================================================
   6. PLAYER CONTROLS & TILE CLICK HANDLERS
   ========================================================= */
function setFlag() {
    if (flagEnabled) {
        flagEnabled = false;
        document.getElementById("flag-button").style.backgroundColor = "lightgray";
    } else {
        flagEnabled = true;
        document.getElementById("flag-button").style.backgroundColor = "darkgray";
    }
}

function toggleGambleMode() {
    // Lock gamble stakes once the first tile has been uncovered so players cannot toggle mid-round
    if (tilesClicked > 0 || gameOver) {
        showStatusMessage("Start a New Game to change High-Stakes Gamble mode.");
        return;
    }

    highStakesMode = !highStakesMode;
    updateControlsUI();
    showStatusMessage(
        highStakesMode
            ? "🎲 High-Stakes ON! Risky tiles pay 2x, but hitting a mine busts your score to 0."
            : "Standard Stakes ON. Risky tiles award normal bonus points."
    );
}

function toggleSound() {
    soundEnabled = !soundEnabled;
    updateControlsUI();
}

function rightClickTile(event) {
    event.preventDefault();
    if (gameOver || this.classList.contains("tile-clicked")) {
        return;
    }
    toggleTileFlag(this);
}

function clickTile() {
    if (gameOver || this.classList.contains("tile-clicked")) {
        return;
    }

    let tile = this;

    // Flag placement mode
    if (flagEnabled) {
        toggleTileFlag(tile);
        return;
    }

    // Prevent accidentally clicking a tile the player already flagged
    if (isTileFlagged(tile)) {
        return;
    }

    // First-click protection: relocate mine if the very first click lands on one
    if (tilesClicked === 0 && minesLocation.includes(tile.id)) {
        relocateMineFromFirstClick(tile.id);
    }

    // Check if the player hit a mine
    if (minesLocation.includes(tile.id)) {
        handleGameOver(tile);
        return;
    }

    // Safe tile uncovered: track risky tiles before & after flood-fill
    let riskyCountBefore = riskyTilesCount;
    let riskyScoreBefore = riskyScore;

    let coords = tile.id.split("-"); // "0-0" -> ["0", "0"]
    let r = parseInt(coords[0], 10);
    let c = parseInt(coords[1], 10);

    checkMine(r, c);

    // Update live score: Risky Points + Total Tiles Uncovered = Score
    totalScore = riskyScore + tilesClicked;
    updateScoreUI();
    updateControlsUI();

    if (!gameOver) {
        if (riskyTilesCount > riskyCountBefore) {
            let gainedPoints = riskyScore - riskyScoreBefore;
            playSound("riskyTile");
            showStatusMessage("🎰 Risky Hit! +" + gainedPoints + " gamble points added to your pot!");
        } else {
            playSound("tileSelect");
            showStatusMessage("Safe tile uncovered. Keep pushing your luck!");
        }
    }
}

function revealMines() {
    for (let r= 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            let tile = board[r][c];
            if (minesLocation.includes(tile.id)) {
                tile.innerText = "💣";
                tile.style.backgroundColor = "red";                
            }
        }
    }
}


function getRiskyTilePoints(minesFound) {
    if (RISKY_TILE_CONFIG.payouts[minesFound] !== undefined) {
        return RISKY_TILE_CONFIG.payouts[minesFound];
    }
    return minesFound >= 6 ? 50 : 0;
}

function applyRiskyTileReward(tile, minesFound) {
    const multiplier = highStakesMode ? HIGH_STAKES_MULTIPLIER : 1;
    const pointsAwarded = getRiskyTilePoints(minesFound) * multiplier;

    riskyTilesCount += 1;
    riskyScore += pointsAwarded;

    // Visual highlight for risky tiles (extra glow for 4+ and 5+ nearby bombs)
    tile.classList.add("tile-risky");
    if (minesFound >= 4) {
        tile.classList.add("tile-risky-high");
    }

    // Optional corner badge image if user configured IMAGE_ASSETS.riskyTileBadge
    if (IMAGE_ASSETS.riskyTileBadge.trim() !== "") {
        const badge = document.createElement("img");
        badge.src = IMAGE_ASSETS.riskyTileBadge;
        badge.alt = "Risky Tile";
        badge.className = "risky-badge-icon";
        badge.onerror = function () {
            badge.remove();
        };
        tile.appendChild(badge);
    }
}

/* =========================================================
   8. VICTORY & GAME OVER OUTCOMES
   ========================================================= */
function handleVictory() {
    gameOver = true;
    totalScore = riskyScore + tilesClicked;

    const completedAt = formatTimestamp(new Date());
    sessionMetrics.successCount += 1;
    sessionMetrics.lastCompletionTimestamp = completedAt + " (Cleared)";
    saveSessionMetrics();

    document.getElementById("mines-count").innerText = "Cleared";
    playSound("victory");

    updateScoreUI();
    updateMetricsUI();
    updateControlsUI();

    showStatusMessage("🏆 Board Cleared! You locked in " + totalScore + " total points!");
    showResultScreen(true, completedAt, riskyScore);
}

function handleGameOver(triggeredTile) {
    gameOver = true;
    revealMines(triggeredTile);

    // Gambling bust: hitting a mine forfeits the unbanked risky gamble points
    const forfeitedRiskyPoints = riskyScore;
    riskyScore = 0;
    totalScore = highStakesMode ? 0 : tilesClicked;

    const completedAt = formatTimestamp(new Date());
    sessionMetrics.failCount += 1;
    sessionMetrics.lastCompletionTimestamp = completedAt + " (Failed)";
    saveSessionMetrics();

    playSound("mineExplosion");

    updateScoreUI();
    updateMetricsUI();
    updateControlsUI();

    showStatusMessage("💥 BOOM! Hit a mine and busted " + forfeitedRiskyPoints + " risky gamble points!");
    showResultScreen(false, completedAt, forfeitedRiskyPoints);
}

function revealMines(triggeredTile) {
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            let tile = board[r][c];
            if (minesLocation.includes(tile.id)) {
                tile.classList.add("tile-mine-exploded");
                tile.style.backgroundColor = "red";

                if (triggeredTile && tile.id === triggeredTile.id) {
                    const explodedAsset = IMAGE_ASSETS.mineExploded || IMAGE_ASSETS.mine;
                    renderAssetOrEmoji(tile, explodedAsset, "💥", "custom-asset-icon");
                } else {
                    renderAssetOrEmoji(tile, IMAGE_ASSETS.mine, "💣", "custom-asset-icon");
                }
            }
        }
    }
}

function checkMine(r, c) {
    if (r < 0 || r >= rows || c < 0 || c >= columns) {
        return;
    }
    if (board[r][c].classList.contains("tile-clicked")) {
        return;
    }

    board[r][c].classList.add("tile-clicked");
    tilesClicked += 1;

    let minesFound = 0;

    //top 3
    minesFound += checkTile(r-1, c-1);      //top left
    minesFound += checkTile(r-1, c);        //top 
    minesFound += checkTile(r-1, c+1);      //top right

    //left and right
    minesFound += checkTile(r, c-1);        //left
    minesFound += checkTile(r, c+1);        //right

    //bottom 3
    minesFound += checkTile(r+1, c-1);      //bottom left
    minesFound += checkTile(r+1, c);        //bottom 
    minesFound += checkTile(r+1, c+1);      //bottom right

    if (minesFound > 0) {
        board[r][c].innerText = minesFound;
        board[r][c].classList.add("x" + minesFound.toString());
    }
    else {
        board[r][c].innerText = "";
        
        //top 3
        checkMine(r-1, c-1);    //top left
        checkMine(r-1, c);      //top
        checkMine(r-1, c+1);    //top right

        //left and right
        checkMine(r, c-1);      //left
        checkMine(r, c+1);      //right

        //bottom 3
        checkMine(r+1, c-1);    //bottom left
        checkMine(r+1, c);      //bottom
        checkMine(r+1, c+1);    //bottom right
    }

    if (tilesClicked == rows * columns - minesCount) {
        document.getElementById("mines-count").innerText = "Cleared";
        gameOver = true;
    }
}

function checkTile(r, c) {
    if (r < 0 || r >= rows || c < 0 || c >= columns) {
        return 0;
    }
    if (minesLocation.includes(r.toString() + "-" + c.toString())) {
        return 1;
    }
    return 0;
}
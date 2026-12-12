// Config stuff
const BOARD_CONFIG = {
    rows: 8,
    columns: 8,
    minesCount: 10
};

const RISKY_TILE_CONFIG = {
    // Minimum nearby bombs required to qualify as a risky tile. Set to 3, 4, and 5+ nearby bombs all reward risk; 4 and 5+ give massive bonuses. Change to 4 if you only want 4+ bomb tiles to count.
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

const HIGH_STAKES_MULTIPLIER = 2;
const METRICS_STORAGE_KEY = "riskyMinesweeperMetrics_v1";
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

const USE_SYNTH_SOUND_FALLBACK = true;

// Game State:
let board = [];
let rows = BOARD_CONFIG.rows;
let columns = BOARD_CONFIG.columns;

let minesCount = BOARD_CONFIG.minesCount;
let minesLocation = []; // e.g. ["2-2", "3-4", "2-1"]

let tilesClicked = 0;   // Total safe tiles uncovered in the current round
let flagsPlaced = 0;    // Current number of flagged tiles on the board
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

// to prevent refreshes
window.onload = function () {
    loadSessionMetrics();
    bindUIEvents();
    renderStaticAssetPlaceholders();
    startGame();
};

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
    minesLocation = [];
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

// Player controls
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

function toggleTileFlag(tile) {
    if (isTileFlagged(tile)) {
        setTileFlagged(tile, false);
    } else {
        setTileFlagged(tile, true);
    }
    playSound("tileFlag");
}

function isTileFlagged(tile) {
    return tile.dataset.flagged === "true";
}

function setTileFlagged(tile, shouldFlag) {
    if (shouldFlag && !isTileFlagged(tile)) {
        tile.dataset.flagged = "true";
        flagsPlaced += 1;
        renderAssetOrEmoji(tile, IMAGE_ASSETS.flag, "🚩", "custom-asset-icon");
    } else if (!shouldFlag && isTileFlagged(tile)) {
        tile.dataset.flagged = "false";
        flagsPlaced = Math.max(0, flagsPlaced - 1);
        tile.innerHTML = "";
    }

    if (!gameOver) {
        document.getElementById("mines-count").innerText = minesCount - flagsPlaced;
    }
}

//  mine checking
function checkMine(r, c) {
    if (r < 0 || r >= rows || c < 0 || c >= columns) {
        return;
    }

    let tile = board[r][c];
    if (tile.classList.contains("tile-clicked")) {
        return;
    }

    // Clear any flag if flood-fill safely uncovers this tile
    if (isTileFlagged(tile)) {
        setTileFlagged(tile, false);
    }

    tile.classList.add("tile-clicked");
    applyTileBackground(tile, true);
    tilesClicked += 1;

    let minesFound = 0;

    // Top 3 neighbors
    minesFound += checkTile(r - 1, c - 1);
    minesFound += checkTile(r - 1, c);
    minesFound += checkTile(r - 1, c + 1);

    // Left and right neighbors
    minesFound += checkTile(r, c - 1);
    minesFound += checkTile(r, c + 1);

    // Bottom 3 neighbors
    minesFound += checkTile(r + 1, c - 1);
    minesFound += checkTile(r + 1, c);
    minesFound += checkTile(r + 1, c + 1);

    if (minesFound > 0) {
        tile.innerText = minesFound;
        tile.classList.add("x" + minesFound.toString());

        // Gambling reward for uncovering risky high-number tiles
        if (minesFound >= RISKY_TILE_CONFIG.threshold) {
            applyRiskyTileReward(tile, minesFound);
        }
    } else {
        tile.innerText = "";

        // Flood-fill empty neighbors
        checkMine(r - 1, c - 1);
        checkMine(r - 1, c);
        checkMine(r - 1, c + 1);

        checkMine(r, c - 1);
        checkMine(r, c + 1);

        checkMine(r + 1, c - 1);
        checkMine(r + 1, c);
        checkMine(r + 1, c + 1);
    }

    // Check Victory condition (guard with !gameOver so recursion triggers victory only once)
    if (!gameOver && tilesClicked === rows * columns - minesCount) {
        handleVictory();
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

// Victory and game over stuff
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

// SFX, image, and a bunch of other asset variables
function renderStaticAssetPlaceholders() {
    const flagBtn = document.getElementById("flag-button");
    renderAssetOrEmoji(flagBtn, IMAGE_ASSETS.flagButtonIcon, "🚩", "ui-asset-icon");

    const gambleIconEl = document.getElementById("gamble-icon");
    renderAssetOrEmoji(gambleIconEl, IMAGE_ASSETS.gambleIcon, "🎲", "ui-asset-icon");
}

function renderAssetOrEmoji(element, imagePath, fallbackEmoji, cssClass) {
    const trimmedPath = (imagePath || "").trim();
    element.innerHTML = "";

    if (trimmedPath !== "") {
        const img = document.createElement("img");
        img.src = trimmedPath;
        img.alt = fallbackEmoji;
        img.className = cssClass;
        img.onerror = function () {
            element.innerHTML = "";
            element.textContent = fallbackEmoji;
        };
        element.appendChild(img);
    } else {
        element.textContent = fallbackEmoji;
    }
}

function applyTileBackground(tile, isRevealed) {
    const bgPath = isRevealed
        ? IMAGE_ASSETS.tileRevealed.trim()
        : IMAGE_ASSETS.tileHidden.trim();

    if (bgPath !== "") {
        tile.style.backgroundImage = "url('" + bgPath + "')";
    } else {
        tile.style.backgroundImage = "";
    }
}

function playSound(soundKey) {
    if (!soundEnabled) {
        return;
    }

    const soundPath = (SOUND_ASSETS[soundKey] || "").trim();
    if (soundPath !== "") {
        try {
            const audio = new Audio(soundPath);
            audio.play().catch(function () {
                // Fallback gently if audio file fails to load or autoplay is blocked
                if (USE_SYNTH_SOUND_FALLBACK) {
                    playSynthFallback(soundKey);
                }
            });
            return;
        } catch (err) {
            // Fall through to synth fallback below
        }
    }

    if (USE_SYNTH_SOUND_FALLBACK) {
        playSynthFallback(soundKey);
    }
}

function playSynthFallback(soundKey) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) {
            return;
        }
        if (!audioContext) {
            audioContext = new AudioCtx();
        }
        if (audioContext.state === "suspended") {
            audioContext.resume();
        }

        const now = audioContext.currentTime;
        const osc = audioContext.createOscillator();
        const gain = audioContext.createGain();
        osc.connect(gain);
        gain.connect(audioContext.destination);

        if (soundKey === "tileSelect") {
            osc.type = "sine";
            osc.frequency.setValueAtTime(520, now);
            gain.gain.setValueAtTime(0.06, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
            osc.start(now);
            osc.stop(now + 0.08);
        } else if (soundKey === "riskyTile") {
            osc.type = "triangle";
            osc.frequency.setValueAtTime(587, now);
            osc.frequency.setValueAtTime(880, now + 0.07);
            gain.gain.setValueAtTime(0.09, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
            osc.start(now);
            osc.stop(now + 0.22);
        } else if (soundKey === "tileFlag") {
            osc.type = "square";
            osc.frequency.setValueAtTime(380, now);
            gain.gain.setValueAtTime(0.04, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
            osc.start(now);
            osc.stop(now + 0.06);
        } else if (soundKey === "victory") {
            osc.type = "triangle";
            osc.frequency.setValueAtTime(523, now);
            osc.frequency.setValueAtTime(659, now + 0.1);
            osc.frequency.setValueAtTime(784, now + 0.2);
            osc.frequency.setValueAtTime(1046, now + 0.3);
            gain.gain.setValueAtTime(0.1, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
            osc.start(now);
            osc.stop(now + 0.55);
        } else if (soundKey === "mineExplosion") {
            osc.type = "sawtooth";
            osc.frequency.setValueAtTime(170, now);
            osc.frequency.exponentialRampToValueAtTime(42, now + 0.35);
            gain.gain.setValueAtTime(0.12, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
            osc.start(now);
            osc.stop(now + 0.38);
        }
    } catch (err) {
        // Silently ignore audio errors in restricted environments
    }
}

// UI and result screen
function updateScoreUI() {
    document.getElementById("risky-count").innerText = riskyTilesCount;
    document.getElementById("risky-points").innerText = riskyScore;
    document.getElementById("tiles-uncovered").innerText = tilesClicked;
    document.getElementById("total-score").innerText = totalScore;
}

function updateMetricsUI() {
    document.getElementById("success-count").innerText = sessionMetrics.successCount;
    document.getElementById("fail-count").innerText = sessionMetrics.failCount;
    document.getElementById("completion-timestamp").innerText = sessionMetrics.lastCompletionTimestamp;
}

function updateControlsUI() {
    const gambleButton = document.getElementById("gamble-button");
    const gambleStatus = document.getElementById("gamble-status");
    const stakesBadge = document.getElementById("stakes-badge");
    const soundButton = document.getElementById("sound-button");

    gambleStatus.innerText = highStakesMode ? "ON" : "OFF";
    gambleButton.classList.toggle("gamble-active", highStakesMode);
    gambleButton.disabled = tilesClicked > 0 || gameOver;

    stakesBadge.innerText = highStakesMode ? "(2x High-Stakes)" : "(1x Standard)";
    soundButton.innerText = soundEnabled ? "🔊 Sound: ON" : "🔇 Sound: OFF";
}

function showStatusMessage(message) {
    document.getElementById("status-message").innerText = message;
}

function showResultScreen(isVictory, timestamp, riskyPointsAmount) {
    const resultScreen = document.getElementById("result-screen");
    const resultIcon = document.getElementById("result-icon");
    const resultTitle = document.getElementById("result-title");
    const resultMessage = document.getElementById("result-message");
    const resultSummary = document.getElementById("result-summary");
    const resultTimestamp = document.getElementById("result-timestamp");

    resultScreen.classList.remove("hidden", "victory-theme", "bust-theme");

    if (isVictory) {
        resultScreen.classList.add("victory-theme");
        renderAssetOrEmoji(resultIcon, IMAGE_ASSETS.trophyVictory, "🏆", "ui-asset-icon");
        resultTitle.innerText = "VICTORY! Board Cleared!";
        resultMessage.innerText = "You kept all " + riskyPointsAmount + " risky gamble points!";
    } else {
        resultScreen.classList.add("bust-theme");
        const bustAsset = IMAGE_ASSETS.mineExploded || IMAGE_ASSETS.mine;
        renderAssetOrEmoji(resultIcon, bustAsset, "💥", "ui-asset-icon");
        resultTitle.innerText = "GAME OVER! Mine Triggered!";
        resultMessage.innerText = "Bust! You lost " + riskyPointsAmount + " risky gamble points.";
    }

    resultSummary.innerText =
        "Risky Tiles: " + riskyTilesCount +
        " | Tiles Uncovered: " + tilesClicked +
        " | Final Score: " + totalScore;
    resultTimestamp.innerText = "Completed at: " + timestamp;
}

function formatTimestamp(date) {
    return date.toLocaleString();
}

function loadSessionMetrics() {
    try {
        const raw = localStorage.getItem(METRICS_STORAGE_KEY);
        if (!raw) {
            return;
        }
        const parsed = JSON.parse(raw);
        if (typeof parsed.successCount === "number") {
            sessionMetrics.successCount = parsed.successCount;
        }
        if (typeof parsed.failCount === "number") {
            sessionMetrics.failCount = parsed.failCount;
        }
        if (typeof parsed.lastCompletionTimestamp === "string") {
            sessionMetrics.lastCompletionTimestamp = parsed.lastCompletionTimestamp;
        }
    } catch (err) {
        // Fallback to in-memory metrics if localStorage is unavailable
    }
}

function saveSessionMetrics() {
    try {
        localStorage.setItem(METRICS_STORAGE_KEY, JSON.stringify(sessionMetrics));
    } catch (err) {
        // Ignore storage errors in restricted environments
    }
}

function resetSessionMetrics() {
    sessionMetrics = {
        successCount: 0,
        failCount: 0,
        lastCompletionTimestamp: "Not yet completed"
    };
    saveSessionMetrics();
    updateMetricsUI();
    showStatusMessage("Session metrics reset.");
}

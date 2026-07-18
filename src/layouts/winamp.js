// Markup mirrors webamp's MainWindow component tree (https://github.com/captbaritone/webamp,
// MIT License, Copyright (c) 2015 Jordan Eldredge) so the copied skin CSS applies verbatim.
let cfg = {};
let wrapEl = null;
let mainWindowEl = null;
let digitEls = null;
let marqueeEl = null;
let marqueeInnerEl = null;
let kbpsEl = null;
let khzEl = null;
let positionEl = null;
let visCanvas = null;
let visCtx = null;
let progressTimer = null;
let visRaf = null;
let currentTrack = null;
let currentExtras = null;
let lastMarqueeText = "";

const VIS_BARS = 19;
const VIS_ROWS = 16;
const barHeights = new Array(VIS_BARS).fill(0);
const barPeaks = new Array(VIS_BARS).fill(0);
const barPhases = new Array(VIS_BARS).fill(0).map((_, i) => i * 1.7);

/* Character codes present in the base skin's TEXT.BMP sprite set. */
const CHAR_CODES = new Set([
  32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
  51, 52, 53, 54, 55, 56, 57, 58, 60, 61, 62, 63, 64, 91, 92, 93, 94, 95, 97,
  98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112,
  113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 125, 196, 197, 214,
  8230,
]);

/* Classic VISCOLOR.TXT spectrum colors, top row -> bottom row, plus peak. */
const VIS_COLORS = [
  "rgb(239,49,16)",
  "rgb(206,41,16)",
  "rgb(214,90,0)",
  "rgb(214,102,0)",
  "rgb(214,115,0)",
  "rgb(198,123,8)",
  "rgb(222,165,24)",
  "rgb(214,181,33)",
  "rgb(189,222,41)",
  "rgb(148,222,33)",
  "rgb(41,206,16)",
  "rgb(50,190,16)",
  "rgb(57,181,16)",
  "rgb(49,156,8)",
  "rgb(41,148,0)",
  "rgb(24,132,8)",
];
const VIS_PEAK_COLOR = "rgb(150,150,150)";

function formatTime(ms) {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const s = Math.floor(safe / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

function charCodeFor(ch) {
  const lower = ch.toLowerCase();
  const lowerCode = lower.charCodeAt(0);
  if (CHAR_CODES.has(lowerCode)) return lowerCode;
  const rawCode = ch.charCodeAt(0);
  if (CHAR_CODES.has(rawCode)) return rawCode;
  return 32;
}

function appendCharacters(el, text) {
  for (const ch of String(text)) {
    const span = document.createElement("span");
    span.className = `character character-${charCodeFor(ch)}`;
    span.textContent = ch;
    el.appendChild(span);
  }
}

function setCharString(el, text) {
  if (!el) return;
  el.innerHTML = "";
  appendCharacters(el, text);
}

function setDigit(el, digit) {
  if (!el) return;
  el.className = digit == null ? "digit" : `digit digit-${digit}`;
}

function stopTimers() {
  if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
  if (visRaf) {
    cancelAnimationFrame(visRaf);
    visRaf = null;
  }
}

function renderClock() {
  const duration = Number(currentTrack?.durationMs) || 0;
  const progress = Number(currentTrack?.progressMs) || 0;
  const totalSeconds = Math.floor(Math.max(0, progress) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (digitEls) {
    setDigit(digitEls.minuteFirst, minutes >= 10 ? Math.floor(minutes / 10) % 10 : null);
    setDigit(digitEls.minuteSecond, minutes % 10);
    setDigit(digitEls.secondFirst, Math.floor(seconds / 10));
    setDigit(digitEls.secondSecond, seconds % 10);
  }
  if (positionEl) {
    const pct = duration > 0 ? Math.max(0, Math.min(100, (progress / duration) * 100)) : 0;
    positionEl.value = String(pct);
  }
}

function setPlayingState(isPlaying) {
  if (!mainWindowEl) return;
  mainWindowEl.classList.toggle("play", Boolean(isPlaying));
  mainWindowEl.classList.toggle("pause", !isPlaying);
}

function syncMarquee() {
  if (!marqueeEl || !marqueeInnerEl) return;
  const title = currentTrack?.title || "";
  const artist = currentTrack?.artist || "";
  const duration = Number(currentTrack?.durationMs) || 0;
  const base = title
    ? `1. ${artist ? `${artist} - ` : ""}${title}${duration ? ` (${formatTime(duration)})` : ""}`
    : "Winamp";
  if (base === lastMarqueeText) return;
  lastMarqueeText = base;
  marqueeInnerEl.innerHTML = "";
  const charCount = [...base].length;
  // 154px window / 5px chars = 30 visible characters.
  if (charCount > 30) {
    const looped = `${base}  ***  `;
    const chunkA = document.createElement("span");
    const chunkB = document.createElement("span");
    chunkB.setAttribute("aria-hidden", "true");
    appendCharacters(chunkA, looped);
    appendCharacters(chunkB, looped);
    marqueeInnerEl.appendChild(chunkA);
    marqueeInnerEl.appendChild(chunkB);
    const steps = [...looped].length;
    marqueeInnerEl.style.setProperty("--wa-marquee-steps", String(steps));
    marqueeInnerEl.style.setProperty("--wa-marquee-duration", `${(steps * 0.22).toFixed(2)}s`);
    marqueeEl.classList.add("wa-scroll");
  } else {
    appendCharacters(marqueeInnerEl, base);
    marqueeEl.classList.remove("wa-scroll");
    marqueeInnerEl.style.removeProperty("--wa-marquee-steps");
    marqueeInnerEl.style.removeProperty("--wa-marquee-duration");
  }
}

function drawVis(now) {
  visRaf = requestAnimationFrame(drawVis);
  if (!visCtx || !visCanvas) return;
  const playing = Boolean(currentTrack?.isPlaying);
  const bpm = Number(currentExtras?.bpm) || 120;
  const energy = Number.isFinite(Number(currentExtras?.energy))
    ? Number(currentExtras.energy)
    : 0.7;
  const t = (now / 1000) * (bpm / 120);

  visCtx.clearRect(0, 0, visCanvas.width, visCanvas.height);
  for (let i = 0; i < VIS_BARS; i += 1) {
    let target = 0;
    if (playing) {
      const wave =
        Math.abs(Math.sin(t * 2.1 + barPhases[i])) * 0.55 +
        Math.abs(Math.sin(t * 3.7 + barPhases[i] * 2.3)) * 0.3 +
        Math.abs(Math.sin(t * 9.3 + barPhases[i] * 0.7)) * 0.15;
      const centerBias = 1 - Math.abs(i - (VIS_BARS - 1) / 2) / VIS_BARS;
      target = wave * (0.35 + energy * 0.65) * (0.6 + centerBias * 0.4);
    }
    if (target > barHeights[i]) barHeights[i] += (target - barHeights[i]) * 0.5;
    else barHeights[i] *= 0.88;
    if (barHeights[i] > barPeaks[i]) barPeaks[i] = barHeights[i];
    else barPeaks[i] = Math.max(0, barPeaks[i] - 0.008);

    // Device pixels are 2x: 19 bars at 8px stride (6px bar + 2px gap), 16 rows of 2px.
    const x = i * 8;
    const rows = Math.round(barHeights[i] * VIS_ROWS);
    for (let row = VIS_ROWS - rows; row < VIS_ROWS; row += 1) {
      visCtx.fillStyle = VIS_COLORS[row];
      visCtx.fillRect(x, row * 2, 6, 2);
    }
    if (barPeaks[i] > 0.01) {
      const peakRow = Math.max(0, Math.min(VIS_ROWS - 1, Math.round((1 - barPeaks[i]) * (VIS_ROWS - 1))));
      visCtx.fillStyle = VIS_PEAK_COLOR;
      visCtx.fillRect(x, peakRow * 2, 6, 2);
    }
  }
}

function startTimers() {
  progressTimer = setInterval(() => {
    if (!currentTrack) return;
    if (currentTrack.isPlaying && currentTrack.durationMs) {
      currentTrack = {
        ...currentTrack,
        progressMs: Math.min(
          currentTrack.durationMs,
          (Number(currentTrack.progressMs) || 0) + 500
        ),
      };
    }
    renderClock();
  }, 500);
  if (cfg.winampVis !== false && visCanvas) {
    visRaf = requestAnimationFrame(drawVis);
  }
}

function init(config) {
  cfg = config || {};
  const app = document.getElementById("app");
  if (!app) return;
  const showVis = cfg.winampVis !== false;
  // Decorative volume at 66%: webamp's sprite math is round(pct * 28) - 1 frames of 15px.
  const volumeOffset = (Math.round(0.66 * 28) - 1) * 15;
  app.innerHTML = `
    <div class="wa-wrap">
      <div id="webamp">
        <div id="main-window" class="window selected play">
          <div id="title-bar" class="selected">
            <div id="option-context"></div>
            <div id="minimize"></div>
            <div id="shade"></div>
            <div id="close"></div>
          </div>
          <div id="clutter-bar"></div>
          <div class="webamp-status">
            <div id="play-pause"></div>
            <div id="work-indicator"></div>
            <div id="time">
              <div id="minute-first-digit" class="digit"></div>
              <div id="minute-second-digit" class="digit"></div>
              <div id="second-first-digit" class="digit"></div>
              <div id="second-second-digit" class="digit"></div>
            </div>
          </div>
          ${showVis ? '<canvas id="visualizer" width="152" height="32"></canvas>' : ""}
          <div id="marquee"><div class="wa-marquee-inner" id="wa-marquee-inner"></div></div>
          <div class="media-info">
            <div id="kbps"></div>
            <div id="khz"></div>
            <div class="mono-stereo"><div id="mono"></div><div id="stereo" class="selected"></div></div>
          </div>
          <div id="volume" style="background-position: 0 -${volumeOffset}px">
            <input type="range" min="0" max="100" value="66" readonly />
          </div>
          <input id="balance" type="range" min="-100" max="100" value="0" readonly />
          <div class="windows"><div id="equalizer-button"></div><div id="playlist-button"></div></div>
          <input id="position" type="range" min="0" max="100" step="0.1" value="0" readonly />
          <div class="actions">
            <div id="previous"></div>
            <div id="play"></div>
            <div id="pause"></div>
            <div id="stop"></div>
            <div id="next"></div>
          </div>
          <div id="eject"></div>
          <div class="shuffle-repeat"><div id="shuffle"></div><div id="repeat"></div></div>
          <div id="about"></div>
        </div>
      </div>
    </div>
  `;

  wrapEl = app.querySelector(".wa-wrap");
  mainWindowEl = document.getElementById("main-window");
  digitEls = {
    minuteFirst: document.getElementById("minute-first-digit"),
    minuteSecond: document.getElementById("minute-second-digit"),
    secondFirst: document.getElementById("second-first-digit"),
    secondSecond: document.getElementById("second-second-digit"),
  };
  marqueeEl = document.getElementById("marquee");
  marqueeInnerEl = document.getElementById("wa-marquee-inner");
  kbpsEl = document.getElementById("kbps");
  khzEl = document.getElementById("khz");
  positionEl = document.getElementById("position");
  visCanvas = showVis ? document.getElementById("visualizer") : null;
  visCtx = visCanvas ? visCanvas.getContext("2d") : null;

  setCharString(khzEl, "44");
  setCharString(kbpsEl, "---");
  startTimers();
}

function render(track, extras) {
  if (!wrapEl) return;
  currentTrack = {
    ...(track || {}),
    progressMs: Number(track?.progressMs) || 0,
    durationMs: Number(track?.durationMs) || 0,
  };
  currentExtras = extras || null;
  const bpm = Number(extras?.bpm);
  setCharString(
    kbpsEl,
    Number.isFinite(bpm) && bpm > 0 ? String(Math.round(bpm)).slice(0, 3) : "---"
  );
  syncMarquee();
  renderClock();
  setPlayingState(Boolean(currentTrack.isPlaying));
}

function destroy() {
  stopTimers();
  const app = document.getElementById("app");
  app?.querySelector(".wa-wrap")?.remove();
  cfg = {};
  wrapEl = null;
  mainWindowEl = null;
  digitEls = null;
  marqueeEl = null;
  marqueeInnerEl = null;
  kbpsEl = null;
  khzEl = null;
  positionEl = null;
  visCanvas = null;
  visCtx = null;
  currentTrack = null;
  currentExtras = null;
  lastMarqueeText = "";
  barHeights.fill(0);
  barPeaks.fill(0);
}

export { init, render, destroy };

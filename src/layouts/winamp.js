let cfg = {};
let wrapEl = null;
let bodyEl = null;
let timeEl = null;
let stateEl = null;
let marqueeEl = null;
let marqueeInnerEl = null;
let bpmEl = null;
let khzEl = null;
let monoEl = null;
let stereoEl = null;
let seekFillEl = null;
let seekThumbEl = null;
let visCanvas = null;
let visCtx = null;
let progressTimer = null;
let visRaf = null;
let currentTrack = null;
let currentExtras = null;
let lastMarqueeText = "";

const VIS_BARS = 19;
const barHeights = new Array(VIS_BARS).fill(0);
const barPeaks = new Array(VIS_BARS).fill(0);
const barPhases = new Array(VIS_BARS).fill(0).map((_, i) => i * 1.7);

const LCD_COLORS = {
  obsidian: "#00e800",
  midnight: "#31c8ff",
  aurora: "#ff5ad9",
  forest: "#38e83a",
  amber: "#ffb339",
  glass: "#4fe8d0",
};

const TITLE_COLORS = {
  obsidian: "#d8c078",
  midnight: "#9ab8e8",
  aurora: "#d89ae0",
  forest: "#a8d08a",
  amber: "#e8b878",
  glass: "#b8d0d8",
};

function formatTime(ms) {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const s = Math.floor(safe / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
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
  if (timeEl) timeEl.textContent = formatTime(progress);
  const pct = duration > 0 ? Math.max(0, Math.min(100, (progress / duration) * 100)) : 0;
  if (seekFillEl) seekFillEl.style.width = `${pct}%`;
  if (seekThumbEl) seekThumbEl.style.left = `calc(${pct}% - ${(pct / 100) * 28}px)`;
}

function setPlayingState(isPlaying) {
  if (stateEl) {
    stateEl.textContent = isPlaying ? "▶" : "⏸";
    stateEl.classList.toggle("wa-state-paused", !isPlaying);
  }
  if (stereoEl) stereoEl.classList.toggle("wa-lamp-on", Boolean(isPlaying));
  if (monoEl) monoEl.classList.remove("wa-lamp-on");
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
  const chunk = document.createElement("span");
  chunk.className = "wa-marquee-chunk";
  chunk.textContent = base;
  marqueeInnerEl.appendChild(chunk);
  marqueeEl.classList.remove("wa-scroll");
  marqueeInnerEl.style.removeProperty("--wa-marquee-duration");
  // Measure after layout: loop the text Winamp-style only when it overflows.
  requestAnimationFrame(() => {
    if (!marqueeEl || !marqueeInnerEl) return;
    if (chunk.scrollWidth > marqueeEl.clientWidth) {
      const copy = chunk.cloneNode(true);
      copy.setAttribute("aria-hidden", "true");
      marqueeInnerEl.appendChild(copy);
      const seconds = Math.max(6, Math.round(base.length * 0.28));
      marqueeInnerEl.style.setProperty("--wa-marquee-duration", `${seconds}s`);
      marqueeEl.classList.add("wa-scroll");
    }
  });
}

function drawVis(now) {
  visRaf = requestAnimationFrame(drawVis);
  if (!visCtx || !visCanvas) return;
  const width = visCanvas.width;
  const height = visCanvas.height;
  const playing = Boolean(currentTrack?.isPlaying);
  const bpm = Number(currentExtras?.bpm) || 120;
  const energy = Number.isFinite(Number(currentExtras?.energy))
    ? Number(currentExtras.energy)
    : 0.7;
  const t = (now / 1000) * (bpm / 120);

  visCtx.clearRect(0, 0, width, height);
  const gap = Math.max(1, Math.floor(width / VIS_BARS / 4));
  const barW = (width - gap * (VIS_BARS - 1)) / VIS_BARS;
  const style = getComputedStyle(visCanvas);
  const lcd = style.getPropertyValue("--wa-lcd").trim() || "#00e800";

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
    // Fast attack, slow decay — the classic analyzer feel.
    if (target > barHeights[i]) barHeights[i] += (target - barHeights[i]) * 0.5;
    else barHeights[i] *= 0.88;
    if (barHeights[i] > barPeaks[i]) barPeaks[i] = barHeights[i];
    else barPeaks[i] = Math.max(0, barPeaks[i] - 0.008);

    const x = i * (barW + gap);
    const h = Math.round(barHeights[i] * height);
    if (h > 0) {
      const grad = visCtx.createLinearGradient(0, height, 0, 0);
      grad.addColorStop(0, lcd);
      grad.addColorStop(1, "#ff3030");
      visCtx.fillStyle = grad;
      visCtx.fillRect(x, height - h, barW, h);
    }
    const peakY = height - Math.round(barPeaks[i] * height) - 1;
    if (barPeaks[i] > 0.01) {
      visCtx.fillStyle = "#e8e8e8";
      visCtx.fillRect(x, Math.max(0, peakY), barW, 1);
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
  app.innerHTML = `
    <div class="wa-wrap">
      <div class="wa-body">
        <div class="wa-titlebar">
          <div class="wa-title-lines"></div>
          <div class="wa-title-text">WINAMP</div>
          <div class="wa-title-lines"></div>
          <div class="wa-title-btns">
            <span class="wa-title-btn"></span><span class="wa-title-btn"></span><span class="wa-title-btn wa-title-btn-close"></span>
          </div>
        </div>
        <div class="wa-main">
          <div class="wa-clock-box">
            <span class="wa-playstate" id="wa-playstate">▶</span>
            <span class="wa-time" id="wa-time">0:00</span>
          </div>
          <div class="wa-right">
            <div class="wa-marquee" id="wa-marquee"><div class="wa-marquee-inner" id="wa-marquee-inner"></div></div>
            <div class="wa-meta">
              <span class="wa-meta-box"><span class="wa-meta-value" id="wa-bpm">---</span><span class="wa-meta-label">bpm</span></span>
              <span class="wa-meta-box"><span class="wa-meta-value" id="wa-khz">44</span><span class="wa-meta-label">khz</span></span>
              <span class="wa-lamp" id="wa-mono">mono</span>
              <span class="wa-lamp" id="wa-stereo">stereo</span>
            </div>
            ${showVis ? '<canvas class="wa-vis" id="wa-vis"></canvas>' : '<div class="wa-vis wa-vis-off"></div>'}
          </div>
        </div>
        <div class="wa-seek">
          <div class="wa-seek-fill" id="wa-seek-fill"></div>
          <div class="wa-seek-thumb" id="wa-seek-thumb"></div>
        </div>
        <div class="wa-bottom">
          <div class="wa-transport">
            <span class="wa-btn" data-wa-tip="prev">⏮</span>
            <span class="wa-btn" data-wa-tip="play">▶</span>
            <span class="wa-btn" data-wa-tip="pause">⏸</span>
            <span class="wa-btn" data-wa-tip="stop">⏹</span>
            <span class="wa-btn" data-wa-tip="next">⏭</span>
            <span class="wa-btn wa-btn-eject" data-wa-tip="eject">⏏</span>
          </div>
          <div class="wa-mode-lamps">
            <span class="wa-mode">SHUFFLE</span>
            <span class="wa-mode">REPEAT</span>
          </div>
          <div class="wa-toggles"><span class="wa-toggle">EQ</span><span class="wa-toggle">PL</span></div>
        </div>
      </div>
    </div>
  `;

  wrapEl = app.querySelector(".wa-wrap");
  bodyEl = app.querySelector(".wa-body");
  timeEl = document.getElementById("wa-time");
  stateEl = document.getElementById("wa-playstate");
  marqueeEl = document.getElementById("wa-marquee");
  marqueeInnerEl = document.getElementById("wa-marquee-inner");
  bpmEl = document.getElementById("wa-bpm");
  khzEl = document.getElementById("wa-khz");
  monoEl = document.getElementById("wa-mono");
  stereoEl = document.getElementById("wa-stereo");
  seekFillEl = document.getElementById("wa-seek-fill");
  seekThumbEl = document.getElementById("wa-seek-thumb");
  visCanvas = showVis ? document.getElementById("wa-vis") : null;
  visCtx = visCanvas ? visCanvas.getContext("2d") : null;

  if (bodyEl) {
    bodyEl.style.setProperty("--wa-lcd", LCD_COLORS[cfg.theme] || LCD_COLORS.obsidian);
    bodyEl.style.setProperty("--wa-title", TITLE_COLORS[cfg.theme] || TITLE_COLORS.obsidian);
  }
  if (visCanvas) {
    // Fixed internal resolution; CSS scales it with pixelated rendering.
    visCanvas.width = 76;
    visCanvas.height = 20;
  }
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
  if (bpmEl) {
    const bpm = Number(extras?.bpm);
    bpmEl.textContent = Number.isFinite(bpm) && bpm > 0 ? String(Math.round(bpm)) : "---";
  }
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
  bodyEl = null;
  timeEl = null;
  stateEl = null;
  marqueeEl = null;
  marqueeInnerEl = null;
  bpmEl = null;
  khzEl = null;
  monoEl = null;
  stereoEl = null;
  seekFillEl = null;
  seekThumbEl = null;
  visCanvas = null;
  visCtx = null;
  currentTrack = null;
  currentExtras = null;
  lastMarqueeText = "";
  barHeights.fill(0);
  barPeaks.fill(0);
}

export { init, render, destroy };

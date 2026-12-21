/**
 * Charging Rechargeable Batteries: 2D cell cross-section plus synchronized charging curves.
 */
import { CHEM, simulate } from "./model.js";

const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");

const COL = {
  voltage: "#7dd3fc",
  current: "#fbbf24",
  soc: "#c4b5fd",
  ion: "#fde68a",
  electron: "#93c5fd",
  side: "#fb923c",
  gas: "#e2e8f0",
  text: "#e8ecff",
  muted: "#9aa3c7",
  grid: "rgba(148, 163, 184, 0.16)",
};

const INFO = {
  liion: {
    tab: "Lithium-ion",
    phases: { cc: "Constant current", cv: "Constant voltage · taper", done: "Charged · charger stopped" },
    left: "Positive electrode", leftMat: "NMC · layered oxide",
    right: "Negative electrode", rightMat: "Graphite",
    carrier: "Li⁺",
    title: "How a lithium-ion cell charges",
    text: "The charger pulls electrons out of the positive electrode and pushes them through the external circuit into the negative electrode. To keep charge balanced, lithium ions (Li⁺) leave the layered nickel-manganese-cobalt oxide, cross the electrolyte and separator, and slip between the sheets of graphite, where they are stored. The cell charges from about 3.0 V up to a 4.20 V limit.",
  },
  lfp: {
    tab: "LFP",
    phases: { cc: "Constant current", cv: "Constant voltage · taper", done: "Charged · charger stopped" },
    left: "Positive electrode", leftMat: "LiFePO₄ · olivine",
    right: "Negative electrode", rightMat: "Graphite",
    carrier: "Li⁺",
    title: "How an LFP cell charges",
    text: "Lithium iron phosphate cells move lithium ions from the iron-phosphate positive electrode into graphite, just as other lithium-ion cells do. Because LiFePO₄ converts between two stable phases, the cell voltage stays on a nearly flat plateau around 3.3–3.4 V for most of the charge. Near the top the voltage climbs sharply to the 3.65 V limit, so LFP stays in constant current longer than NMC.",
  },
  nimh: {
    tab: "NiMH",
    phases: { cc: "Constant current", trickle: "Trickle · maintenance" },
    left: "Positive electrode", leftMat: "Ni(OH)₂ → NiOOH",
    right: "Negative electrode", rightMat: "Metal-hydride alloy",
    carrier: "OH⁻",
    title: "How a NiMH cell charges",
    text: "Charging turns nickel hydroxide, Ni(OH)₂, into nickel oxyhydroxide, NiOOH, at the positive electrode and stores hydrogen in a metal-hydride alloy at the negative electrode. Hydroxide ions (OH⁻) carry the charge through the potassium-hydroxide electrolyte. NiMH is charged with a constant current; a full cell is about 1.4–1.5 V while charging.",
  },
  lead: {
    tab: "Lead-acid",
    phases: { bulk: "Bulk · constant current", absorption: "Absorption · constant voltage", float: "Float · 13.6 V" },
    left: "Positive plate", leftMat: "PbSO₄ → PbO₂",
    right: "Negative plate", rightMat: "PbSO₄ → Pb",
    carrier: "H⁺",
    title: "How a lead-acid battery charges",
    text: "A discharged lead-acid battery has lead sulfate, PbSO₄, on both plates. Charging converts the positive plate back to lead dioxide, PbO₂, and the negative plate to sponge lead, Pb, returning sulfate to the electrolyte as sulfuric acid, so the acid gets denser. A 12 V battery has six cells of about 2 V each and is charged up to 14.4 V (2.4 V per cell).",
  },
};

const PHASE_NOTE = {
  liion: {
    cc: "Constant current: the charger pushes a steady 0.5C while the cell voltage climbs toward 4.20 V.",
    cv: "Constant voltage: the charger holds 4.20 V. As the cell fills, its own voltage rises toward 4.20 V, so the current tapers.",
    done: "Charging ends when the current falls to about 0.03C. The charger stops, with lithium stored in the graphite.",
  },
  lfp: {
    cc: "Constant current: the cell voltage sits on a flat plateau near 3.3–3.4 V through most of the charge.",
    cv: "Constant voltage: only near the top does the voltage reach 3.65 V, and the current then tapers quickly.",
    done: "Charging ends when the current falls to about 0.03C.",
  },
  nimh: {
    cc: "Constant current: NiMH is charged at a steady current. Past about 80–90%, more of the current makes oxygen instead of storing charge.",
    trickle: "Trickle: the charger saw the voltage dip (−ΔV) and the temperature rise, and dropped to a small maintenance current.",
  },
  lead: {
    bulk: "Bulk: a steady current raises the battery voltage toward 14.4 V.",
    absorption: "Absorption: the charger holds 14.4 V while the current tapers as the remaining lead sulfate is converted.",
    float: "Float: the charger lowers the voltage to about 13.6 V and supplies a small current to offset self-discharge.",
  },
};

const PHASE_SHADE = {
  cc: "rgba(125, 211, 252, 0.07)", bulk: "rgba(125, 211, 252, 0.07)",
  cv: "rgba(196, 181, 253, 0.11)", absorption: "rgba(196, 181, 253, 0.11)",
  trickle: "rgba(251, 191, 36, 0.09)", float: "rgba(251, 191, 36, 0.09)",
  done: "rgba(148, 163, 184, 0.05)",
};
const PHASE_SHORT = { cc: "Constant current", cv: "Constant voltage", done: "Charged", trickle: "Trickle", bulk: "Bulk", absorption: "Absorption", float: "Float" };

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function fmtT(h) {
  const m = Math.round(h * 60);
  const hh = Math.floor(m / 60), mm = m % 60;
  return hh ? hh + " h " + String(mm).padStart(2, "0") + " min" : mm + " min";
}

export function mount(root) {
  const tabs = Object.keys(INFO).map((k) =>
    '<button type="button" role="tab" class="chem-tab" data-chem="' + k + '" aria-selected="' + (k === "liion") + '">' +
    INFO[k].tab + "<small>" + CHEM[k].sub + "</small></button>").join("");

  root.innerHTML =
    '<div class="bat-lab">' +
      '<div class="chem-tabs" role="tablist" aria-label="Battery chemistry">' + tabs + "</div>" +
      '<div class="bat-controls" role="group" aria-label="Playback controls">' +
        '<button type="button" class="btn-primary" id="bat-play">Pause</button>' +
        '<button type="button" class="btn-ghost" id="bat-reset">Reset</button>' +
        '<div class="speed-group" role="group" aria-label="Simulation speed">' +
          '<button type="button" class="btn-mini speed" data-speed="1" aria-pressed="true">1×</button>' +
          '<button type="button" class="btn-mini speed" data-speed="2" aria-pressed="false">2×</button>' +
          '<button type="button" class="btn-mini speed" data-speed="5" aria-pressed="false">5×</button>' +
        "</div>" +
        '<label class="scrub"><span>Time <output id="bat-time-out">0 min</output> · <output id="bat-soc-out">0%</output> charged</span>' +
        '<input type="range" id="bat-scrub" min="0" max="1000" value="0" step="1" aria-label="Charging time" /></label>' +
      "</div>" +
      '<div class="bat-views">' +
        '<figure class="bat-panel">' +
          '<div class="bat-panel-head"><span class="phase-badge" id="bat-phase"></span><span class="bat-clock" id="bat-clock"></span></div>' +
          '<canvas id="bat-cell" class="bat-canvas" role="img" aria-label="Animated cross-section of the battery cell while charging"></canvas>' +
          '<div class="readouts" id="bat-readouts"></div>' +
          '<figcaption class="phase-note" id="bat-note"></figcaption>' +
        "</figure>" +
        '<figure class="bat-panel">' +
          '<div class="bat-panel-head"><span class="chart-title">Charging curves</span>' +
            '<span class="legend"><span class="lg lg-v">Voltage</span><span class="lg lg-i">Current</span><span class="lg lg-s">Charge</span></span></div>' +
          '<canvas id="bat-chart" class="bat-canvas chart" role="img" aria-label="Voltage, current, and state of charge plotted against charging time"></canvas>' +
          '<p class="chart-foot" id="bat-chart-foot"></p>' +
        "</figure>" +
      "</div>" +
      '<section class="bat-explain">' +
        '<h3 id="bat-explain-title"></h3><p id="bat-explain-text"></p>' +
        "<h3>Why charging slows down near full</h3>" +
        '<ul class="why-list">' +
          "<li><strong>Lithium-ion and LFP:</strong> the charger must keep the cell at or below its voltage limit (4.20 V, or 3.65 V for LFP). The charging current depends on the gap between the charger’s voltage and the cell’s own voltage: I = (V<sub>charger</sub> − V<sub>cell</sub>) / R. As the cell fills, its voltage rises, the gap shrinks, and the current falls. In constant-voltage mode the charger holds the limit and lets the current taper.</li>" +
          "<li><strong>Fewer empty sites:</strong> near full, most of the spaces in the graphite already hold lithium, and ions must diffuse farther to reach the ones that remain. Pushing a high current into nearly full graphite can deposit lithium metal on its surface (lithium plating) instead of inserting it, which damages the cell. The voltage limit prevents this.</li>" +
          "<li><strong>NiMH:</strong> there is no constant-voltage stage. Near full, the positive electrode starts giving off oxygen, which moves to the negative electrode and recombines, releasing heat. The warming lowers the cell voltage slightly (−ΔV), and smart chargers use that dip, or the rate of temperature rise, to switch to a small trickle current.</li>" +
          "<li><strong>Lead-acid:</strong> above about 2.4 V per cell, water in the electrolyte begins to split into hydrogen and oxygen gas. The charger switches from constant current (bulk) to constant voltage (absorption) at 14.4 V, about 2.4 V per cell, and the current tapers as less lead sulfate remains. When the current is small, it drops to a float voltage near 13.6 V.</li>" +
        "</ul>" +
        '<details class="math"><summary>The physics</summary>' +
          "<p>While charging, the voltage measured at the terminals is the cell’s open-circuit voltage plus the voltage lost inside the cell:</p>" +
          '<p class="eq">V<sub>terminal</sub> = V<sub>ocv</sub>(SoC) + I · R<sub>int</sub></p>' +
          "<p>R<sub>int</sub> includes the resistance of the electrodes and electrolyte and the extra polarization from moving ions to and from the electrode surfaces. A constant-current charger raises its voltage as V<sub>ocv</sub> rises. When the terminal voltage reaches the limit, the charger holds that voltage and the current becomes</p>" +
          '<p class="eq">I = (V<sub>limit</sub> − V<sub>ocv</sub>) / R<sub>int</sub></p>' +
          "<p>The stored charge is the current integrated over time, reduced by the share lost to side reactions:</p>" +
          '<p class="eq">SoC(t) = SoC(0) + (1 / C) ∫ η · I dt</p>' +
          "<p>Here C is the capacity and η is the charging efficiency. It is close to 1 for lithium cells and falls near full charge for NiMH and lead-acid, where oxygen evolution and water electrolysis consume current.</p>" +
          '<p class="caveat">The curves are simplified models of typical cells at room temperature, charged at 0.5C (lithium and NiMH) or 0.2C (lead-acid). Real cells vary with design, age, temperature, and charger settings. C-rate compares current with capacity: 0.5C would fill an empty cell in about 2 hours if charging stayed constant.</p>' +
        "</details>" +
      "</section>" +
    "</div>";

  const $ = (id) => root.querySelector("#" + id);
  const cellCanvas = $("bat-cell");
  const chartCanvas = $("bat-chart");
  const playBtn = $("bat-play");
  const resetBtn = $("bat-reset");
  const scrub = $("bat-scrub");

  const sims = {};
  let chem = "liion";
  let data = null;
  let tEnd = 1;
  let progress = 0; // 0..1 of the timeline
  let playing = !reducedMQ.matches;
  let speed = 1;
  let animClock = 0; // seconds of animation time for particle motion
  let raf = 0;
  let last = 0;
  let alive = true;

  const BASE_SECONDS = 45; // timeline length at 1×

  function setChem(k) {
    chem = k;
    if (!sims[k]) sims[k] = simulate(k);
    data = sims[k];
    tEnd = data[data.length - 1].t;
    progress = 0;
    playing = !reducedMQ.matches;
    root.querySelectorAll(".chem-tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.chem === k)));
    $("bat-explain-title").textContent = INFO[k].title;
    $("bat-explain-text").textContent = INFO[k].text;
    updatePlayLabel();
  }

  function sample(p) {
    const t = p * tEnd;
    let lo = 0, hi = data.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (data[mid].t <= t) lo = mid; else hi = mid;
    }
    const a = data[lo], b = data[hi];
    const f = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
    const mix = (x, y) => x + (y - x) * f;
    return {
      t, soc: mix(a.soc, b.soc), v: mix(a.v, b.v), i: f < 0.5 ? a.i : b.i, vocv: mix(a.vocv, b.vocv),
      temp: mix(a.temp, b.temp), eta: mix(a.eta, b.eta), r: mix(a.r, b.r),
      phase: f < 0.5 ? a.phase : b.phase,
      idx: lo,
    };
  }

  function updatePlayLabel() {
    playBtn.textContent = playing ? "Pause" : (progress >= 1 ? "Replay" : "Play");
  }

  // ---------- sizing ----------
  function fit(canvas, cssH) {
    const w = canvas.clientWidth;
    const h = cssH || canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  // ---------- cell drawing ----------
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawCell(st) {
    const narrow = cellCanvas.clientWidth < 440;
    const { ctx, w, h } = fit(cellCanvas, narrow ? 330 : 380);
    ctx.clearRect(0, 0, w, h);
    const info = INFO[chem];
    const fs = narrow ? 10 : 12;

    const top = narrow ? 58 : 64;       // circuit runs along the top
    const bottom = h - (narrow ? 26 : 30);
    const pad = narrow ? 8 : 16;
    const gap = narrow ? 44 : 90;       // electrolyte gap
    const ew = (w - pad * 2 - gap) / 2; // electrode width
    const lx = pad, rx = w - pad - ew;
    const gx0 = lx + ew, gx1 = rx;

    // charger on the top wire
    const cx = w / 2, cy = top / 2 - 2;
    const cw = narrow ? 70 : 86, ch = narrow ? 24 : 28;
    ctx.strokeStyle = "rgba(226, 232, 240, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lx + ew * 0.5, top - 6);
    ctx.lineTo(lx + ew * 0.5, cy);
    ctx.lineTo(rx + ew * 0.5, cy);
    ctx.lineTo(rx + ew * 0.5, top - 6);
    ctx.stroke();

    ctx.fillStyle = "#0f172a";
    ctx.strokeStyle = "rgba(125, 211, 252, 0.7)";
    roundRect(ctx, cx - cw / 2, cy - ch / 2, cw, ch, 6);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = COL.text;
    ctx.font = "600 " + (narrow ? 10 : 12) + "px Outfit, system-ui, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("Charger", cx, cy + 0.5);

    // terminals
    ctx.fillStyle = COL.muted;
    ctx.font = "600 " + (fs + 2) + "px Outfit, system-ui, sans-serif";
    ctx.fillText("+", lx + ew * 0.5 + (narrow ? 9 : 12), top - 14);
    ctx.fillText("−", rx + ew * 0.5 - (narrow ? 9 : 12), top - 14);

    // electrons along the wire: from positive terminal, through charger, to negative terminal
    const active = st.i > 0.001;
    const path = [
      [lx + ew * 0.5, top - 6], [lx + ew * 0.5, cy], [rx + ew * 0.5, cy], [rx + ew * 0.5, top - 6],
    ];
    const segLen = [];
    let total = 0;
    for (let s = 0; s < path.length - 1; s++) {
      const L = Math.hypot(path[s + 1][0] - path[s][0], path[s + 1][1] - path[s][1]);
      segLen.push(L); total += L;
    }
    const eCount = active ? Math.max(2, Math.round(10 * clamp(st.i / CHEM[chem].icc, 0.08, 1))) : 0;
    const eSpeed = 0.035 + 0.08 * clamp(st.i / CHEM[chem].icc, 0, 1); // loops per second, gentle
    for (let n = 0; n < eCount; n++) {
      let d = ((animClock * eSpeed + n / eCount) % 1) * total;
      let s = 0;
      while (s < segLen.length - 1 && d > segLen[s]) { d -= segLen[s]; s++; }
      const f = segLen[s] ? d / segLen[s] : 0;
      const x = path[s][0] + (path[s + 1][0] - path[s][0]) * f;
      const y = path[s][1] + (path[s + 1][1] - path[s][1]) * f;
      if (Math.abs(x - cx) < cw / 2 + 4 && Math.abs(y - cy) < ch / 2) continue;
      ctx.beginPath();
      ctx.fillStyle = COL.electron;
      ctx.arc(x, y, narrow ? 4 : 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#061018";
      ctx.font = "700 " + (narrow ? 7 : 8) + "px Outfit, system-ui, sans-serif";
      ctx.fillText("−", x, y + 0.5);
    }
    ctx.fillStyle = COL.electron;
    ctx.font = (narrow ? 10 : 11) + "px Outfit, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("e⁻", lx + ew * 0.5 + 6, cy + (narrow ? 14 : 16) > top - 18 ? cy : cy);
    ctx.textAlign = "center";

    // electrolyte background
    ctx.fillStyle = chem === "lead" ? "rgba(125, 211, 252, 0.07)" : "rgba(148, 163, 184, 0.08)";
    ctx.fillRect(gx0, top, gap, bottom - top);

    // separator
    if (chem !== "lead") {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(226, 232, 240, 0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo((gx0 + gx1) / 2, top);
      ctx.lineTo((gx0 + gx1) / 2, bottom);
      ctx.stroke();
      ctx.restore();
    }

    // labels under electrodes
    ctx.textBaseline = "alphabetic";
    ctx.font = (narrow ? 9.5 : 11.5) + "px Outfit, system-ui, sans-serif";
    ctx.fillStyle = COL.muted;
    ctx.fillText(chem === "lead" ? "Sulfuric acid electrolyte" : "Electrolyte", (gx0 + gx1) / 2, bottom + (narrow ? 16 : 19));
    if (!narrow && chem !== "lead") {
      ctx.fillStyle = "rgba(226, 232, 240, 0.6)";
      ctx.fillText("separator", (gx0 + gx1) / 2, top - 6);
    }

    drawElectrodes(ctx, { lx, rx, ew, top, bottom, narrow, fs }, st);
    drawCarriers(ctx, { gx0, gx1, top, bottom, narrow }, st);
  }

  function electrodeLabels(ctx, g, x, title, mat) {
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = COL.text;
    ctx.font = "600 " + (g.fs + 1) + "px Outfit, system-ui, sans-serif";
    ctx.fillText(title, x + g.ew / 2, g.bottom + (g.narrow ? 15 : 18));
  }

  // Deterministic hash -> [0,1). Stable across frames and scrubbing.
  function hash01(a, b, seed) {
    let h = (a * 374761393 + b * 668265263 + seed * 2246822519) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  // Rank of each site in a scattered fill order, weighted toward the separator side.
  // dist: 0 at the separator edge, 1 at the far edge. Returns array indexed r*cols+c.
  const rankCache = new Map();
  function fillRanks(rows, cols, seed) {
    const key = rows + "x" + cols + ":" + seed;
    if (rankCache.has(key)) return rankCache.get(key);
    const items = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const dist = cols > 1 ? c / (cols - 1) : 0; // c = 0 is the separator side
        const jitter = hash01(r, c, seed);
        const vert = hash01(r, 99, seed) * 0.12;
        items.push({ i: r * cols + c, k: dist * 0.62 + jitter * 0.38 + vert });
      }
    }
    items.sort((a, b) => a.k - b.k || a.i - b.i);
    const ranks = new Array(rows * cols);
    items.forEach((it, rank) => { ranks[it.i] = rank; });
    rankCache.set(key, ranks);
    return ranks;
  }

  function drawElectrodes(ctx, g, st) {
    const info = INFO[chem];
    const s = st.soc;
    const { lx, rx, ew, top, bottom } = g;
    const headH = (g.narrow ? 28 : 32) + 8;
    const gTop = top + headH;
    const H = bottom - gTop;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (chem === "liion" || chem === "lfp") {
      // Positive electrode: layers of oxide with lithium between them (full when discharged)
      const rows = g.narrow ? 7 : 8;
      ctx.fillStyle = chem === "lfp" ? "rgba(251, 146, 60, 0.10)" : "rgba(167, 139, 250, 0.12)";
      ctx.fillRect(lx, top, ew, H);
      const rowH = H / rows;
      const perRow = Math.max(3, Math.floor(ew / (g.narrow ? 14 : 18)));
      const totalSites = rows * perRow;
      const filled = Math.round(totalSites * (1 - s) * 0.92 + totalSites * 0.04 * (1 - s));
      let idx = 0;
      for (let r = 0; r < rows; r++) {
        const y = gTop + r * rowH;
        ctx.fillStyle = chem === "lfp" ? "rgba(251, 146, 60, 0.55)" : "rgba(167, 139, 250, 0.6)";
        ctx.fillRect(lx + 3, y + 2, ew - 6, 3);
        ctx.fillRect(lx + 3, y + rowH - 4, ew - 6, 3);
        for (let c = 0; c < perRow; c++, idx++) {
          const x = lx + (c + 0.5) * (ew / perRow);
          const yy = y + rowH / 2;
          // lithium leaves in a scattered order, starting nearer the separator (right edge)
          const ranks = fillRanks(rows, perRow, 11);
          const order = ranks[r * perRow + (perRow - 1 - c)];
          const isFilled = order >= Math.round(totalSites * s);
          if (isFilled) drawIon(ctx, x, yy, "Li⁺", g.narrow ? 5 : 6.5);
          else drawEmptySite(ctx, x, yy, g.narrow ? 4.5 : 6);
        }
      }
      // Negative electrode: graphite layers, filling from the separator side
      ctx.fillStyle = "rgba(148, 163, 184, 0.10)";
      ctx.fillRect(rx, top, ew, H);
      const gRows = g.narrow ? 7 : 8;
      const gRowH = H / gRows;
      const gPer = Math.max(3, Math.floor(ew / (g.narrow ? 14 : 18)));
      const gTotal = gRows * gPer;
      for (let r = 0; r < gRows; r++) {
        const y = gTop + r * gRowH;
        ctx.fillStyle = "rgba(148, 163, 184, 0.75)";
        ctx.fillRect(rx + 3, y + 2, ew - 6, 3);
        ctx.fillRect(rx + 3, y + gRowH - 4, ew - 6, 3);
        for (let c = 0; c < gPer; c++) {
          const x = rx + (c + 0.5) * (ew / gPer);
          const yy = y + gRowH / 2;
          // lithium arrives in a scattered order, weighted toward the separator (left edge)
          const order = fillRanks(gRows, gPer, 23)[r * gPer + c];
          if (order < Math.round(gTotal * s)) drawIon(ctx, x, yy, "Li", g.narrow ? 5 : 6.5);
          else drawEmptySite(ctx, x, yy, g.narrow ? 4.5 : 6);
        }
      }
    } else if (chem === "nimh") {
      // Positive: Ni(OH)2 with protons; charging removes H
      ctx.fillStyle = "rgba(52, 211, 153, 0.10)";
      ctx.fillRect(lx, top, ew, H);
      ctx.fillStyle = "rgba(148, 163, 184, 0.10)";
      ctx.fillRect(rx, top, ew, H);
      const rows = g.narrow ? 6 : 7;
      const per = Math.max(3, Math.floor(ew / (g.narrow ? 16 : 20)));
      const tot = rows * per;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < per; c++) {
          const y = gTop + (r + 0.5) * (H / rows);
          const xl = lx + (c + 0.5) * (ew / per);
          // hydrogen leaves the positive electrode in a scattered order from the separator side (right edge)
          const orderL = fillRanks(rows, per, 37)[r * per + (per - 1 - c)];
          if (orderL >= Math.round(tot * s)) drawIon(ctx, xl, y, "H", g.narrow ? 5 : 6.5, "#6ee7b7", "#052e1f");
          else drawEmptySite(ctx, xl, y, g.narrow ? 4.5 : 6);
          const xr = rx + (c + 0.5) * (ew / per);
          // and is stored in the hydride alloy in a scattered order from the separator side (left edge)
          const orderR = fillRanks(rows, per, 41)[r * per + c];
          if (orderR < Math.round(tot * s)) drawIon(ctx, xr, y, "H", g.narrow ? 5 : 6.5, "#6ee7b7", "#052e1f");
          else drawEmptySite(ctx, xr, y, g.narrow ? 4.5 : 6);
        }
      }
      // oxygen bubbles near full
      const side = 1 - st.eta;
      if (side > 0.05 && st.phase === "cc") drawBubbles(ctx, lx + ew - 6, top, bottom, side, "O₂", false);
    } else {
      // Lead-acid plates: sulfate crystals shrink as charging proceeds
      ctx.fillStyle = "rgba(251, 146, 60, 0.08)";
      ctx.fillRect(lx, top, ew, H);
      ctx.fillStyle = "rgba(148, 163, 184, 0.10)";
      ctx.fillRect(rx, top, ew, H);
      const rows = g.narrow ? 6 : 7;
      const per = Math.max(3, Math.floor(ew / (g.narrow ? 16 : 20)));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < per; c++) {
          const y = gTop + (r + 0.5) * (H / rows);
          const base = g.narrow ? 9 : 12;
          const ranksL = fillRanks(rows, per, 53), ranksR = fillRanks(rows, per, 59);
          const nSites = rows * per;
          // each crystal converts over its own stretch of the charge, in a scattered order
          const conv = (rank) => clamp((s * (nSites + 3) - rank) / 3, 0, 1);
          const cL = conv(ranksL[r * per + (per - 1 - c)]);
          const cR = conv(ranksR[r * per + c]);
          const sizeL = base * (1 - cL) + 1.5, sizeR = base * (1 - cR) + 1.5;
          ctx.fillStyle = "rgba(226, 232, 240, " + (0.25 + 0.6 * (1 - cL)) + ")";
          ctx.fillRect(lx + (c + 0.5) * (ew / per) - sizeL / 2, y - sizeL / 2, sizeL, sizeL);
          ctx.fillStyle = "rgba(226, 232, 240, " + (0.25 + 0.6 * (1 - cR)) + ")";
          ctx.fillRect(rx + (c + 0.5) * (ew / per) - sizeR / 2, y - sizeR / 2, sizeR, sizeR);
        }
      }
      ctx.fillStyle = "rgba(251, 146, 60, " + (0.15 + 0.5 * s) + ")";
      ctx.fillRect(lx + 2, top, 4, H);
      ctx.fillStyle = "rgba(148, 163, 184, " + (0.2 + 0.6 * s) + ")";
      ctx.fillRect(rx + ew - 6, top, 4, H);
      const side = 1 - st.eta;
      if (side > 0.05) {
        drawBubbles(ctx, lx + ew - 8, top, bottom, side, "O₂", true);
        drawBubbles(ctx, rx + 8, top, bottom, side, "H₂", true);
      }
    }

    // material labels inside top of electrodes
    ctx.font = "600 " + g.fs + "px Outfit, system-ui, sans-serif";
    const lab = (x, t1, t2) => {
      const wLab = ew - 6;
      ctx.fillStyle = "rgba(5, 6, 15, 0.78)";
      roundRect(ctx, x + 3, top + 3, wLab, g.narrow ? 28 : 32, 5);
      ctx.fill();
      ctx.fillStyle = COL.text;
      ctx.fillText(t1, x + ew / 2, top + (g.narrow ? 12 : 13));
      ctx.fillStyle = COL.muted;
      ctx.font = (g.narrow ? 9 : 10.5) + "px Outfit, system-ui, sans-serif";
      ctx.fillText(t2, x + ew / 2, top + (g.narrow ? 23 : 26));
      ctx.font = "600 " + g.fs + "px Outfit, system-ui, sans-serif";
    };
    const t1L = g.narrow ? info.left.replace(" electrode", "").replace("Positive", "+") : info.left;
    const t1R = g.narrow ? info.right.replace(" electrode", "").replace("Negative", "−") : info.right;
    let m1 = info.leftMat, m2 = info.rightMat;
    if (chem === "lead") {
      m1 = st.soc > 0.85 ? "PbO₂" : st.soc < 0.15 ? "PbSO₄" : "PbSO₄ → PbO₂";
      m2 = st.soc > 0.85 ? "Pb" : st.soc < 0.15 ? "PbSO₄" : "PbSO₄ → Pb";
    }
    if (chem === "nimh") {
      m1 = st.soc > 0.85 ? "NiOOH" : st.soc < 0.15 ? "Ni(OH)₂" : "Ni(OH)₂ → NiOOH";
      m2 = st.soc > 0.85 ? "MH (hydride)" : "Metal-hydride alloy";
    }
    if (g.narrow && chem === "nimh") m2 = m2.replace("Metal-hydride alloy", "Hydride alloy");
    lab(lx, t1L, m1);
    lab(rx, t1R, m2);

    electrodeLabels(ctx, g, lx, g.narrow ? info.left.replace(" electrode", "").replace(" plate", " plate") : info.left, "");
    electrodeLabels(ctx, g, rx, info.right, "");
  }

  function drawIon(ctx, x, y, label, r, fill = COL.ion, ink = "#3b2f05") {
    ctx.beginPath();
    ctx.fillStyle = fill;
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.font = "700 " + Math.round(r * 1.25) + "px Outfit, system-ui, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, x, y + 0.5);
  }

  function drawEmptySite(ctx, x, y, r) {
    ctx.beginPath();
    ctx.strokeStyle = "rgba(226, 232, 240, 0.28)";
    ctx.lineWidth = 1;
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawBubbles(ctx, x, top, bottom, side, label, rise) {
    const n = Math.round(2 + 6 * side);
    for (let k = 0; k < n; k++) {
      const f = ((animClock * 0.12 + k / n) % 1);
      const y = rise ? bottom - 8 - f * (bottom - top - 50) : top + 44 + ((k * 37) % (bottom - top - 60));
      const r = 3 + ((k * 7) % 3);
      ctx.beginPath();
      ctx.strokeStyle = "rgba(251, 146, 60, " + (0.35 + 0.5 * side) + ")";
      ctx.lineWidth = 1.2;
      ctx.arc(x + Math.sin(k * 2.1) * 5, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = COL.side;
    ctx.font = "600 10px Outfit, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label, x, top + 42);
  }

  function drawCarriers(ctx, g, st) {
    const { gx0, gx1, top, bottom } = g;
    const icc = CHEM[chem].icc;
    const frac = clamp(st.i / icc, 0, 1);
    const lanes = g.narrow ? 4 : 5;
    const count = st.i > 0.001 ? Math.max(1, Math.round(lanes * 2 * Math.max(frac, 0.12))) : 0;
    const speed = 0.05 + 0.13 * frac; // crossings per second, gentle
    const y0 = top + 44, y1 = bottom - 10;
    const info = INFO[chem];
    for (let n = 0; n < count; n++) {
      const lane = n % lanes;
      const y = y0 + (lane + 0.5) * ((y1 - y0) / lanes);
      const f = (animClock * speed + n / count) % 1;
      let x;
      if (chem === "nimh") x = gx1 - 6 - f * (gx1 - gx0 - 12); // OH− moves toward positive electrode
      else x = gx0 + 6 + f * (gx1 - gx0 - 12);
      const isProton = chem === "lead";
      drawIon(ctx, x, y, isProton ? "H⁺" : info.carrier, g.narrow ? 6 : 8, chem === "nimh" ? "#6ee7b7" : COL.ion, chem === "nimh" ? "#052e1f" : "#3b2f05");
    }
    // direction label
    ctx.fillStyle = COL.muted;
    ctx.font = (g.narrow ? 9 : 11) + "px Outfit, system-ui, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const dirY = top + 36;
    if (!g.narrow) ctx.fillText(chem === "nimh" ? "OH⁻ ←" : info.carrier + " →", (gx0 + gx1) / 2 - (chem === "nimh" ? 22 : 0), dirY);
  }

  // ---------- chart ----------
  function phaseSpans() {
    const spans = [];
    let cur = data[0].phase, start = 0;
    for (let k = 1; k < data.length; k++) {
      if (data[k].phase !== cur) {
        spans.push({ phase: cur, t0: start, t1: data[k].t });
        cur = data[k].phase; start = data[k].t;
      }
    }
    spans.push({ phase: cur, t0: start, t1: data[data.length - 1].t });
    return spans;
  }

  function drawChart(st) {
    const narrow = chartCanvas.clientWidth < 520;
    const { ctx, w, h } = fit(chartCanvas, narrow ? 300 : 380);
    ctx.clearRect(0, 0, w, h);
    const c = CHEM[chem];
    const L = narrow ? 38 : 48, R = narrow ? 54 : 62, T = 26, B = 34;
    const pw = w - L - R, ph = h - T - B;
    const X = (t) => L + (t / tEnd) * pw;
    const Yv = (v) => T + ph - ((v - c.vAxis[0]) / (c.vAxis[1] - c.vAxis[0])) * ph;
    const iMax = chem === "lead" ? 0.25 : 0.6;
    const Yr = (f) => T + ph - clamp(f, 0, 1) * ph; // right axis fraction

    // phase shading
    const spans = phaseSpans();
    ctx.font = (narrow ? 9 : 10.5) + "px Outfit, system-ui, sans-serif";
    ctx.textBaseline = "top";
    for (const sp of spans) {
      ctx.fillStyle = PHASE_SHADE[sp.phase] || "transparent";
      ctx.fillRect(X(sp.t0), T, X(sp.t1) - X(sp.t0), ph);
    }
    // grid + left axis (voltage)
    const vTicks = 5;
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (let k = 0; k <= vTicks; k++) {
      const v = c.vAxis[0] + (k / vTicks) * (c.vAxis[1] - c.vAxis[0]);
      const y = Yv(v);
      ctx.strokeStyle = COL.grid;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + pw, y); ctx.stroke();
      ctx.fillStyle = COL.voltage;
      ctx.fillText(v.toFixed(1), L - 5, y);
    }
    // right axis: charge % (violet) and current in C (amber), in two columns
    ctx.textBaseline = "middle";
    const colS = L + pw + 5, colI = L + pw + (narrow ? 25 : 29);
    for (let k = 0; k <= 4; k++) {
      const f = k / 4;
      const y = Yr(f);
      ctx.textAlign = "left";
      ctx.fillStyle = COL.soc;
      ctx.fillText(Math.round(f * 100) + "%", colS, y);
      ctx.fillStyle = COL.current;
      ctx.fillText((f * iMax).toFixed(2), colI, y);
    }
    // axis titles
    ctx.font = (narrow ? 9.5 : 11) + "px Outfit, system-ui, sans-serif";
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillStyle = COL.voltage;
    ctx.fillText(chem === "lead" ? "Voltage (V, battery)" : "Voltage (V)", L - (narrow ? 32 : 40), T - 10);
    ctx.textAlign = "right";
    ctx.fillStyle = COL.muted;


    // time axis
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    ctx.fillStyle = COL.muted;
    const hours = tEnd;
    const step = hours > 6 ? 2 : hours > 3 ? 1 : 0.5;
    for (let t = 0; t <= hours + 1e-6; t += step) {
      const x = X(t);
      ctx.fillText(t + " h", x, T + ph + 6);
    }

    // phase labels at top of regions
    ctx.textBaseline = "top";
    for (const sp of spans) {
      const x0 = X(sp.t0), x1 = X(sp.t1);
      if (sp.t0 > 0) {
        ctx.strokeStyle = "rgba(226, 232, 240, 0.35)";
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(x0, T); ctx.lineTo(x0, T + ph); ctx.stroke();
        ctx.setLineDash([]);
      }
      const label = PHASE_SHORT[sp.phase];
      const tw = ctx.measureText(label).width;
      if (x1 - x0 > tw + 6) {
        ctx.fillStyle = "rgba(232, 236, 255, 0.75)";
        ctx.fillText(label, (x0 + x1) / 2, T + 4);
      }
    }

    // series up to cursor: full curve faint, elapsed bright
    const series = [
      { col: COL.voltage, dash: [], get: (p) => Yv(p.v), width: 2.2 },
      { col: COL.current, dash: [6, 4], get: (p) => Yr(p.i / iMax), width: 2.2 },
      { col: COL.soc, dash: [2, 3], get: (p) => Yr(p.soc), width: 2.4 },
    ];
    const stride = 20;
    for (const s of series) {
      for (const pass of [0, 1]) {
        ctx.beginPath();
        ctx.strokeStyle = s.col;
        ctx.globalAlpha = pass === 0 ? 0.28 : 1;
        ctx.lineWidth = s.width;
        ctx.setLineDash(s.dash);
        let started = false;
        for (let k = 0; k < data.length; k += stride) {
          const p = data[k];
          if (pass === 1 && p.t > st.t) break;
          const x = X(p.t), y = s.get(p);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        if (pass === 1) ctx.lineTo(X(st.t), s.get(st));
        else { const p = data[data.length - 1]; ctx.lineTo(X(p.t), s.get(p)); }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);

    // cursor
    const cxp = X(st.t);
    ctx.strokeStyle = "rgba(232, 236, 255, 0.8)";
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(cxp, T); ctx.lineTo(cxp, T + ph); ctx.stroke();
    for (const s of series) {
      ctx.beginPath();
      ctx.fillStyle = s.col;
      ctx.arc(cxp, s.get(st), 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------- readouts ----------
  function updateText(st) {
    const c = CHEM[chem];
    const info = INFO[chem];
    $("bat-phase").textContent = info.phases[st.phase] || st.phase;
    $("bat-phase").dataset.phase = st.phase;
    $("bat-clock").textContent = fmtT(st.t);
    $("bat-time-out").textContent = fmtT(st.t);
    $("bat-soc-out").textContent = Math.round(st.soc * 100) + "%";
    $("bat-note").textContent = PHASE_NOTE[chem][st.phase] || "";
    scrub.value = String(Math.round(progress * 1000));
    scrub.setAttribute("aria-valuetext", fmtT(st.t) + ", " + Math.round(st.soc * 100) + "% charged");

    const dec = chem === "lead" ? 2 : 3;
    const items = [
      ["Charge", Math.round(st.soc * 100) + "%"],
      ["Voltage", st.v.toFixed(dec) + " V"],
      ["Current", st.i.toFixed(3).replace(/0$/, "") + "C"],
    ];
    if (chem === "nimh") {
      items.push(["Temperature", st.temp.toFixed(1) + " °C"]);
      items.push(["Current storing charge", Math.round(st.eta * 100) + "%"]);
    } else {
      const limit = chem === "lead" && st.phase === "float" ? 13.6 : (chem === "lead" ? 14.4 : c.vmax);
      items.push([chem === "lead" && st.phase === "float" ? "Float − open-circuit" : "Limit − open-circuit", Math.max(0, limit - st.vocv).toFixed(dec) + " V"]);
      if (chem === "lead") items.push(["Current storing charge", Math.round(st.eta * 100) + "%"]);
      else items.push(["Open-circuit voltage", st.vocv.toFixed(3) + " V"]);
    }
    $("bat-readouts").innerHTML = items.map(([k, v]) => '<div class="readout"><span>' + k + "</span><strong>" + v + "</strong></div>").join("");

    // chart footnote: how long the last part takes
    const spans = phaseSpans();
    const first = spans[0];
    let msg = "";
    if (chem === "liion" || chem === "lfp") {
      const cv = spans.find((s) => s.phase === "cv");
      if (cv) {
        const socAt = sample(cv.t0 / tEnd).soc;
        msg = "Constant current takes " + fmtT(cv.t0) + " to reach " + Math.round(socAt * 100) + "%. The constant-voltage taper then takes " + fmtT(cv.t1 - cv.t0) + " to finish the rest.";
      }
    } else if (chem === "nimh") {
      const tr = spans.find((s) => s.phase === "trickle");
      const p80 = data.find((p) => p.soc >= 0.8);
      if (tr && p80) msg = "Reaching 80% takes " + fmtT(p80.t) + ". Going from 80% to full takes " + fmtT(tr.t0 - p80.t) + ", because near full much of the current makes oxygen and heat instead of storing charge.";
    } else {
      const ab = spans.find((s) => s.phase === "absorption");
      if (ab) {
        const socAt = sample(ab.t0 / tEnd).soc;
        msg = "Bulk charging takes " + fmtT(ab.t0) + " to reach " + Math.round(socAt * 100) + "%. Absorption then takes " + fmtT(ab.t1 - ab.t0) + " to finish the rest before float.";
      }
    }
    $("bat-chart-foot").textContent = msg;
  }

  function render() {
    const st = sample(progress);
    drawCell(st);
    drawChart(st);
    updateText(st);
  }

  // ---------- loop ----------
  function frame(now) {
    if (!alive) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    if (playing) {
      animClock += dt;
      progress += (dt * speed) / BASE_SECONDS;
      if (progress >= 1) {
        progress = 1;
        playing = false;
        updatePlayLabel();
      }
    }
    render();
    raf = requestAnimationFrame(frame);
  }

  // ---------- events ----------
  const tabHandler = (e) => {
    const b = e.target.closest(".chem-tab");
    if (b) setChem(b.dataset.chem);
  };
  root.querySelector(".chem-tabs").addEventListener("click", tabHandler);
  playBtn.addEventListener("click", () => {
    if (!playing && progress >= 1) progress = 0;
    playing = !playing;
    updatePlayLabel();
  });
  resetBtn.addEventListener("click", () => {
    progress = 0;
    playing = !reducedMQ.matches;
    updatePlayLabel();
  });
  root.querySelectorAll(".speed").forEach((b) => b.addEventListener("click", () => {
    speed = Number(b.dataset.speed);
    root.querySelectorAll(".speed").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  }));
  scrub.addEventListener("input", () => {
    progress = Number(scrub.value) / 1000;
    playing = false;
    updatePlayLabel();
  });
  const onResize = () => render();
  window.addEventListener("resize", onResize);

  setChem("liion");
  raf = requestAnimationFrame(frame);

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", onResize);
  };
}

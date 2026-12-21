/**
 * The Physical Universe — one hub with Quantum and Classical tabs, lazy-loaded labs.
 *
 * Hashes: #quantum and #classical select a tab; a lab id (e.g. #double-slit,
 * #battery-charging) opens that lab. Back returns to the tab the lab belongs to.
 */
const Q = "../../quantum-realm/js/";

function prefersReducedMotion() {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const TABS = {
  quantum: {
    label: "Quantum",
    title: "The Quantum Realm",
    tagline: "Seven mini labs where the math of quantum mechanics becomes something you can poke, tune, and score.",
    hint: true,
    footnote: "Language note: “measurement” means a physical interaction that records an outcome — not consciousness. Entanglement does not send signals faster than light.",
    subjects: [
      { id: "double-slit", title: "Wave–Particle Duality", subtitle: "Double-slit",
        blurb: "Fire particles one-by-one and grow an interference pattern — or erase it with a which-path detector.",
        module: () => import(Q + "demos/doubleslit.js"), accent: "#38bdf8" },
      { id: "superposition", title: "Superposition & Measurement", subtitle: "Bloch sphere",
        blurb: "Rotate a qubit, collapse it on measurement, and match Born-rule statistics.",
        module: () => import(Q + "demos/bloch.js"), accent: "#a78bfa" },
      { id: "tunneling", title: "Quantum Tunneling", subtitle: "Barrier penetration",
        blurb: "Send a wave packet at a barrier and tune the exact transmission probability.",
        module: () => import(Q + "demos/tunneling.js"), accent: "#fb923c" },
      { id: "uncertainty", title: "Heisenberg Uncertainty", subtitle: "Fourier spreads",
        blurb: "Squeeze in position and watch momentum widen — product locked at ħ/2.",
        module: () => import(Q + "demos/uncertainty.js"), accent: "#34d399" },
      { id: "orbitals", title: "Atomic Orbitals", subtitle: "Hydrogen clouds",
        blurb: "Explore real |ψ|² clouds, quantized energies, and Balmer emission colors.",
        module: () => import(Q + "demos/orbitals.js"), accent: "#f472b6" },
      { id: "entanglement", title: "Entanglement & Bell Test", subtitle: "CHSH correlations",
        blurb: "Measure an entangled pair and push CHSH past the classical limit of 2.",
        module: () => import(Q + "demos/entanglement.js"), accent: "#fbbf24" },
      { id: "particle-in-a-box", title: "Particle in a Box", subtitle: "Standing waves",
        blurb: "Fit sine waves in a well — energies rise as n² with n−1 nodes.",
        module: () => import(Q + "demos/particlebox.js"), accent: "#2dd4bf" },
    ],
  },
  classical: {
    label: "Classical",
    title: "The Classical World",
    tagline: "Labs where everyday physics and chemistry become something you can play, pause, and rewind.",
    hint: false,
    footnote: "",
    subjects: [
      { id: "battery-charging", title: "Charging Rechargeable Batteries", subtitle: "Electrochemistry",
        blurb: "Charge lithium-ion, LFP, NiMH, and lead-acid cells and see why charging slows down as they fill.",
        module: () => import("../../classical-world/js/battery.js"), accent: "#fbbf24" },
    ],
  },
};

const TAB_IDS = Object.keys(TABS);

function findLab(id) {
  for (const tab of TAB_IDS) {
    const s = TABS[tab].subjects.find((x) => x.id === id);
    if (s) return { tab, subject: s };
  }
  return null;
}

const hub = document.getElementById("hub");
const demoRoot = document.getElementById("demo-root");
const demoChrome = document.getElementById("demo-chrome");
const demoTitle = document.getElementById("demo-title");
const backBtn = document.getElementById("back-btn");

let unmount = null;
let currentTab = "quantum";
let openLabId = null;
let loadToken = 0;

function cardHTML(s) {
  return [
    '<button type="button" class="subject-card" data-id="' + s.id + '" style="--accent:' + s.accent + '">',
    '<span class="card-glow" aria-hidden="true"></span>',
    '<span class="card-subtitle">' + s.subtitle + "</span>",
    '<span class="card-title">' + s.title + "</span>",
    '<span class="card-blurb">' + s.blurb + "</span>",
    '<span class="card-cta">Open lab →</span>',
    "</button>",
  ].join("");
}

function panelHTML(tab) {
  const t = TABS[tab];
  return [
    '<header class="qr-hero">',
    '<p class="eyebrow">Interactive physics</p>',
    "<h1>" + t.title + "</h1>",
    '<p class="tagline">' + t.tagline + "</p>",
    t.hint && !prefersReducedMotion() ? '<p class="hint-line">Drag to orbit · scroll or pinch to zoom</p>' : "",
    "</header>",
    '<div class="subject-grid" role="list">' + t.subjects.map(cardHTML).join("") + "</div>",
    t.footnote ? '<p class="footnote">' + t.footnote + "</p>" : "",
  ].join("");
}

function renderHub(tab, focusTab) {
  currentTab = tab;
  hub.innerHTML = [
    '<header class="qr-hero pu-title">',
    '<p class="eyebrow">Interactive physics</p>',
    "<h1>The Physical Universe</h1>",
    "</header>",
    '<div class="pu-tabs" role="tablist" aria-label="Physics topics">',
    TAB_IDS.map((id) =>
      '<button type="button" class="pu-tab" role="tab" id="tab-' + id + '" data-tab="' + id +
      '" aria-controls="panel-' + id + '" aria-selected="' + (id === tab) + '" tabindex="' + (id === tab ? "0" : "-1") + '">' +
      TABS[id].label + "</button>").join(""),
    "</div>",
    TAB_IDS.map((id) =>
      '<section class="pu-panel" role="tabpanel" id="panel-' + id + '" aria-labelledby="tab-' + id + '"' +
      (id === tab ? "" : " hidden") + ">" + panelHTML(id) + "</section>").join(""),
  ].join("");
  hub.hidden = false;
  demoChrome.hidden = true;
  demoRoot.hidden = true;
  document.title = "The Physical Universe · Objects In Space";

  hub.querySelectorAll(".subject-card").forEach((btn) => {
    btn.addEventListener("click", () => openLab(btn.dataset.id, true));
  });
  const tabs = Array.from(hub.querySelectorAll(".pu-tab"));
  tabs.forEach((btn, i) => {
    btn.addEventListener("click", () => selectTab(btn.dataset.tab));
    btn.addEventListener("keydown", (e) => {
      let j = null;
      if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
      else if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = tabs.length - 1;
      if (j === null) return;
      e.preventDefault();
      selectTab(tabs[j].dataset.tab, true);
    });
  });
  if (focusTab) {
    const el = hub.querySelector('.pu-tab[data-tab="' + tab + '"]');
    if (el) el.focus();
  }
}

function setHash(hash, push) {
  const url = location.pathname + location.search + "#" + hash;
  if (push) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}

function selectTab(tab, focusTab) {
  if (!TABS[tab]) tab = "quantum";
  currentTab = tab;
  setHash(tab, false);
  renderHub(tab, focusTab);
}

function unloadLab() {
  loadToken++;
  if (unmount) {
    try { unmount(); } catch (err) { console.error(err); }
    unmount = null;
  }
  openLabId = null;
  demoRoot.innerHTML = "";
}

async function openLab(id, push) {
  const found = findLab(id);
  if (!found) {
    showFromHash();
    return;
  }
  if (openLabId === id) return;
  unloadLab();
  const token = loadToken;
  currentTab = found.tab;
  openLabId = id;
  setHash(id, push);
  hub.hidden = true;
  demoChrome.hidden = false;
  demoRoot.hidden = false;
  demoRoot.innerHTML = '<div class="demo-loading">Loading ' + found.subject.title + "…</div>";
  demoTitle.textContent = found.subject.title;
  backBtn.textContent = "← " + TABS[found.tab].label + " labs";
  document.title = found.subject.title + " · The Physical Universe";
  window.scrollTo(0, 0);
  try {
    const mod = await found.subject.module();
    if (token !== loadToken) return;
    demoRoot.innerHTML = "";
    unmount = mod.mount(demoRoot) || null;
  } catch (err) {
    console.error(err);
    if (token === loadToken) demoRoot.innerHTML = '<p class="demo-error">Could not load this lab. Try refreshing the page.</p>';
  }
}

backBtn.addEventListener("click", () => {
  const tab = openLabId && findLab(openLabId) ? findLab(openLabId).tab : currentTab;
  unloadLab();
  currentTab = tab;
  setHash(tab, false);
  renderHub(tab);
  window.scrollTo(0, 0);
});

function showFromHash() {
  const id = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (findLab(id)) {
    openLab(id, false);
    return;
  }
  unloadLab();
  const tab = TABS[id] ? id : currentTab;
  if (!TABS[id] && id) setHash(tab, false);
  renderHub(tab);
}

window.addEventListener("hashchange", showFromHash);
window.addEventListener("popstate", showFromHash);
showFromHash();

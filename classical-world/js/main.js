/**
 * The Classical World — hub router with lazy-loaded labs.
 */
const SUBJECTS = [
  {
    id: "battery-charging",
    title: "Charging Rechargeable Batteries",
    subtitle: "Electrochemistry",
    blurb: "Charge lithium-ion, LFP, NiMH, and lead-acid cells and see why charging slows down as they fill.",
    module: () => import("./battery.js"),
    accent: "#fbbf24",
  },
];

const hub = document.getElementById("hub");
const demoRoot = document.getElementById("demo-root");
const demoChrome = document.getElementById("demo-chrome");
const demoTitle = document.getElementById("demo-title");
const backBtn = document.getElementById("back-btn");

let unmount = null;
let activeId = null;

function cardHTML(s) {
  return `
    <button type="button" class="subject-card" data-id="${s.id}" style="--accent:${s.accent}">
      <span class="card-glow" aria-hidden="true"></span>
      <span class="card-subtitle">${s.subtitle}</span>
      <span class="card-title">${s.title}</span>
      <span class="card-blurb">${s.blurb}</span>
      <span class="card-cta">Open lab →</span>
    </button>`;
}

function renderHub() {
  hub.innerHTML = `
    <header class="qr-hero">
      <p class="eyebrow">The Physical World · Interactive physics</p>
      <h1>The Classical World</h1>
      <p class="tagline">Labs where everyday physics and chemistry become something you can play, pause, and rewind.</p>
    </header>
    <div class="subject-grid" role="list">
      ${SUBJECTS.map(cardHTML).join("")}
    </div>
    <p class="footnote">Looking for the very small? <a href="../quantum-realm/">The Quantum Realm</a> has labs on quantum mechanics.</p>
  `;
  hub.hidden = false;
  demoChrome.hidden = true;
  demoRoot.hidden = true;
  hub.querySelectorAll(".subject-card").forEach((btn) => {
    btn.addEventListener("click", () => openSubject(btn.dataset.id));
  });
}

async function openSubject(id) {
  const subject = SUBJECTS.find((s) => s.id === id);
  if (!subject) {
    location.hash = "";
    return;
  }
  if (unmount) {
    unmount();
    unmount = null;
  }
  location.hash = id;
  hub.hidden = true;
  demoChrome.hidden = false;
  demoRoot.hidden = false;
  demoRoot.innerHTML = `<div class="demo-loading">Loading ${subject.title}…</div>`;
  demoTitle.textContent = subject.title;
  try {
    const mod = await subject.module();
    demoRoot.innerHTML = "";
    unmount = mod.mount(demoRoot);
  } catch (err) {
    console.error(err);
    demoRoot.innerHTML = `<p class="demo-error">Could not load this lab. Try refreshing the page.</p>`;
  }
}

function closeSubject() {
  if (unmount) {
    unmount();
    unmount = null;
  }
  if (location.hash) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  demoRoot.innerHTML = "";
  renderHub();
}

backBtn.addEventListener("click", closeSubject);

function routeFromHash() {
  const id = location.hash.replace(/^#/, "");
  if (id && SUBJECTS.some((s) => s.id === id)) openSubject(id);
  else {
    if (unmount) {
      unmount();
      unmount = null;
    }
    renderHub();
  }
}

window.addEventListener("hashchange", routeFromHash);
routeFromHash();

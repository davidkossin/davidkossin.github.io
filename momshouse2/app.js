(function () {
  "use strict";

  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  function motionOK() { return !(reduceMotion && reduceMotion.matches); }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  /* ---------- Lightbox ---------- */
  var lb = document.getElementById("lightbox");
  var lbImg = document.getElementById("lb-img");
  var lbCap = document.getElementById("lb-cap");
  var lbIndex = 0;
  var lbList = [];
  var lbOpener = null;
  function setImg(img, it) {
    img.src = it.src;
    img.alt = it.alt;
    img.width = it.w;
    img.height = it.h;
  }
  function lbShow(i) {
    lbIndex = (i + lbList.length) % lbList.length;
    var it = lbList[lbIndex];
    setImg(lbImg, it);
    lbCap.textContent = it.title;
  }
  function lbOpen(it, opener, list) {
    lbOpener = opener;
    lbList = list && list.length ? list : [it];
    var single = lbList.length < 2;
    document.getElementById("lb-prev").hidden = single;
    document.getElementById("lb-next").hidden = single;
    lbShow(it.index || 0);
    if (typeof lb.showModal === "function") lb.showModal(); else lb.setAttribute("open", "");
  }
  function lbClose() {
    if (typeof lb.close === "function" && lb.open) lb.close(); else lb.removeAttribute("open");
  }
  var guttersItem = { index: 0, src: "../momshouse/images/gutters-before.jpg", w: 1600, h: 1205,
    alt: "White aluminum gutter with plants sprouting out of it and staining around the downspout elbow seam",
    title: "Gutters today: plants growing in the gutter" };
  document.getElementById("gutters-zoom").addEventListener("click", function () { lbOpen(guttersItem, this, [guttersItem]); });
  var screensItem = { index: 0, src: "../momshouse/images/screen-door-before.jpg", w: 1600, h: 2125,
    alt: "White aluminum sliding screen door with shredded mesh pulled out of the spline and debris in the bottom track",
    title: "Screen door today: torn mesh and debris in the track" };
  document.getElementById("screens-zoom").addEventListener("click", function () { lbOpen(screensItem, this, [screensItem]); });

  document.getElementById("lb-close").addEventListener("click", lbClose);
  document.getElementById("lb-prev").addEventListener("click", function () { lbShow(lbIndex - 1); });
  document.getElementById("lb-next").addEventListener("click", function () { lbShow(lbIndex + 1); });
  lb.addEventListener("click", function (e) { if (e.target === lb) lbClose(); });
  lb.addEventListener("close", function () { if (lbOpener) lbOpener.focus(); });
  lb.addEventListener("keydown", function (e) {
    if (e.key === "ArrowLeft") { e.preventDefault(); lbShow(lbIndex - 1); }
    if (e.key === "ArrowRight") { e.preventDefault(); lbShow(lbIndex + 1); }
  });

  /* ---------- Before + concept galleries ---------- */
  function detailsHTML(it) {
    var h = "<h4>" + esc(it.title) + "</h4><p class=\"sub\">" + esc(it.sub) + "</p>";
    if (it.swatches) {
      h += "<div class=\"swatches\" aria-hidden=\"true\">" + it.swatches.map(function (c) { return "<span style=\"background:" + c + "\"></span>"; }).join("") + "</div>";
    }
    h += "<dl>" + it.rows.map(function (r) { return "<div><dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("") + "</dl>";
    return h;
  }

  function initGallery(prefix, items) {
    var byId = {};
    items.forEach(function (it, i) { it.index = i; byId[it.id] = it; });
    function el(id) { return document.getElementById(prefix + id); }

    var thumbs = el("thumbs");
    var current = items[0];
    var cmpBefore = items[0];
    var cmpConcept = items.filter(function (it) { return it.kind === "concept"; })[0];
    var mode = "single";

    items.forEach(function (it) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "thumb";
      b.setAttribute("role", "tab");
      b.dataset.id = it.id;
      b.setAttribute("aria-selected", "false");
      b.innerHTML = "<img src=\"" + it.src + "\" alt=\"\" width=\"40\" height=\"40\" loading=\"lazy\"><span>" + esc(it.short) + "</span>";
      b.addEventListener("click", function () {
        if (mode === "compare") {
          if (it.kind === "before") cmpBefore = it; else cmpConcept = it;
          renderCompare();
        } else {
          current = it;
          renderSingle();
        }
      });
      thumbs.appendChild(b);
    });

    function syncThumbs() {
      thumbs.querySelectorAll(".thumb").forEach(function (b) {
        var it = byId[b.dataset.id];
        var sel = mode === "compare" ? (it === cmpBefore || it === cmpConcept) : it === current;
        b.setAttribute("aria-selected", String(sel));
      });
    }

    function renderSingle() {
      setImg(el("single-img"), current);
      var tag = el("single-tag");
      tag.textContent = current.kind === "before" ? "Before" : "Concept";
      tag.classList.toggle("is-concept", current.kind === "concept");
      el("single-title").textContent = current.title;
      el("single-details").innerHTML = detailsHTML(current);
      el("single-zoom").setAttribute("aria-label", "Enlarge: " + current.title);
      syncThumbs();
    }

    function renderPicks(containerId, kind, selected, onPick) {
      var c = el(containerId);
      c.innerHTML = "";
      items.filter(function (it) { return it.kind === kind; }).forEach(function (it) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = kind === "before" ? it.short.replace("Before: ", "") : it.short;
        b.setAttribute("aria-pressed", String(it === selected));
        b.addEventListener("click", function () { onPick(it); });
        c.appendChild(b);
      });
    }

    function renderCompare() {
      setImg(el("cmp-before-img"), cmpBefore);
      setImg(el("cmp-concept-img"), cmpConcept);
      el("cmp-before-title").textContent = cmpBefore.title;
      el("cmp-concept-title").textContent = cmpConcept.title;
      el("cmp-before-zoom").setAttribute("aria-label", "Enlarge: " + cmpBefore.title);
      el("cmp-concept-zoom").setAttribute("aria-label", "Enlarge: " + cmpConcept.title);
      renderPicks("pick-before", "before", cmpBefore, function (it) { cmpBefore = it; renderCompare(); });
      renderPicks("pick-concept", "concept", cmpConcept, function (it) { cmpConcept = it; renderCompare(); });
      el("compare-details").innerHTML = detailsHTML(cmpConcept);
      syncThumbs();
    }

    var viewSingle = el("view-single");
    var viewCompare = el("view-compare");
    function setMode(m) {
      mode = m;
      if (m === "compare" && current.kind === "concept") cmpConcept = current;
      viewSingle.setAttribute("aria-pressed", String(m === "single"));
      viewCompare.setAttribute("aria-pressed", String(m === "compare"));
      el("stage-single").hidden = m !== "single";
      el("stage-compare").hidden = m !== "compare";
      if (m === "compare") renderCompare(); else renderSingle();
    }
    viewSingle.addEventListener("click", function () { setMode("single"); });
    viewCompare.addEventListener("click", function () { setMode("compare"); });
    el("single-zoom").addEventListener("click", function () { lbOpen(current, this, items); });
    el("cmp-before-zoom").addEventListener("click", function () { lbOpen(cmpBefore, this, items); });
    el("cmp-concept-zoom").addEventListener("click", function () { lbOpen(cmpConcept, this, items); });
    renderSingle();
  }

  var laundryItems = [
    {
      id: "before-sink", kind: "before", short: "Before: Sink", title: "Before (Sink & Machines)",
      src: "../momshouse/images/laundry-before-sink.jpg", w: 1600, h: 2125,
      alt: "Before: the laundry room with the utility sink, base cabinet, and washer and dryer under the wall cabinets",
      sub: "The room as it is today, looking toward the sink and machines.",
      rows: [["Cabinets", "Cream wall cabinets and a small base cabinet under the utility sink"], ["Sink", "Utility sink with a basic faucet"], ["Floor", "White square tile"], ["Lighting", "One fluorescent ceiling fixture"]]
    },
    {
      id: "before-entry", kind: "before", short: "Before: Entry", title: "Before (Entry & Closet)",
      src: "../momshouse/images/laundry-before-entry.jpg", w: 1600, h: 2125,
      alt: "Before: the laundry room entry with louvered closet doors and a mirror on the wall",
      sub: "The entry side, with the louvered closet doors and wall mirror.",
      rows: [["Closet", "Louvered bifold closet doors"], ["Walls", "Wall mirror and hooks for coats and bags"], ["Floor", "White square tile with an entry mat"], ["Lighting", "One fluorescent ceiling fixture"]]
    },
    {
      id: "warm-oak", kind: "concept", short: "Concept 1: Warm Modern", title: "Concept 1: Warm Modern (White Oak & Matte Black)",
      src: "../momshouse/images/laundry-mockup-warm-oak.jpg", w: 864, h: 1152,
      alt: "Concept 1, Warm Modern: white oak cabinets, matte black hardware, and a stepped quartz counter that keeps the washer and dryer pedestals",
      sub: "White Oak & Matte Black",
      swatches: ["#c9a27a", "#f4f1ea", "#1f1f1f", "#e7e2da"],
      rows: [["Cabinets", "White oak uppers and lowers with a clean, flat-front look"], ["Hardware", "Matte black pulls, with a matte black faucet"], ["Counter & pedestals", "Stepped quartz counter: raised over the washer and dryer, which keep their pedestals, and lower at the sink"], ["Backsplash", "White subway tile"], ["Lighting", "Recessed ceiling lights and warm under-cabinet lighting"]]
    },
    {
      id: "sage-brass", kind: "concept", short: "Concept 2: Soft Modern", title: "Concept 2: Soft Modern (Sage Green & Brushed Brass)",
      src: "../momshouse/images/laundry-mockup-sage-brass.jpg", w: 864, h: 1152,
      alt: "Concept 2, Soft Modern: sage green cabinets, brushed brass hardware, and a continuous quartz counter without pedestals",
      sub: "Sage Green & Brushed Brass",
      swatches: ["#a9b8a2", "#c8a25a", "#f6f3ec", "#e9e4da"],
      rows: [["Cabinets", "Soft sage green cabinets above and beside the machines, plus the closet doors"], ["Hardware", "Brushed brass pulls and knobs"], ["Counter & pedestals", "One continuous quartz counter across the machines and sink, with no pedestals"], ["Backsplash", "White subway tile"], ["Lighting", "Linear LED ceiling fixture and under-cabinet lighting"]]
    },
    {
      id: "charcoal", kind: "concept", short: "Concept 3: Sleek Contemporary", title: "Concept 3: Sleek Contemporary (Matte Charcoal & Veined Quartz)",
      src: "../momshouse/images/laundry-mockup-charcoal.jpg", w: 864, h: 1152,
      alt: "Concept 3, Sleek Contemporary: matte charcoal cabinets with a veined quartz counter and slab backsplash",
      sub: "Matte Charcoal & Veined Quartz",
      swatches: ["#3a3d41", "#f1f1ef", "#b9bcc0", "#cfd1d3"],
      rows: [["Cabinets", "Matte charcoal uppers and lowers"], ["Hardware", "Brushed nickel pulls, with a matte black faucet"], ["Counter & pedestals", "Veined quartz counter with an undermount sink; the machines sit side by side without pedestals"], ["Backsplash", "Full-height veined quartz slab that matches the counter"], ["Lighting", "Recessed ceiling lights and under-cabinet lighting"]]
    }
  ];

  /* ---------- Lightbox ---------- */
  var lb = document.getElementById("lightbox");
  var lbImg = document.getElementById("lb-img");
  var lbCap = document.getElementById("lb-cap");
  var lbIndex = 0;
  var lbList = laundryItems;
  var lbOpener = null;
  function lbShow(i) {
    lbIndex = (i + lbList.length) % lbList.length;
    var it = lbList[lbIndex];
    setImg(lbImg, it);
    lbCap.textContent = it.title;
  }
  function lbOpen(it, opener, list) {
    lbOpener = opener;
    lbList = list || laundryItems;
    var single = lbList.length < 2;
    document.getElementById("lb-prev").hidden = single;
    document.getElementById("lb-next").hidden = single;
    lbShow(it.index);
    if (typeof lb.showModal === "function") lb.showModal(); else lb.setAttribute("open", "");
  }
  function lbClose() {
    if (typeof lb.close === "function" && lb.open) lb.close(); else lb.removeAttribute("open");
  }

  var guttersItem = { index: 0, src: "../momshouse/images/gutters-before.jpg", w: 1600, h: 1205,
    alt: "White aluminum gutter with plants sprouting out of it and staining around the downspout elbow seam",
    title: "Gutters today: plants growing in the gutter" };
  document.getElementById("gutters-zoom").addEventListener("click", function () { lbOpen(guttersItem, this, [guttersItem]); });
  var screensItem = { index: 0, src: "../momshouse/images/screen-door-before.jpg", w: 1600, h: 2125,
    alt: "White aluminum sliding screen door with shredded mesh pulled out of the spline and debris in the bottom track",
    title: "Screen door today: torn mesh and debris in the track" };
  document.getElementById("screens-zoom").addEventListener("click", function () { lbOpen(screensItem, this, [screensItem]); });

  document.getElementById("lb-close").addEventListener("click", lbClose);
  document.getElementById("lb-prev").addEventListener("click", function () { lbShow(lbIndex - 1); });
  document.getElementById("lb-next").addEventListener("click", function () { lbShow(lbIndex + 1); });
  lb.addEventListener("click", function (e) { if (e.target === lb) lbClose(); });
  lb.addEventListener("close", function () { if (lbOpener) lbOpener.focus(); });
  lb.addEventListener("keydown", function (e) {
    if (e.key === "ArrowLeft") { e.preventDefault(); lbShow(lbIndex - 1); }
    if (e.key === "ArrowRight") { e.preventDefault(); lbShow(lbIndex + 1); }
  });

  var kitchenItems = [
    {
      id: "kitchen-before", kind: "before", short: "Before: Kitchen", title: "Before: Kitchen today",
      src: "../momshouse/images/kitchen-before.jpg", w: 1600, h: 1205,
      alt: "The galley kitchen today: two counter runs with dark granite countertops, honey wood raised-panel cabinets, stainless steel appliances, and the double-basin sink under the window",
      sub: "The galley kitchen as it is today.",
      rows: [["Layout", "Galley kitchen with two counter runs: the sink and dishwasher on the right under the window, and the range, microwave, and refrigerator on the left"], ["Counters", "Dark black granite countertops with a 4-inch granite backsplash and beige wall tile above"], ["Cabinets", "Warm honey wood raised-panel cabinets"], ["Fixtures", "Stainless steel appliances and an undermount double-basin sink"]]
    },
    {
      id: "kitchen-bright", kind: "concept", short: "Option 1: Bright White", title: "Option 1: Bright White Quartz & Subway Tile",
      src: "../momshouse/images/kitchen-mockup-bright-white.jpg", w: 1152, h: 864,
      alt: "Option 1: crisp pure-white quartz countertops and a glossy white subway tile backsplash, with the existing honey wood cabinets",
      sub: "Crisp white quartz and glossy white subway tile",
      swatches: ["#f7f6f2", "#ffffff", "#c99555", "#d9d3c8"],
      rows: [["Counters", "Crisp pure-white quartz replacing the dark granite"], ["Backsplash", "Clean glossy white subway tile"], ["Cabinets", "Existing honey wood cabinets stay"]]
    },
    {
      id: "kitchen-veined", kind: "concept", short: "Option 2: Soft Veined", title: "Option 2: Soft Veined Calacatta Quartz & Slab Backsplash",
      src: "../momshouse/images/kitchen-mockup-veined-quartz.jpg", w: 1152, h: 864,
      alt: "Option 2: soft veined Calacatta quartz with warm gray and taupe veining, continued up the wall as a full-height slab backsplash",
      sub: "Soft veining, carried up the wall",
      swatches: ["#f4f1ea", "#cfc6ba", "#b7aa9c", "#c99555"],
      rows: [["Counters", "Soft veined Calacatta quartz with subtle warm gray and taupe veining"], ["Backsplash", "The same veining runs continuously up the wall as a full-height slab backsplash"], ["Cabinets", "Existing honey wood cabinets stay"]]
    },
    {
      id: "kitchen-warm", kind: "concept", short: "Option 3: Warm Neutral", title: "Option 3: Warm Neutral Quartz & Cream Zellige Tile",
      src: "../momshouse/images/kitchen-mockup-warm-neutral.jpg", w: 1152, h: 864,
      alt: "Option 3: warm neutral quartz with cream veining and a handmade-look cream tile backsplash, beside the honey wood cabinets",
      sub: "Warm cream veining and handmade-look cream tile",
      swatches: ["#f3ead8", "#e4d3b4", "#c99555", "#d8c7a4"],
      rows: [["Counters", "Taj Mahal quartzite-look warm cream veining"], ["Backsplash", "Handmade-look cream tile that harmonizes with the honey wood cabinets and floor"], ["Cabinets", "Existing honey wood cabinets stay"]]
    }
  ];

  var closetGalleryItems = [
    {
      id: "closets-before-both", kind: "before", short: "Before: Both sides", title: "Before: Both sides, looking toward the master bath",
      src: "../momshouse/images/master-closets-2.jpg", w: 1600, h: 1205,
      alt: "The master bath dressing hallway with mirrored sliding closet doors on both sides, leading into the updated master bath with dark slate tile",
      sub: "The dressing hallway today, looking toward the master bath.",
      rows: [["Doors", "Dated 1980s bronze-framed mirrored bypass sliding closet doors on both sides"], ["Tracks", "Old bronze top and floor tracks"], ["Beyond", "The updated master bath with dark slate tile"]]
    },
    {
      id: "closets-before-left", kind: "before", short: "Before: Left wall", title: "Before: Mirrored closet doors on the left wall",
      src: "../momshouse/images/master-closets-1.jpg", w: 1600, h: 1205,
      alt: "The master bath dressing hallway with bronze-framed mirrored sliding closet doors along the left wall, one section open to show shelving and shoe storage",
      sub: "The left wall of the dressing hallway today.",
      rows: [["Doors", "Bronze-framed mirrored sliding closet doors along the left wall"], ["Inside", "One section is open, showing shelving and shoe storage"], ["Tracks", "Old bronze top and floor tracks"]]
    },
    {
      id: "closets-frosted", kind: "concept", short: "Option 1: Frosted Glass", title: "Option 1: Frosted Fluted Glass & Matte Black Frames",
      src: "../momshouse/images/closets-mockup-frosted-glass.jpg", w: 1152, h: 864,
      alt: "Option 1: frosted fluted glass sliding closet doors in ultra-slim matte black aluminum frames",
      sub: "Architectural reeded glass in slim black frames",
      swatches: ["#d5ddd8", "#1f1f1f", "#8d6a45", "#cfc8be"],
      rows: [["Doors", "Architectural reeded glass in ultra-slim black aluminum frames"], ["Look", "The black frames tie into the dark slate bathroom tile"], ["Style", "Frosted fluted glass bypass sliders"]]
    },
    {
      id: "closets-white", kind: "concept", short: "Option 2: White Panel", title: "Option 2: Clean White Slim-Shaker Panels",
      src: "../momshouse/images/closets-mockup-white-panel.jpg", w: 1152, h: 864,
      alt: "Option 2: crisp matte-white slim-shaker sliding closet doors with recessed matte-black pulls",
      sub: "Bright, timeless white panels",
      swatches: ["#f7f6f2", "#1f1f1f", "#8d6a45", "#e7e2da"],
      rows: [["Doors", "Crisp matte-white solid bypass sliders with a slim-shaker panel"], ["Hardware", "Recessed matte-black pulls"], ["Look", "Bright and timeless, and coordinates with the laundry room doors"]]
    },
    {
      id: "closets-wood", kind: "concept", short: "Option 3: Warm Wood", title: "Option 3: Warm Natural White Oak Panels",
      src: "../momshouse/images/closets-mockup-warm-wood.jpg", w: 1152, h: 864,
      alt: "Option 3: warm natural white oak flat-panel sliding closet doors with vertical grain and recessed black pulls",
      sub: "Vertical-grain white oak",
      swatches: ["#c9a27a", "#1f1f1f", "#8d6a45", "#e6d3b8"],
      rows: [["Doors", "Flat-panel vertical-grain wood bypass sliders"], ["Hardware", "Minimalist recessed black pulls"], ["Look", "Warm natural white oak that bridges the hardwood floor and the slate bath"]]
    }
  ];


  initGallery("", laundryItems);
  initGallery("kitchen-", kitchenItems);
  initGallery("closets-", closetGalleryItems);


  /* ---------- Quest game ---------- */
  var KEY = "momshouse2_game_v1";
  var ZONES = [
    { id: "laundry", name: "Laundry Room", pts: 250 },
    { id: "kitchen", name: "Kitchen Countertops", pts: 225 },
    { id: "closets", name: "Master Bath Closet Doors", pts: 200 },
    { id: "screens", name: "Patio Screen Doors", pts: 175 },
    { id: "gutters", name: "Roof Gutters & HOA Prep", pts: 150 }
  ];
  var QUESTS = [
    { id: "laundry-style", n: 1, zone: "laundry", pts: 75, type: "choice", label: "Favorite style" },
    { id: "laundry-pedestals", n: 2, zone: "laundry", pts: 50, type: "choice", label: "Washer & dryer pedestals" },
    { id: "laundry-measure", n: 3, zone: "laundry", pts: 75, type: "measure", label: "Wall width & cabinet height" },
    { id: "laundry-panel", n: 4, zone: "laundry", pts: 50, type: "check", label: "Electrical panel photo" },
    { id: "kitchen-look", n: 5, zone: "kitchen", pts: 75, type: "choice", label: "Countertop look" },
    { id: "kitchen-backsplash", n: 6, zone: "kitchen", pts: 50, type: "choice", label: "Backsplash preference" },
    { id: "kitchen-measure", n: 7, zone: "kitchen", pts: 100, type: "measure", label: "Galley counter lengths" },
    { id: "closets-style", n: 8, zone: "closets", pts: 75, type: "choice", label: "Sliding door style" },
    { id: "closets-measure", n: 9, zone: "closets", pts: 75, type: "measure", label: "Closet openings" },
    { id: "closets-tracks", n: 10, zone: "closets", pts: 50, type: "check", label: "Tracks & clearance" },
    { id: "screens-count", n: 11, zone: "screens", pts: 50, type: "choice", label: "How many doors need work" },
    { id: "screens-mesh", n: 12, zone: "screens", pts: 50, type: "choice", label: "Pet-resistant mesh" },
    { id: "screens-stick", n: 13, zone: "screens", pts: 75, type: "check", label: "Doors that stick" },
    { id: "gutters-guards", n: 14, zone: "gutters", pts: 50, type: "choice", label: "Gutter guards" },
    { id: "hoa", n: 15, zone: "gutters", pts: 100, type: "check", label: "Saratoga Bay HOA rules" }
  ];
  var LEVELS = [
    { n: 1, min: 0, title: "Blueprint Beginner" },
    { n: 2, min: 200, title: "Style Scout" },
    { n: 3, min: 450, title: "Tape Measure Pro" },
    { n: 4, min: 750, title: "Quote-Ready Planner" },
    { n: 5, min: 1000, title: "Renovation Master!" }
  ];
  var BADGES = [
    { id: "style", name: "Style Visionary", quests: ["laundry-style", "kitchen-look", "closets-style"] },
    { id: "measure", name: "Tape Measure Pro", quests: ["laundry-measure", "kitchen-measure", "closets-measure"], any: true },
    { id: "quick", name: "Quick Win Hero", quests: ["screens-count", "screens-mesh", "screens-stick", "gutters-guards"] },
    { id: "hoa", name: "HOA Ready", quests: ["hoa"] },
    { id: "contractor", name: "Ready for Contractors!", points: 750 }
  ];

  var state = { choices: {}, texts: {}, marked: {} };
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return;
      var s = JSON.parse(raw);
      if (s && typeof s === "object") {
        state.choices = s.choices && typeof s.choices === "object" ? s.choices : {};
        state.texts = s.texts && typeof s.texts === "object" ? s.texts : {};
        state.marked = s.marked && typeof s.marked === "object" ? s.marked : {};
      }
    } catch (e) { /* ignore unreadable saved data */ }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable */ }
  }
  load();

  function questById(id) { for (var i = 0; i < QUESTS.length; i++) if (QUESTS[i].id === id) return QUESTS[i]; return null; }
  function isDone(q) {
    if (q.type === "choice") return !!state.choices[q.id];
    if (q.type === "measure") return !!state.marked[q.id] || !!String(state.texts[q.id] || "").trim();
    return !!state.marked[q.id];
  }
  function totalPoints() { return QUESTS.reduce(function (s, q) { return s + (isDone(q) ? q.pts : 0); }, 0); }
  function levelFor(pts) { var l = LEVELS[0]; LEVELS.forEach(function (x) { if (pts >= x.min) l = x; }); return l; }
  function badgeProgress(b) {
    if (b.points) { var p = totalPoints(); return { done: Math.min(p, b.points), total: b.points, earned: p >= b.points, text: Math.min(p, b.points).toLocaleString("en-US") + " / 750 pts" }; }
    var d = b.quests.filter(function (id) { return isDone(questById(id)); }).length;
    var earned = b.any ? d >= 1 : d === b.quests.length;
    var total = b.any ? 1 : b.quests.length;
    return { done: b.any ? Math.min(d, 1) : d, total: total, earned: earned, text: (b.any ? Math.min(d, 1) : d) + " / " + total };
  }

  var $ = function (id) { return document.getElementById(id); };
  var announce = $("announce");
  var fx = $("fx-layer");

  function popPoints(anchor, pts) {
    if (!anchor || !fx) return;
    var r = anchor.getBoundingClientRect();
    var pill = document.createElement("span");
    pill.className = "pts-pop";
    pill.textContent = "+" + pts + " pts!";
    var x = Math.min(Math.max(r.left + r.width / 2, 70), window.innerWidth - 70);
    pill.style.left = x + "px";
    pill.style.top = Math.max(r.top - 8, 70) + "px";
    fx.appendChild(pill);
    setTimeout(function () { pill.remove(); }, 1900);
  }
  function softConfetti() {
    if (!motionOK() || !fx) return;
    var colors = ["#d9b46a", "#9cc3a8", "#e7c9a9", "#b9cfe3", "#e3b7a8"];
    for (var i = 0; i < 22; i++) {
      var c = document.createElement("span");
      c.className = "confetti";
      c.style.left = (8 + Math.random() * 84) + "%";
      c.style.background = colors[i % colors.length];
      c.style.animationDelay = (Math.random() * 0.5) + "s";
      c.style.animationDuration = (2 + Math.random() * 0.6) + "s";
      fx.appendChild(c);
      (function (node) { setTimeout(function () { node.remove(); }, 3400); })(c);
    }
  }
  var toastTimer = null;
  function toast(msg) {
    var old = document.querySelector(".level-toast");
    if (old) old.remove();
    var t = document.createElement("div");
    t.className = "level-toast";
    t.setAttribute("aria-hidden", "true");
    t.textContent = msg;
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.remove(); }, 3100);
  }

  var prev = null;
  function snapshot() {
    var pts = totalPoints();
    var badges = {};
    BADGES.forEach(function (b) { badges[b.id] = badgeProgress(b).earned; });
    var done = {};
    QUESTS.forEach(function (q) { done[q.id] = isDone(q); });
    return { pts: pts, level: levelFor(pts).n, badges: badges, done: done };
  }

  function render(anchor, changedQuest) {
    var now = snapshot();
    var pts = now.pts;
    var lvl = levelFor(pts);
    var next = LEVELS.filter(function (l) { return l.min > pts; })[0];
    var doneCount = QUESTS.filter(isDone).length;
    var badgeCount = BADGES.filter(function (b) { return now.badges[b.id]; }).length;
    var pct = (pts / 1000 * 100) + "%";

    $("hud-lvl").textContent = String(lvl.n);
    $("hud-lvl-num").textContent = String(lvl.n);
    $("hud-title-text").textContent = lvl.title;
    $("hud-points").textContent = pts.toLocaleString("en-US");
    $("hud-fill").style.width = pct;
    $("hud-bar").setAttribute("aria-valuenow", String(pts));
    $("hud-next").textContent = next ? (next.min - pts).toLocaleString("en-US") + " pts to Level " + next.n + " · " + next.title : "All 1,000 points earned. You are a Renovation Master!";
    $("hud-quests").textContent = doneCount + " / 15";
    $("hud-badges").textContent = badgeCount + " / 5";
    $("sticky-lvl").textContent = String(lvl.n);
    $("sticky-title").textContent = lvl.title;
    $("sticky-points").textContent = pts.toLocaleString("en-US");
    $("sticky-quests").textContent = doneCount + " / 15";
    $("sticky-fill").style.width = pct;

    document.querySelectorAll(".levels li").forEach(function (li) {
      var n = Number(li.dataset.level);
      li.classList.toggle("is-reached", n <= lvl.n);
      li.classList.toggle("is-current", n === lvl.n);
      if (n === lvl.n) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    });

    BADGES.forEach(function (b) {
      var pr = badgeProgress(b);
      var card = document.querySelector('.badge-card[data-badge="' + b.id + '"]');
      card.classList.toggle("is-earned", pr.earned);
      card.querySelector("[data-badge-state]").textContent = (pr.earned ? "Earned" : "Locked") + " · " + pr.text;
    });
    $("contractor-banner").hidden = !now.badges.contractor;

    ZONES.forEach(function (z) {
      var qs = QUESTS.filter(function (q) { return q.zone === z.id; });
      var zp = qs.reduce(function (s, q) { return s + (isDone(q) ? q.pts : 0); }, 0);
      var zd = qs.filter(isDone).length;
      document.querySelector('[data-zone-pts="' + z.id + '"]').textContent = String(zp);
      document.querySelector('[data-zone-done="' + z.id + '"]').textContent = String(zd);
      var bar = document.querySelector('[data-zone-bar="' + z.id + '"]');
      bar.querySelector(".bar-fill").style.width = (zp / z.pts * 100) + "%";
      bar.setAttribute("aria-valuenow", String(zp));
    });

    QUESTS.forEach(function (q) {
      var sec = $("quest-" + q.n);
      var done = isDone(q);
      sec.classList.toggle("is-done", done);
      sec.querySelector("[data-status-for]").textContent = done ? "✓ Done" : "To do";
      if (q.type === "choice") {
        sec.querySelectorAll(".pill").forEach(function (p) { p.setAttribute("aria-pressed", String(state.choices[q.id] === p.dataset.v)); });
      } else {
        var btn = sec.querySelector("[data-toggle]");
        var input = sec.querySelector("[data-text]");
        if (input && document.activeElement !== input) input.value = state.texts[q.id] || "";
        var pressed = !!state.marked[q.id];
        btn.setAttribute("aria-pressed", String(pressed));
        if (pressed) btn.textContent = "✓ Completed · tap to undo";
        else if (q.type === "measure" && done) btn.textContent = "✓ Completed with your measurements";
        else btn.textContent = btn.dataset.label;
      }
    });

    var allDone = doneCount === QUESTS.length;
    document.querySelectorAll("[data-jump-next]").forEach(function (b) { b.textContent = allDone ? "See All Badges" : "Jump to Next Quest"; });

    if (prev) {
      var msgs = [];
      if (changedQuest && !prev.done[changedQuest.id] && now.done[changedQuest.id]) {
        popPoints(anchor, changedQuest.pts);
        msgs.push("+" + changedQuest.pts + " points. " + pts + " points total.");
      }
      var newBadges = BADGES.filter(function (b) { return now.badges[b.id] && !prev.badges[b.id]; });
      var leveledUp = now.level > prev.level;
      if (leveledUp || newBadges.length) softConfetti();
      if (leveledUp) { toast("Level " + lvl.n + " · " + lvl.title); msgs.push("Level up! Level " + lvl.n + ", " + lvl.title + "."); }
      newBadges.forEach(function (b) { msgs.push("Badge unlocked: " + b.name + "."); });
      if (!leveledUp && newBadges.length) toast("Badge unlocked: " + newBadges.map(function (b) { return b.name; }).join(", "));
      if (msgs.length) announce.textContent = msgs.join(" ");
    }
    prev = now;
  }

  document.querySelectorAll("[data-toggle]").forEach(function (b) { b.dataset.label = b.textContent.trim(); });

  document.querySelectorAll(".pill[data-q]").forEach(function (p) {
    p.addEventListener("click", function () {
      var q = questById(p.dataset.q);
      if (state.choices[q.id] === p.dataset.v) delete state.choices[q.id];
      else state.choices[q.id] = p.dataset.v;
      save();
      render(p, q);
    });
  });
  document.querySelectorAll("[data-toggle]").forEach(function (b) {
    b.addEventListener("click", function () {
      var q = questById(b.dataset.toggle);
      if (state.marked[q.id]) delete state.marked[q.id]; else state.marked[q.id] = true;
      save();
      render(b, q);
    });
  });
  document.querySelectorAll("[data-text]").forEach(function (inp) {
    var q = questById(inp.dataset.text);
    inp.addEventListener("input", function () {
      state.texts[q.id] = inp.value;
      save();
      render(inp, q);
    });
  });

  /* ---------- Zone filters ---------- */
  var chips = Array.prototype.slice.call(document.querySelectorAll(".chip[data-filter]"));
  var zones = Array.prototype.slice.call(document.querySelectorAll(".zone"));
  function setFilter(f) {
    chips.forEach(function (c) { c.setAttribute("aria-pressed", String(c.dataset.filter === f)); });
    var shown = 0;
    zones.forEach(function (z) { var show = f === "all" || z.dataset.zone === f; z.hidden = !show; if (show) shown++; });
    $("filter-status").textContent = shown + (shown === 1 ? " zone" : " zones") + " shown";
  }
  chips.forEach(function (chip) { chip.addEventListener("click", function () { setFilter(chip.dataset.filter); }); });

  /* ---------- Jump to next quest ---------- */
  var highlightTimer = null;
  function stickyOffset() {
    var s = $("sticky-hud");
    return (s.classList.contains("is-visible") || window.scrollY > 400 ? s.offsetHeight : 0) + 16;
  }
  function scrollToEl(el) {
    var top = el.getBoundingClientRect().top + window.scrollY - stickyOffset() - 8;
    window.scrollTo({ top: Math.max(top, 0), behavior: motionOK() ? "smooth" : "auto" });
  }
  document.querySelectorAll("[data-jump-next]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var next = QUESTS.filter(function (q) { return !isDone(q); })[0];
      if (!next) {
        var b = $("badges");
        scrollToEl(b);
        return;
      }
      setFilter("all");
      var sec = $("quest-" + next.n);
      scrollToEl(sec);
      document.querySelectorAll(".quest.is-next").forEach(function (q) { q.classList.remove("is-next"); });
      sec.classList.add("is-next");
      var focusable = sec.querySelector(".pill, .q-input, [data-toggle]");
      if (focusable) focusable.focus({ preventScroll: true });
      clearTimeout(highlightTimer);
      highlightTimer = setTimeout(function () { sec.classList.remove("is-next"); }, 2600);
    });
  });

  /* ---------- Sticky HUD visibility ---------- */
  var sticky = $("sticky-hud");
  var hud = document.querySelector(".hud");
  function updateSticky() {
    var show = hud.getBoundingClientRect().bottom < 0;
    sticky.classList.toggle("is-visible", show);
    sticky.setAttribute("aria-hidden", String(!show));
    sticky.querySelector("[data-jump-next]").tabIndex = show ? 0 : -1;
  }
  window.addEventListener("scroll", updateSticky, { passive: true });
  window.addEventListener("resize", updateSticky);
  updateSticky();

  /* ---------- Copy progress ---------- */
  function summaryText() {
    var pts = totalPoints();
    var lvl = levelFor(pts);
    var doneCount = QUESTS.filter(isDone).length;
    var earned = BADGES.filter(function (b) { return badgeProgress(b).earned; });
    var lines = [];
    lines.push("Mom's House Renovation Quests — 2281 Saratoga Lane");
    lines.push("Level " + lvl.n + " · " + lvl.title);
    lines.push("Points: " + pts.toLocaleString("en-US") + " / 1,000");
    lines.push("Quests done: " + doneCount + " / 15");
    lines.push("Badges earned: " + earned.length + " / 5" + (earned.length ? " (" + earned.map(function (b) { return b.name; }).join(", ") + ")" : ""));
    ZONES.forEach(function (z) {
      lines.push("");
      lines.push(z.name);
      QUESTS.filter(function (q) { return q.zone === z.id; }).forEach(function (q) {
        var done = isDone(q);
        var val = "";
        if (q.type === "choice") val = state.choices[q.id] || "Not answered yet";
        else {
          var t = String(state.texts[q.id] || "").trim();
          val = (done ? "Done" : "Not done yet") + (t ? " — " + t : "");
        }
        lines.push("- " + q.n + ". " + q.label + ": " + val);
      });
    });
    return lines.join("\n");
  }
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  function copyStatus(msg) { $("copy-status").textContent = msg; }
  document.querySelectorAll("[data-copy]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var text = summaryText();
      var done = function () { copyStatus("Copied! You can now paste it into a text or email."); };
      var fail = function () {
        if (fallbackCopy(text)) done();
        else copyStatus("Copying didn't work on this device. Please try again.");
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fail);
      } else fail();
    });
  });

  /* ---------- Reset demo (inline confirmation) ---------- */
  var resetBtn = $("reset-demo");
  var resetMsg = $("reset-msg");
  var resetTimer = null;
  function disarmReset() {
    resetBtn.classList.remove("is-armed");
    resetBtn.textContent = "Reset Demo";
    resetBtn.dataset.armed = "";
  }
  resetBtn.addEventListener("click", function () {
    if (resetBtn.dataset.armed === "1") {
      clearTimeout(resetTimer);
      state = { choices: {}, texts: {}, marked: {} };
      try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
      document.querySelectorAll("[data-text]").forEach(function (i) { i.value = ""; });
      disarmReset();
      render();
      resetMsg.textContent = "Reset. Back to 0 points.";
      announce.textContent = "Progress reset to 0 points.";
      setTimeout(function () { resetMsg.textContent = ""; }, 4000);
    } else {
      resetBtn.dataset.armed = "1";
      resetBtn.classList.add("is-armed");
      resetBtn.textContent = "Click again to reset";
      resetMsg.textContent = "This clears all points, answers, and notes on this device.";
      clearTimeout(resetTimer);
      resetTimer = setTimeout(function () { disarmReset(); resetMsg.textContent = ""; }, 6000);
    }
  });

  render();
})();

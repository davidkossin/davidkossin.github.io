(function () {
  "use strict";

  /* ---------- Project filters ---------- */
  var chips = Array.prototype.slice.call(document.querySelectorAll(".chip[data-filter]"));
  var projects = Array.prototype.slice.call(document.querySelectorAll(".project"));
  var filterStatus = document.getElementById("filter-status");
  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      var f = chip.dataset.filter;
      chips.forEach(function (c) { c.setAttribute("aria-pressed", String(c === chip)); });
      var shown = 0;
      projects.forEach(function (p) {
        var show = f === "all" || p.dataset.group === f;
        p.hidden = !show;
        if (show) shown++;
      });
      if (filterStatus) filterStatus.textContent = shown + (shown === 1 ? " project" : " projects") + " shown";
    });
  });

  /* ---------- Expandable project notes ---------- */
  document.querySelectorAll(".expand").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var panel = document.getElementById(btn.getAttribute("aria-controls"));
      var open = btn.getAttribute("aria-expanded") === "true";
      btn.setAttribute("aria-expanded", String(!open));
      panel.hidden = open;
    });
  });

  /* ---------- Before + concept galleries ---------- */
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function detailsHTML(it) {
    var h = "<h4>" + esc(it.title) + "</h4><p class=\"sub\">" + esc(it.sub) + "</p>";
    if (it.swatches) {
      h += "<div class=\"swatches\" aria-hidden=\"true\">" + it.swatches.map(function (c) { return "<span style=\"background:" + c + "\"></span>"; }).join("") + "</div>";
    }
    h += "<dl>" + it.rows.map(function (r) { return "<div><dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("") + "</dl>";
    return h;
  }

  function setImg(img, it) {
    img.src = it.src;
    img.alt = it.alt;
    img.width = it.w;
    img.height = it.h;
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
      b.innerHTML = "<img src=\"" + it.src + "\" alt=\"\" width=\"36\" height=\"46\" loading=\"lazy\"><span>" + esc(it.short) + "</span>";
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
    return items;
  }

  var laundryItems = [
    {
      id: "before-sink", kind: "before", short: "Before: Sink", title: "Before (Sink & Machines)",
      src: "images/laundry-before-sink.jpg", w: 1600, h: 2125,
      alt: "Before: the laundry room with the utility sink, base cabinet, and washer and dryer under the wall cabinets",
      sub: "The room as it is today, looking toward the sink and machines.",
      rows: [["Cabinets", "Cream wall cabinets and a small base cabinet under the utility sink"], ["Sink", "Utility sink with a basic faucet"], ["Floor", "White square tile"], ["Lighting", "One fluorescent ceiling fixture"]]
    },
    {
      id: "before-entry", kind: "before", short: "Before: Entry", title: "Before (Entry & Closet)",
      src: "images/laundry-before-entry.jpg", w: 1600, h: 2125,
      alt: "Before: the laundry room entry with louvered closet doors and a mirror on the wall",
      sub: "The entry side, with the louvered closet doors and wall mirror.",
      rows: [["Closet", "Louvered bifold closet doors"], ["Walls", "Wall mirror and hooks for coats and bags"], ["Floor", "White square tile with an entry mat"], ["Lighting", "One fluorescent ceiling fixture"]]
    },
    {
      id: "warm-oak", kind: "concept", short: "Concept 1: Warm Modern", title: "Concept 1: Warm Modern (White Oak & Matte Black)",
      src: "images/laundry-mockup-warm-oak.jpg", w: 864, h: 1152,
      alt: "Concept 1, Warm Modern: white oak cabinets, matte black hardware, and a stepped quartz counter that keeps the washer and dryer pedestals",
      sub: "White Oak & Matte Black",
      swatches: ["#c9a27a", "#f4f1ea", "#1f1f1f", "#e7e2da"],
      rows: [["Cabinets", "White oak uppers and lowers with a clean, flat-front look"], ["Hardware", "Matte black pulls, with a matte black faucet"], ["Counter & pedestals", "Stepped quartz counter: raised over the washer and dryer, which keep their pedestals, and lower at the sink"], ["Backsplash", "White subway tile"], ["Lighting", "Recessed ceiling lights and warm under-cabinet lighting"]]
    },
    {
      id: "sage-brass", kind: "concept", short: "Concept 2: Soft Modern", title: "Concept 2: Soft Modern (Sage Green & Brushed Brass)",
      src: "images/laundry-mockup-sage-brass.jpg", w: 864, h: 1152,
      alt: "Concept 2, Soft Modern: sage green cabinets, brushed brass hardware, and a continuous quartz counter without pedestals",
      sub: "Sage Green & Brushed Brass",
      swatches: ["#a9b8a2", "#c8a25a", "#f6f3ec", "#e9e4da"],
      rows: [["Cabinets", "Soft sage green cabinets above and beside the machines, plus the closet doors"], ["Hardware", "Brushed brass pulls and knobs"], ["Counter & pedestals", "One continuous quartz counter across the machines and sink, with no pedestals"], ["Backsplash", "White subway tile"], ["Lighting", "Linear LED ceiling fixture and under-cabinet lighting"]]
    },
    {
      id: "charcoal", kind: "concept", short: "Concept 3: Sleek Contemporary", title: "Concept 3: Sleek Contemporary (Matte Charcoal & Veined Quartz)",
      src: "images/laundry-mockup-charcoal.jpg", w: 864, h: 1152,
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

  var guttersItem = { index: 0, src: "images/gutters-before.jpg", w: 1600, h: 1205,
    alt: "White aluminum gutter with plants sprouting out of it and staining around the downspout elbow seam",
    title: "Gutters today: plants growing in the gutter" };
  document.getElementById("gutters-zoom").addEventListener("click", function () { lbOpen(guttersItem, this, [guttersItem]); });
  var screensItem = { index: 0, src: "images/screen-door-before.jpg", w: 1600, h: 2125,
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
      src: "images/kitchen-before.jpg", w: 1600, h: 1205,
      alt: "The galley kitchen today: two counter runs with dark granite countertops, honey wood raised-panel cabinets, stainless steel appliances, and the double-basin sink under the window",
      sub: "The galley kitchen as it is today.",
      rows: [["Layout", "Galley kitchen with two counter runs: the sink and dishwasher on the right under the window, and the range, microwave, and refrigerator on the left"], ["Counters", "Dark black granite countertops with a 4-inch granite backsplash and beige wall tile above"], ["Cabinets", "Warm honey wood raised-panel cabinets"], ["Fixtures", "Stainless steel appliances and an undermount double-basin sink"]]
    },
    {
      id: "kitchen-bright", kind: "concept", short: "Option 1: Bright White", title: "Option 1: Bright White Quartz & Subway Tile",
      src: "images/kitchen-mockup-bright-white.jpg", w: 1152, h: 864,
      alt: "Option 1: crisp pure-white quartz countertops and a glossy white subway tile backsplash, with the existing honey wood cabinets",
      sub: "Crisp white quartz and glossy white subway tile",
      swatches: ["#f7f6f2", "#ffffff", "#c99555", "#d9d3c8"],
      rows: [["Counters", "Crisp pure-white quartz replacing the dark granite"], ["Backsplash", "Clean glossy white subway tile"], ["Cabinets", "Existing honey wood cabinets stay"]]
    },
    {
      id: "kitchen-veined", kind: "concept", short: "Option 2: Soft Veined", title: "Option 2: Soft Veined Calacatta Quartz & Slab Backsplash",
      src: "images/kitchen-mockup-veined-quartz.jpg", w: 1152, h: 864,
      alt: "Option 2: soft veined Calacatta quartz with warm gray and taupe veining, continued up the wall as a full-height slab backsplash",
      sub: "Soft veining, carried up the wall",
      swatches: ["#f4f1ea", "#cfc6ba", "#b7aa9c", "#c99555"],
      rows: [["Counters", "Soft veined Calacatta quartz with subtle warm gray and taupe veining"], ["Backsplash", "The same veining runs continuously up the wall as a full-height slab backsplash"], ["Cabinets", "Existing honey wood cabinets stay"]]
    },
    {
      id: "kitchen-warm", kind: "concept", short: "Option 3: Warm Neutral", title: "Option 3: Warm Neutral Quartz & Cream Zellige Tile",
      src: "images/kitchen-mockup-warm-neutral.jpg", w: 1152, h: 864,
      alt: "Option 3: warm neutral quartz with cream veining and a handmade-look cream tile backsplash, beside the honey wood cabinets",
      sub: "Warm cream veining and handmade-look cream tile",
      swatches: ["#f3ead8", "#e4d3b4", "#c99555", "#d8c7a4"],
      rows: [["Counters", "Taj Mahal quartzite-look warm cream veining"], ["Backsplash", "Handmade-look cream tile that harmonizes with the honey wood cabinets and floor"], ["Cabinets", "Existing honey wood cabinets stay"]]
    }
  ];

  var closetGalleryItems = [
    {
      id: "closets-before-both", kind: "before", short: "Before: Both sides", title: "Before: Both sides, looking toward the master bath",
      src: "images/master-closets-2.jpg", w: 1600, h: 1205,
      alt: "The master bath dressing hallway with mirrored sliding closet doors on both sides, leading into the updated master bath with dark slate tile",
      sub: "The dressing hallway today, looking toward the master bath.",
      rows: [["Doors", "Dated 1980s bronze-framed mirrored bypass sliding closet doors on both sides"], ["Tracks", "Old bronze top and floor tracks"], ["Beyond", "The updated master bath with dark slate tile"]]
    },
    {
      id: "closets-before-left", kind: "before", short: "Before: Left wall", title: "Before: Mirrored closet doors on the left wall",
      src: "images/master-closets-1.jpg", w: 1600, h: 1205,
      alt: "The master bath dressing hallway with bronze-framed mirrored sliding closet doors along the left wall, one section open to show shelving and shoe storage",
      sub: "The left wall of the dressing hallway today.",
      rows: [["Doors", "Bronze-framed mirrored sliding closet doors along the left wall"], ["Inside", "One section is open, showing shelving and shoe storage"], ["Tracks", "Old bronze top and floor tracks"]]
    },
    {
      id: "closets-frosted", kind: "concept", short: "Option 1: Frosted Glass", title: "Option 1: Frosted Fluted Glass & Matte Black Frames",
      src: "images/closets-mockup-frosted-glass.jpg", w: 1152, h: 864,
      alt: "Option 1: frosted fluted glass sliding closet doors in ultra-slim matte black aluminum frames",
      sub: "Architectural reeded glass in slim black frames",
      swatches: ["#d5ddd8", "#1f1f1f", "#8d6a45", "#cfc8be"],
      rows: [["Doors", "Architectural reeded glass in ultra-slim black aluminum frames"], ["Look", "The black frames tie into the dark slate bathroom tile"], ["Style", "Frosted fluted glass bypass sliders"]]
    },
    {
      id: "closets-white", kind: "concept", short: "Option 2: White Panel", title: "Option 2: Clean White Slim-Shaker Panels",
      src: "images/closets-mockup-white-panel.jpg", w: 1152, h: 864,
      alt: "Option 2: crisp matte-white slim-shaker sliding closet doors with recessed matte-black pulls",
      sub: "Bright, timeless white panels",
      swatches: ["#f7f6f2", "#1f1f1f", "#8d6a45", "#e7e2da"],
      rows: [["Doors", "Crisp matte-white solid bypass sliders with a slim-shaker panel"], ["Hardware", "Recessed matte-black pulls"], ["Look", "Bright and timeless, and coordinates with the laundry room doors"]]
    },
    {
      id: "closets-wood", kind: "concept", short: "Option 3: Warm Wood", title: "Option 3: Warm Natural White Oak Panels",
      src: "images/closets-mockup-warm-wood.jpg", w: 1152, h: 864,
      alt: "Option 3: warm natural white oak flat-panel sliding closet doors with vertical grain and recessed black pulls",
      sub: "Vertical-grain white oak",
      swatches: ["#c9a27a", "#1f1f1f", "#8d6a45", "#e6d3b8"],
      rows: [["Doors", "Flat-panel vertical-grain wood bypass sliders"], ["Hardware", "Minimalist recessed black pulls"], ["Look", "Warm natural white oak that bridges the hardwood floor and the slate bath"]]
    }
  ];


  initGallery("", laundryItems);
  initGallery("kitchen-", kitchenItems);
  initGallery("closets-", closetGalleryItems);

  /* ---------- Quote comparison (illustrative example data) ---------- */
  var quotes = {
    stone: {
      cols: ["Materials", "Labor", "Haul-away / demo"],
      rows: [
        { name: "Example Stoneworks Co.", rating: "4.8", reviews: 212, lic: "ok", licText: "FL DBPR license checked · insured", status: "received",
          prices: ["$9,400", "$3,100", "$450"], extra: ["Bundle discount", "−$650"], total: "$12,300",
          note: "<strong>Bundle savings:</strong> kitchen + laundry quartz from one shared slab, with a single templating visit (−$650)." },
        { name: "Sample Countertop Studio", rating: "4.6", reviews: 98, lic: "ok", licText: "FL DBPR license checked · insured", status: "received",
          prices: ["$8,900", "$3,300", "$400"], extra: null, total: "$12,600",
          note: "<strong>Missing line item:</strong> plumbing reconnect is not included. Kitchen only; laundry quartz not priced." },
        { name: "Placeholder Granite & Quartz", rating: "4.9", reviews: 341, lic: "ok", licText: "FL DBPR license checked · insured", status: "requested",
          prices: [null, null, null], extra: null, total: null,
          note: "Asked for a combined kitchen + laundry price. Reply pending." },
        { name: "Demo Surfaces LLC", rating: "4.2", reviews: 47, lic: "warn", licText: "FL DBPR license checked · insurance not confirmed", status: "called",
          prices: [null, null, null], extra: null, total: null,
          note: "Reached by phone; sending details by email. Confirm insurance before comparing." }
      ]
    },
    gutters: {
      cols: ["Debris clearing", "Downspout flush", "Inspection & brackets"],
      rows: [
        { name: "Example Gutter Care", rating: "4.7", reviews: 156, lic: "ok", licText: "FL DBPR license checked · insured", status: "received",
          prices: ["$220", "$60", "$70"], extra: null, total: "$350",
          note: "Includes before-and-after photos. Minor bracket fixes included. Ask them to confirm experience working on concrete tile roofs." },
        { name: "Sample Roof & Gutter", rating: "4.5", reviews: 83, lic: "ok", licText: "FL DBPR license checked · insured", status: "received",
          prices: ["$250", "Included", "$95"], extra: null, total: "$345",
          note: "<strong>Ask about:</strong> photo proof after completion is not mentioned." },
        { name: "Placeholder Home Services", rating: "4.4", reviews: 39, lic: "ok", licText: "FL DBPR license checked · insured", status: "requested",
          prices: [null, null, null], extra: null, total: null,
          note: "Quote requested online. Reply pending." }
      ]
    },
    screens: {
      cols: ["Doors (materials)", "Installation", "Punch-list fixes"],
      rows: [
        { name: "Example Handyman Team", rating: "4.8", reviews: 124, lic: "ok", licText: "FL DBPR license checked · insured", status: "received",
          prices: ["$640", "$260", "$150"], extra: null, total: "$1,050",
          note: "<strong>Bundle:</strong> measuring, door install, and punch-list fixes in one visit." },
        { name: "Sample Door Supply & Install", rating: "4.6", reviews: 71, lic: "ok", licText: "FL DBPR license checked · insured", status: "requested",
          prices: [null, null, null], extra: null, total: null,
          note: "Quote requested. Asked whether punch-list fixes can be added and whether they can arrange HOA gate access." },
        { name: "Demo Fix-It Pros", rating: "4.3", reviews: 28, lic: "warn", licText: "FL DBPR license check pending", status: "called",
          prices: [null, null, null], extra: null, total: null,
          note: "<strong>Missing line item:</strong> phone estimate covered installation only; doors would be bought separately." }
      ]
    }
  };
  var statusMap = {
    received: { cls: "st-received", label: "Estimate Received", icon: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 12.5l4.5 4.5L19 7.5\"/></svg>" },
    requested: { cls: "st-requested", label: "Quote Requested", icon: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 6h16v12H4z\"/><path d=\"M4 7l8 6 8-6\"/></svg>" },
    called: { cls: "st-called", label: "Called", icon: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M6 4h3l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v3a2 2 0 0 1-2 2A14 14 0 0 1 4 6a2 2 0 0 1 2-2z\"/></svg>" }
  };
  function statusHTML(s) { var m = statusMap[s]; return "<span class=\"st " + m.cls + "\">" + m.icon + m.label + "</span>"; }
  function licHTML(r) {
    var icon = r.lic === "ok"
      ? "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z\"/><path d=\"M9 12l2 2 4-4\"/></svg>"
      : "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M12 4l9 16H3z\"/><path d=\"M12 10v4M12 17h.01\"/></svg>";
    return "<span class=\"lic " + (r.lic === "ok" ? "lic-ok" : "lic-warn") + "\">" + icon + esc(r.licText) + "</span>";
  }
  function priceCell(v) { return v == null ? "<span class=\"pending\">Pending</span>" : esc(v); }

  function renderQuotes(key) {
    var q = quotes[key];
    var panel = document.getElementById("quote-panel");
    var head = "<tr><th scope=\"col\">Contractor (example)</th><th scope=\"col\">Rating</th><th scope=\"col\">License &amp; insurance</th><th scope=\"col\">Outreach</th>" +
      q.cols.map(function (c) { return "<th scope=\"col\">" + esc(c) + "</th>"; }).join("") +
      "<th scope=\"col\">Total</th><th scope=\"col\">Grok Bot's notes</th></tr>";
    var body = q.rows.map(function (r) {
      var prices = r.prices.map(function (p) { return "<td class=\"num\">" + priceCell(p) + "</td>"; }).join("");
      var total = r.total == null ? "<span class=\"pending\">Pending</span>" : esc(r.total);
      var extra = r.extra ? "<div class=\"discount num\">" + esc(r.extra[0]) + " " + esc(r.extra[1]) + "</div>" : "";
      return "<tr><th scope=\"row\"><span class=\"co-name\">" + esc(r.name) + "</span><span class=\"co-tag\">Example · West Palm Beach area</span></th>" +
        "<td class=\"rating\"><span class=\"stars\" aria-hidden=\"true\">★</span> " + r.rating + " <span class=\"pending\">(" + r.reviews + ")</span></td>" +
        "<td>" + licHTML(r) + "</td><td>" + statusHTML(r.status) + "</td>" + prices +
        "<td class=\"num total\">" + total + extra + "</td><td class=\"gb-note\">" + r.note + "</td></tr>";
    }).join("");
    var table = "<div class=\"table-wrap\"><table class=\"quotes\"><thead>" + head + "</thead><tbody>" + body + "</tbody></table></div>";
    var cards = "<div class=\"quote-cards\">" + q.rows.map(function (r) {
      var lines = q.cols.map(function (c, i) { return "<dt>" + esc(c) + "</dt><dd>" + priceCell(r.prices[i]) + "</dd>"; }).join("");
      if (r.extra) lines += "<dt>" + esc(r.extra[0]) + "</dt><dd class=\"discount\">" + esc(r.extra[1]) + "</dd>";
      lines += "<dt>Total</dt><dd class=\"total\">" + (r.total == null ? "<span class=\"pending\">Pending</span>" : esc(r.total)) + "</dd>";
      return "<article class=\"qcard\"><div class=\"qcard-top\"><div><span class=\"co-name\">" + esc(r.name) + "</span><span class=\"co-tag\">Example · West Palm Beach area</span>" +
        "<div class=\"rating\"><span class=\"stars\" aria-hidden=\"true\">★</span> " + r.rating + " <span class=\"pending\">(" + r.reviews + " reviews)</span></div></div>" + statusHTML(r.status) + "</div>" +
        "<div style=\"margin-top:8px\">" + licHTML(r) + "</div><dl>" + lines + "</dl>" +
        "<div class=\"gb\"><b>Grok Bot's notes</b>" + r.note + "</div></article>";
    }).join("") + "</div>";
    panel.innerHTML = table + cards;
  }

  var qtabs = Array.prototype.slice.call(document.querySelectorAll("#quote-tabs [role=tab]"));
  function selectQuoteTab(tab) {
    qtabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    });
    document.getElementById("quote-panel").setAttribute("aria-labelledby", tab.id);
    renderQuotes(tab.dataset.quote);
  }
  qtabs.forEach(function (t, i) {
    t.addEventListener("click", function () { selectQuoteTab(t); });
    t.addEventListener("keydown", function (e) {
      var n = null;
      if (e.key === "ArrowRight") n = qtabs[(i + 1) % qtabs.length];
      if (e.key === "ArrowLeft") n = qtabs[(i - 1 + qtabs.length) % qtabs.length];
      if (n) { e.preventDefault(); selectQuoteTab(n); n.focus(); }
    });
  });
  renderQuotes("stone");

  /* ---------- Tap-to-pick choices (saved on this device) ---------- */
  var STORE_KEY = "momshouse-choices-v1";
  var QUESTIONS = [
    { project: "laundry", title: "Laundry Room Renovation", items: [["laundry-style", "Favorite style"], ["laundry-pedestals", "Keep washer & dryer pedestals"]] },
    { project: "kitchen", title: "Kitchen Countertops Replacement", items: [["kitchen-look", "Countertop look"], ["kitchen-backsplash", "Replace backsplash too"]] },
    { project: "closets", title: "Master Bath Closet Doors Replacement", items: [["closets-style", "Preferred style"]] },
    { project: "screens", title: "Patio Screen Doors", items: [["screens-count", "How many doors need work"], ["screens-mesh", "Upgrade to pet-resistant mesh"]] },
    { project: "gutters", title: "Roof Gutter Cleaning & Inspection", items: [["gutters-guards", "Add gutter guards after cleaning"]] }
  ];
  var saved = { answers: {}, notes: {} };
  try {
    var raw = window.localStorage.getItem(STORE_KEY);
    if (raw) { var parsed = JSON.parse(raw); saved.answers = parsed.answers || {}; saved.notes = parsed.notes || {}; }
  } catch (e) { /* storage unavailable: choices still work for this visit */ }
  function persist() {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(saved)); return true; } catch (e) { return false; }
  }
  function projectOf(key) { return key.split("-")[0]; }
  function showSaved(project) {
    var el = document.querySelector('[data-saved-for="' + project + '"]');
    if (!el) return;
    el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>Saved automatically';
  }
  function paintAnswers() {
    document.querySelectorAll(".pill[data-q]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(saved.answers[b.dataset.q] === b.dataset.v));
    });
  }
  document.querySelectorAll(".pill[data-q]").forEach(function (b) {
    b.addEventListener("click", function () {
      var key = b.dataset.q;
      if (saved.answers[key] === b.dataset.v) delete saved.answers[key];
      else saved.answers[key] = b.dataset.v;
      persist();
      paintAnswers();
      showSaved(projectOf(key));
      if (window.momshousePendingRefresh) window.momshousePendingRefresh();
    });
  });
  document.querySelectorAll("textarea[data-note]").forEach(function (t) {
    var pid = t.dataset.note;
    if (saved.notes[pid]) t.value = saved.notes[pid];
    t.addEventListener("input", function () {
      if (t.value.trim()) saved.notes[pid] = t.value; else delete saved.notes[pid];
      persist();
      showSaved(pid);
    });
  });
  paintAnswers();
  QUESTIONS.forEach(function (p) {
    var answered = p.items.some(function (it) { return saved.answers[it[0]]; }) || saved.notes[p.project];
    if (answered) showSaved(p.project);
  });

  function choicesText() {
    var lines = ["Mom's House Renovations: Our Choices", ""];
    QUESTIONS.forEach(function (p) {
      lines.push(p.title);
      p.items.forEach(function (it) {
        lines.push("- " + it[1] + ": " + (saved.answers[it[0]] || "No answer yet"));
      });
      if (saved.notes[p.project] && saved.notes[p.project].trim()) lines.push("- Note: " + saved.notes[p.project].trim());
      lines.push("");
    });
    return lines.join("\n").trim();
  }
  var copyBtn = document.getElementById("copy-choices");
  var copyFeedback = document.getElementById("copy-feedback");
  var copyFallback = document.getElementById("copy-fallback");
  function fallbackCopy(text) {
    copyFallback.hidden = false;
    copyFallback.value = text;
    copyFallback.focus();
    copyFallback.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    if (ok) copyFallback.hidden = true;
    return ok;
  }
  if (copyBtn) {
    copyBtn.addEventListener("click", function () {
      var text = choicesText();
      var done = function () { copyFeedback.textContent = "Copied! Ready to paste in a text or email"; };
      var manual = function () {
        if (fallbackCopy(text)) done();
        else copyFeedback.textContent = "Your choices are shown below. Select the text and copy it.";
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, manual);
      } else manual();
    });
  }

  /* ---------- Pending tasks ---------- */
  var PENDING_KEY = "momshouse-pending-v1";
  var standaloneDone = {};
  try {
    var pendingRaw = window.localStorage.getItem(PENDING_KEY);
    if (pendingRaw) standaloneDone = JSON.parse(pendingRaw) || {};
  } catch (e) { standaloneDone = {}; }
  function persistPending() {
    try { window.localStorage.setItem(PENDING_KEY, JSON.stringify(standaloneDone)); } catch (e) { /* keep going for this visit */ }
  }
  function refreshPending() {
    var open = 0;
    document.querySelectorAll(".pending-item").forEach(function (item) {
      var done = false;
      var answer = "";
      if (item.dataset.pendingQ) {
        answer = saved.answers[item.dataset.pendingQ] || "";
        done = !!answer;
      } else if (item.dataset.standalone) {
        done = !!standaloneDone[item.dataset.standalone];
      }
      item.classList.toggle("is-done", done);
      var status = item.querySelector("[data-status]");
      if (status) status.textContent = done ? "Done" : "Pending";
      var ans = item.querySelector("[data-answer]");
      if (ans) ans.textContent = answer ? "Your answer: " + answer : "";
      if (!done) open++;
    });
    var count = document.getElementById("pending-count");
    if (count) count.textContent = String(open);
    var jump = document.getElementById("jump-pending");
    if (jump) jump.setAttribute("aria-label", "Jump to Pending Tasks, " + open + (open === 1 ? " task still open" : " tasks still open"));
    var summary = document.getElementById("pending-summary");
    if (summary) {
      summary.textContent = open === 0
        ? "All pending tasks are done."
        : open + (open === 1 ? " task is" : " tasks are") + " still open. Answering a question on a project card marks that task done.";
    }
  }
  window.momshousePendingRefresh = refreshPending;
  var hoa = document.getElementById("hoa-done");
  if (hoa) {
    hoa.checked = !!standaloneDone.hoa;
    hoa.addEventListener("change", function () {
      if (hoa.checked) standaloneDone.hoa = true; else delete standaloneDone.hoa;
      persistPending();
      refreshPending();
    });
  }
  function showAllProjects() {
    var all = document.querySelector('.chip[data-filter="all"]');
    if (all && all.getAttribute("aria-pressed") !== "true") all.click();
  }
  document.querySelectorAll(".goto-project").forEach(function (btn) {
    btn.addEventListener("click", function () {
      showAllProjects();
      var target = document.getElementById(btn.dataset.target);
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      var heading = target.querySelector("h3");
      if (heading) {
        heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    });
  });
  var jumpPending = document.getElementById("jump-pending");
  if (jumpPending) {
    jumpPending.addEventListener("click", function (e) {
      var target = document.getElementById("pending-tasks");
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
  refreshPending();
})();

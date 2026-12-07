(function () {
  "use strict";

  var SVGNS = "http://www.w3.org/2000/svg";
  var NODE_W = 176, NODE_H = 64, SPOUSE_GAP = 28, SIB_GAP = 36, ROW_H = 150;
  var MIN_K = 0.03, MAX_K = 3;
  var SEX_COLOR = { M: "#56B4E9", F: "#E69F00", U: "#b4bdd9" };

  var stage = document.getElementById("ft-stage");
  var svg = document.getElementById("ft-svg");
  var viewport = document.getElementById("ft-viewport");
  var statusEl = document.getElementById("ft-status");
  var panel = document.getElementById("ft-panel");
  var panelBody = document.getElementById("ft-panel-body");
  var searchInput = document.getElementById("ft-search");
  var resultsEl = document.getElementById("ft-results");
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var model = null;      // { people: Map, order: [] }
  var current = null;    // current layout
  var state = { selected: null, mode: "all", focusId: null };
  var view = { k: 1, x: 0, y: 0 };
  var nodeEls = new Map();
  var anim = 0, touched = false;

  /* ---------- helpers ---------- */
  function svgEl(name, attrs) {
    var e = document.createElementNS(SVGNS, name);
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function h(tag, props, kids) {
    var e = document.createElement(tag);
    if (props) for (var k in props) {
      if (k === "class") e.className = props[k];
      else if (k === "text") e.textContent = props[k];
      else e.setAttribute(k, props[k]);
    }
    if (kids) kids.forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function str(v) { return v == null ? "" : String(v).trim(); }
  function yearOf(d) { var m = /\b(\d{3,4})\b/.exec(str(d)); return m ? parseInt(m[1], 10) : null; }
  function fold(s) { return str(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function isMobile() { return window.matchMedia("(max-width: 720px)").matches; }

  /* ---------- data normalisation (privacy is enforced here) ---------- */
  function eventOf(v) {
    if (v == null) return { date: "", place: "" };
    if (typeof v === "string" || typeof v === "number") return { date: str(v), place: "" };
    return { date: str(v.date), place: str(v.place) };
  }
  function idList(v) {
    if (v == null) return [];
    if (!Array.isArray(v)) v = [v];
    return v.map(function (x) { return x && typeof x === "object" ? str(x.id) : str(x); }).filter(Boolean);
  }
  function normalize(raw) {
    var list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.people) ? raw.people : []);
    var people = new Map(), order = [];
    list.forEach(function (r) {
      if (!r || typeof r !== "object" || r.id == null || str(r.id) === "") return;
      var id = str(r.id);
      if (people.has(id)) return;
      var name = str(r.name) || [str(r.given), str(r.surname)].filter(Boolean).join(" ") || "Unnamed";
      var living = r.living === true || r.living === "true" || r.living === 1;
      var sx = str(r.sex || r.gender).charAt(0).toUpperCase();
      var p = {
        id: id, name: name,
        sex: sx === "M" ? "M" : sx === "F" ? "F" : "U",
        living: living,
        birth: eventOf(r.birth), death: eventOf(r.death),
        parents: idList(r.parents), spouses: idList(r.spouses), childrenHint: idList(r.children),
        bio: Array.isArray(r.bio) ? r.bio.map(str).filter(Boolean) : (str(r.bio) ? str(r.bio).split(/\n{2,}/) : []),
        facts: (Array.isArray(r.facts) ? r.facts : []).map(function (f) {
          if (f == null) return null;
          if (typeof f !== "object") return { text: str(f), source: "", confidence: "" };
          return { text: str(f.text), source: str(f.source), confidence: str(f.confidence) };
        }).filter(function (f) { return f && f.text; }),
        photos: (Array.isArray(r.photos) ? r.photos : []).map(function (ph) {
          if (ph == null) return null;
          if (typeof ph !== "object") return { file: str(ph), caption: "", source: "" };
          return { file: str(ph.file), caption: str(ph.caption), source: str(ph.source) };
        }).filter(function (ph) { return ph && ph.file; }),
        aka: (Array.isArray(r.aka) ? r.aka : (r.aka ? [r.aka] : [])).map(str).filter(Boolean)
      };
      // Privacy: a living person's birth date is dropped here and never reaches the DOM.
      if (p.living) p.birth.date = "";
      people.set(id, p);
      order.push(id);
    });
    // Resolve references; make spouse links symmetric; honour optional children[] hints.
    people.forEach(function (p) {
      p.parents = uniq(p.parents.filter(function (x) { return people.has(x) && x !== p.id; }));
      p.spouses = uniq(p.spouses.filter(function (x) { return people.has(x) && x !== p.id; }));
    });
    people.forEach(function (p) {
      p.spouses.forEach(function (s) {
        var q = people.get(s);
        if (q.spouses.indexOf(p.id) < 0) q.spouses.push(p.id);
      });
      p.childrenHint.forEach(function (c) {
        var q = people.get(c);
        if (q && c !== p.id && q.parents.indexOf(p.id) < 0) q.parents.push(p.id);
      });
    });
    people.forEach(function (p) { p.children = []; });
    order.forEach(function (id) {
      people.get(id).parents.forEach(function (pid) { people.get(pid).children.push(id); });
    });
    return { people: people, order: order };
  }
  function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }

  function lifespan(p) {
    if (p.living) return "Living";
    var b = yearOf(p.birth.date), d = yearOf(p.death.date);
    if (b && d) return b + " – " + d;
    if (b) return p.death.date ? b + " – ?" : "b. " + b;
    if (d) return "? – " + d;
    return "";
  }

  /* ---------- layout ---------- */
  function computeLayout(visible) {
    var people = model.people;
    var ids = model.order.filter(function (id) { return visible.has(id); });
    var n = ids.length;
    var P = new Map(), S = new Map(), C = new Map();
    ids.forEach(function (id) {
      var p = people.get(id);
      P.set(id, p.parents.filter(function (x) { return visible.has(x); }));
      S.set(id, p.spouses.filter(function (x) { return visible.has(x); }));
      C.set(id, []);
    });
    ids.forEach(function (id) { P.get(id).forEach(function (pp) { C.get(pp).push(id); }); });

    // generations
    var gen = new Map(); ids.forEach(function (id) { gen.set(id, 0); });
    var capG = Math.min(n, 60);
    function solve() {
      for (var it = 0; it < capG + 2; it++) {
        var ch = false;
        ids.forEach(function (id) {
          var g = gen.get(id);
          P.get(id).forEach(function (pp) { if (gen.get(pp) + 1 > g) g = Math.min(gen.get(pp) + 1, capG); });
          S.get(id).forEach(function (sp) { if (gen.get(sp) > g) g = gen.get(sp); });
          if (g !== gen.get(id)) { gen.set(id, g); ch = true; }
        });
        if (!ch) break;
      }
    }
    solve();
    for (var r = 0; r < 4; r++) {
      var moved = false;
      ids.forEach(function (id) {
        if (P.get(id).length || !C.get(id).length) return;
        var t = Math.min.apply(null, C.get(id).map(function (c) { return gen.get(c); })) - 1;
        if (t > gen.get(id)) { gen.set(id, t); moved = true; }
      });
      if (!moved) break;
      solve();
    }

    // units: connected components over spouse links
    var unitOf = new Map(), units = [];
    ids.forEach(function (id) {
      if (unitOf.has(id)) return;
      var comp = [], q = [id]; unitOf.set(id, -1);
      while (q.length) { var x = q.shift(); comp.push(x); S.get(x).forEach(function (y) { if (!unitOf.has(y)) { unitOf.set(y, -1); q.push(y); } }); }
      var u = { id: units.length, members: orderChain(comp, S), kids: [], parent: null };
      u.members.forEach(function (m) { unitOf.set(m, u.id); });
      u.gen = Math.max.apply(null, u.members.map(function (m) { return gen.get(m); }));
      units.push(u);
    });

    function sortKey(id) { var y = yearOf(people.get(id).birth.date); return y == null ? 99999 : y; }
    // layout parent per unit
    units.forEach(function (u) {
      for (var i = 0; i < u.members.length && !u.parent; i++) {
        var ps = P.get(u.members[i]);
        for (var j = 0; j < ps.length; j++) {
          var pu = units[unitOf.get(ps[j])];
          if (pu.gen < u.gen) { u.parent = pu; u.linkMember = u.members[i]; break; }
        }
      }
      u.key = sortKey(u.linkMember || u.members[0]);
      u.name = fold(people.get(u.linkMember || u.members[0]).name);
    });
    function cmp(a, b) { return a.key - b.key || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || a.id - b.id; }
    var roots = [];
    units.forEach(function (u) { if (u.parent) u.parent.kids.push(u); else roots.push(u); });
    units.forEach(function (u) { u.kids.sort(cmp); });
    roots.sort(function (a, b) { return a.gen - b.gen || cmp(a, b); });

    function uw(u) { return u.members.length * NODE_W + (u.members.length - 1) * SPOUSE_GAP; }
    (function measure(list) {
      list.forEach(function (u) {
        measure(u.kids);
        var kw = 0; u.kids.forEach(function (k) { kw += k.sub; });
        if (u.kids.length) kw += (u.kids.length - 1) * SIB_GAP;
        u.sub = Math.max(uw(u), kw); u.kidsW = kw;
      });
    })(roots);

    var pos = new Map();
    function place(u, left) {
      var w = uw(u), center;
      if (u.kids.length) {
        var cl = left + (u.sub - u.kidsW) / 2;
        var cs = [];
        u.kids.forEach(function (k) { place(k, cl); cs.push(k.center); cl += k.sub + SIB_GAP; });
        center = (cs[0] + cs[cs.length - 1]) / 2;
        center = clamp(center, left + w / 2, left + u.sub - w / 2);
      } else center = left + u.sub / 2;
      u.center = center;
      var x0 = center - w / 2;
      u.members.forEach(function (m, i) { pos.set(m, { x: x0 + i * (NODE_W + SPOUSE_GAP), y: u.gen * ROW_H, unit: u, idx: i }); });
    }
    var cursor = 0;
    roots.forEach(function (u) { place(u, cursor); cursor += u.sub + SIB_GAP * 2; });

    // edges
    var edges = [], seen = new Set();
    function addEdge(ax, ay, cx, cy, secondary) {
      var busY = Math.max(ay + 10, cy - 28);
      var d = "M" + ax + " " + ay + "V" + busY + "H" + cx + "V" + cy;
      var key = d + (secondary ? "s" : "");
      if (seen.has(key)) return; seen.add(key);
      edges.push({ d: d, secondary: secondary });
    }
    ids.forEach(function (id) {
      var ps = P.get(id); if (!ps.length) return;
      var c = pos.get(id), cx = c.x + NODE_W / 2, cy = c.y;
      var layoutParent = c.unit.parent;
      var rest = ps.slice();
      if (ps.length >= 2 && pos.get(ps[0]).unit === pos.get(ps[1]).unit) {
        var a = pos.get(ps[0]), b = pos.get(ps[1]);
        var left = a.x < b.x ? a : b, right = a.x < b.x ? b : a, ax, ay;
        if (Math.abs(a.idx - b.idx) === 1) { ax = (left.x + NODE_W + right.x) / 2; ay = a.y + NODE_H / 2; }
        else { ax = (left.x + right.x + NODE_W) / 2; ay = a.y + NODE_H; }
        addEdge(ax, ay, cx, cy, a.unit !== layoutParent);
        rest = ps.slice(2);
      }
      rest.forEach(function (pp) {
        var q = pos.get(pp);
        addEdge(q.x + NODE_W / 2, q.y + NODE_H, cx, cy, q.unit !== layoutParent);
      });
    });
    var links = [];
    units.forEach(function (u) {
      for (var i = 0; i + 1 < u.members.length; i++) {
        var a = pos.get(u.members[i]), y = a.y + NODE_H / 2;
        links.push("M" + (a.x + NODE_W) + " " + y + "H" + (a.x + NODE_W + SPOUSE_GAP));
      }
      u.members.forEach(function (m, i) {
        S.get(m).forEach(function (o) {
          var j = u.members.indexOf(o);
          if (j > i + 1) {
            var a = pos.get(m), b = pos.get(o), y = a.y + NODE_H;
            var x1 = a.x + NODE_W / 2, x2 = b.x + NODE_W / 2;
            links.push("M" + x1 + " " + y + "C" + x1 + " " + (y + 22) + " " + x2 + " " + (y + 22) + " " + x2 + " " + y);
          }
        });
      });
    });

    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pos.forEach(function (p) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x + NODE_W);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + NODE_H + 24);
    });
    return { ids: ids, pos: pos, edges: edges, links: links, bounds: { minX: minX, maxX: maxX, minY: minY, maxY: maxY } };
  }

  function orderChain(members, S) {
    if (members.length < 2) return members.slice();
    var deg = function (m) { return S.get(m).filter(function (x) { return members.indexOf(x) >= 0; }).length; };
    var ends = members.filter(function (m) { return deg(m) === 1; });
    var out = [], seen = {};
    if (ends.length === 2 && members.every(function (m) { return deg(m) <= 2; })) {
      var cur = ends[0];
      while (cur && !seen[cur]) {
        seen[cur] = 1; out.push(cur);
        cur = S.get(cur).filter(function (x) { return !seen[x] && members.indexOf(x) >= 0; })[0];
      }
      return out;
    }
    var hub = members.slice().sort(function (a, b) { return deg(b) - deg(a); })[0];
    seen[hub] = 1;
    var sides = [[], []];
    function walk(m, side) {
      seen[m] = 1; sides[side].push(m);
      S.get(m).forEach(function (x) { if (!seen[x] && members.indexOf(x) >= 0) walk(x, side); });
    }
    S.get(hub).forEach(function (x, i) { if (!seen[x]) walk(x, i % 2); });
    members.forEach(function (m) { if (!seen[m]) walk(m, 1); });
    return sides[0].reverse().concat([hub], sides[1]);
  }

  /* ---------- rendering ---------- */
  function wrapName(name) {
    var max = 19, lines = [], rest = name.replace(/\s+/g, " ").trim();
    for (var l = 0; l < 2 && rest; l++) {
      if (rest.length <= max) { lines.push(rest); rest = ""; break; }
      if (l === 1) { lines.push(rest.slice(0, max - 1) + "…"); rest = ""; break; }
      var cut = rest.lastIndexOf(" ", max);
      if (cut <= 0) cut = max;
      lines.push(rest.slice(0, cut)); rest = rest.slice(cut).trim();
    }
    return lines;
  }

  function marker(sex, cx, cy) {
    var c = SEX_COLOR[sex];
    if (sex === "M") return svgEl("rect", { x: cx - 6, y: cy - 6, width: 12, height: 12, fill: c });
    if (sex === "F") return svgEl("circle", { cx: cx, cy: cy, r: 6.5, fill: c });
    return svgEl("path", { d: "M" + cx + " " + (cy - 7.5) + "L" + (cx + 7.5) + " " + cy + "L" + cx + " " + (cy + 7.5) + "L" + (cx - 7.5) + " " + cy + "Z", fill: c });
  }

  function render() {
    viewport.textContent = "";
    nodeEls.clear();
    if (!current) return;
    var gE = svgEl("g"), gL = svgEl("g"), gN = svgEl("g");
    current.edges.forEach(function (e) { gE.appendChild(svgEl("path", { "class": "edge" + (e.secondary ? " secondary" : ""), d: e.d })); });
    current.links.forEach(function (d) { gL.appendChild(svgEl("path", { "class": "spouse-link", d: d })); });
    current.ids.forEach(function (id) {
      var p = model.people.get(id), pos = current.pos.get(id);
      var sexWord = p.sex === "M" ? "male" : p.sex === "F" ? "female" : "sex not specified";
      var g = svgEl("g", { "class": "node", transform: "translate(" + pos.x + " " + pos.y + ")", "data-id": id, tabindex: "0", role: "button", "aria-label": p.name + (lifespan(p) ? ", " + lifespan(p) : "") });
      var t = svgEl("title"); t.textContent = p.name + (lifespan(p) ? " (" + lifespan(p) + ")" : "") + ", " + sexWord; g.appendChild(t);
      g.appendChild(svgEl("rect", { "class": "card", width: NODE_W, height: NODE_H, rx: 10, ry: 10 }));
      g.appendChild(marker(p.sex, 17, NODE_H / 2));
      var lines = wrapName(p.name), life = lifespan(p);
      var base = lines.length === 2 ? (life ? 23 : 30) : (life ? 28 : 36);
      lines.forEach(function (ln, i) {
        var tx = svgEl("text", { "class": "nm", x: 34, y: base + i * 16 }); tx.textContent = ln; g.appendChild(tx);
      });
      if (life) {
        var dt = svgEl("text", { "class": "dt", x: 34, y: base + lines.length * 16 + 1 }); dt.textContent = life; g.appendChild(dt);
      }
      nodeEls.set(id, g);
      gN.appendChild(g);
    });
    viewport.appendChild(gE); viewport.appendChild(gL); viewport.appendChild(gN);
    updateClasses();
  }

  function updateClasses() {
    nodeEls.forEach(function (g, id) {
      g.classList.toggle("selected", id === state.selected);
      g.classList.toggle("focus-root", state.mode !== "all" && id === state.focusId);
    });
  }

  /* ---------- view transform ---------- */
  function applyView() { viewport.setAttribute("transform", "translate(" + view.x + " " + view.y + ") scale(" + view.k + ")"); }
  function stop() { if (anim) { cancelAnimationFrame(anim); anim = 0; } }
  function animateTo(t, dur) {
    stop();
    if (reduceMotion || !dur) { view = { k: t.k, x: t.x, y: t.y }; applyView(); return; }
    var s = { k: view.k, x: view.x, y: view.y }, t0 = performance.now();
    (function step(now) {
      var f = clamp((now - t0) / dur, 0, 1), e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
      // interpolate in log-scale so zoom feels even
      var k = Math.exp(Math.log(s.k) + (Math.log(t.k) - Math.log(s.k)) * e);
      view = { k: k, x: s.x + (t.x - s.x) * e, y: s.y + (t.y - s.y) * e };
      applyView();
      anim = f < 1 ? requestAnimationFrame(step) : 0;
    })(t0);
  }
  function insets() {
    var open = panel.classList.contains("open"), r = 0, b = 0;
    if (open) { if (isMobile()) b = stage.clientHeight * 0.55; else r = Math.min(400, stage.clientWidth); }
    return { r: r, b: b };
  }
  function fitTarget() {
    if (!current || !current.pos.size) return { k: 1, x: 0, y: 0 };
    var W = stage.clientWidth, H = stage.clientHeight, ins = insets(), pad = 40, bd = current.bounds;
    var aw = Math.max(80, W - ins.r - pad * 2), ah = Math.max(80, H - ins.b - pad * 2);
    var bw = bd.maxX - bd.minX, bh = bd.maxY - bd.minY;
    var k = clamp(Math.min(aw / bw, ah / bh, 1), MIN_K, MAX_K);
    return { k: k, x: pad + (aw - bw * k) / 2 - bd.minX * k, y: pad + (ah - bh * k) / 2 - bd.minY * k };
  }
  function fit(dur) { touched = true; animateTo(fitTarget(), dur == null ? 700 : dur); }
  // First view: whole tree when it stays readable, otherwise the top of the tree at a readable size.
  function initialView() {
    var ft = fitTarget();
    if (ft.k >= 0.3 || !current || !current.pos.size) { animateTo(ft, 0); return; }
    var bd = current.bounds, mid = (bd.minX + bd.maxX) / 2, best = null;
    current.pos.forEach(function (p) {
      if (p.y === bd.minY && (!best || Math.abs(p.x + NODE_W / 2 - mid) < Math.abs(best.x + NODE_W / 2 - mid))) best = p;
    });
    var k = 0.6, W = stage.clientWidth;
    animateTo({ k: k, x: W / 2 - (best.x + NODE_W / 2) * k, y: 40 - bd.minY * k }, 0);
  }
  function zoomAt(factor, cx, cy, dur) {
    touched = true;
    var k = clamp(view.k * factor, MIN_K, MAX_K), f = k / view.k;
    animateTo({ k: k, x: cx - (cx - view.x) * f, y: cy - (cy - view.y) * f }, dur);
  }
  function centerOn(id, dur) {
    var pos = current && current.pos.get(id); if (!pos) return;
    var ins = insets(), W = stage.clientWidth - ins.r, H = stage.clientHeight - ins.b;
    var k = clamp(Math.max(view.k, 0.85), MIN_K, 1.4);
    animateTo({ k: k, x: W / 2 - (pos.x + NODE_W / 2) * k, y: H / 2 - (pos.y + NODE_H / 2) * k }, dur == null ? 700 : dur);
  }

  /* pointer interaction */
  var pointers = new Map(), drag = null, pinch = null;
  svg.addEventListener("pointerdown", function (e) {
    if (e.button != null && e.button > 0) return;
    stop(); touched = true;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
    else if (pointers.size === 2) { drag = null; startPinch(); }
  });
  svg.addEventListener("pointermove", function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) { doPinch(); return; }
    if (drag && drag.id === e.pointerId) {
      var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) > 5) {
        drag.moved = true; svg.classList.add("dragging");
        try { svg.setPointerCapture(e.pointerId); } catch (err) {}
      }
      if (drag.moved) { view.x = drag.vx + dx; view.y = drag.vy + dy; applyView(); }
    }
  });
  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (drag && drag.id === e.pointerId) { drag = null; svg.classList.remove("dragging"); }
    if (pointers.size === 1) { var r = pointers.entries().next().value; drag = { id: r[0], sx: r[1].x, sy: r[1].y, vx: view.x, vy: view.y, moved: true }; }
    if (pointers.size === 0) svg.classList.remove("dragging");
  }
  svg.addEventListener("pointerup", endPointer);
  svg.addEventListener("pointercancel", endPointer);
  function pinchGeom() {
    var a = Array.from(pointers.values());
    return { d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1, cx: (a[0].x + a[1].x) / 2, cy: (a[0].y + a[1].y) / 2 };
  }
  function startPinch() { var g = pinchGeom(); var r = svg.getBoundingClientRect(); pinch = { d: g.d, k: view.k, wx: (g.cx - r.left - view.x) / view.k, wy: (g.cy - r.top - view.y) / view.k }; }
  function doPinch() {
    var g = pinchGeom(), r = svg.getBoundingClientRect();
    var k = clamp(pinch.k * g.d / pinch.d, MIN_K, MAX_K);
    view = { k: k, x: g.cx - r.left - pinch.wx * k, y: g.cy - r.top - pinch.wy * k };
    applyView();
  }
  svg.addEventListener("wheel", function (e) {
    e.preventDefault(); stop(); touched = true;
    var dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
    var f = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0012));
    var r = svg.getBoundingClientRect();
    zoomAt(f, e.clientX - r.left, e.clientY - r.top, 0);
  }, { passive: false });
  svg.addEventListener("click", function (e) {
    var g = e.target.closest && e.target.closest(".node");
    if (g) select(g.getAttribute("data-id"), false);
  });
  svg.addEventListener("keydown", function (e) {
    var g = e.target.closest && e.target.closest(".node");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(g.getAttribute("data-id"), true); }
  });
  stage.addEventListener("keydown", function (e) {
    if (e.target.tagName === "INPUT") return;
    var r = svg.getBoundingClientRect(), cx = r.width / 2, cy = r.height / 2;
    if (e.key === "+" || e.key === "=") zoomAt(1.25, cx, cy, 250);
    else if (e.key === "-" || e.key === "_") zoomAt(0.8, cx, cy, 250);
    else if (e.key === "0") fit();
    else if (e.key === "ArrowLeft" && !e.target.closest(".panel")) { animateTo({ k: view.k, x: view.x + 120, y: view.y }, 200); }
    else if (e.key === "ArrowRight" && !e.target.closest(".panel")) { animateTo({ k: view.k, x: view.x - 120, y: view.y }, 200); }
    else if (e.key === "ArrowUp" && !e.target.closest(".panel")) { animateTo({ k: view.k, x: view.x, y: view.y + 120 }, 200); }
    else if (e.key === "ArrowDown" && !e.target.closest(".panel")) { animateTo({ k: view.k, x: view.x, y: view.y - 120 }, 200); }
  });
  function stageCenter() { var r = svg.getBoundingClientRect(); return [r.width / 2, r.height / 2]; }
  document.getElementById("ft-zoom-in").addEventListener("click", function () { var c = stageCenter(); zoomAt(1.4, c[0], c[1], 350); });
  document.getElementById("ft-zoom-out").addEventListener("click", function () { var c = stageCenter(); zoomAt(1 / 1.4, c[0], c[1], 350); });
  document.getElementById("ft-fit").addEventListener("click", function () { fit(); });
  var resizeT = 0;
  window.addEventListener("resize", function () { clearTimeout(resizeT); resizeT = setTimeout(function () { if (!touched) initialView(); }, 150); });

  /* ---------- focus (branch) ---------- */
  function visibleSetFor(mode, id) {
    var people = model.people;
    if (mode === "all" || !people.has(id)) return new Set(model.order);
    var set = new Set([id]), q;
    if (mode === "ancestors" || mode === "both") {
      q = [id]; while (q.length) { people.get(q.pop()).parents.forEach(function (x) { if (!set.has(x)) { set.add(x); q.push(x); } }); }
    }
    if (mode === "descendants" || mode === "both") {
      q = [id]; while (q.length) { people.get(q.pop()).children.forEach(function (x) { if (!set.has(x)) { set.add(x); q.push(x); } }); }
    }
    Array.from(set).forEach(function (x) { people.get(x).spouses.forEach(function (s) { set.add(s); }); });
    return set;
  }
  function setFocus(mode, id) {
    state.mode = mode; state.focusId = mode === "all" ? null : id;
    current = computeLayout(visibleSetFor(mode, id));
    render();
    var bar = document.getElementById("ft-focusbar");
    if (mode === "all") bar.hidden = true;
    else {
      var label = mode === "ancestors" ? "Ancestors of " : mode === "descendants" ? "Descendants of " : "Ancestors and descendants of ";
      document.getElementById("ft-focus-text").textContent = label + model.people.get(id).name;
      bar.hidden = false;
    }
    document.getElementById("ft-count").textContent = current.ids.length + (current.ids.length === 1 ? " person" : " people") + (mode === "all" ? "" : " shown");
    fit();
    if (state.selected && current.pos.has(state.selected)) { /* keep selection */ } else if (state.selected && mode !== "all") { /* selection hidden */ }
    updateClasses();
  }
  document.getElementById("ft-focus-clear").addEventListener("click", function () {
    var keep = state.selected; setFocus("all"); if (keep) centerOn(keep);
  });

  /* ---------- selection & panel ---------- */
  function select(id, focusPanel) {
    var p = model && model.people.get(id); if (!p) return;
    if (!current.pos.has(id)) setFocus("all");
    touched = true;
    state.selected = id;
    updateClasses();
    buildPanel(p);
    panel.classList.add("open"); panel.setAttribute("aria-hidden", "false");
    try { history.replaceState(null, "", "#" + encodeURIComponent(id)); } catch (e) {}
    centerOn(id);
    if (focusPanel) document.getElementById("ft-panel-close").focus({ preventScroll: true });
  }
  function closePanel() {
    var had = state.selected;
    panel.classList.remove("open"); panel.setAttribute("aria-hidden", "true");
    state.selected = null; updateClasses();
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    if (had && nodeEls.get(had)) nodeEls.get(had).focus({ preventScroll: true });
  }
  document.getElementById("ft-panel-close").addEventListener("click", closePanel);

  function eventRow(dl, label, ev, living) {
    var text;
    if (living) text = ev.place; else text = [ev.date, ev.place].filter(Boolean).join(" · ");
    if (!text) return;
    dl.appendChild(h("dt", { text: label })); dl.appendChild(h("dd", { text: text }));
  }
  function relButtons(label, ids) {
    var out = [];
    if (!ids.length) return out;
    out.push(h("div", { "class": "rel-label", text: label }));
    out.push(h("div", { "class": "rel" }, ids.map(function (id) {
      var b = h("button", { type: "button", text: model.people.get(id).name });
      b.addEventListener("click", function () { select(id, false); });
      return b;
    })));
    return out;
  }
  function isUrl(s) { return /^https?:\/\//i.test(s); }
  function photoUrl(f) { return /^https?:\/\//i.test(f) ? f : "photos/" + f.split("/").map(encodeURIComponent).join("/"); }

  function buildPanel(p) {
    panelBody.textContent = "";
    panelBody.appendChild(h("h2", { text: p.name }));
    var tags = h("div", { "class": "tags" });
    var sexWord = p.sex === "M" ? "Male" : p.sex === "F" ? "Female" : "";
    if (sexWord) tags.appendChild(h("span", { "class": "tag" }, [markerSvg(p.sex), document.createTextNode(sexWord)]));
    if (p.living) tags.appendChild(h("span", { "class": "tag", text: "Living" }));
    if (tags.childNodes.length) panelBody.appendChild(tags);

    var dl = h("dl", { "class": "kv" });
    eventRow(dl, p.living ? "Birthplace" : "Born", p.birth, p.living);
    if (!p.living) eventRow(dl, "Died", p.death, false);
    if (p.aka.length) { dl.appendChild(h("dt", { text: "Also" })); dl.appendChild(h("dd", { text: p.aka.join(", ") })); }
    if (dl.childNodes.length) panelBody.appendChild(dl);

    var kids = relButtons("Parents", p.parents).concat(relButtons("Spouses", p.spouses), relButtons("Children", p.children));
    if (kids.length) { panelBody.appendChild(h("h3", { text: "Family" })); kids.forEach(function (k) { panelBody.appendChild(k); }); }

    if (p.bio.length) {
      panelBody.appendChild(h("h3", { text: "Biography" }));
      panelBody.appendChild(h("div", { "class": "bio" }, p.bio.map(function (t) { return h("p", { text: t.trim() }); })));
    }
    if (p.facts.length) {
      panelBody.appendChild(h("h3", { text: "Facts" }));
      var ul = h("ul", { "class": "facts" });
      p.facts.forEach(function (f) {
        var li = h("li", null, [document.createTextNode(f.text)]);
        if (f.source || f.confidence) {
          var meta = h("span", { "class": "meta" });
          if (f.source) {
            meta.appendChild(document.createTextNode("Source: "));
            if (isUrl(f.source)) meta.appendChild(h("a", { href: f.source, target: "_blank", rel: "noopener noreferrer", text: f.source }));
            else meta.appendChild(document.createTextNode(f.source));
          }
          if (f.confidence) meta.appendChild(document.createTextNode((f.source ? " · " : "") + "Confidence: " + f.confidence));
          li.appendChild(meta);
        }
        ul.appendChild(li);
      });
      panelBody.appendChild(ul);
    }
    if (p.photos.length) {
      panelBody.appendChild(h("h3", { text: "Photos" }));
      var grid = h("div", { "class": "photos" });
      p.photos.forEach(function (ph, i) {
        var img = h("img", { src: photoUrl(ph.file), alt: ph.caption || p.name, loading: "lazy" });
        var btn = h("button", { type: "button", "aria-label": "Open photo" + (ph.caption ? ": " + ph.caption : "") }, [img]);
        var fig = h("figure", null, [btn]);
        img.addEventListener("error", function () {
          btn.textContent = ""; btn.disabled = true; btn.style.cursor = "default";
          btn.appendChild(h("div", { "class": "broken", text: "Photo not available" }));
        });
        btn.addEventListener("click", function () { if (!btn.disabled) openLightbox(p.photos, i); });
        if (ph.caption) fig.appendChild(h("figcaption", { text: ph.caption }));
        grid.appendChild(fig);
      });
      panelBody.appendChild(grid);
    }
    panelBody.appendChild(h("h3", { text: "Focus branch" }));
    var acts = h("div", { "class": "focus-actions" });
    [["ancestors", "Ancestors"], ["descendants", "Descendants"], ["both", "Both"], ["all", "Show all"]].forEach(function (m) {
      var b = h("button", { type: "button", "class": "tbtn wide", text: m[1] });
      b.addEventListener("click", function () { setFocus(m[0], p.id); centerOn(p.id); });
      acts.appendChild(b);
    });
    panelBody.appendChild(acts);
    panel.scrollTop = 0;
  }
  function markerSvg(sex) {
    var s = svgEl("svg", { width: 12, height: 12, viewBox: "0 0 12 12", "aria-hidden": "true" });
    s.appendChild(marker(sex, 6, 6).cloneNode(true));
    var m = s.firstChild;
    if (sex === "M") { m.setAttribute("x", 1); m.setAttribute("y", 1); m.setAttribute("width", 10); m.setAttribute("height", 10); }
    if (sex === "F") m.setAttribute("r", 5);
    return s;
  }

  /* lightbox */
  var lb = document.getElementById("ft-lightbox"), lbImg = document.getElementById("ft-lb-img"), lbCap = document.getElementById("ft-lb-cap");
  var lbList = [], lbIdx = 0, lbOpener = null;
  function showLb() {
    var ph = lbList[lbIdx];
    lbImg.src = photoUrl(ph.file); lbImg.alt = ph.caption || "";
    lbCap.textContent = [ph.caption, ph.source ? "Source: " + ph.source : ""].filter(Boolean).join(" — ");
    var multi = lbList.length > 1;
    document.getElementById("ft-lb-prev").hidden = !multi; document.getElementById("ft-lb-next").hidden = !multi;
  }
  function openLightbox(list, i) { lbList = list; lbIdx = i; lbOpener = document.activeElement; showLb(); lb.hidden = false; document.getElementById("ft-lb-close").focus(); }
  function closeLightbox() { lb.hidden = true; lbImg.removeAttribute("src"); if (lbOpener && lbOpener.focus) lbOpener.focus({ preventScroll: true }); }
  function lbStep(d) { lbIdx = (lbIdx + d + lbList.length) % lbList.length; showLb(); }
  document.getElementById("ft-lb-close").addEventListener("click", closeLightbox);
  document.getElementById("ft-lb-prev").addEventListener("click", function () { lbStep(-1); });
  document.getElementById("ft-lb-next").addEventListener("click", function () { lbStep(1); });
  lb.addEventListener("click", function (e) { if (e.target === lb) closeLightbox(); });
  document.addEventListener("keydown", function (e) {
    if (!lb.hidden) {
      if (e.key === "Escape") closeLightbox();
      else if (e.key === "ArrowLeft" && lbList.length > 1) lbStep(-1);
      else if (e.key === "ArrowRight" && lbList.length > 1) lbStep(1);
      return;
    }
    if (e.key === "Escape") {
      if (!resultsEl.hidden) { hideResults(); }
      else if (panel.classList.contains("open")) closePanel();
    }
  });

  /* ---------- search ---------- */
  var hits = [], hitIdx = -1;
  function hideResults() { resultsEl.hidden = true; hitIdx = -1; searchInput.setAttribute("aria-expanded", "false"); }
  function runSearch() {
    var q = fold(searchInput.value).split(/\s+/).filter(Boolean);
    resultsEl.textContent = ""; hits = []; hitIdx = -1;
    if (!model || !q.length) { hideResults(); return; }
    model.order.forEach(function (id) {
      var p = model.people.get(id), hay = fold([p.name].concat(p.aka).join(" "));
      if (q.every(function (t) { return hay.indexOf(t) >= 0; })) {
        var nm = fold(p.name);
        hits.push({ id: id, score: nm.indexOf(q[0]) === 0 ? 0 : (" " + nm).indexOf(" " + q[0]) >= 0 ? 1 : 2 });
      }
    });
    hits.sort(function (a, b) { return a.score - b.score; });
    hits = hits.slice(0, 12);
    if (!hits.length) resultsEl.appendChild(h("li", { "class": "none", text: "No matches" }));
    hits.forEach(function (hit, i) {
      var p = model.people.get(hit.id);
      var li = h("li", { role: "option", id: "ft-hit-" + i }, [h("span", { text: p.name }), h("span", { "class": "sub", text: lifespan(p) })]);
      li.addEventListener("mousedown", function (e) { e.preventDefault(); chooseHit(i); });
      resultsEl.appendChild(li);
    });
    resultsEl.hidden = false; searchInput.setAttribute("aria-expanded", "true");
  }
  function markHit(i) {
    var items = resultsEl.querySelectorAll("li[role=option]");
    items.forEach(function (li, j) { li.setAttribute("aria-selected", j === i ? "true" : "false"); });
    hitIdx = i;
    if (items[i]) { searchInput.setAttribute("aria-activedescendant", items[i].id); items[i].scrollIntoView({ block: "nearest" }); }
  }
  function chooseHit(i) {
    if (!hits[i]) return;
    var id = hits[i].id; searchInput.value = ""; hideResults(); searchInput.blur();
    select(id, false);
  }
  searchInput.addEventListener("input", runSearch);
  searchInput.addEventListener("focus", function () { if (searchInput.value) runSearch(); });
  searchInput.addEventListener("blur", function () { setTimeout(hideResults, 120); });
  searchInput.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown") { e.preventDefault(); if (hits.length) markHit((hitIdx + 1) % hits.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (hits.length) markHit((hitIdx - 1 + hits.length) % hits.length); }
    else if (e.key === "Enter") { e.preventDefault(); chooseHit(hitIdx >= 0 ? hitIdx : 0); }
    else if (e.key === "Escape") { searchInput.value = ""; hideResults(); }
  });

  /* ---------- load ---------- */
  function setStatus(msg) { statusEl.textContent = msg || ""; statusEl.hidden = !msg; }
  function load() {
    fetch("tree.json", { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("status " + r.status);
      return r.json();
    }).then(function (raw) {
      model = normalize(raw);
      document.getElementById("ft-example").hidden = !(raw && raw.example === true);
      if (!model.order.length) { setStatus("No family tree data available yet."); return; }
      setStatus("");
      document.getElementById("ft-legend").hidden = false;
      state.mode = "all";
      current = computeLayout(new Set(model.order));
      render();
      document.getElementById("ft-count").textContent = current.ids.length + (current.ids.length === 1 ? " person" : " people");
      initialView();
      var hash = decodeURIComponent((location.hash || "").slice(1));
      if (hash && model.people.has(hash)) select(hash, false);
    }).catch(function () {
      setStatus("Family tree data could not be loaded.");
    });
  }
  window.addEventListener("hashchange", function () {
    if (!model) return;
    var id = decodeURIComponent((location.hash || "").slice(1));
    if (id && model.people.has(id) && id !== state.selected) select(id, false);
  });
  load();
})();

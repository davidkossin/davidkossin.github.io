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
        parents: idList(r.parents), adoptive: idList(r.adoptiveParents), spouses: idList(r.spouses), childrenHint: idList(r.children),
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
        aka: uniq((Array.isArray(r.aka) ? r.aka : (r.aka ? [r.aka] : [])).concat(Array.isArray(r.altNames) ? r.altNames : []).map(str).filter(Boolean))
      };
      // Privacy: a living person's birth date is dropped here and never reaches the DOM.
      if (p.living) p.birth.date = "";
      people.set(id, p);
      order.push(id);
    });
    // Resolve references; make spouse links symmetric; honour optional children[] hints.
    people.forEach(function (p) {
      p.adoptive = uniq(p.adoptive.filter(function (x) { return people.has(x) && x !== p.id; }));
      p.parents = uniq(p.parents.concat(p.adoptive).filter(function (x) { return people.has(x) && x !== p.id; }));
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

  /* ---------- age at death (deceased people only) ---------- */
  var AGE_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  function parseAgeDate(s) {
    s = str(s).trim();
    if (!s) return null;
    var q = "exact";
    var m = /^(abt\.?|about|circa|c\.|cal\.?|est\.?|bef\.?|before|aft\.?|after)\s+/i.exec(s);
    if (m) {
      var w = m[1].toLowerCase().replace(/\.$/, "");
      q = /^(bef|before)$/.test(w) ? "bef" : /^(aft|after)$/.test(w) ? "aft" : "abt";
      s = s.slice(m[0].length).trim();
    }
    var r = { q: q, year: null, month: null, day: null }, mm;
    if ((mm = /^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{3,4})$/.exec(s))) { r.day = +mm[1]; r.month = AGE_MONTHS.indexOf(mm[2].slice(0, 3).toLowerCase()) + 1 || null; r.year = +mm[3]; }
    else if ((mm = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{3,4})$/.exec(s))) { r.month = AGE_MONTHS.indexOf(mm[1].slice(0, 3).toLowerCase()) + 1 || null; r.day = +mm[2]; r.year = +mm[3]; }
    else if ((mm = /^([A-Za-z]+)\.?\s+(\d{3,4})$/.exec(s))) { r.month = AGE_MONTHS.indexOf(mm[1].slice(0, 3).toLowerCase()) + 1 || null; r.year = +mm[2]; }
    else if ((mm = /^(\d{3,4})$/.exec(s))) { r.year = +mm[1]; }
    else if ((mm = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) { r.year = +mm[1]; r.month = +mm[2]; r.day = +mm[3]; }
    if (!r.year || !r.month) { r.month = r.month || null; r.day = null; }
    return r.year ? r : null;
  }
  function ageAtDeath(p) {
    if (p.living) return "";
    var b = parseAgeDate(p.birth.date), d = parseAgeDate(p.death.date);
    if (!b || !d) return "";
    var ages;
    if (b.q === "exact" && d.q === "exact") {
      var hi = d.year - b.year, lo = hi - 1, rel = 0;   // rel: -1 death before birthday, +1 on/after, 0 unknown
      if (b.month && d.month) {
        if (d.month !== b.month) rel = d.month < b.month ? -1 : 1;
        else if (b.day && d.day) rel = d.day < b.day ? -1 : 1;
      }
      ages = rel < 0 ? [lo] : rel > 0 ? [hi] : [lo, hi];
    } else {
      // the stated year is taken as the estimate (Abt.) or bound (Bef./Aft.)
      function yearBounds(x) {
        if (x.q === "bef") return [-Infinity, x.year - 1];
        if (x.q === "aft") return [x.year + 1, Infinity];
        return [x.year, x.year];   // exact, or Abt. taken as the estimate
      }
      var bb = yearBounds(b), dd = yearBounds(d);
      var bLo = bb[0], bHi = bb[1], dLo = dd[0], dHi = dd[1];
      var maxAge = dHi - bLo, minAge = dLo - bHi - 1;   // -1: the birthday may not have been reached
      if (!isFinite(minAge) || !isFinite(maxAge)) return "";   // open-ended Bef./Aft. bound
      ages = [];
      for (var a = minAge; a <= maxAge; a++) ages.push(a);
      if (ages.length > 3) return "";   // too uncertain to state an age
    }
    ages = ages.filter(function (a, i) { return ages.indexOf(a) === i; });
    if (!ages.length || ages[0] < 0 || ages[ages.length - 1] > 120) return "";
    var dash = "\u2013";
    if (b.q === "exact" && d.q === "exact") {
      if (ages.length === 1) return "Age " + ages[0];
      return ages[0] + dash + ages[1];
    }
    return "about " + (ages.length === 1 ? ages[0] : ages[0] + dash + ages[ages.length - 1]);
  }

  /* ---------- structure: spouse units, generations, layout parents ---------- */
  var G = null;          // full structure over all people
  var S = null;          // structure for the current scope (all people, or a focus subset)
  var expanded = new Set(); // scope-unit ids whose children are shown
  var scopePeople = null;

  function buildStructure(scope) {
    var people = model.people;
    var ids = model.order.filter(function (id) { return !scope || scope.has(id); });
    var inScope = new Set(ids);
    var P = new Map(), SP = new Map();
    ids.forEach(function (id) {
      var p = people.get(id);
      P.set(id, p.parents.filter(function (x) { return inScope.has(x); }));
      SP.set(id, p.spouses.filter(function (x) { return inScope.has(x); }));
    });
    // spouse units
    var unitOf = new Map(), units = [];
    ids.forEach(function (id) {
      if (unitOf.has(id)) return;
      var comp = [], q = [id]; unitOf.set(id, units.length);
      while (q.length) {
        var x = q.shift(); comp.push(x);
        SP.get(x).forEach(function (y) { if (!unitOf.has(y)) { unitOf.set(y, units.length); q.push(y); } });
      }
      units.push({ id: units.length, members: orderChain(comp, SP), gen: 0, parent: null, kids: [], parentUnits: [] });
    });
    // parent units
    units.forEach(function (u) {
      u.members.forEach(function (m) {
        P.get(m).forEach(function (p) {
          var pu = unitOf.get(p);
          if (pu !== u.id && u.parentUnits.indexOf(pu) < 0) u.parentUnits.push(pu);
        });
      });
    });
    var kidUnits = units.map(function () { return []; });
    units.forEach(function (u) { u.parentUnits.forEach(function (pu) { kidUnits[pu].push(u.id); }); });
    // generations: child below parent; spouses share a row; root couples with children sit just above them
    var cap = Math.min(units.length, 80);
    for (var it = 0; it < 400; it++) {
      var chg = false;
      units.forEach(function (u) {
        var g = u.gen;
        u.parentUnits.forEach(function (pu) { g = Math.max(g, Math.min(units[pu].gen + 1, cap)); });
        if (g !== u.gen) { u.gen = g; chg = true; }
      });
      units.forEach(function (u) {
        if (u.parentUnits.length || !kidUnits[u.id].length) return;
        var t = Math.min.apply(null, kidUnits[u.id].map(function (c) { return units[c].gen; })) - 1;
        if (t > u.gen) { u.gen = t; chg = true; }
      });
      if (!chg) break;
    }
    // layout parent: prefer a parent one row above, then the parent with the most descendants
    var descMemo = new Array(units.length);
    function descCount(uid, stack) {
      if (descMemo[uid] != null) return descMemo[uid];
      var s = 0;
      kidUnits[uid].forEach(function (c) { s += units[c].members.length + descCount(c); });
      descMemo[uid] = s; return s;
    }
    units.forEach(function (u) {
      var ps = u.parentUnits;
      if (!ps.length) return;
      var adj = ps.filter(function (p) { return u.gen - units[p].gen === 1; });
      if (!adj.length) adj = ps.slice();
      adj.sort(function (a, b) {
        return (u.gen - units[a].gen) - (u.gen - units[b].gen) || descCount(b) - descCount(a) || a - b;
      });
      u.parent = adj[0];
    });
    function key(u) {
      var m = u.members[0], best = null;
      u.members.forEach(function (x) { var y = yearOf(people.get(x).birth.date); if (y != null && (best == null || y < best)) best = y; });
      return best == null ? 99999 : best;
    }
    units.forEach(function (u) {
      if (u.parent != null) units[u.parent].kids.push(u.id);
      u.sortKey = key(u);
      u.sortName = fold(people.get(u.members[0]).name);
    });
    function cmp(a, b) { a = units[a]; b = units[b]; return a.sortKey - b.sortKey || (a.sortName < b.sortName ? -1 : a.sortName > b.sortName ? 1 : 0) || a.id - b.id; }
    units.forEach(function (u) { u.kids.sort(cmp); });
    var roots = units.filter(function (u) { return u.parent == null; }).map(function (u) { return u.id; });
    roots.sort(cmp);
    // people in each layout subtree (not counting the unit itself)
    var subPeople = new Array(units.length);
    function sub(uid) {
      if (subPeople[uid] != null) return subPeople[uid];
      var s = 0;
      units[uid].kids.forEach(function (c) { s += units[c].members.length + sub(c); });
      subPeople[uid] = s; return s;
    }
    roots.forEach(sub);
    // blood-line groups: units joined through parent-child links (spouse units are already merged)
    var comp = new Array(units.length), nc = 0;
    units.forEach(function (u) {
      if (comp[u.id] != null) return;
      var st = [u.id]; comp[u.id] = nc;
      while (st.length) {
        var x = st.pop();
        units[x].parentUnits.concat(kidUnits[x]).forEach(function (y) { if (comp[y] == null) { comp[y] = nc; st.push(y); } });
      }
      nc++;
    });
    // for each person: units that are layout ancestors (chain up) — used to reveal paths
    return { ids: ids, P: P, SP: SP, units: units, unitOf: unitOf, roots: roots, subPeople: subPeople, comp: comp, ncomp: nc };
  }

  function unitOfPerson(id) { return S.unitOf.get(id); }

  /* ---------- visible units from expansion state ---------- */
  function shownUnits() {
    var shown = new Set(), st = S.roots.slice();
    S.roots.forEach(function (r) { shown.add(r); });
    while (st.length) {
      var u = st.pop();
      if (!expanded.has(u)) continue;
      S.units[u].kids.forEach(function (c) { if (!shown.has(c)) { shown.add(c); st.push(c); } });
    }
    return shown;
  }
  function isUnitShown(uid) {
    var u = uid;
    while (S.units[u].parent != null) { u = S.units[u].parent; if (!expanded.has(u)) return false; }
    return true;
  }
  function revealPerson(id) {
    var u = S.unitOf.get(id);
    if (u == null) return false;
    var changed = false;
    while (S.units[u].parent != null) {
      u = S.units[u].parent;
      if (!expanded.has(u)) { expanded.add(u); changed = true; }
    }
    return changed;
  }
  // Reveal one more generation of the layout subtree under uid.
  function expandOneLevel(uid) {
    if (!expanded.has(uid)) { expanded.add(uid); return; }
    var frontier = [], st = [uid];
    while (st.length) {
      var x = st.pop();
      if (!expanded.has(x)) { if (S.units[x].kids.length) frontier.push(x); continue; }
      S.units[x].kids.forEach(function (c) { st.push(c); });
    }
    frontier.forEach(function (f) { expanded.add(f); });
  }
  function expandBranch(uid) {
    var st = [uid];
    while (st.length) { var x = st.pop(); if (S.units[x].kids.length) expanded.add(x); S.units[x].kids.forEach(function (c) { st.push(c); }); }
  }
  function collapseBranch(uid) {
    var st = [uid];
    while (st.length) { var x = st.pop(); expanded.delete(x); S.units[x].kids.forEach(function (c) { st.push(c); }); }
  }
  function shownDescendants(uid) {
    // people in the layout subtree that are currently shown
    var s = 0, st = expanded.has(uid) ? S.units[uid].kids.slice() : [];
    while (st.length) {
      var x = st.pop(); s += S.units[x].members.length;
      if (expanded.has(x)) S.units[x].kids.forEach(function (c) { st.push(c); });
    }
    return s;
  }

  /* ---------- layout ---------- */
  var GROUP_GAP = 96;
  function uw(u) { return u.members.length * NODE_W + (u.members.length - 1) * SPOUSE_GAP; }

  function computeLayout() {
    var people = model.people;
    var shown = shownUnits();
    var units = S.units;
    var kidsOf = new Map();
    shown.forEach(function (uid) {
      var u = units[uid];
      kidsOf.set(uid, expanded.has(uid) ? u.kids.filter(function (c) { return shown.has(c); }) : []);
    });
    var sub = new Map(), kidsW = new Map();
    function measure(uid) {
      var ks = kidsOf.get(uid), kw = 0;
      ks.forEach(function (k) { kw += measure(k); });
      if (ks.length) kw += (ks.length - 1) * SIB_GAP;
      var s = Math.max(uw(units[uid]), kw);
      sub.set(uid, s); kidsW.set(uid, kw); return s;
    }
    var roots = S.roots.filter(function (r) { return shown.has(r); });
    // separate disconnected family groups with a wider gap
    var groups = [], gmap = new Map();
    roots.forEach(function (r) {
      var c = S.comp[r];
      if (!gmap.has(c)) { gmap.set(c, []); groups.push(gmap.get(c)); }
      gmap.get(c).push(r);
    });

    var pos = new Map();
    function place(uid, left) {
      var u = units[uid], w = uw(u), center, ks = kidsOf.get(uid);
      if (ks.length) {
        var cl = left + (sub.get(uid) - kidsW.get(uid)) / 2, cs = [];
        ks.forEach(function (k) { place(k, cl); cs.push(units[k].center); cl += sub.get(k) + SIB_GAP; });
        center = (cs[0] + cs[cs.length - 1]) / 2;
        center = clamp(center, left + w / 2, left + sub.get(uid) - w / 2);
      } else center = left + sub.get(uid) / 2;
      u.center = center;
      var x0 = center - w / 2;
      u.members.forEach(function (m, i) { pos.set(m, { x: x0 + i * (NODE_W + SPOUSE_GAP), y: u.gen * ROW_H, unit: u, idx: i }); });
    }
    // Roots are laid out left to right. A root that sits on a lower row (an older couple pushed down
    // beside later generations of another line) is tucked into the first free horizontal span on its
    // own row instead of being added to the right, so the default view stays narrow.
    var cursor = 0, placed = [];
    function rowExtent(uid) {
      var x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
      (function walk(u) {
        units[u].members.forEach(function (m) { var p = pos.get(m); x1 = Math.min(x1, p.x); x2 = Math.max(x2, p.x + NODE_W); y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y + NODE_H + 44); });
        kidsOf.get(u).forEach(walk);
      })(uid);
      return { x1: x1, x2: x2, y1: y1, y2: y2 };
    }
    function shift(uid, dx) {
      (function walk(u) {
        units[u].members.forEach(function (m) { pos.get(m).x += dx; });
        units[u].center += dx;
        kidsOf.get(u).forEach(walk);
      })(uid);
    }
    roots.forEach(function (r, ri) {
      measure(r);
      place(r, cursor);
      var e = rowExtent(r), target = cursor;
      if (ri) {
        // find leftmost position >= 0 on free space, scanning candidate starts
        var cands = [0];
        placed.forEach(function (q) { cands.push(q.x2 + SIB_GAP * 2); });
        cands.sort(function (a, b) { return a - b; });
        for (var i = 0; i < cands.length; i++) {
          var c = cands[i], ok = true;
          for (var j = 0; j < placed.length; j++) {
            var q = placed[j];
            var vOverlap = !(e.y2 + 10 < q.y1 || e.y1 > q.y2 + 10);
            var hOverlap = !(c + (e.x2 - e.x1) + SIB_GAP * 2 <= q.x1 || c >= q.x2 + SIB_GAP * 2);
            if (vOverlap && hOverlap) { ok = false; break; }
          }
          if (ok) { target = c; break; }
        }
        if (target !== cursor) shift(r, target - cursor);
      }
      e = rowExtent(r);
      placed.push(e);
      cursor = Math.max(cursor, e.x2 + SIB_GAP * 2);
    });

    var ids = [];
    shown.forEach(function (uid) { units[uid].members.forEach(function (m) { ids.push(m); }); });

    // parent-child edges: one line per child person, from the parent couple
    var edges = [], seen = new Set();
    function addEdge(ax, ay, cx, cy, secondary) {
      var busY = Math.max(ay + 10, Math.min(cy - 28, ay + 60));
      if (cy - ay > ROW_H + 1) busY = cy - 28; // multi-row gap: keep the horizontal bus just above the child row
      var d = "M" + r1(ax) + " " + r1(ay) + "V" + r1(busY) + "H" + r1(cx) + "V" + r1(cy);
      var k = d + (secondary ? "s" : "");
      if (seen.has(k)) return; seen.add(k);
      edges.push({ d: d, secondary: secondary, x1: ax, y1: ay, x2: cx, y2: cy, busY: busY });
    }
    ids.forEach(function (id) {
      var ps = S.P.get(id).filter(function (p) { return pos.has(p); }); if (!ps.length) return;
      var c = pos.get(id), cx = c.x + NODE_W / 2, cy = c.y;
      var layoutParent = c.unit.parent;
      var rest = ps.slice();
      if (ps.length >= 2 && pos.get(ps[0]).unit === pos.get(ps[1]).unit) {
        var a = pos.get(ps[0]), b = pos.get(ps[1]);
        var left = a.x < b.x ? a : b, right = a.x < b.x ? b : a, ax, ay;
        if (Math.abs(a.idx - b.idx) === 1) { ax = (left.x + NODE_W + right.x) / 2; ay = a.y + NODE_H / 2; }
        else { ax = (left.x + right.x + NODE_W) / 2; ay = a.y + NODE_H; }
        addEdge(ax, ay, cx, cy, a.unit.id !== layoutParent);
        rest = ps.slice(2);
      }
      rest.forEach(function (pp) {
        var q = pos.get(pp);
        addEdge(q.x + NODE_W / 2, q.y + NODE_H, cx, cy, q.unit.id !== layoutParent);
      });
    });
    var links = [];
    shown.forEach(function (uid) {
      var u = units[uid];
      for (var i = 0; i + 1 < u.members.length; i++) {
        var a = pos.get(u.members[i]), y = a.y + NODE_H / 2;
        links.push({ d: "M" + r1(a.x + NODE_W) + " " + y + "H" + r1(a.x + NODE_W + SPOUSE_GAP), x1: a.x + NODE_W, y1: y, x2: a.x + NODE_W + SPOUSE_GAP, y2: y });
      }
      u.members.forEach(function (m, i) {
        S.SP.get(m).forEach(function (o) {
          var j = u.members.indexOf(o);
          if (j > i + 1) {
            var a = pos.get(m), b = pos.get(o), y = a.y + NODE_H;
            var x1 = a.x + NODE_W / 2, x2 = b.x + NODE_W / 2;
            links.push({ d: "M" + x1 + " " + y + "C" + x1 + " " + (y + 22) + " " + x2 + " " + (y + 22) + " " + x2 + " " + y, x1: Math.min(x1, x2), y1: y, x2: Math.max(x1, x2), y2: y + 22 });
          }
        });
      });
    });

    // branch controls, one per unit that has layout children
    var ctls = [];
    shown.forEach(function (uid) {
      var u = units[uid];
      if (!u.kids.length) return;
      var total = S.subPeople[uid];
      var isExp = expanded.has(uid);
      var hidden = isExp ? total - shownDescendants(uid) : total;
      var x0 = Infinity, x1 = -Infinity, y = 0;
      u.members.forEach(function (m) { var p = pos.get(m); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + NODE_W); y = p.y; });
      ctls.push({ unit: uid, cx: (x0 + x1) / 2, y: y + NODE_H, expanded: isExp, hidden: hidden, total: total });
    });

    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pos.forEach(function (p) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x + NODE_W);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + NODE_H + 44);
    });
    var shownPeople = ids.length;
    return { ids: ids, pos: pos, edges: edges, links: links, ctls: ctls, shownUnits: shown, bounds: { minX: minX, maxX: maxX, minY: minY, maxY: maxY }, shownPeople: shownPeople };
  }
  function r1(v) { return Math.round(v * 10) / 10; }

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

  /* ---------- rendering (with offscreen culling) ---------- */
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

  var layers = null;
  var rendered = new Map();

  function render() {
    viewport.textContent = "";
    rendered.clear(); nodeEls.clear();
    layers = { edges: svgEl("g"), links: svgEl("g"), nodes: svgEl("g"), ctls: svgEl("g") };
    viewport.appendChild(layers.edges); viewport.appendChild(layers.links); viewport.appendChild(layers.nodes); viewport.appendChild(layers.ctls);
    updateVisible();
    updateClasses();
  }

  function worldView() {
    var W = stage.clientWidth, H = stage.clientHeight, m = 300;
    return { x1: (-view.x) / view.k - m, y1: (-view.y) / view.k - m, x2: (W - view.x) / view.k + m, y2: (H - view.y) / view.k + m };
  }
  function overlaps(v, x1, y1, x2, y2) { return !(x2 < v.x1 || x1 > v.x2 || y2 < v.y1 || y1 > v.y2); }

  function updateVisible() {
    if (!current || !layers) return;
    var v = worldView();
    var want = new Set();
    current.ids.forEach(function (id) {
      var p = current.pos.get(id);
      if (overlaps(v, p.x, p.y, p.x + NODE_W, p.y + NODE_H)) want.add("n:" + id);
    });
    current.edges.forEach(function (e, i) {
      if (overlaps(v, Math.min(e.x1, e.x2), Math.min(e.y1, e.y2), Math.max(e.x1, e.x2), Math.max(e.y1, e.y2))) want.add("e:" + i);
    });
    current.links.forEach(function (e, i) {
      if (overlaps(v, e.x1, e.y1, e.x2, e.y2)) want.add("l:" + i);
    });
    current.ctls.forEach(function (c, i) {
      if (overlaps(v, c.cx - 90, c.y, c.cx + 90, c.y + 44)) want.add("c:" + i);
    });
    rendered.forEach(function (el, key) {
      if (!want.has(key)) {
        el.remove(); rendered.delete(key);
        if (key.charAt(0) === "n") nodeEls.delete(key.slice(2));
      }
    });
    want.forEach(function (key) {
      if (rendered.has(key)) return;
      var kind = key.charAt(0), i = key.slice(2), el;
      if (kind === "n") { el = makeNode(i); layers.nodes.appendChild(el); nodeEls.set(i, el); }
      else if (kind === "e") { var e = current.edges[+i]; el = svgEl("path", { "class": "edge" + (e.secondary ? " secondary" : ""), d: e.d }); layers.edges.appendChild(el); }
      else if (kind === "l") { el = svgEl("path", { "class": "spouse-link", d: current.links[+i].d }); layers.links.appendChild(el); }
      else { el = makeCtl(current.ctls[+i]); layers.ctls.appendChild(el); }
      rendered.set(key, el);
    });
  }

  var textMeasureCtx = null;
  function textWidth(text, font) {
    if (!textMeasureCtx) textMeasureCtx = document.createElement("canvas").getContext("2d");
    textMeasureCtx.font = font;
    return textMeasureCtx.measureText(text).width;
  }
  function makeNode(id) {
    var p = model.people.get(id), pos = current.pos.get(id);
    var sexWord = p.sex === "M" ? "male" : p.sex === "F" ? "female" : "sex not specified";
    var g = svgEl("g", { "class": "node", transform: "translate(" + r1(pos.x) + " " + pos.y + ")", "data-id": id, tabindex: "0", role: "button", "aria-label": p.name + (lifespan(p) ? ", " + lifespan(p) : "") });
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
      var age = ageAtDeath(p);
      if (age) {
        // same line as the years, only when it fits inside the card
        var withAge = life === "Living" ? age : life + " \u00b7 " + age;
        if (textWidth(withAge, '11.5px "Outfit", system-ui, sans-serif') <= NODE_W - 34 - 8) dt.textContent = withAge;
      }
    }
    g.classList.toggle("selected", id === state.selected);
    g.classList.toggle("focus-root", state.mode !== "all" && id === state.focusId);
    return g;
  }

  var CTL_H = 24, CTL_TOP = 12;
  function ctlButton(p, x) {
    var g = svgEl("g", { "class": "ctl " + p.cls, "data-unit": p.unit, "data-action": p.action, tabindex: "0", role: "button", "aria-label": p.aria });
    var t = svgEl("title"); t.textContent = p.aria; g.appendChild(t);
    g.appendChild(svgEl("rect", { "class": "cbg", x: x, y: CTL_TOP, width: p.w, height: CTL_H, rx: CTL_H / 2, ry: CTL_H / 2 }));
    var tx = svgEl("text", { x: x + p.w / 2, y: CTL_TOP + CTL_H / 2 + 4.5 });
    if (p.sign) {
      var sg = svgEl("tspan", { "class": "sign" }); sg.textContent = p.sign; tx.appendChild(sg);
      if (p.label) { var lb = svgEl("tspan", { dx: 4 }); lb.textContent = p.label; tx.appendChild(lb); }
    } else tx.textContent = p.label;
    g.appendChild(tx);
    return g;
  }
  function makeCtl(c) {
    var g = svgEl("g", { "class": "ctl-group", transform: "translate(" + r1(c.cx) + " " + c.y + ")" });
    var parts = [];
    if (c.hidden > 0) {
      var lbl = c.hidden.toLocaleString("en-US");
      parts.push({ cls: "plus", sign: "+", label: lbl, w: 32 + lbl.length * 7.5, action: "expand", unit: c.unit, aria: "Expand one generation (" + lbl + " hidden)" });
      parts.push({ cls: "all", sign: "", label: "all", w: 36, action: "expand-all", unit: c.unit, aria: "Expand whole branch" });
    }
    if (c.expanded) parts.push({ cls: "minus", sign: "\u2212", label: "", w: 28, action: "collapse", unit: c.unit, aria: "Collapse branch" });
    var gap = 6, total = parts.reduce(function (s, p) { return s + p.w; }, 0) + gap * (parts.length - 1);
    var x = -total / 2;
    g.appendChild(svgEl("line", { "class": "stem", x1: 0, y1: 0, x2: 0, y2: CTL_TOP }));
    parts.forEach(function (p) { g.appendChild(ctlButton(p, x)); x += p.w + gap; });
    return g;
  }

  function updateClasses() {
    nodeEls.forEach(function (g, id) {
      g.classList.toggle("selected", id === state.selected);
      g.classList.toggle("focus-root", state.mode !== "all" && id === state.focusId);
    });
  }

  /* ---------- view transform ---------- */
  var cullPending = false;
  function applyView() {
    viewport.setAttribute("transform", "translate(" + view.x + " " + view.y + ") scale(" + view.k + ")");
    if (!cullPending) {
      cullPending = true;
      requestAnimationFrame(function () { cullPending = false; updateVisible(); });
    }
  }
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
  // Default view: the whole (collapsed) top level when it fits at a readable size; otherwise the
  // top level at a readable size, centred on the middle of the top row (no particular person).
  function defaultView() {
    var ft = fitTarget();
    if (!current || !current.pos.size) { animateTo(ft, 0); return; }
    if (ft.k >= 0.7) { animateTo(ft, 0); return; }
    var bd = current.bounds, ins = insets();
    var W = stage.clientWidth - ins.r;
    var k = isMobile() ? 0.62 : 0.85;
    animateTo({ k: k, x: W / 2 - ((bd.minX + bd.maxX) / 2) * k, y: 36 - bd.minY * k }, 0);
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
  var pointers = new Map(), drag = null, pinch = null, suppressClick = false;
  svg.addEventListener("pointerdown", function (e) {
    if (e.button != null && e.button > 0) return;
    if (pointers.size === 0) suppressClick = false;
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
        drag.moved = true; suppressClick = true; svg.classList.add("dragging");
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
    if (suppressClick) { suppressClick = false; return; }
    var c = e.target.closest && e.target.closest(".ctl");
    if (c) { handleCtl(+c.getAttribute("data-unit"), c.getAttribute("data-action"), e.shiftKey); return; }
    var g = e.target.closest && e.target.closest(".node");
    if (g) select(g.getAttribute("data-id"), false);
  });
  svg.addEventListener("keydown", function (e) {
    var c = e.target.closest && e.target.closest(".ctl");
    if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); handleCtl(+c.getAttribute("data-unit"), c.getAttribute("data-action"), e.shiftKey); return; }
    var g = e.target.closest && e.target.closest(".node");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(g.getAttribute("data-id"), true); }
  });

  /* ---------- expand / collapse ---------- */
  function anchorOf(uid) {
    // screen position of the unit's centre (average of its members)
    var sx = 0, sy = 0, n = 0;
    S.units[uid].members.forEach(function (m) {
      var p = current && current.pos.get(m);
      if (p) { sx += p.x + NODE_W / 2; sy += p.y + NODE_H / 2; n++; }
    });
    if (!n) return null;
    return { x: view.x + (sx / n) * view.k, y: view.y + (sy / n) * view.k };
  }
  function restoreAnchor(uid, a) {
    if (!a) return;
    var sx = 0, sy = 0, n = 0;
    S.units[uid].members.forEach(function (m) {
      var p = current.pos.get(m);
      if (p) { sx += p.x + NODE_W / 2; sy += p.y + NODE_H / 2; n++; }
    });
    if (!n) return;
    stop();
    view.x = a.x - (sx / n) * view.k; view.y = a.y - (sy / n) * view.k;
    applyView();
  }
  function relayout(anchorUid) {
    var a = anchorUid != null ? anchorOf(anchorUid) : null;
    current = computeLayout();
    render();
    updateCount();
    if (anchorUid != null) restoreAnchor(anchorUid, a);
  }
  function handleCtl(uid, action, shift) {
    touched = true;
    if (action === "collapse") collapseBranch(uid);
    else if (action === "expand-all" || shift) expandBranch(uid);
    else expandOneLevel(uid);
    relayout(uid);
    if (state.selected && panel.classList.contains("open")) buildPanel(model.people.get(state.selected));
  }
  function updateCount() {
    var el = document.getElementById("ft-count"), bar = document.getElementById("ft-countbar");
    if (!el) return;
    var total = S.ids.length, shown = current ? current.ids.length : 0;
    el.textContent = shown.toLocaleString("en-US") + " of " + total.toLocaleString("en-US") + " people shown";
    bar.hidden = false;
  }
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
  window.addEventListener("resize", function () { clearTimeout(resizeT); resizeT = setTimeout(function () { if (!touched) defaultView(); }, 150); });

  /* ---------- focus (branch) ---------- */
  var savedAll = null; // expansion state of the full tree while a focus view is open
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
    touched = true;
    if (state.mode === "all" && mode !== "all") savedAll = new Set(expanded);
    state.mode = mode; state.focusId = mode === "all" ? null : id;
    if (mode === "all") {
      S = G;
      expanded = savedAll ? new Set(savedAll) : new Set();
      savedAll = null;
    } else {
      S = buildStructure(visibleSetFor(mode, id));
      expanded = new Set();
      if (mode === "ancestors" || mode === "both") {
        revealPerson(id);            // show the path from the oldest ancestors down to this person
        if (mode === "both") { var u = S.unitOf.get(id); if (u != null) expandBranch(u); }
      }
      // descendants: this person's unit is a root of the subset; its branches start collapsed
    }
    current = computeLayout();
    render();
    updateCount();
    var bar = document.getElementById("ft-focusbar");
    if (mode === "all") bar.hidden = true;
    else {
      var label = mode === "ancestors" ? "Ancestors of " : mode === "descendants" ? "Descendants of " : "Ancestors and descendants of ";
      document.getElementById("ft-focus-text").textContent = label + model.people.get(id).name;
      bar.hidden = false;
    }
    if (mode !== "all" && current.pos.has(id)) { view.k = Math.max(view.k, 0.6); centerOn(id, 0); }
    else defaultView();
    updateClasses();
  }
  document.getElementById("ft-focus-clear").addEventListener("click", function () {
    var keep = state.selected; setFocus("all"); if (keep && current.pos.has(keep)) centerOn(keep);
  });

  /* ---------- toolbar expand/collapse all ---------- */
  document.getElementById("ft-expand-all").addEventListener("click", function () {
    touched = true;
    S.units.forEach(function (u) { if (u.kids.length) expanded.add(u.id); });
    relayout(null);
  });
  document.getElementById("ft-collapse-all").addEventListener("click", function () {
    touched = true;
    expanded = new Set();
    if (state.mode !== "all") {
      state.mode = "all"; state.focusId = null; savedAll = null; S = G;
      document.getElementById("ft-focusbar").hidden = true;
    }
    current = computeLayout();
    render();
    updateCount();
    defaultView();
  });

  /* ---------- selection & panel ---------- */
  // Reveal a person (leave a focus view if it excludes them, expand collapsed ancestors), then select and pan.
  function goToPerson(id, focusPanel) {
    if (!model.people.has(id)) return;
    if (state.mode !== "all" && !S.unitOf.has(id)) {
      state.mode = "all"; state.focusId = null; S = G;
      expanded = savedAll ? new Set(savedAll) : new Set(); savedAll = null;
      document.getElementById("ft-focusbar").hidden = true;
      current = computeLayout();
    }
    if (revealPerson(id) || !current.pos.has(id)) { current = computeLayout(); render(); updateCount(); }
    select(id, focusPanel);
  }
  function select(id, focusPanel) {
    var p = model && model.people.get(id); if (!p) return;
    if (!current.pos.has(id)) { goToPerson(id, focusPanel); return; }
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
      b.addEventListener("click", function () { goToPerson(id, false); });
      return b;
    })));
    return out;
  }
  function isUrl(s) { return /^https?:\/\//i.test(s); }
  function photoUrl(f) { return /^https?:\/\//i.test(f) ? f : "photos/" + f.split("/").map(encodeURIComponent).join("/"); }

  function buildPanel(p) {
    if (detailsState === "pending") {
      loadDetails().then(function () { if (state.selected === p.id) buildPanel(p); });
    }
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
    var age = ageAtDeath(p);
    if (age) { dl.appendChild(h("dt", { text: "Age" })); dl.appendChild(h("dd", { text: age.replace(/^Age /, "") })); }
    if (p.aka.length) { dl.appendChild(h("dt", { text: "Also" })); dl.appendChild(h("dd", { text: p.aka.join(", ") })); }
    if (dl.childNodes.length) panelBody.appendChild(dl);

    var birthParents = p.parents.filter(function (x) { return p.adoptive.indexOf(x) < 0; });
    var kids = relButtons("Parents", birthParents).concat(relButtons("Adoptive parents", p.adoptive), relButtons("Spouses", p.spouses), relButtons("Children", p.children));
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
    var uid = S.unitOf.get(p.id);
    if (uid != null && S.units[uid].kids.length) {
      panelBody.appendChild(h("h3", { text: "Branches below" }));
      var bacts = h("div", { "class": "focus-actions" });
      var u = S.units[uid], total = S.subPeople[uid];
      var hidden = expanded.has(uid) ? total - shownDescendants(uid) : total;
      if (hidden > 0) {
        var b1 = h("button", { type: "button", "class": "tbtn wide", text: "Expand one generation" });
        b1.addEventListener("click", function () { handleCtl(uid, "expand", false); });
        bacts.appendChild(b1);
        var b2 = h("button", { type: "button", "class": "tbtn wide", text: "Expand whole branch" });
        b2.addEventListener("click", function () { handleCtl(uid, "expand-all", false); });
        bacts.appendChild(b2);
      }
      if (expanded.has(uid)) {
        var b3 = h("button", { type: "button", "class": "tbtn wide", text: "Collapse branch" });
        b3.addEventListener("click", function () { handleCtl(uid, "collapse", false); });
        bacts.appendChild(b3);
      }
      bacts.appendChild(h("span", { "class": "branch-note", text: hidden > 0 ? hidden.toLocaleString("en-US") + " hidden" : "All shown" }));
      panelBody.appendChild(bacts);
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
    goToPerson(id, false);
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
  function getJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("status " + r.status);
      return r.json();
    });
  }
  var detailsState = "none", detailsPromise = null, detailsUrl = "details.json";
  function loadDetails() {
    if (detailsPromise) return detailsPromise;
    detailsState = "loading";
    detailsPromise = getJSON(detailsUrl).then(function (d) {
      var map = d && d.people ? d.people : {};
      var sources = d && Array.isArray(d.sources) ? d.sources : null;
      model.people.forEach(function (p, id) {
        var r = map[id];
        if (!r) return;
        p.bio = Array.isArray(r.bio) ? r.bio.map(str).filter(Boolean) : (str(r.bio) ? str(r.bio).split(/\n{2,}/) : []);
        p.facts = normFacts(r.facts, sources);
        p.photos = normPhotos(r.photos);
      });
      detailsState = "loaded";
    }).catch(function () { detailsState = "error"; });
    return detailsPromise;
  }
  function normFacts(arr, sources) {
    return (Array.isArray(arr) ? arr : []).map(function (f) {
      if (f == null) return null;
      if (typeof f !== "object") return { text: str(f), source: "", confidence: "" };
      var src = f.source;
      if (typeof src === "number" && sources) src = sources[src];
      return { text: str(f.text), source: str(src), confidence: str(f.confidence) };
    }).filter(function (f) { return f && f.text; });
  }
  function normPhotos(arr) {
    return (Array.isArray(arr) ? arr : []).map(function (ph) {
      if (ph == null) return null;
      if (typeof ph !== "object") return { file: str(ph), caption: "", source: "" };
      return { file: str(ph.file), caption: str(ph.caption), source: str(ph.source) };
    }).filter(function (ph) { return ph && ph.file; });
  }
  function load() {
    getJSON("tree.json").then(function (raw) {
      model = normalize(raw);
      detailsState = raw && typeof raw.details === "string" ? "pending" : "none";
      if (detailsState === "pending") detailsUrl = raw.details;
      if (detailsState === "pending") {
        // Fetch biographies, facts and photos in the background once the tree is drawn.
        var idle = window.requestIdleCallback || function (f) { setTimeout(f, 300); };
        idle(function () { loadDetails(); });
      }
      document.getElementById("ft-example").hidden = !(raw && raw.example === true);
      if (!model.order.length) { setStatus("No family tree data available yet."); return; }
      setStatus("");
      document.getElementById("ft-legend").hidden = false;
      state.mode = "all";
      G = buildStructure(null);
      S = G;
      expanded = new Set();
      current = computeLayout();
      render();
      updateCount();
      defaultView();
      var hash = decodeURIComponent((location.hash || "").slice(1));
      if (hash && model.people.has(hash)) goToPerson(hash, false);
    }).catch(function (e) {
      console.error("load error", e && e.stack || e);
      setStatus("Family tree data could not be loaded.");
    });
  }
  window.addEventListener("hashchange", function () {
    if (!model || !G) return;
    var id = decodeURIComponent((location.hash || "").slice(1));
    if (id && model.people.has(id) && id !== state.selected) goToPerson(id, false);
  });
  load();
})();

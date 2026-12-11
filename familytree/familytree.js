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
  var state = { selected: null, mode: "all", focusId: null, line: null, view: "chart", rel: null, layout: "h", side: "k", wide: false };
  // state.line: null = family-line picker (landing), "all" = whole tree, otherwise a family-line key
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
  function isPhone() { return window.matchMedia("(max-width: 600px)").matches; }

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
        lines: (Array.isArray(r.lines) ? r.lines : []).map(str).filter(Boolean),
        // ft12: birth / married names (NAMES_SPEC). Older data without them falls back to name.
        birthName: str(r.birth_name),
        marriedSurnames: (Array.isArray(r.married_surnames) ? r.married_surnames : []).map(str).filter(Boolean),
        knownAs: str(r.known_as),
        nee: str(r.nee) || null,
        aka: uniq((Array.isArray(r.aka) ? r.aka : (r.aka ? [r.aka] : [])).concat(Array.isArray(r.altNames) ? r.altNames : []).map(str).filter(Boolean)),
        // ft14: possible (unproven) people and parent links
        possible: r.possible === true || r.possible === "true",
        parentLinkStatus: (r.parent_link && typeof r.parent_link === "object") ? str(r.parent_link.status).toLowerCase() : "",
        possibleNote: str(r.possible_note),
        parentLinkNote: (r.parent_link && typeof r.parent_link === "object") ? str(r.parent_link.note) : "",
        parentLinkSources: (r.parent_link && typeof r.parent_link === "object") ? srcList(r.parent_link.sources != null ? r.parent_link.sources : r.parent_link.source) : []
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
    people_ref = people;
    // spouseInfo (optional): marriage status per spouse pair. Symmetric on both partners; merged here.
    people.forEach(function (p) { p.spouseInfo = {}; });
    list.forEach(function (r) {
      if (!r || typeof r !== "object" || r.id == null) return;
      var id = str(r.id), p = people.get(id), si = r.spouseInfo;
      if (!p || !si || typeof si !== "object" || Array.isArray(si)) return;
      Object.keys(si).forEach(function (sid) {
        sid = str(sid);
        var info = si[sid];
        if (!people.has(sid) || sid === id || !info || typeof info !== "object") return;
        if (p.spouses.indexOf(sid) < 0) return;
        mergeSpouseInfo(id, sid, info);
      });
    });
    people.forEach(function (p) { p.children = []; });
    order.forEach(function (id) {
      people.get(id).parents.forEach(function (pid) { people.get(pid).children.push(id); });
    });
    return { people: people, order: order };
  }
  var SPOUSE_STATUSES = ["married", "divorced", "separated", "widowed", "unknown"];
  function mergeSpouseInfo(a, b, info) {
    var pa = people_ref.get(a), pb = people_ref.get(b);
    [ [pa, b], [pb, a] ].forEach(function (pair) {
      var owner = pair[0], other = pair[1];
      var e = owner.spouseInfo[other] || (owner.spouseInfo[other] = { status: "", marriage: "", divorce: "", note: "", source: "" });
      ["status", "marriage", "divorce", "note", "source"].forEach(function (k) {
        var v = str(info[k]);
        if (k === "status") v = v.toLowerCase();
        if (v && !e[k]) e[k] = v;
      });
    });
  }
  var people_ref = null;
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
    // ft14: line roots ignore possible (unproven) parent links, so a possible ancestor does not start a
    // new line or change an existing line's root (and its key in shared links). A unit whose parents are
    // all possible is a line root; a possible unit is not, unless it has no proven descendants.
    var provenParentUnits = units.map(function (u) {
      return u.parentUnits.filter(function (pu) {
        return !u.members.some(function (c) {
          if (!possibleParentLink(c)) return false;
          return units[pu].members.some(function (pm) { return people.get(c).parents.indexOf(pm) >= 0; });
        });
      });
    });
    var hasProvenDescendant = units.map(function (u) {
      var st = u.kids.slice(), seenU = {};
      while (st.length) {
        var k = st.pop();
        if (seenU[k]) continue; seenU[k] = 1;
        if (!unitPossible(units[k])) return true;
        units[k].kids.forEach(function (x) { st.push(x); });
      }
      return false;
    });
    function unitPossible(u) { return u.members.every(function (m) { return people.get(m).possible; }); }
    var compHasProven = [];
    units.forEach(function (u) { if (!unitPossible(u)) compHasProven[comp[u.id]] = true; });
    var lineRoots = units.filter(function (u) {
      if (provenParentUnits[u.id].length) return false;
      if (unitPossible(u) && compHasProven[comp[u.id]]) return false;   // ft14: siblings/ancestors that are possible don't start a line
      return true;
    }).map(function (u) { return u.id; });
    lineRoots.sort(cmp);
    // for each person: units that are layout ancestors (chain up) — used to reveal paths
    return { ids: ids, P: P, SP: SP, units: units, unitOf: unitOf, roots: roots, lineRoots: lineRoots, subPeople: subPeople, comp: comp, ncomp: nc };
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
  // Vertical: generations are rows, oldest at the top. Horizontal: generations are columns, oldest on the
  // left. Both use the same tree walk in (a, d) terms: "a" runs across a generation, "d" runs from older
  // to younger. Cards keep the same size and orientation (text stays upright) in both modes.
  var H_CTL_GAP = 4, H_COL_GAP = 160, H_BUS = 112, H_SPOUSE_GAP = 22, H_SIB_GAP = 26, H_CTL_W = 120;
  function isHoriz() { return state.layout === "h"; }

  function computeLayout() {
    var people = model.people;
    var HZ = isHoriz();
    var MA = HZ ? NODE_H : NODE_W, MD = HZ ? NODE_W : NODE_H;
    var SPG = HZ ? H_SPOUSE_GAP : SPOUSE_GAP, SIBG = HZ ? H_SIB_GAP : SIB_GAP;
    var DSTEP = HZ ? NODE_W + H_COL_GAP : ROW_H;
    var DEXT = HZ ? H_CTL_W : 44;          // room after a card for its branch controls
    function uw(u) { return u.members.length * MA + (u.members.length - 1) * SPG; }
    var shown = shownUnits();
    var units = S.units;
    var kidsOf = new Map();
    shown.forEach(function (uid) {
      var u = units[uid];
      kidsOf.set(uid, expanded.has(uid) ? u.kids.filter(function (c) { return shown.has(c); }) : []);
    });
    // number of branch buttons a unit shows (horizontal mode stacks them beside the card)
    function ctlParts(uid) {
      var u = units[uid]; if (!u.kids.length) return 0;
      var isExp = expanded.has(uid), hidden = isExp ? S.subPeople[uid] - shownDescendants(uid) : S.subPeople[uid];
      return (hidden > 0 ? 2 : 0) + (isExp ? 1 : 0);
    }
    function ctlStackH(uid) {
      var n = ctlParts(uid); if (!n) return 0;
      return n * ctlMetrics().h + (n - 1) * H_CTL_GAP;
    }
    var sub = new Map(), kidsW = new Map();
    function measure(uid) {
      var ks = kidsOf.get(uid), kw = 0;
      ks.forEach(function (k) { kw += measure(k); });
      if (ks.length) kw += (ks.length - 1) * SIBG;
      var s = Math.max(uw(units[uid]), kw, HZ ? ctlStackH(uid) : 0);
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
        ks.forEach(function (k) { place(k, cl); cs.push(units[k].center); cl += sub.get(k) + SIBG; });
        center = (cs[0] + cs[cs.length - 1]) / 2;
        center = clamp(center, left + w / 2, left + sub.get(uid) - w / 2);
      } else center = left + sub.get(uid) / 2;
      u.center = center;
      var a0 = center - w / 2;
      u.members.forEach(function (m, i) { pos.set(m, { a: a0 + i * (MA + SPG), d: u.gen * DSTEP, unit: u, idx: i }); });
    }
    // Roots are laid out along the across axis. A root that sits in a later generation (an older couple
    // pushed down beside later generations of another line) is tucked into the first free span in its own
    // generation instead of being added at the end, so the default view stays compact.
    var cursor = 0, placed = [];
    function rowExtent(uid) {
      var a1 = Infinity, a2 = -Infinity, d1 = Infinity, d2 = -Infinity;
      (function walk(u) {
        units[u].members.forEach(function (m) { var p = pos.get(m); a1 = Math.min(a1, p.a); a2 = Math.max(a2, p.a + MA); d1 = Math.min(d1, p.d); d2 = Math.max(d2, p.d + MD + DEXT); });
        kidsOf.get(u).forEach(walk);
      })(uid);
      return { a1: a1, a2: a2, d1: d1, d2: d2 };
    }
    function shift(uid, da) {
      (function walk(u) {
        units[u].members.forEach(function (m) { pos.get(m).a += da; });
        units[u].center += da;
        kidsOf.get(u).forEach(walk);
      })(uid);
    }
    roots.forEach(function (r, ri) {
      measure(r);
      place(r, cursor);
      var e = rowExtent(r), target = cursor;
      if (ri) {
        var cands = [0];
        placed.forEach(function (q) { cands.push(q.a2 + SIBG * 2); });
        cands.sort(function (x, y) { return x - y; });
        for (var i = 0; i < cands.length; i++) {
          var c = cands[i], ok = true;
          for (var j = 0; j < placed.length; j++) {
            var q = placed[j];
            var dOverlap = !(e.d2 + 10 < q.d1 || e.d1 > q.d2 + 10);
            var aOverlap = !(c + (e.a2 - e.a1) + SIBG * 2 <= q.a1 || c >= q.a2 + SIBG * 2);
            if (dOverlap && aOverlap) { ok = false; break; }
          }
          if (ok) { target = c; break; }
        }
        if (target !== cursor) shift(r, target - cursor);
      }
      e = rowExtent(r);
      placed.push(e);
      cursor = Math.max(cursor, e.a2 + SIBG * 2);
    });
    // convert to page coordinates
    pos.forEach(function (p) {
      if (HZ) { p.x = p.d; p.y = p.a; } else { p.x = p.a; p.y = p.d; }
    });

    var ids = [];
    shown.forEach(function (uid) { units[uid].members.forEach(function (m) { ids.push(m); }); });

    // parent-child edges: one line per child person, from the parent couple
    var edges = [], seen = new Set();
    function edgePossible(fromIds, childId) {
      return possibleParentLink(childId) || fromIds.some(function (f) { var q = people.get(f); return q && q.possible; });
    }
    function addEdge(ax, ay, cx, cy, secondary, fromIds, childId) {
      var possible = edgePossible(fromIds, childId);
      var busY = Math.max(ay + 10, Math.min(cy - 28, ay + 60));
      if (cy - ay > ROW_H + 1) busY = cy - 28; // multi-row gap: keep the horizontal bus just above the child row
      var d = "M" + r1(ax) + " " + r1(ay) + "V" + r1(busY) + "H" + r1(cx) + "V" + r1(cy);
      var k = d + (secondary ? "s" : "") + (possible ? "p" : "");
      if (seen.has(k)) return; seen.add(k);
      edges.push({ d: d, secondary: secondary, possible: possible, x1: ax, y1: ay, x2: cx, y2: cy, busY: busY, child: childId, from: fromIds });
    }
    // horizontal: (ax, ay) is where the line leaves the parent(s), pr the parent's right edge, (cx, cy) the child's left-middle
    function addEdgeH(ax, ay, pr, cx, cy, secondary, fromIds, childId) {
      var possible = edgePossible(fromIds, childId);
      var busX = pr + H_BUS;
      if (cx - pr > H_COL_GAP + 1) busX = cx - 28;   // skips a generation: keep the bus just before the child
      var d = "M" + r1(ax) + " " + r1(ay) + "H" + r1(busX) + "V" + r1(cy) + "H" + r1(cx);
      var k = d + (secondary ? "s" : "") + (possible ? "p" : "");
      if (seen.has(k)) return; seen.add(k);
      edges.push({ d: d, secondary: secondary, possible: possible, x1: ax, y1: ay, x2: cx, y2: cy, busX: busX, child: childId, from: fromIds });
    }
    ids.forEach(function (id) {
      var ps = S.P.get(id).filter(function (p) { return pos.has(p); }); if (!ps.length) return;
      var c = pos.get(id), cx = c.x + NODE_W / 2, cy = c.y;
      var layoutParent = c.unit.parent;
      var rest = ps.slice();
      if (ps.length >= 2 && pos.get(ps[0]).unit === pos.get(ps[1]).unit) {
        var a = pos.get(ps[0]), b = pos.get(ps[1]);
        if (HZ) {
          var top = a.y < b.y ? a : b, bot = a.y < b.y ? b : a, hx, hy;
          if (Math.abs(a.idx - b.idx) === 1) { hx = top.x + NODE_W / 2; hy = (top.y + NODE_H + bot.y) / 2; }
          else { hx = top.x + NODE_W; hy = (top.y + bot.y + NODE_H) / 2; }
          addEdgeH(hx, hy, top.x + NODE_W, c.x, c.y + NODE_H / 2, a.unit.id !== layoutParent, [ps[0], ps[1]], id);
        } else {
          var left = a.x < b.x ? a : b, right = a.x < b.x ? b : a, ax, ay;
          if (Math.abs(a.idx - b.idx) === 1) { ax = (left.x + NODE_W + right.x) / 2; ay = a.y + NODE_H / 2; }
          else { ax = (left.x + right.x + NODE_W) / 2; ay = a.y + NODE_H; }
          addEdge(ax, ay, cx, cy, a.unit.id !== layoutParent, [ps[0], ps[1]], id);
        }
        rest = ps.slice(2);
      }
      rest.forEach(function (pp) {
        var q = pos.get(pp);
        if (HZ) addEdgeH(q.x + NODE_W, q.y + NODE_H / 2, q.x + NODE_W, c.x, c.y + NODE_H / 2, q.unit.id !== layoutParent, [pp], id);
        else addEdge(q.x + NODE_W / 2, q.y + NODE_H, cx, cy, q.unit.id !== layoutParent, [pp], id);
      });
    });
    var links = [];
    shown.forEach(function (uid) {
      var u = units[uid];
      for (var i = 0; i + 1 < u.members.length; i++) {
        var a = pos.get(u.members[i]), b = pos.get(u.members[i + 1]);
        if (HZ) {
          var lx = r1(a.x + NODE_W / 2), ly1 = a.y + NODE_H, ly2 = b.y;
          links.push({ d: "M" + lx + " " + ly1 + "V" + ly2, x1: lx, y1: ly1, x2: lx, y2: ly2, vert: true, pair: [u.members[i], u.members[i + 1]] });
        } else {
          var y = a.y + NODE_H / 2;
          links.push({ d: "M" + r1(a.x + NODE_W) + " " + y + "H" + r1(a.x + NODE_W + SPOUSE_GAP), x1: a.x + NODE_W, y1: y, x2: a.x + NODE_W + SPOUSE_GAP, y2: y, pair: [u.members[i], u.members[i + 1]] });
        }
      }
      u.members.forEach(function (m, i) {
        S.SP.get(m).forEach(function (o) {
          var j = u.members.indexOf(o);
          if (j > i + 1) {
            var a = pos.get(m), b = pos.get(o);
            if (HZ) {
              var rx = a.x + NODE_W, y1 = a.y + NODE_H / 2, y2 = b.y + NODE_H / 2;
              links.push({ d: "M" + rx + " " + y1 + "C" + (rx + 22) + " " + y1 + " " + (rx + 22) + " " + y2 + " " + rx + " " + y2, x1: rx, y1: Math.min(y1, y2), x2: rx + 22, y2: Math.max(y1, y2), curveH: true, pair: [m, o] });
            } else {
              var yb = a.y + NODE_H, xa = a.x + NODE_W / 2, xb = b.x + NODE_W / 2;
              links.push({ d: "M" + xa + " " + yb + "C" + xa + " " + (yb + 22) + " " + xb + " " + (yb + 22) + " " + xb + " " + yb, x1: Math.min(xa, xb), y1: yb, x2: Math.max(xa, xb), y2: yb + 22, pair: [m, o] });
            }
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
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      u.members.forEach(function (m) { var p = pos.get(m); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + NODE_W); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y + NODE_H); });
      if (HZ) {
        var cyy = (y0 + y1) / 2, sh = ctlStackH(uid);
        ctls.push({ unit: uid, horiz: true, cx: x1, y: cyy, expanded: isExp, hidden: hidden, total: total, bb: { x1: x1, y1: cyy - sh / 2 - 2, x2: x1 + H_CTL_W, y2: cyy + sh / 2 + 2 } });
      } else {
        ctls.push({ unit: uid, cx: (x0 + x1) / 2, y: y0 + NODE_H, expanded: isExp, hidden: hidden, total: total });
      }
    });

    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pos.forEach(function (p) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x + NODE_W);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + NODE_H + (HZ ? 0 : 44));
    });
    if (HZ) ctls.forEach(function (c) {
      maxX = Math.max(maxX, c.bb.x2 - 20); minY = Math.min(minY, c.bb.y1); maxY = Math.max(maxY, c.bb.y2);
    });
    var shownPeople = ids.length;
    return { ids: ids, pos: pos, edges: edges, links: links, ctls: ctls, shownUnits: shown, bounds: { minX: minX, maxX: maxX, minY: minY, maxY: maxY }, shownPeople: shownPeople, horiz: HZ };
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


  /* ---------- ft12: birth names and married names ---------- */
  function displayName(p) { return p.knownAs || p.name; }
  function normName(s) { return str(s).replace(/\s+/g, " ").trim().toLowerCase(); }
  function neeText(p) { return p.nee && normName(p.nee) !== normName(displayName(p)) ? "n\u00e9e " + p.nee : ""; }
  // Given name(s) for the married-name row: known_as without its trailing (latest) married surname.
  function givenPart(p) {
    var ka = displayName(p), last = p.marriedSurnames[p.marriedSurnames.length - 1];
    if (last && normName(ka).endsWith(" " + normName(last))) return ka.slice(0, ka.length - last.length).trim();
    return ka;
  }
  function marriedNameForms(p) { var g = givenPart(p); return p.marriedSurnames.map(function (sn) { return (g ? g + " " : "") + sn; }); }
  // Strings that a person can be found by: name, alt names, known_as, birth_name, given name(s) + each married surname.
  // Search / relate result label: known_as, with a small "n\u00e9e X" after it when set.
  function resultName(p) {
    var sp = h("span", { "class": "rname", text: displayName(p) });
    var nee = neeText(p);
    if (nee) sp.appendChild(h("span", { "class": "nee-inline", text: nee }));
    return sp;
  }
  function searchStrings(p) {
    return [p.name].concat(p.aka, [p.knownAs, p.birthName], marriedNameForms(p), p.marriedSurnames).filter(Boolean);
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
      var hit = c.bb ? overlaps(v, c.bb.x1, c.bb.y1, c.bb.x2, c.bb.y2) : overlaps(v, c.cx - 120, c.y, c.cx + 120, c.y + (isPhone() ? 70 : 44));
      if (hit) want.add("c:" + i);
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
      else if (kind === "e") { var e = current.edges[+i]; el = svgEl("path", { "class": "edge" + (e.secondary ? " secondary" : "") + (e.possible ? " possible" : "") + (relHighlight.edges.has(+i) ? " on-path" : ""), d: e.d }); layers.edges.appendChild(el); }
      else if (kind === "l") {
        var lk = current.links[+i];
        var former = !!(lk.pair && isFormerPair(lk.pair[0], lk.pair[1]));
        var possPair = !!(lk.pair && model.people.get(lk.pair[0]) && model.people.get(lk.pair[1]) && model.people.get(lk.pair[0]).possible && model.people.get(lk.pair[1]).possible);
        var path = svgEl("path", { "class": "spouse-link" + (relHighlight.links.has(+i) ? " on-path" : "") + (former ? " former" : "") + (possPair ? " possible" : ""), d: lk.d });
        el = former ? svgEl("g", { "class": "spouse-link-group" }) : path;
        if (former) el.appendChild(path);
        if (lk.pair && isFormerPair(lk.pair[0], lk.pair[1])) {
          var tt = svgEl("title");
          tt.textContent = formerLinkText(lk.pair[0], lk.pair[1]);
          path.appendChild(tt);
          var mk = formerBreakMark(lk);
          if (mk) el.appendChild(mk);
        }
        layers.links.appendChild(el);
      }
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
    var g = svgEl("g", { "class": "node", transform: "translate(" + r1(pos.x) + " " + pos.y + ")", "data-id": id, tabindex: "0", role: "button" });
    var t = svgEl("title"); g.appendChild(t);
    g.appendChild(svgEl("rect", { "class": "card", width: NODE_W, height: NODE_H, rx: 10, ry: 10 }));
    var possibleTag = null;
    if (p.possible) {
      // ft14: possible (unproven) person: dashed border, slightly muted, small "Possible ancestor" tag
      g.classList.add("possible");
      possibleTag = svgEl("text", { "class": "poss-tag", x: NODE_W - 8, y: 13, "text-anchor": "end" });
      possibleTag.textContent = "Possible ancestor";
      g.appendChild(possibleTag);
    }
    g.appendChild(marker(p.sex, 17, NODE_H / 2));
    var dname = displayName(p), nee = neeText(p);
    g.setAttribute("aria-label", dname + (nee ? ", " + nee : "") + (lifespan(p) ? ", " + lifespan(p) : ""));
    t.textContent = dname + (nee ? ", " + nee : "") + (lifespan(p) ? " (" + lifespan(p) + ")" : "") + ", " + sexWord + formerHoverText(p);
    if (p.possible) { g.setAttribute("aria-label", g.getAttribute("aria-label") + ", possible ancestor (unproven link)"); t.textContent += ", possible ancestor (unproven link)"; }
    var lines = wrapName(dname), life = lifespan(p);
    var base = lines.length === 2 ? (life ? 23 : 30) : (life ? 28 : 36);
    var neeY = null, step = 16;
    if (nee) {
      // ft12: one extra small line "n\u00e9e X" between the name and the years; same card size, tighter spacing
      if (lines.length === 2) { base = life ? 16 : 20; step = 15; neeY = base + 2 * step - 1 + (life ? 0 : 2); }
      else { base = life ? 20 : 27; neeY = base + 15; }
    }
    lines.forEach(function (ln, i) {
      var tx = svgEl("text", { "class": "nm", x: 34, y: base + i * step }); tx.textContent = ln; g.appendChild(tx);
    });
    if (nee) { var nt = svgEl("text", { "class": "nee", x: 34, y: neeY }); nt.textContent = nee; g.appendChild(nt); }
    if (life) {
      var dtY = nee ? (lines.length === 2 ? neeY + 13 : neeY + 15) : base + lines.length * 16 + 1;
      var dt = svgEl("text", { "class": "dt", x: 34, y: dtY }); dt.textContent = life; g.appendChild(dt);
      var age = ageAtDeath(p);
      if (age) {
        // same line as the years, only when it fits inside the card
        var withAge = life === "Living" ? age : life + " \u00b7 " + age;
        if (textWidth(withAge, '11.5px "Outfit", system-ui, sans-serif') <= NODE_W - 34 - 8) dt.textContent = withAge;
      }
    }
    if (possibleTag) {
      // ft14b: keep the tag off the name, dates and sex marker. Try top-right, then bottom-right
      // (below the text block); otherwise put it just above the card, centred.
      var tagFont = 'italic 9px "Outfit", system-ui, sans-serif';
      var tagW = textWidth("Possible ancestor", tagFont);
      var rects = [];
      g.querySelectorAll("text.nm, text.dt, text.nee").forEach(function (tx) {
        var w = textWidth(tx.textContent, tx.classList.contains("nm") ? '500 14px "Outfit", system-ui, sans-serif' : (tx.classList.contains("nee") ? 'italic 11px "Outfit", system-ui, sans-serif' : '11.5px "Outfit", system-ui, sans-serif'));
        var y = +tx.getAttribute("y");
        var asc = tx.classList.contains("nm") ? 14 : 11;
        rects.push({ x1: 34, x2: 34 + w, y1: y - asc, y2: y + 3 });
      });
      rects.push({ x1: 9, x2: 25, y1: NODE_H / 2 - 8, y2: NODE_H / 2 + 8 });   // sex marker
      function hits(b) { return rects.some(function (r) { return !(b.x2 + 2 < r.x1 || b.x1 - 2 > r.x2 || b.y2 + 1 < r.y1 || b.y1 - 1 > r.y2); }); }
      var top = { x1: NODE_W - 8 - tagW, x2: NODE_W - 8, y1: 13 - 8, y2: 13 + 2 };
      if (!hits(top)) { /* stays top-right */ }
      else {
        var bottomText = Math.max.apply(null, rects.map(function (r) { return r.y2; }));
        var by = bottomText + 9;
        var bot = { x1: NODE_W - 8 - tagW, x2: NODE_W - 8, y1: by - 8, y2: by + 2 };
        if (by + 2 <= NODE_H - 2 && !hits(bot)) possibleTag.setAttribute("y", by);
        else { possibleTag.setAttribute("y", -5); possibleTag.setAttribute("x", NODE_W / 2); possibleTag.setAttribute("text-anchor", "middle"); }   // just above the card
      }
    }
    g.classList.toggle("selected", id === state.selected);
    g.classList.toggle("focus-root", state.mode !== "all" && id === state.focusId);
    g.classList.toggle("on-path", relHighlight.people.has(id));
    g.classList.toggle("rel-end", !!state.rel && (id === state.rel[0] || id === state.rel[1]));
    return g;
  }

  function ctlMetrics() { return isPhone() ? { h: 44, top: 10 } : { h: 24, top: 12 }; }
  function ctlButton(p, x, y) {
    var M = ctlMetrics();
    if (y == null) y = M.top;
    var g = svgEl("g", { "class": "ctl " + p.cls, "data-unit": p.unit, "data-action": p.action, tabindex: "0", role: "button", "aria-label": p.aria });
    var t = svgEl("title"); t.textContent = p.aria; g.appendChild(t);
    g.appendChild(svgEl("rect", { "class": "cbg", x: x, y: y, width: p.w, height: M.h, rx: M.h / 2, ry: M.h / 2 }));
    var tx = svgEl("text", { x: x + p.w / 2, y: y + M.h / 2 + 5 });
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
    var phone = isPhone();
    if (c.hidden > 0) {
      var lbl = c.hidden.toLocaleString("en-US");
      parts.push({ cls: "plus", sign: "+", label: lbl, w: (phone ? 44 : 32) + lbl.length * 7.5, action: "expand", unit: c.unit, aria: "Expand one generation (" + lbl + " hidden)" });
      parts.push({ cls: "all", sign: "", label: "all", w: phone ? 44 : 36, action: "expand-all", unit: c.unit, aria: "Expand whole branch" });
    }
    if (c.expanded) parts.push({ cls: "minus", sign: "\u2212", label: "", w: phone ? 44 : 28, action: "collapse", unit: c.unit, aria: "Collapse branch" });
    if (c.horiz) {
      // horizontal layout: the buttons stack in a column just right of the card
      var M = ctlMetrics(), stack = parts.length * M.h + (parts.length - 1) * H_CTL_GAP, yy = -stack / 2;
      g.appendChild(svgEl("line", { "class": "stem", x1: 0, y1: 0, x2: M.top, y2: 0 }));
      parts.forEach(function (p) { g.appendChild(ctlButton(p, M.top, yy)); yy += M.h + H_CTL_GAP; });
      return g;
    }
    var gap = 6, total = parts.reduce(function (s, p) { return s + p.w; }, 0) + gap * (parts.length - 1);
    var x = -total / 2;
    g.appendChild(svgEl("line", { "class": "stem", x1: 0, y1: 0, x2: 0, y2: ctlMetrics().top }));
    parts.forEach(function (p) { g.appendChild(ctlButton(p, x)); x += p.w + gap; });
    return g;
  }

  function updateClasses() {
    nodeEls.forEach(function (g, id) {
      g.classList.toggle("selected", id === state.selected);
      g.classList.toggle("focus-root", state.mode !== "all" && id === state.focusId);
      g.classList.toggle("on-path", relHighlight.people.has(id));
      g.classList.toggle("rel-end", !!state.rel && (id === state.rel[0] || id === state.rel[1]));
    });
    refreshRenderedHighlights();
    scheduleMinimap();
  }

  /* ---------- view transform ---------- */
  var cullPending = false;
  function applyView() {
    viewport.setAttribute("transform", "translate(" + view.x + " " + view.y + ") scale(" + view.k + ")");
    updateMiniRect();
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
    if (open) {
      if (isPhone()) b = Math.max(80, panel.getBoundingClientRect().height);
      else if (isMobile()) b = stage.clientHeight * 0.55;
      else r = Math.min(400, stage.clientWidth);
    }
    if (isPhone() && relateEl && !relateEl.hidden) {
      b = Math.max(b, relateEl.getBoundingClientRect().height);
    }
    return { r: r, b: b };
  }
  function fitTarget() {
    if (!current || !current.pos.size) return { k: 1, x: 0, y: 0 };
    var W = stage.clientWidth, H = stage.clientHeight, ins = insets(), pad = 40, bd = current.bounds;
    var padT = isPhone() ? 64 : 60;   // clear of the layout toggle in the top-left corner
    var aw = Math.max(80, W - ins.r - pad * 2), ah = Math.max(80, H - ins.b - padT - pad);
    var bw = bd.maxX - bd.minX, bh = bd.maxY - bd.minY;
    var k = clamp(Math.min(aw / bw, ah / bh, 1), MIN_K, MAX_K);
    return { k: k, x: pad + (aw - bw * k) / 2 - bd.minX * k, y: padT + (ah - bh * k) / 2 - bd.minY * k };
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
    if (current.horiz) {
      // oldest column at the left edge, centred vertically on that column
      var y1 = Infinity, y2 = -Infinity;
      current.pos.forEach(function (p) { if (p.x <= bd.minX + 1) { y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y + NODE_H); } });
      if (!isFinite(y1)) { y1 = bd.minY; y2 = bd.maxY; }
      var Hh = stage.clientHeight - ins.b;
      animateTo({ k: k, x: 40 - bd.minX * k, y: Math.max(64 - y1 * k, Hh / 2 - ((y1 + y2) / 2) * k) }, 0);
      return;
    }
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
    animateTo({ k: k, x: W / 2 - (pos.x + NODE_W / 2) * k, y: H / 2 - (pos.y + NODE_H / 2) * k }, dur == null ? (isPhone() ? 280 : 700) : dur);
  }

  /* pointer interaction */
  var pointers = new Map(), drag = null, pinch = null, suppressClick = false;
  var lastTap = { t: 0, x: 0, y: 0 };
  function panSlop(onNode) { return isPhone() ? (onNode ? 18 : 14) : 5; }
  svg.addEventListener("pointerdown", function (e) {
    if (e.button != null && e.button > 0) return;
    if (pointers.size === 0) suppressClick = false;
    stop(); touched = true;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      var onNode = !!(e.target.closest && (e.target.closest(".node") || e.target.closest(".ctl")));
      drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false, onNode: onNode };
    } else if (pointers.size === 2) { drag = null; startPinch(); }
  });
  svg.addEventListener("pointermove", function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) { doPinch(); return; }
    if (drag && drag.id === e.pointerId) {
      var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) > panSlop(drag.onNode)) {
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
    if (isPhone()) {
      var now = performance.now();
      if (now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 36) {
        lastTap.t = 0;
        var br = svg.getBoundingClientRect();
        zoomAt(1.6, e.clientX - br.left, e.clientY - br.top, reduceMotion ? 0 : 280);
        return;
      }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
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
    // ft14: legend key for dashed possible links, only when the current view contains possible people
    var pl = document.getElementById("ft-legend-possible");
    if (pl) pl.hidden = !(current && current.ids.some(function (id) { var q = model.people.get(id); return q && q.possible; }));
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
  var resizeT = 0, wasPhone = isPhone();
  window.addEventListener("resize", function () {
    clearTimeout(resizeT);
    resizeT = setTimeout(function () {
      var nowPhone = isPhone();
      if (nowPhone !== wasPhone) {
        wasPhone = nowPhone;
        if (current && current.horiz) current = computeLayout();
        if (current) { render(); updateCount(); if (state.rel) setRelHighlight(relate(state.rel[0], state.rel[1]).path); }
        if (state.view === "list") applyListFilter();
        refreshMenu();
      }
      adjustSheetsForKeyboard();
      if (!touched) defaultView();
    }, 150);
  });

  /* ---------- focus (branch) ---------- */
  var savedAll = null; // expansion state of the base scope (whole tree or family line) while a focus view is open
  function baseStructure() {
    var set = lineScopeSet(state.line);
    if (!set) return G;
    if (!lineStructs.has(state.line)) lineStructs.set(state.line, buildStructure(set));
    return lineStructs.get(state.line);
  }
  var lineStructs = new Map();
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
    var sc = SCOPES[curScope];
    if (sc && sc.set) set.forEach(function (x) { if (!sc.set.has(x)) set.delete(x); });
    return set;
  }
  function setFocus(mode, id) {
    touched = true;
    if (state.mode === "all" && mode !== "all") savedAll = new Set(expanded);
    state.mode = mode; state.focusId = mode === "all" ? null : id;
    if (mode === "all") {
      S = baseStructure();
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
      document.getElementById("ft-focus-text").textContent = label + displayName(model.people.get(id));
      bar.hidden = false;
    }
    if (mode !== "all" && current.pos.has(id)) { view.k = Math.max(view.k, 0.6); centerOn(id, 0); }
    else defaultView();
    updateClasses();
  }
  document.getElementById("ft-focus-clear").addEventListener("click", function () {
    var keep = state.selected; setFocus("all"); if (keep && current.pos.has(keep)) centerOn(keep);
    syncUrl(true);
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
      state.mode = "all"; state.focusId = null; savedAll = null; S = baseStructure();
      document.getElementById("ft-focusbar").hidden = true;
    }
    current = computeLayout();
    render();
    updateCount();
    defaultView();
    syncUrl(true);
  });

  /* ---------- selection & panel ---------- */
  // Reveal a person (leave a focus view if it excludes them, expand collapsed ancestors), then select and pan.
  // Leave a focus view / family line / the picker when it does not contain this person.
  function ensureInScope(id) {
    if (state.line !== null && S && S.unitOf.has(id) && state.mode === "all") return false;
    var changed = false;
    if (state.line === null) { setLine("all", { keepView: true }); changed = true; }
    if (state.mode !== "all" && !S.unitOf.has(id)) {
      state.mode = "all"; state.focusId = null; S = baseStructure();
      expanded = savedAll ? new Set(savedAll) : new Set(); savedAll = null;
      document.getElementById("ft-focusbar").hidden = true;
      changed = true;
    }
    if (!S.unitOf.has(id) && state.line !== "all") {
      // person is outside the chosen family line: show the whole tree
      setLine("all", { keepView: true });
      changed = true;
    }
    if (changed) current = computeLayout();
    return changed;
  }
  function goToPerson(id, focusPanel) {
    if (!model.people.has(id)) return;
    if (!state.wide && !inSide(id, state.side)) { var os = otherSideFor([id], true); if (os) moveToSide(os); }
    var changed = ensureInScope(id);
    if (revealPerson(id) || !current.pos.has(id) || changed) { current = computeLayout(); render(); updateCount(); }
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
    if (isPhone()) { setSheetHeight(panel, 0.5); closeMenu(); }
    syncUrl(true);
    updateCrumbs();
    centerOn(id);
    refreshMenu();
    if (focusPanel) document.getElementById("ft-panel-close").focus({ preventScroll: true });
  }
  function closePanel() {
    var had = state.selected;
    panel.classList.remove("open"); panel.setAttribute("aria-hidden", "true");
    state.selected = null; updateClasses();
    syncUrl(true);
    updateCrumbs();
    if (had && nodeEls.get(had)) nodeEls.get(had).focus({ preventScroll: true });
    refreshMenu();
  }
  document.getElementById("ft-panel-close").addEventListener("click", closePanel);

  /* ---------- ft6: phone bottom sheets and the compact menu ---------- */
  var menuEl = document.getElementById("ft-menu"), menuBtn = document.getElementById("ft-menu-btn");
  var menuBody = document.getElementById("ft-menu-body");
  var SHEET_HALF = 0.5, SHEET_FULL = 0.92;
  function setSheetHeight(el, frac) {
    if (!el) return;
    frac = clamp(frac, 0.28, SHEET_FULL);
    el.style.setProperty("--sheet-h", (frac * 100).toFixed(1) + "%");
    el.setAttribute("data-sheet-frac", String(frac));
  }
  function sheetFrac(el) { var v = parseFloat(el && el.getAttribute("data-sheet-frac")); return isFinite(v) ? v : SHEET_HALF; }
  function attachSheetDrag(el, onClose) {
    var handle = el.querySelector(".sheet-handle");
    if (!handle) return;
    var dragS = null;
    handle.addEventListener("pointerdown", function (e) {
      if (!isPhone() || (e.button != null && e.button > 0)) return;
      dragS = { id: e.pointerId, y: e.clientY, start: sheetFrac(el), h: stage.clientHeight || window.innerHeight };
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    handle.addEventListener("pointermove", function (e) {
      if (!dragS || e.pointerId !== dragS.id) return;
      var dy = e.clientY - dragS.y;
      if (el.classList.contains("menu-sheet")) {
        el.style.transform = dy > 0 ? "translateY(" + dy + "px)" : "";
        return;
      }
      var frac = dragS.start - dy / dragS.h;
      setSheetHeight(el, frac);
    });
    function end(e) {
      if (!dragS || (e && e.pointerId !== dragS.id)) return;
      var frac = sheetFrac(el), start = dragS.start, dy = (e ? e.clientY : 0) - dragS.y;
      dragS = null;
      if (el.classList.contains("menu-sheet")) {
        el.style.transform = "";
        if (dy > 70) { if (onClose) onClose(); }
        return;
      }
      if (frac < 0.32 || (start <= SHEET_HALF + 0.05 && dy > 80)) {
        setSheetHeight(el, SHEET_HALF);
        if (onClose) onClose();
        return;
      }
      setSheetHeight(el, frac >= 0.7 ? SHEET_FULL : SHEET_HALF);
    }
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
  function visRect() {
    var vv = window.visualViewport;
    if (vv) return { x: vv.offsetLeft, y: vv.offsetTop, w: vv.width, h: vv.height };
    return { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
  }
  function adjustSheetsForKeyboard() {
    var inset = 0;
    if (isPhone()) {
      var vv = window.visualViewport;
      if (vv) inset = Math.max(0, window.innerHeight - (vv.offsetTop + vv.height));
    }
    document.documentElement.style.setProperty("--kb-inset", inset + "px");
  }
  function closeMenu() {
    if (!menuEl) return;
    menuEl.hidden = true;
    if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
  }
  function openMenu() {
    if (!isPhone()) return;
    refreshMenu();
    menuEl.hidden = false;
    menuEl.style.transform = "";
    if (menuBtn) menuBtn.setAttribute("aria-expanded", "true");
  }
  function menuSideGroup() {
    var wrap = h("div", { "class": "menu-side" });
    wrap.appendChild(h("div", { "class": "menu-label", id: "ft-menu-family-label", text: "Family" }));
    var seg = h("div", { "class": "side-switch", role: "group", "aria-labelledby": "ft-menu-family-label" });
    SIDE_LIST.filter(function (x) { return x[0] !== "c" || hasCarney; }).forEach(function (x) {
      var b = h("button", { type: "button", "class": "sd-btn", "data-side": x[0], title: x[1], text: x[1] });
      seg.appendChild(b);
    });
    wrap.appendChild(seg);
    return wrap;
  }

  function refreshMenu() {
    if (!menuBody) return;
    menuBody.textContent = "";
    function item(id, label, fn) {
      var b = document.getElementById(id);
      var copy = h("button", { type: "button", "class": "tbtn wide", text: label || (b ? b.textContent : id) });
      if (id === "ft-list-btn" && state.view === "list") copy.textContent = "Chart view";
      copy.addEventListener("click", function () {
        closeMenu();
        if (fn) fn();
        else if (b) b.click();
      });
      return copy;
    }
    if (hasSides) menuBody.appendChild(menuSideGroup());
    menuBody.appendChild(item("ft-zoom-in", "Zoom in"));
    menuBody.appendChild(item("ft-zoom-out", "Zoom out"));
    menuBody.appendChild(item("ft-fit", "Fit to screen"));
    menuBody.appendChild(item("ft-expand-all", "Expand all"));
    menuBody.appendChild(item("ft-collapse-all", "Collapse all"));
    menuBody.appendChild(item("ft-relate-btn", "How are we related?"));
    menuBody.appendChild(item("ft-list-btn", state.view === "list" ? "Chart view" : "List view"));
    syncSideButtons();
    var mapBtn = h("button", { type: "button", "class": "tbtn wide", text: miniEl && miniEl.classList.contains("phone-open") ? "Hide map" : "Map" });
    mapBtn.addEventListener("click", function () {
      closeMenu();
      if (!miniEl) return;
      var on = !miniEl.classList.contains("phone-open");
      miniEl.classList.toggle("phone-open", on);
      if (on) { setMiniCollapsed(false); drawMinimap(); }
      else { setMiniCollapsed(true); }
    });
    menuBody.appendChild(mapBtn);
    if (state.selected || state.focusId) {
      menuBody.appendChild(h("div", { "class": "menu-label", text: "Focus branch" }));
      var grp = h("div", { "class": "menu-group" });
      var id = state.selected || state.focusId;
      [["ancestors", "Ancestors"], ["descendants", "Descendants"], ["both", "Both"], ["all", "Show all"]].forEach(function (m) {
        var b = h("button", { type: "button", "class": "tbtn wide", text: m[1] });
        b.addEventListener("click", function () {
          closeMenu();
          setFocus(m[0], id);
          if (id && current.pos.has(id)) centerOn(id);
          syncUrl(true);
        });
        grp.appendChild(b);
      });
      menuBody.appendChild(grp);
    }
  }
  if (menuBtn) menuBtn.addEventListener("click", function () {
    if (!menuEl.hidden) closeMenu(); else openMenu();
  });
  if (document.getElementById("ft-menu-close")) document.getElementById("ft-menu-close").addEventListener("click", closeMenu);
  attachSheetDrag(panel, closePanel);
  attachSheetDrag(document.getElementById("ft-relate"), function () { closeRelate(false); });
  attachSheetDrag(menuEl, closeMenu);


  function eventRow(dl, label, ev, living) {
    var text;
    if (living) text = ev.place; else text = [ev.date, ev.place].filter(Boolean).join(" · ");
    if (!text) return;
    dl.appendChild(h("dt", { text: label })); dl.appendChild(h("dd", { text: text }));
  }
  function formerSpouseButtons(p, ids) {
    var out = [];
    if (!ids.length) return out;
    out.push(h("div", { "class": "rel-label", text: "Former spouses" }));
    out.push(h("div", { "class": "rel former" }, ids.map(function (id) {
      var b = h("button", { type: "button" });
      b.appendChild(document.createTextNode(displayName(model.people.get(id))));
      var note = marriageNote(p.id, id);
      var st = spouseStatus(p.id, id);
      var extra = [st === "separated" ? "separated" : "", note].filter(Boolean).join(", ");
      if (extra) b.appendChild(h("span", { "class": "rel-note", text: " (" + extra + ")" }));
      b.addEventListener("click", function () { goToPerson(id, false); });
      return b;
    })));
    return out;
  }
  function relButtons(label, ids) {
    var out = [];
    if (!ids.length) return out;
    out.push(h("div", { "class": "rel-label", text: label }));
    out.push(h("div", { "class": "rel" }, ids.map(function (id) {
      var b = h("button", { type: "button", text: displayName(model.people.get(id)) });
      b.addEventListener("click", function () { goToPerson(id, false); });
      return b;
    })));
    return out;
  }
  function isUrl(s) { return /^https?:\/\//i.test(s); }
  function photoUrl(f) { return /^https?:\/\//i.test(f) ? f : "photos/" + f.split("/").map(encodeURIComponent).join("/"); }

  function buildPanel(p) {
    if (detailsState === "pending" || detailsState === "loading") {
      // details still on the way (background load already started): redraw this panel when they arrive
      loadDetails().then(function () { if (state.selected === p.id && panel.classList.contains("open")) buildPanel(p); });
    }
    panelBody.textContent = "";
    panelBody.appendChild(h("h2", { text: displayName(p) }));
    var panelNee = neeText(p);
    if (panelNee) panelBody.appendChild(h("div", { "class": "panel-nee", text: panelNee }));
    var tags = h("div", { "class": "tags" });
    var sexWord = p.sex === "M" ? "Male" : p.sex === "F" ? "Female" : "";
    if (sexWord) tags.appendChild(h("span", { "class": "tag" }, [markerSvg(p.sex), document.createTextNode(sexWord)]));
    if (p.living) tags.appendChild(h("span", { "class": "tag", text: "Living" }));
    if (p.possible) tags.appendChild(h("span", { "class": "tag poss-tag-panel", text: "Possible ancestor" }));
    if (tags.childNodes.length) panelBody.appendChild(tags);

    // ft14b: "Unproven link" note box only on possible people. A child whose parent link is possible
    // (e.g. William of Concord) gets no box; its parents row is labelled "Possible parents" instead.
    // A possible parent's box shows its own possible_note plus the parent_link.note of any child
    // linked to it by a possible link (when that note exists).
    if (p.possible) {
      var notes = [], srcs = [];
      if (p.possibleNote) notes.push(p.possibleNote);
      (p.children || []).forEach(function (cid) {
        var c = model.people.get(cid);
        if (!c || c.parentLinkStatus !== "possible") return;
        if (c.parentLinkNote) notes.push(c.parentLinkNote);
        (c.parentLinkSources || []).forEach(function (sx) { srcs.push(sx); });
      });
      notes = uniq(notes.map(function (n) { return str(n).replace(/^\s*unproven link\.?\s*/i, "").trim(); }).filter(Boolean));
      srcs = uniq(srcs);
      if (notes.length || srcs.length) {
        var box = h("div", { "class": "unproven-box" });
        box.appendChild(h("div", { "class": "unproven-title", text: "Unproven link" }));
        notes.forEach(function (n) { box.appendChild(h("p", { text: n })); });
        if (srcs.length) {
          var sl = h("div", { "class": "unproven-sources" });
          sl.appendChild(document.createTextNode("Sources: "));
          srcs.forEach(function (sx, i) {
            if (i) sl.appendChild(document.createTextNode("; "));
            if (isUrl(sx)) sl.appendChild(h("a", { href: sx, target: "_blank", rel: "noopener noreferrer", text: sx }));
            else sl.appendChild(document.createTextNode(sx));
          });
          box.appendChild(sl);
        }
        panelBody.appendChild(box);
      }
    }

    var dl = h("dl", { "class": "kv" });
    eventRow(dl, p.living ? "Birthplace" : "Born", p.birth, p.living);
    if (!p.living) eventRow(dl, "Died", p.death, false);
    var age = ageAtDeath(p);
    if (age) { dl.appendChild(h("dt", { text: "Age" })); dl.appendChild(h("dd", { text: age.replace(/^Age /, "") })); }
    // ft12: birth name and married name(s), only when present and different from the displayed name
    var shownName = normName(displayName(p)), covered = [shownName];
    if (p.birthName && normName(p.birthName) !== shownName) {
      dl.appendChild(h("dt", { text: "Birth name" })); dl.appendChild(h("dd", { text: p.birthName }));
      covered.push(normName(p.birthName));
    }
    var mforms = marriedNameForms(p);
    if (mforms.length && !(mforms.length === 1 && normName(mforms[0]) === shownName)) {
      dl.appendChild(h("dt", { text: mforms.length > 1 ? "Married names" : "Married name" }));
      dl.appendChild(h("dd", { text: mforms.join(", ") }));
      mforms.forEach(function (m) { covered.push(normName(m)); });
    }
    var alsoNames = [], seenAlso = {};
    p.aka.forEach(function (a) {
      var k = normName(a);
      if (!k || covered.indexOf(k) >= 0 || seenAlso[k]) return;
      seenAlso[k] = 1; alsoNames.push(a);
    });
    if (alsoNames.length) { dl.appendChild(h("dt", { text: "Also" })); dl.appendChild(h("dd", { text: alsoNames.join(", ") })); }
    if (dl.childNodes.length) panelBody.appendChild(dl);

    var birthParents = p.parents.filter(function (x) { return p.adoptive.indexOf(x) < 0; });
    var curSp = p.spouses.filter(function (x) { return !isFormerPair(p.id, x); });
    var exSp = p.spouses.filter(function (x) { return isFormerPair(p.id, x); });
    var parentBtns = relButtons("Parents", birthParents);
    if (p.parentLinkStatus === "possible" && parentBtns.length) parentBtns[0].textContent = "Possible parents";
    var kids = parentBtns.concat(relButtons("Adoptive parents", p.adoptive), spouseButtons("Spouses", p, curSp, false), spouseButtons("Former spouses", p, exSp, true), relButtons("Children", p.children));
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
      b.addEventListener("click", function () { setFocus(m[0], p.id); centerOn(p.id); syncUrl(true); });
      acts.appendChild(b);
    });
    panelBody.appendChild(acts);

    panelBody.appendChild(h("h3", { text: "Share and compare" }));
    var sacts = h("div", { "class": "focus-actions" });
    var rel = h("button", { type: "button", "class": "tbtn wide", text: "How are we related?" });
    rel.addEventListener("click", function () {
      if (!relPick.a || (relPick.a && relPick.b)) { relPick.a = p.id; relPick.b = null; }
      else relPick.b = p.id;
      openRelate(null, null, false);
      if (relPick.a && relPick.b) computeRelate();
    });
    sacts.appendChild(rel);
    var copy = h("button", { type: "button", "class": "tbtn wide", text: "Copy link" });
    var copyNote = h("span", { "class": "branch-note copy-note", role: "status" });
    copy.addEventListener("click", function () { copyLink(copyNote); });
    sacts.appendChild(copy);
    sacts.appendChild(copyNote);
    panelBody.appendChild(sacts);
    panel.scrollTop = 0;
  }
  function copyLink(note) {
    var url = currentUrl();
    function done(ok) { note.textContent = ok ? "Link copied" : "Copy failed"; setTimeout(function () { note.textContent = ""; }, 2500); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(fallbackCopy(url)); });
    } else done(fallbackCopy(url));
  }
  function fallbackCopy(text) {
    var ta = h("textarea", { readonly: "readonly" });
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) {}
    ta.remove();
    return ok;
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
      else if (menuEl && !menuEl.hidden) closeMenu();
      else if (relateEl && !relateEl.hidden) closeRelate(false);
      else if (panel.classList.contains("open")) closePanel();
    }
  });

  /* ---------- floating search dropdowns ---------- */
  // Suggestion lists are moved to <body> and positioned with position:fixed under (or above) their
  // input, so no scrolling or overflow-clipped container (the "How are we related?" dialog, the
  // top bar) can cut them off. Height is capped and the list scrolls.
  var floatPairs = [];
  function floatDropdown(input, list) {
    if (list.parentNode !== document.body) document.body.appendChild(list);
    list.classList.add("floating");
    floatPairs.push([input, list]);
  }
  function positionDropdown(input, list) {
    if (!list.classList.contains("floating") || list.hidden) return;
    var r = input.getBoundingClientRect();
    var vv = window.visualViewport;
    var vh = vv ? vv.height : window.innerHeight, vw = vv ? vv.width : window.innerWidth;
    var top0 = vv ? vv.offsetTop : 0;
    var below = top0 + vh - r.bottom - 8, above = r.top - top0 - 8;
    var want = Math.min(list.scrollHeight + 2, 320);
    var up = below < Math.min(want, 160) && above > below;
    var maxH = Math.max(80, Math.min(320, up ? above : below));
    list.style.maxHeight = maxH + "px";
    list.style.width = Math.max(r.width, Math.min(320, vw - 16)) + "px";
    var left0 = vv ? vv.offsetLeft : 0;
    var left = Math.min(Math.max(left0 + 8, r.left), left0 + vw - parseFloat(list.style.width) - 8);
    list.style.left = left + "px";
    if (up) { list.style.top = "auto"; list.style.bottom = (window.innerHeight - r.top + 4) + "px"; }
    else { list.style.bottom = "auto"; list.style.top = (r.bottom + 4) + "px"; }
  }
  function repositionDropdowns() { floatPairs.forEach(function (p) { positionDropdown(p[0], p[1]); }); }
  window.addEventListener("resize", repositionDropdowns);
  window.addEventListener("scroll", repositionDropdowns, true);
  function onVisualViewport() { adjustSheetsForKeyboard(); repositionDropdowns(); }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", onVisualViewport);
    window.visualViewport.addEventListener("scroll", onVisualViewport);
  }
  adjustSheetsForKeyboard();

  /* ---------- search ---------- */
  var hits = [], hitIdx = -1;
  floatDropdown(searchInput, resultsEl);
  function hideResults() { resultsEl.hidden = true; hitIdx = -1; searchInput.setAttribute("aria-expanded", "false"); }
  function runSearch() {
    var q = fold(searchInput.value).split(/\s+/).filter(Boolean);
    resultsEl.textContent = ""; hits = []; hitIdx = -1;
    if (!model || !q.length) { hideResults(); return; }
    model.order.forEach(function (id) {
      if (!state.wide && !inSide(id, state.side)) return;
      var p = model.people.get(id), hay = fold(searchStrings(p).join(" "));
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
      var li = h("li", { role: "option", id: "ft-hit-" + i }, [resultName(p), h("span", { "class": "sub", text: lifespan(p) })]);
      li.addEventListener("mousedown", function (e) { e.preventDefault(); chooseHit(i); });
      resultsEl.appendChild(li);
    });
    resultsEl.hidden = false; searchInput.setAttribute("aria-expanded", "true");
    positionDropdown(searchInput, resultsEl);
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

  /* ---------- ex-spouses ---------- */
  function formerHoverText(p) {
    var ex = p.spouses.filter(function (x) { return isFormerPair(p.id, x); });
    if (!ex.length) return "";
    return "\nFormer spouses: " + ex.map(function (x) {
      var n = marriageNote(p.id, x), note = spouseNoteText(p.id, x);
      return model.people.get(x).name + (n ? " (" + n + ")" : "") + (note ? " \u2014 " + note : "");
    }).join("; ");
  }
  // A small "broken" mark (two short diagonal slashes) at the middle of a former-spouse link, so the
  // break is visible even on the short 28px gap between adjacent spouses and at small zoom.
  function formerBreakMark(lk) {
    var mx = (lk.x1 + lk.x2) / 2, my = (lk.y1 + lk.y2) / 2;
    var g = svgEl("g", { "class": "former-break" });
    if (lk.vert || lk.curveH) {
      if (lk.curveH) mx = lk.x1 + 16.5;   // farthest point of the curve beside the cards
      [-4, 4].forEach(function (dy) {
        g.appendChild(svgEl("line", { x1: mx - 7, y1: my + dy + 3, x2: mx + 7, y2: my + dy - 3 }));
      });
      return g;
    }
    if (/C/.test(lk.d)) my = lk.y2;   // curved link under the row: lowest point of the curve
    [-4, 4].forEach(function (dx) {
      g.appendChild(svgEl("line", { x1: mx + dx - 3, y1: my + 7, x2: mx + dx + 3, y2: my - 7 }));
    });
    return g;
  }
  function formerLinkText(a, b) {
    var st = spouseStatus(a, b);
    var t = (st === "separated" ? "Separated: " : "Former spouses: ") + model.people.get(a).name + " & " + model.people.get(b).name;
    var n = marriageNote(a, b);
    return n ? t + " (" + n + ")" : t;
  }
  function spouseEntry(a, b) {
    var p = model.people.get(a);
    return (p && p.spouseInfo && p.spouseInfo[b]) || null;
  }
  function spouseStatus(a, b) { var e = spouseEntry(a, b); return e ? e.status : ""; }
  // divorced or separated: drawn as a former-spouse link. widowed, married, unknown: normal spouse link.
  function isFormerPair(a, b) { var st = spouseStatus(a, b); return st === "divorced" || st === "separated"; }
  function formerWord(a, b) { var st = spouseStatus(a, b); return st === "separated" ? "separated" : "former"; }
  function marriageNote(a, b) {
    var e = spouseEntry(a, b);
    if (!e) return "";
    var parts = [];
    if (e.marriage) parts.push("m. " + e.marriage);
    if (e.divorce) parts.push((e.status === "separated" ? "sep. " : "div. ") + e.divorce);
    return parts.join(", ");
  }
  function spouseNoteText(a, b) { var e = spouseEntry(a, b); return e ? e.note : ""; }
  // Spouse list for the panel: names, with "m. X, div. Y" and an optional note under each spouse.
  function spouseButtons(label, p, ids, former) {
    var out = [];
    if (!ids.length) return out;
    out.push(h("div", { "class": "rel-label", text: label }));
    out.push(h("div", { "class": "rel" + (former ? " former" : "") }, ids.map(function (id) {
      var wrap = h("div", { "class": "spouse-item" });
      var b = h("button", { type: "button" });
      b.appendChild(document.createTextNode(displayName(model.people.get(id))));
      var note = marriageNote(p.id, id);
      var st = spouseStatus(p.id, id);
      var extra = [former && st === "separated" ? "separated" : "", note].filter(Boolean).join(", ");
      if (extra) b.appendChild(h("span", { "class": "rel-note", text: " (" + extra + ")" }));
      b.addEventListener("click", function () { goToPerson(id, false); });
      wrap.appendChild(b);
      var n = spouseNoteText(p.id, id);
      if (n) wrap.appendChild(h("div", { "class": "spouse-note", text: n }));
      return wrap;
    })));
    return out;
  }

  /* ---------- family lines (root ancestor units of the full tree) ---------- */
  // A family line is a root unit of the full structure (a couple or person with no recorded parents)
  // together with all of its descendants and the spouses of those descendants.
  var LINES = [];            // [{ key, root, name, people:Set, count, span }]
  var lineByKey = new Map();
  var personLines = new Map(); // person id -> [line keys]
  var lineSaved = new Map();   // line key -> Set of expanded units (remember expansion per line)
  function isPlaceholderName(n) { n = str(n); return n === "" || n === "?" || /^\[unknown/i.test(n) || /^\?\s*$/.test(n); }
  // Front-end surname labels for family lines (ft11), keyed by a root person id of the line (survives
  // data republishes and renames of placeholder names such as "? Kozuschnick").
  var LINE_NAME_OVERRIDES = {
    "moses-yehoshua-horowitz-1700": "Ticktin",
    "shimshon-ha-cohen-1750": "Ha-Cohen/Cohen",
    "unknown-kozuschnick-1760": "Kozuschnick/Kossin",
    "male-eisenberg-rotker-1760": "Eisenberg-Rotker",
    "dvora-bessie-schulman-1810": "Tursh-Melnik",
    "clara-tchurz-1830": "Tchurz",
    "gershon-cohen-1820": "Gershon Cohen",
    "goldie-rebecca-rifkin-1840": "Dolinsky",
    "liba-eidinger-1850": "Berger",
    "aron-benisz-1838": "Benisz",
    "male-1-zartaisky": "Sartisky",
    "abraham-hersch-ignacz-fuhrer-1836": "Fuhrer",
    "unknown-otter": "Otter",
    "gussie-schmier-1904": "Itzkowitz",
    "george-ernest-farrington-1873": "Farrington",
    "elizabeth-albeck-unknown": "Veizer",
    "robert-b-carney-iii": "Carney"   // ft13: otherwise the fallback would read "III"
  };
  function overrideFor(members) {
    for (var i = 0; i < members.length; i++) if (LINE_NAME_OVERRIDES[members[i]]) return LINE_NAME_OVERRIDES[members[i]];
    return "";
  }
  // The couple as the line was named before ft11: root members' names, placeholder names left out.
  function rootCoupleName(members) {
    var names = members.map(function (m) { return model.people.get(m).name; }).filter(function (n) { return !isPlaceholderName(n); });
    if (!names.length) names = members.map(function (m) { return model.people.get(m).name; });
    return names.join(" & ");
  }
  // Meaningless placeholder names ("Unknown", "Unknown spouse", "?") are left out of the small couple text.
  function isMeaninglessName(n) {
    n = str(n).replace(/\s+/g, " ").trim();
    return isPlaceholderName(n) || /^unknown$/i.test(n) || /^unknown (spouse|wife|husband|partner)$/i.test(n) || /^\(?(surname )?unknown\)?$/i.test(n);
  }
  function coupleTextFor(members) {
    return members.map(function (m) { return model.people.get(m).name; }).filter(function (n) { return !isMeaninglessName(n); }).join(" & ");
  }
  // Surname of a root person, for roots without an override: last word of the name once bracketed parts
  // ("(Albeck)", "(1)", "(surname unknown)") and placeholder words ("Unknown", "spouse") are removed.
  function nameTokens(id) {
    var n = str(model.people.get(id).name).replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
    return n.split(" ").filter(function (t) { return !/^(unknown|spouse|wife|husband|girl|boy|child|son|daughter|\?)$/i.test(t) && !/^\d+$/.test(t); });
  }
  function surnameOf(id) { var toks = nameTokens(id); return toks.length ? toks[toks.length - 1] : ""; }
  function givenOf(id) { var toks = nameTokens(id); return toks.length > 1 ? toks[0] : ""; }
  // Fallback label: the male root's surname, otherwise the female root's, otherwise any root's.
  function fallbackLabel(members) {
    var order = ["M", "F", "U"], i, j;
    for (i = 0; i < order.length; i++) for (j = 0; j < members.length; j++) {
      if (model.people.get(members[j]).sex !== order[i]) continue;
      var s = surnameOf(members[j]); if (s) return { label: s, from: members[j] };
    }
    return { label: rootCoupleName(members), from: members[0] };
  }
  function baseLabelFor(members) {
    var o = overrideFor(members);
    if (o) return { label: o, from: null };
    return fallbackLabel(members);
  }
  // Two lines with the same label: add the first name of a root person in parentheses.
  function disambiguateLabels(lines, Gs) {
    var groups = new Map();
    lines.forEach(function (l) { var k = l.name.toLowerCase(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); });
    groups.forEach(function (ls) {
      if (ls.length < 2) return;
      ls.forEach(function (l) {
        var members = Gs.units[l.root].members, cands = [], sexes = ["M", "F", "U"];
        sexes.forEach(function (sx) { members.forEach(function (m) { if (model.people.get(m).sex === sx) cands.push(m); }); });
        var g = "";
        for (var i = 0; i < cands.length && !g; i++) g = givenOf(cands[i]);
        if (g) l.name = l.name + " (" + g + ")";
      });
    });
  }
  // People whose own parents are not in the tree, but whose spouse's parents are, so their couple unit
  // is not a graph root — list them here so their surname still appears as a family line until their own
  // parents are added.
  var EXTRA_LINE_ROOTS = ["robert-morrell-simmons"];
  // Lines are computed per scope (a side, or everyone): the structure sc.G and the people in sc.set.
  function computeLines(sc) {
    var people = model.people, Gs = sc.G, inS = function (id) { return !sc.set || sc.set.has(id); };
    var lines = [], byKey = new Map(), pl = new Map();
    var rootsList = (Gs.lineRoots || Gs.roots).slice();
    EXTRA_LINE_ROOTS.forEach(function (id) {
      if (!people.has(id) || !inS(id)) return;
      if (people.get(id).parents.some(inS)) return;
      var u = Gs.unitOf.get(id);
      if (u != null && rootsList.indexOf(u) < 0) rootsList.push(u);
    });
    rootsList.forEach(function (r) {
      var members = Gs.units[r].members;
      var set = new Set(members), q = members.slice();
      // ft14: possible ancestors above this line root belong to the line too
      var up = Gs.units[r].parentUnits.filter(function (pu) {
        return Gs.units[pu].members.every(function (m) { return people.get(m).possible; });
      });
      while (up.length) {
        var pu = up.pop();
        Gs.units[pu].members.forEach(function (m) { if (inS(m) && !set.has(m)) set.add(m); });
        Gs.units[pu].parentUnits.forEach(function (x) {
          if (up.indexOf(x) < 0 && Gs.units[x].members.every(function (m) { return people.get(m).possible; })) up.push(x);
        });
      }
      // ft14: possible siblings/relatives below those possible ancestors (e.g. William's possible brothers) join the line
      Array.from(set).forEach(function (x) {
        if (!people.get(x).possible) return;
        var st = [Gs.unitOf.get(x)];
        while (st.length) {
          var uu = st.pop(); if (uu == null) continue;
          Gs.units[uu].kids.forEach(function (k) {
            var ku = Gs.units[k];
            if (!ku.members.every(function (m) { return people.get(m).possible; })) return;
            ku.members.forEach(function (m) { if (inS(m) && !set.has(m)) set.add(m); });
            st.push(k);
          });
        }
      });
      while (q.length) {
        var x = q.pop();
        people.get(x).children.forEach(function (c) { if (inS(c) && !set.has(c)) { set.add(c); q.push(c); } });
      }
      if (sc.key === "f") {
        // Farrington side: spouses join the line, and so do the children they had with anyone (the chart
        // draws them under that couple), together with those children's own descendants and spouses
        var grew = true;
        while (grew) {
          grew = false;
          Array.from(set).forEach(function (x) {
            var px = people.get(x);
            px.spouses.forEach(function (s) { if (inS(s) && !set.has(s)) { set.add(s); grew = true; } });
            px.children.forEach(function (c) { if (inS(c) && !set.has(c)) { set.add(c); grew = true; } });
          });
        }
      } else Array.from(set).forEach(function (x) { people.get(x).spouses.forEach(function (s) { if (inS(s)) set.add(s); }); });
      var key = members.slice().sort()[0];
      var minB = null, maxD = null, living = false;
      set.forEach(function (id) {
        var p = people.get(id);
        if (p.living) living = true;
        var b = yearOf(p.birth.date); if (b != null && (minB == null || b < minB)) minB = b;
        var dd = p.living ? null : yearOf(p.death.date); if (dd != null && (maxD == null || dd > maxD)) maxD = dd;
      });
      var span = "";
      if (minB != null) span = minB + " \u2013 " + (living ? "present" : (maxD != null ? maxD : "?"));
      else if (living) span = "to present";
      else if (maxD != null) span = "? \u2013 " + maxD;
      var line = { key: key, root: r, name: baseLabelFor(members).label, couple: coupleTextFor(members), rootName: rootCoupleName(members), people: set, count: set.size, span: span };
      lines.push(line); byKey.set(key, line);
      set.forEach(function (id) {
        if (!pl.has(id)) pl.set(id, []);
        pl.get(id).push(key);
      });
    });
    disambiguateLabels(lines, Gs);
    lines.sort(function (a, b) { return b.count - a.count || (a.name < b.name ? -1 : 1); });
    sc.LINES = lines; sc.lineByKey = byKey; sc.personLines = pl;
  }

  /* ---------- family sides (Kossin side / Farrington side) ---------- */
  // A person is on the Farrington side when their "lines" tag includes Farrington, and on the Kossin
  // side when they are not tagged Farrington (untagged people count as Kossin) or are also tagged Kossin
  // (the bridge people appear on both sides).
  // ft13: third family, Carney (side=c). People tagged lines: ["Carney"]; if nobody is tagged yet,
  // Rob (robert-b-carney-iii) is the Carney root. The spouses of Carney people join the Carney side
  // (Jill, his wife, is a bridge person like the Kossin / Farrington bridges). Kossin and Farrington
  // membership is unchanged.
  var sideSets = { k: null, f: null, c: null }, hasSides = false, hasCarney = false;
  var CARNEY_FALLBACK_ROOT = "robert-b-carney-iii";
  var SIDE_LIST = [["k", "Kossin"], ["f", "Farrington"], ["c", "Carney"]];
  function normSide(v) { return v === "f" ? "f" : (v === "c" && hasCarney ? "c" : "k"); }
  function hashSide() {
    var m = /(?:^|&)side=([^&]*)/.exec((location.hash || "").replace(/^#/, ""));
    return m ? m[1] : null;
  }
  var SCOPES = {};      // "k" | "f" | "x" (everyone) -> { set, G, LINES, lineByKey, personLines, lineStructs, lineSaved }
  var curScope = "k";
  function buildSides() {
    var f = new Set(), k = new Set();
    model.order.forEach(function (id) {
      var L = model.people.get(id).lines, isF = L.indexOf("Farrington") >= 0, isK = L.indexOf("Kossin") >= 0;
      var isC = L.indexOf("Carney") >= 0;
      if (isF) f.add(id);
      // ft13: people tagged only Carney belong to the Carney family, not to Kossin
      if ((!isF || isK) && !(isC && !isF && !isK)) k.add(id);
    });
    hasSides = f.size > 0;
    var c = new Set();
    model.order.forEach(function (id) {
      if (model.people.get(id).lines.indexOf("Carney") >= 0) c.add(id);
    });
    if (!c.size && model.people.has(CARNEY_FALLBACK_ROOT)) c.add(CARNEY_FALLBACK_ROOT);
    Array.from(c).forEach(function (id) {
      model.people.get(id).spouses.forEach(function (sp) { if (model.people.has(sp)) c.add(sp); });
    });
    hasCarney = c.size > 0;
    sideSets = { k: hasSides ? k : null, f: hasSides ? f : null, c: hasCarney ? c : null };
    SCOPES = {};
  }
  function inSide(id, side) { var set = sideSets[side]; return !set || set.has(id); }
  function scopeFor(key) {
    if (!SCOPES[key]) {
      var set = key === "x" ? null : sideSets[key];
      var sc = { key: key, set: set, G: buildStructure(set), lineStructs: new Map(), lineSaved: new Map() };
      computeLines(sc);
      SCOPES[key] = sc;
    }
    return SCOPES[key];
  }
  function activateScope(key) {
    var sc = scopeFor(key);
    curScope = key;
    G = sc.G; LINES = sc.LINES; lineByKey = sc.lineByKey; personLines = sc.personLines;
    lineStructs = sc.lineStructs; lineSaved = sc.lineSaved;
    return sc;
  }
  function lineNamesOf(id) {
    return (personLines.get(id) || []).map(function (k) { return lineByKey.get(k).name; });
  }
  function lineScopeSet(key) {
    if (key === "all" || !lineByKey.has(key)) return null;
    return lineByKey.get(key).people;
  }
  function currentLineName() {
    if (state.line === "all") return "Whole tree";
    var l = lineByKey.get(state.line);
    return l ? l.name : "";
  }

/* ---------- relationships ("How are we related?") ---------- */
/* Blood: nearest common ancestor by generation distance. Generation distances (a, b) from A and B to
   that ancestor give the label: a=0 direct ancestor; a=b=1 sibling; min=1 aunt/uncle; otherwise
   Nth cousin (N = min-1) M times removed (M = |a-b|). When there is no common ancestor, a path that
   uses a marriage is described as in-law / step where one of the two people is married into the
   other's blood family, otherwise "Related by marriage". No path: "No connection found". */
var ORD = ["zeroth", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth"];
var TIMES = ["", "once", "twice", "three times", "four times", "five times", "six times", "seven times", "eight times", "nine times", "ten times"];
function ordinal(n) {
  if (ORD[n]) return ORD[n];
  var s = String(n), t = n % 100, suf = (t >= 11 && t <= 13) ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th");
  return s + suf;
}
function timesWord(n) { return TIMES[n] || (ordinal(n).replace(/th$|st$|nd$|rd$/, "") + " times"); }
function greats(n) { var s = ""; for (var i = 0; i < n; i++) s += "great-"; return s; }
function sexWord(sex, m, f, u) { return sex === "M" ? m : sex === "F" ? f : u; }

// Ancestor map: id -> minimal generation distance (person themself = 0).
function ancestorDists(id) {
  var people = model.people, dist = new Map([[id, 0]]), q = [id];
  while (q.length) {
    var x = q.shift(), d = dist.get(x);
    people.get(x).parents.forEach(function (p) {
      if (!dist.has(p) || dist.get(p) > d + 1) { dist.set(p, d + 1); q.push(p); }
    });
  }
  return dist;
}
// Blood relation of A to B from generation distances. Returns { up: word for A's role, down: ... } as
// a function? Simpler: returns a descriptor.
function bloodDescriptor(a, b, A, B) {
  // A is `a` generations below the common ancestor, B is `b` below it.
  var lo = Math.min(a, b), hi = Math.max(a, b);
  if (lo === 0) {
    // one is the ancestor of the other; hi = generations between them
    if (hi === 1) return { kind: "direct", n: 1 };
    return { kind: "direct", n: hi };
  }
  if (a === 1 && b === 1) return { kind: "sibling" };
  if (lo === 1) return { kind: "avuncular", greats: hi - 2 };
  return { kind: "cousin", n: lo - 1, removed: hi - lo };
}
function directWord(n, sex, older) {
  // older=true: the ancestor's role (parent, grandparent); older=false: descendant's role (child, grandchild)
  if (older) {
    if (n === 1) return sexWord(sex, "father", "mother", "parent");
    return greats(n - 2) + sexWord(sex, "grandfather", "grandmother", "grandparent");
  }
  if (n === 1) return sexWord(sex, "son", "daughter", "child");
  return greats(n - 2) + sexWord(sex, "grandson", "granddaughter", "grandchild");
}
function siblingWord(sex, half) {
  return (half ? "half-" : "") + sexWord(sex, "brother", "sister", "sibling");
}
function avuncularWord(g, sex, older) {
  if (older) return greats(g) + sexWord(sex, "uncle", "aunt", "aunt or uncle");
  return greats(g) + sexWord(sex, "nephew", "niece", "niece or nephew");
}
function cousinWord(n, removed) {
  var s = ordinal(n) + " cousin";
  if (removed === 1) s += " once removed";
  else if (removed === 2) s += " twice removed";
  else if (removed > 2) s += " " + timesWord(removed) + " removed";
  return s;
}

// Common-ancestor search. Returns list of { c, a, b } candidates: minimal a+b, then minimal max.
function commonAncestors(A, B) {
  var dA = ancestorDists(A), dB = ancestorDists(B), out = [];
  dA.forEach(function (a, c) {
    if (!dB.has(c)) return;
    out.push({ c: c, a: a, b: dB.get(c) });
  });
  if (!out.length) return { list: [], dA: dA, dB: dB };
  var best = Infinity;
  out.forEach(function (o) { best = Math.min(best, o.a + o.b); });
  var ties = out.filter(function (o) { return o.a + o.b === best; });
  var bestMax = Infinity;
  ties.forEach(function (o) { bestMax = Math.min(bestMax, Math.max(o.a, o.b)); });
  ties = ties.filter(function (o) { return Math.max(o.a, o.b) === bestMax; });
  return { list: ties, all: out, dA: dA, dB: dB };
}

// Shortest path A -> B over parent and spouse links (undirected). Returns [{ id, via }] where via is
// the link type from the previous person ("parent" = previous is parent of this, "child" = previous is
// child of this, "spouse"). null if none.
function shortestPath(A, B) {
  var people = model.people;
  if (A === B) return [{ id: A, via: null }];
  var prev = new Map([[A, null]]), q = [A];
  while (q.length) {
    var x = q.shift(), p = people.get(x);
    var nb = [];
    p.parents.forEach(function (y) { nb.push([y, "parent"]); });
    p.children.forEach(function (y) { nb.push([y, "child"]); });
    p.spouses.forEach(function (y) { nb.push([y, "spouse"]); });
    for (var i = 0; i < nb.length; i++) {
      var y = nb[i][0];
      if (prev.has(y)) continue;
      prev.set(y, { from: x, via: nb[i][1] });
      if (y === B) {
        var path = [], cur = B;
        while (cur != null) { var pr = prev.get(cur); path.push({ id: cur, via: pr ? pr.via : null }); cur = pr ? pr.from : null; }
        return path.reverse();
      }
      q.push(y);
    }
  }
  return null;
}
// Blood-only path through a common ancestor: A up to c, then down to B.
function bloodPath(A, B, c, dA, dB) {
  var people = model.people;
  function upPath(x, target) {
    // shortest chain x -> parent -> ... -> target
    var prev = new Map([[x, null]]), q = [x];
    while (q.length) {
      var y = q.shift();
      if (y === target) break;
      var ps = people.get(y).parents;
      for (var i = 0; i < ps.length; i++) if (!prev.has(ps[i])) { prev.set(ps[i], y); q.push(ps[i]); }
    }
    if (!prev.has(target)) return null;
    var out = [], cur = target;
    while (cur != null) { out.push(cur); cur = prev.get(cur); }
    return out.reverse();
  }
  var up = upPath(A, c), down = upPath(B, c);
  if (!up || !down) return null;
  var ids = up.concat(down.reverse().slice(1));
  return ids.map(function (id, i) {
    if (!i) return { id: id, via: null };
    var prevId = ids[i - 1];
    return { id: id, via: people.get(id).parents.indexOf(prevId) >= 0 ? "child" : "parent" };
  });
}

function sharedParents(A, B) {
  var pa = model.people.get(A).parents, pb = model.people.get(B).parents;
  return pa.filter(function (x) { return pb.indexOf(x) >= 0; });
}
function isHalfSiblings(A, B) {
  var pa = model.people.get(A).parents, pb = model.people.get(B).parents, sh = sharedParents(A, B);
  if (sh.length !== 1) return false;
  return pa.some(function (x) { return sh.indexOf(x) < 0; }) || pb.some(function (x) { return sh.indexOf(x) < 0; });
}

// Blood role of X (with distances dx to the ancestor, dy = the other person's distance).
function bloodRole(dx, dy, sex, half) {
  var d;
  if (dx === 0 || dy === 0) return directWord(Math.max(dx, dy), sex, dx === 0);
  d = bloodDescriptor(dx, dy);
  if (d.kind === "sibling") return siblingWord(sex, half);
  if (d.kind === "avuncular") return avuncularWord(d.greats, sex, dx === 1);
  return cousinWord(d.n, d.removed);
}

// In-law / step: marriage edges on the shortest path.
function isSpouse(a, b) { return model.people.get(a).spouses.indexOf(b) >= 0; }
function isParentOf(par, ch) { return model.people.get(ch).parents.indexOf(par) >= 0; }
function areSiblings(a, b) { return a !== b && sharedParents(a, b).length > 0; }

// Role of X relative to Y when X is married to a blood relative R of Y (path X -spouse- R ... Y, blood).
function marriedInRole(X, R, Y) {
  var sx = model.people.get(X).sex;
  var ca = commonAncestors(R, Y);
  if (!ca.list.length) return null;
  var t = ca.list[0], r = t.a, y = t.b;   // r: generations R below ancestor, y: Y below
  if (r === 0 && y === 0) return null;
  if (r === 0) {
    // R is ancestor of Y
    if (y === 1) return sexWord(sx, "stepfather", "stepmother", "step-parent");
    return null;   // spouse of grandparent etc.
  }
  if (y === 0) {
    // R is descendant of Y
    if (r === 1) return sexWord(sx, "son-in-law", "daughter-in-law", "child-in-law");
    return null;
  }
  if (r === 1 && y === 1) return sexWord(sx, "brother-in-law", "sister-in-law", "sibling-in-law");
  if (r === 1 && y >= 2) {
    // R is sibling of Y's ancestor: avuncular
    return greats(y - 2) + sexWord(sx, "uncle", "aunt", "aunt or uncle") + " by marriage";
  }
  if (y === 1 && r >= 2) {
    return greats(r - 2) + sexWord(sx, "nephew", "niece", "niece or nephew") + " by marriage";
  }
  var cd = bloodDescriptor(r, y);
  return cousinWord(cd.n, cd.removed) + " by marriage";
}
// Role of X relative to Y when Y is married to a blood relative R of X (path X ... R -spouse- Y).
function spouseOfRelativeRole(X, R, Y) {
  var sx = model.people.get(X).sex;
  var ca = commonAncestors(X, R);
  if (!ca.list.length) return null;
  var t = ca.list[0], x = t.a, r = t.b;
  if (x === 0 && r === 0) return null;
  if (x === 0) {
    // X ancestor of R, R spouse of Y
    if (r === 1) return sexWord(sx, "father-in-law", "mother-in-law", "parent-in-law");
    return null;
  }
  if (r === 0) {
    // R ancestor of X
    if (r === 0 && x === 1) return sexWord(sx, "stepson", "stepdaughter", "stepchild");
    return null;
  }
  if (x === 1 && r === 1) return sexWord(sx, "brother-in-law", "sister-in-law", "sibling-in-law");
  if (x === 1 && r >= 2) return greats(r - 2) + sexWord(sx, "uncle", "aunt", "aunt or uncle") + " by marriage";
  if (r === 1 && x >= 2) return greats(x - 2) + sexWord(sx, "nephew", "niece", "niece or nephew") + " by marriage";
  var cd = bloodDescriptor(x, r);
  return cousinWord(cd.n, cd.removed) + " by marriage";
}
// step-siblings: a parent of A is married to a parent of B (different parents)
function areStepSiblings(A, B) {
  var P = model.people, pa = P.get(A).parents, pb = P.get(B).parents;
  if (sharedParents(A, B).length) return false;
  for (var i = 0; i < pa.length; i++) for (var j = 0; j < pb.length; j++) {
    if (pa[i] !== pb[j] && isSpouse(pa[i], pb[j])) return true;
  }
  return false;
}

// Main entry. Returns { kind, label, aRole, bRole, path: [ids], spouseEdges: [[i,j]..] }
// label: sentence(s). aRole = how A is related to B ("A is the ___ of B").
function relate(A, B) {
  var P = model.people;
  if (!P.has(A) || !P.has(B)) return null;
  var na = P.get(A).name, nb = P.get(B).name;
  if (A === B) return { kind: "same", label: "Same person.", aRole: "", bRole: "", path: [A] };
  var ca = commonAncestors(A, B);
  if (ca.list.length) {
    var t = ca.list[0];
    var half = t.a === 1 && t.b === 1 && isHalfSiblings(A, B);
    var aRole = bloodRole(t.a, t.b, P.get(A).sex, half);
    var bRole = bloodRole(t.b, t.a, P.get(B).sex, half);
    var bp = bloodPath(A, B, t.c, ca.dA, ca.dB) || [];
    var label;
    if (aRole === bRole) label = na + " and " + nb + " are " + pluralRole(aRole) + ".";
    else label = na + " is the " + aRole + " of " + nb + ". " + nb + " is the " + bRole + " of " + na + ".";
    // other equally close common ancestors with a different label (e.g. pedigree collapse)
    var others = [];
    ca.list.slice(1).forEach(function (o) {
      var r1 = bloodRole(o.a, o.b, P.get(A).sex, false);
      if (r1 !== aRole && others.indexOf(r1) < 0) others.push(r1);
    });
    return { kind: "blood", label: label, aRole: aRole, bRole: bRole, path: bp.map(function (s) { return s.id; }), ancestor: t.c, alt: others };
  }
  var sp = shortestPath(A, B);
  if (!sp) return { kind: "none", label: "No connection found.", aRole: "", bRole: "", path: [] };
  var ids = sp.map(function (s) { return s.id; });
  var spouseIdx = [];
  for (var i = 1; i < sp.length; i++) if (sp[i].via === "spouse") spouseIdx.push(i);
  var aRole2 = "", bRole2 = "";
  if (ids.length === 2 && spouseIdx.length === 1) {
    aRole2 = sexWord(P.get(A).sex, "husband", "wife", "spouse");
    bRole2 = sexWord(P.get(B).sex, "husband", "wife", "spouse");
    if (isFormerPair(A, B)) {
      var fw = formerWord(A, B);
      aRole2 = fw + " " + aRole2; bRole2 = fw + " " + bRole2;
    }
    return { kind: "spouse", aRole: aRole2, bRole: bRole2, path: ids,
      label: na + " is the " + aRole2 + " of " + nb + ". " + nb + " is the " + bRole2 + " of " + na + "." };
  } else if (spouseIdx.length === 1) {
    var k = spouseIdx[0];           // marriage between ids[k-1] and ids[k]
    if (k === 1) {
      // A -spouse- R ... B : A married into B's family
      aRole2 = marriedInRole(A, ids[1], B) || "";
      bRole2 = spouseOfRelativeRole(B, ids[1], A) || "";
    } else if (k === ids.length - 1) {
      bRole2 = marriedInRole(B, ids[k - 1], A) || "";
      aRole2 = spouseOfRelativeRole(A, ids[k - 1], B) || "";
    }
    if (areStepSiblings(A, B)) {
      aRole2 = "step" + sexWord(P.get(A).sex, "brother", "sister", "sibling");
      bRole2 = "step" + sexWord(P.get(B).sex, "brother", "sister", "sibling");
    }
  } else if (areStepSiblings(A, B)) {
    aRole2 = "step" + sexWord(P.get(A).sex, "brother", "sister", "sibling");
    bRole2 = "step" + sexWord(P.get(B).sex, "brother", "sister", "sibling");
  }
  if (spouseIdx.length === 1 && isFormerPair(ids[spouseIdx[0] - 1], ids[spouseIdx[0]])) {
    var fw2 = formerWord(ids[spouseIdx[0] - 1], ids[spouseIdx[0]]);
    aRole2 = formerizeRole(aRole2, fw2);
    bRole2 = formerizeRole(bRole2, fw2);
  }
  var lab;
  if (aRole2 && bRole2) {
    lab = aRole2 === bRole2 ? na + " and " + nb + " are " + pluralRole(aRole2) + "." :
      na + " is the " + aRole2 + " of " + nb + ". " + nb + " is the " + bRole2 + " of " + na + ".";
    lab += " Related by marriage.";
  } else lab = "Related by marriage.";
  return { kind: "marriage", label: lab, aRole: aRole2, bRole: bRole2, path: ids };
}
// "brother-in-law" -> "former brother-in-law"; "uncle by marriage" -> "former uncle by marriage";
// "stepfather" -> "former stepfather".
function formerizeRole(r, word) {
  if (!r || /^(former|separated) /.test(r)) return r;
  return word + " " + r;
}
function pluralRole(r) {
  var m = /^(.*cousin)( (?:once|twice|.+ times) removed)$/.exec(r);
  if (m) return m[1] + "s" + m[2];
  if (/by marriage$/.test(r)) return pluralRole(r.replace(/ by marriage$/, "")) + " by marriage";
  var il = /^(.*?)(brother|sister|sibling|father|mother|parent|son|daughter|child)-in-law$/.exec(r);
  if (il) return il[1] + ({ brother: "brothers", sister: "sisters", sibling: "siblings", father: "fathers", mother: "mothers", parent: "parents", son: "sons", daughter: "daughters", child: "children" }[il[2]]) + "-in-law";
  if (/child$/.test(r)) return r.replace(/child$/, "children");
  if (/(aunt or uncle|niece or nephew)$/.test(r)) return r.replace(/aunt or uncle$/, "aunts or uncles").replace(/niece or nephew$/, "nieces or nephews");
  return r + "s";
}


  /* ---------- layout toggle (vertical / horizontal) ---------- */
  // ft12: renamed from "ft-layout" so a saved "vertical" from when vertical was the default does not stick
  var LAYOUT_KEY = "ft-layout2";
  var DEFAULT_LAYOUT = "h";
  var layoutEl = document.getElementById("ft-layout");
  var layoutBtns = { v: document.getElementById("ft-layout-v"), h: document.getElementById("ft-layout-h") };
  function storedLayout() { try { var v = localStorage.getItem(LAYOUT_KEY); return v === "v" || v === "h" ? v : DEFAULT_LAYOUT; } catch (e) { return DEFAULT_LAYOUT; } }
  function initialLayout() {
    var m = /(?:^|&)layout=([^&]*)/.exec((location.hash || "").replace(/^#/, ""));
    // ft12: explicit layout=h / layout=v wins; an old shared link (any hash without a layout key) opens
    // horizontal; a plain visit uses the saved explicit choice, else the horizontal default
    if (m && (m[1] === "v" || m[1] === "h")) return m[1];
    if ((location.hash || "").replace(/^#/, "")) return DEFAULT_LAYOUT;
    return storedLayout();
  }
  function syncLayoutButtons() {
    ["v", "h"].forEach(function (k) {
      layoutBtns[k].setAttribute("aria-pressed", state.layout === k ? "true" : "false");
      layoutBtns[k].classList.toggle("active", state.layout === k);
    });
  }
  function updateLayoutToggle() {
    layoutEl.hidden = state.view === "list" || state.line === null;
  }
  // the person nearest the middle of the screen (or the selected one), so the same part of the tree stays in view
  function layoutAnchorPerson() {
    if (!current) return null;
    if (state.selected && current.pos.has(state.selected)) return state.selected;
    var cx = (stage.clientWidth / 2 - view.x) / view.k, cy = (stage.clientHeight / 2 - view.y) / view.k, best = null, bd = Infinity;
    current.pos.forEach(function (p, id) {
      var d = Math.hypot(p.x + NODE_W / 2 - cx, p.y + NODE_H / 2 - cy);
      if (d < bd) { bd = d; best = id; }
    });
    return best;
  }
  function setLayout(l, opts) {
    opts = opts || {};
    l = l === "h" ? "h" : "v";
    var changed = l !== state.layout;
    state.layout = l;
    syncLayoutButtons();
    // ft12: only an explicit toggle click is remembered; shared links never change the saved preference
    if (opts.save) { try { localStorage.setItem(LAYOUT_KEY, l); } catch (e) {} }
    if (!changed) return;
    if (current && S) {
      var keep = layoutAnchorPerson(), k0 = view.k;
      if (state.rel && state.view !== "list" && !opts.fromUrl) {
        showRelPath();
      } else {
        current = computeLayout();
        render();
        updateCount();
        if (state.rel) setRelHighlight(relate(state.rel[0], state.rel[1]).path);
        if (!touched || !keep) defaultView();
        else {
          var p = current.pos.get(keep);
          if (p) {
            var W = stage.clientWidth - insets().r, H = stage.clientHeight - insets().b;
            animateTo({ k: k0, x: W / 2 - (p.x + NODE_W / 2) * k0, y: H / 2 - (p.y + NODE_H / 2) * k0 }, 0);
          }
        }
        updateClasses();
      }
      drawMinimap();
    }
    if (!opts.fromUrl) syncUrl(false);
  }
  layoutBtns.v.addEventListener("click", function () { setLayout("v", { save: true }); });
  layoutBtns.h.addEventListener("click", function () { setLayout("h", { save: true }); });


  /* ---------- side switch (Kossin side / Farrington side) ---------- */
  var SIDE_KEY = "ft-side";
  var sideDesk = document.getElementById("ft-side-d");
  function storedSide() { try { return normSide(localStorage.getItem(SIDE_KEY)); } catch (e) { return "k"; } }
  function initialSide() {
    var m = hashSide();
    if (m !== null) return normSide(m);
    return storedSide();
  }
  function syncSideButtons() {
    sideDesk.hidden = !(hasSides || hasCarney);
    document.querySelectorAll(".sd-btn[data-side]").forEach(function (b) {
      if (b.getAttribute("data-side") === "c") b.hidden = !hasCarney;
      var on = b.getAttribute("data-side") === state.side;
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.classList.toggle("active", on);
    });
  }
  function resetForScope() {
    state.mode = "all"; state.focusId = null; savedAll = null; expanded = new Set();
    document.getElementById("ft-focusbar").hidden = true;
    if (state.rel) { relateEl.hidden = true; state.rel = null; clearRelHighlight(); }
    if (panel.classList.contains("open") || state.selected) hidePanelOnly();
  }
  function refreshSideViews() {
    buildLinePicker();
    rebuildListData();
    refreshMenu();
  }
  // Switch sides from the switch (or a shared link): each side opens on its own family-line picker.
  function setSide(side, opts) {
    opts = opts || {};
    side = normSide(side);
    var changed = side !== state.side || state.wide;
    state.side = side; state.wide = false;
    syncSideButtons();
    if (!opts.fromUrl) { try { localStorage.setItem(SIDE_KEY, side); } catch (e) {} }
    if (!changed || !model || !G) return;
    activateScope(side);
    resetForScope();
    refreshSideViews();
    if (opts.fromUrl) { state.line = "\u0000"; S = G; }
    else {
      if (state.view === "list") setLine("all", { keepView: false });
      else showPickerLanding();
      syncUrl(false);
    }
  }
  // Moving to the other side because a person (or a whole path) is only there.
  function moveToSide(side) {
    state.side = side; state.wide = false;
    syncSideButtons();
    activateScope(side);
    resetForScope();
    setLine("all", { keepView: true });
    refreshSideViews();
  }
  // A relationship path can cross both sides: show everyone until a side or a family line is chosen.
  function enterWide() {
    state.wide = true;
    activateScope("x");
    resetForScope();
    setLine("all", { keepView: true });
  }
  function exitWide() {
    state.wide = false;
    activateScope(state.side);
    resetForScope();
  }
  // ft13: the first other side (in Kossin, Farrington, Carney order) that holds all (or, with any=true,
  // any) of the ids. With two sides this is exactly the old "the other side".
  function otherSideFor(ids, any) {
    var order = ["k", "f", "c"];
    for (var i = 0; i < order.length; i++) {
      var sd = order[i];
      if (sd === state.side || !sideSets[sd]) continue;
      var hit = any ? ids.some(function (id) { return inSide(id, sd); }) : ids.every(function (id) { return inSide(id, sd); });
      if (hit) return sd;
    }
    return null;
  }
  function ensureScopeFor(ids) {
    if (!hasSides || state.wide) return;
    var rel = state.rel;
    if (ids.every(function (id) { return inSide(id, state.side); })) return;
    var other = otherSideFor(ids, false);
    var keep = state.rel;
    if (other) moveToSide(other); else enterWide();
    state.rel = keep; if (relateEl.hidden) relateEl.hidden = false;
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".sd-btn[data-side]");
    if (!b) return;
    if (menuEl && !menuEl.hidden && menuBody.contains(b)) closeMenu();
    setSide(b.getAttribute("data-side"));
  });
  // phone menu sheet: a "Family" group with the Kossin / Farrington switch
  /* ---------- shareable links (hash state) ---------- */
  // #line=<key|all>&p=<person>&focus=<ancestors|descendants|both>&f=<focus person>&rel=<a>~<b>&view=list&layout=<h|v>&side=f
  // A bare "#<person id>" (old links) opens the whole tree with that person selected.
  var applyingUrl = false, lastWrittenHash = null;
  function parseUrl() {
    var raw = (location.hash || "").replace(/^#/, "");
    var out = { line: null, p: null, focus: null, f: null, rel: null, view: "chart", layout: null, side: null, legacy: false };
    if (!raw) return out;
    if (raw.indexOf("=") < 0) {
      var id = raw; try { id = decodeURIComponent(raw); } catch (e) {}
      if (model.people.has(id)) { out.p = id; out.line = "all"; out.legacy = true; }
      return out;
    }
    var q = new URLSearchParams(raw);
    if (q.has("side")) out.side = normSide(q.get("side"));
    var line = q.get("line");
    if (line === "all" || (line && scopeFor(out.side || state.side).lineByKey.has(line))) out.line = line;
    var p = q.get("p"); if (p && model.people.has(p)) out.p = p;
    var fo = q.get("focus"); if (fo === "ancestors" || fo === "descendants" || fo === "both") out.focus = fo;
    var f = q.get("f"); if (f && model.people.has(f)) out.f = f;
    var rel = q.get("rel");
    if (rel) {
      var parts = rel.split("~");
      if (parts.length === 2 && model.people.has(parts[0]) && model.people.has(parts[1])) out.rel = parts;
    }
    if (q.get("view") === "list") out.view = "list";
    if (q.has("layout")) out.layout = q.get("layout") === "h" ? "h" : "v";
    if (out.line === null && (out.p || out.focus || out.rel)) out.line = "all";
    return out;
  }
  function stateHash() {
    var parts = [];
    if (state.line) parts.push("line=" + encodeURIComponent(state.line));
    if (state.selected) parts.push("p=" + encodeURIComponent(state.selected));
    if (state.mode !== "all" && state.focusId) {
      parts.push("focus=" + state.mode);
      if (state.focusId !== state.selected) parts.push("f=" + encodeURIComponent(state.focusId));
    }
    if (state.rel) parts.push("rel=" + encodeURIComponent(state.rel[0]) + "~" + encodeURIComponent(state.rel[1]));
    if (state.view === "list") parts.push("view=list");
    parts.push("layout=" + state.layout);   // ft12: every link the app writes carries its layout
    if (state.side === "f" || state.side === "c") parts.push("side=" + state.side);
    return parts.length ? "#" + parts.join("&") : "";
  }
  function syncUrl(push) {
    if (applyingUrl) return;
    var h = stateHash();
    if (h === location.hash || (h === "" && location.hash === "")) { lastWrittenHash = h; return; }
    var url = location.pathname + location.search + h;
    try {
      if (push) history.pushState(null, "", url); else history.replaceState(null, "", url);
    } catch (e) {}
    lastWrittenHash = h;
  }
  function currentUrl() { return location.origin + location.pathname + location.search + stateHash(); }

  function applyUrlState(u, initial) {
    if (lastWrittenHash !== null && location.hash === lastWrittenHash && !initial) return;
    applyingUrl = true;
    try {
      // layout (an absent value keeps the current layout; the first load falls back to the saved choice)
      if (u.layout && u.layout !== state.layout) setLayout(u.layout, { fromUrl: true });
      if (u.side && u.side !== state.side) setSide(u.side, { fromUrl: true });
      // family line / picker
      if (u.line !== state.line) {
        if (u.line === null) showPickerLanding();
        else setLine(u.line, { keepView: !!(u.p || u.rel || u.focus), skipStart: !!(u.p || u.rel || u.focus), expandAll: !u.focus });
      } else if (u.line === null && initial) {
        showPickerLanding();
      }
      // focus
      var wantFocus = u.focus && (u.f || u.p) ? u.focus : "all";
      var wantFocusId = wantFocus === "all" ? null : (u.f || u.p);
      if (u.line !== null && (wantFocus !== state.mode || wantFocusId !== state.focusId)) {
        setFocus(wantFocus, wantFocusId);
      }
      // selection
      if (u.p) {
        if (state.selected !== u.p || !panel.classList.contains("open")) goToPerson(u.p, false);
      } else if (state.selected) {
        hidePanelOnly();
      }
      // relate
      if (u.rel) {
        openRelate(u.rel[0], u.rel[1], true);
      } else if (state.rel) {
        closeRelate(true);
      }
      // list
      setListView(u.view === "list", true);
      // ft12: a shared link that opens a family line or the whole tree (including old "#<person>" links)
      // shows it fully expanded, unless it carries a focus view (focus= / f=)
      if (u.line !== null && !u.focus && state.mode === "all" && S) {
        var before = expanded.size;
        S.units.forEach(function (un) { if (un.kids.length) expanded.add(un.id); });
        if (expanded.size !== before) {
          current = computeLayout();
          render();
          updateCount();
          if (!u.p && !u.rel) animateTo(fitTarget(), 0);
          else if (u.p && current.pos.has(u.p)) centerOn(u.p);
        }
      }
    } finally {
      applyingUrl = false;
    }
    lastWrittenHash = location.hash;
    updateCrumbs();
    if ((initial && !/(?:^|&)layout=[hv](?:&|$)/.test((location.hash || "").replace(/^#/, ""))) || (state.side !== "k") !== /(?:^|&)side=[fc](?:&|$)/.test((location.hash || "").replace(/^#/, "")) || ((state.side !== "k") && hashSide() !== state.side)) syncUrl(false);
  }
  function hidePanelOnly() {
    panel.classList.remove("open"); panel.setAttribute("aria-hidden", "true");
    state.selected = null; updateClasses();
  }

  /* ---------- family line picker ---------- */
  var pickerEl = document.getElementById("ft-picker"), pickerClose = document.getElementById("ft-picker-close");
  function fmt(n) { return n.toLocaleString("en-US"); }
  function lineCard(line, isWhole, sc) {
    var b = h("button", { type: "button", "class": "line-card" + (isWhole ? " whole" : "") });
    b.appendChild(h("span", { "class": "line-name", text: isWhole ? "Whole tree" : line.name }));
    if (!isWhole && line.couple) b.appendChild(h("span", { "class": "line-couple", text: line.couple }));
    b.setAttribute("data-search", isWhole ? "Whole tree" : line.name + " " + (line.rootName || "") + " " + sc.G.units[line.root].members.map(function (m) { return model.people.get(m).name; }).join(" "));
    var meta = h("span", { "class": "line-meta" });
    meta.appendChild(h("span", { text: fmt(isWhole ? sc.G.ids.length : line.count) + " people" }));
    if (!isWhole && line.span) meta.appendChild(h("span", { text: line.span }));
    if (isWhole) {
      var spans = sc.LINES.map(function (l) { return l.span; }).filter(Boolean);
      var yrs = spans.map(function (s) { return parseInt(s, 10); }).filter(function (y) { return isFinite(y); });
      if (yrs.length) meta.appendChild(h("span", { text: Math.min.apply(null, yrs) + " \u2013 present" }));
    }
    b.appendChild(meta);
    b.addEventListener("click", function () { chooseLine(isWhole ? "all" : line.key); });
    return b;
  }
  function buildLinePicker() {
    var grid = document.getElementById("ft-line-grid");
    grid.textContent = "";
    var sc = scopeFor(state.side);
    grid.appendChild(lineCard(null, true, sc));
    sc.LINES.forEach(function (l) { grid.appendChild(lineCard(l, false, sc)); });
    filterLinePicker();
  }
  // Picker search: matches the displayed line name and the names of the root couple (so a renamed
  // line is still found by its original root's name).
  function filterLinePicker() {
    var inp = document.getElementById("ft-picker-q");
    var q = fold(inp ? inp.value : "").split(/[\s\/]+/).filter(Boolean);
    var shown = 0;
    document.querySelectorAll("#ft-line-grid .line-card").forEach(function (card) {
      var hay = fold(card.getAttribute("data-search") || card.textContent);
      var ok = q.every(function (t) { return hay.indexOf(t) >= 0; });
      card.hidden = !ok;
      if (ok) shown++;
    });
  }
  function chooseLine(key) {
    if (state.wide) exitWide();
    setLine(key, { keepView: false, expandAll: true });
    syncUrl(true);
  }
  // Switch the base scope to a family line ("all" = whole tree). Clears any focus view.
  function setLine(key, opts) {
    opts = opts || {};
    if (state.line && state.line !== key && state.mode === "all") lineSaved.set(state.line, new Set(expanded));
    state.line = key;
    state.mode = "all"; state.focusId = null;
    document.getElementById("ft-focusbar").hidden = true;
    S = baseStructure();
    expanded = new Set();
    savedAll = null;
    if (opts.expandAll) {
      // ft12: a chosen family line (or the whole tree) opens fully expanded, as if "Expand all" were pressed
      S.units.forEach(function (u) { if (u.kids.length) expanded.add(u.id); });
    }
    current = computeLayout();
    render();
    updateCount();
    pickerEl.hidden = true;
    updateLineButton();
    if (!opts.keepView) {
      touched = false;
      if (opts.expandAll) animateTo(fitTarget(), 0);   // fit the fully expanded line to the screen
      else if (isPhone() && !opts.skipStart) phoneStartView();
      else defaultView();
    }
    updateCrumbs();
    drawMinimap();
    refreshMenu();
  }
  // On phones, after a line is chosen: show the root and one generation if that still fits at a
  // readable zoom; otherwise keep the root collapsed so the row stays narrow and readable.
  function phoneStartView() {
    if (!S || !S.roots.length) { defaultView(); return; }
    var readable = 0.7;
    var roots = S.roots.slice();
    var expandedNow = false;
    if (state.line && state.line !== "all") {
      roots.forEach(function (r) { if (S.units[r].kids.length) { expandOneLevel(r); expandedNow = true; } });
    }
    if (expandedNow) {
      current = computeLayout();
      var ft = fitTarget();
      if (ft.k < readable) {
        expanded = new Set();
        current = computeLayout();
        render();
        updateCount();
        defaultView();
        return;
      }
      render();
      updateCount();
      animateTo(ft, 0);
      return;
    }
    defaultView();
  }
  function showPickerLanding() {
    state.line = null;
    if (state.mode !== "all") { state.mode = "all"; state.focusId = null; document.getElementById("ft-focusbar").hidden = true; }
    S = G; expanded = new Set(); savedAll = null;
    current = computeLayout();
    render();
    updateCount();
    pickerEl.hidden = false;
    pickerClose.hidden = true;
    updateLineButton();
    updateCrumbs();
  }
  function openPickerOverlay() {
    buildLinePicker();
    pickerEl.hidden = false;
    pickerClose.hidden = state.line === null;
    var first = pickerEl.querySelector(".line-card");
    if (first) first.focus({ preventScroll: true });
  }
  document.getElementById("ft-picker-q").addEventListener("input", filterLinePicker);
  document.getElementById("ft-lines-btn").addEventListener("click", function () {
    if (!pickerEl.hidden && state.line !== null) { pickerEl.hidden = true; return; }
    if (state.view === "list") setListView(false, false);
    openPickerOverlay();
  });
  pickerClose.addEventListener("click", function () { pickerEl.hidden = true; });
  function updateLineButton() {
    var b = document.getElementById("ft-lines-btn");
    var nm = currentLineName();
    var full = nm ? "Family line: " + nm : "Family lines";
    var short = nm ? nm : "Lines";
    if (short.length > 16) short = short.slice(0, 15) + "\u2026";
    b.textContent = "";
    b.appendChild(h("span", { "class": "line-full", text: full }));
    b.appendChild(h("span", { "class": "line-short", text: short }));
    b.title = "Choose a family line";
    b.setAttribute("aria-label", full);
  }

  /* ---------- "How are we related?" UI ---------- */
  var relateEl = document.getElementById("ft-relate");
  var relResult = document.getElementById("ft-rel-result");
  var relPick = { a: null, b: null };
  var relHighlight = { people: new Set(), edges: new Set(), links: new Set() };

  function personSearchBox(inputId, resultsId, onPick) {
    var input = document.getElementById(inputId), list = document.getElementById(resultsId);
    var hits = [], idx = -1;
    function hide() { list.hidden = true; idx = -1; input.setAttribute("aria-expanded", "false"); }
    floatDropdown(input, list);
    function run() {
      var q = fold(input.value).split(/\s+/).filter(Boolean);
      list.textContent = ""; hits = []; idx = -1;
      if (!q.length) { hide(); return; }
      model.order.forEach(function (id) {
        var p = model.people.get(id), hay = fold(searchStrings(p).join(" "));
        if (q.every(function (t) { return hay.indexOf(t) >= 0; })) {
          var nm = fold(p.name);
          hits.push({ id: id, score: nm.indexOf(q[0]) === 0 ? 0 : (" " + nm).indexOf(" " + q[0]) >= 0 ? 1 : 2 });
        }
      });
      hits.sort(function (a, b) { return a.score - b.score; });
      hits = hits.slice(0, 10);
      if (!hits.length) list.appendChild(h("li", { "class": "none", text: "No matches" }));
      hits.forEach(function (hit, i) {
        var p = model.people.get(hit.id);
        var li = h("li", { role: "option", id: resultsId + "-" + i }, [resultName(p), h("span", { "class": "sub", text: lifespan(p) })]);
        li.addEventListener("mousedown", function (e) { e.preventDefault(); choose(i); });
        list.appendChild(li);
      });
      list.hidden = false; input.setAttribute("aria-expanded", "true");
      positionDropdown(input, list);
    }
    function mark(i) {
      var items = list.querySelectorAll("li[role=option]");
      items.forEach(function (li, j) { li.setAttribute("aria-selected", j === i ? "true" : "false"); });
      idx = i;
    }
    function choose(i) {
      if (!hits[i]) return;
      var id = hits[i].id;
      input.value = displayName(model.people.get(id)); hide();
      onPick(id);
    }
    input.addEventListener("input", function () { onPick(null, true); run(); });
    input.addEventListener("focus", function () { if (input.value && !input.dataset.picked) run(); });
    input.addEventListener("blur", function () { setTimeout(hide, 120); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); if (hits.length) mark((idx + 1) % hits.length); }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (hits.length) mark((idx - 1 + hits.length) % hits.length); }
      else if (e.key === "Enter") { e.preventDefault(); choose(idx >= 0 ? idx : 0); }
      else if (e.key === "Escape") { hide(); e.stopPropagation(); }
    });
    return { input: input, set: function (id) { input.value = id ? displayName(model.people.get(id)) : ""; } };
  }
  var relBoxA = personSearchBox("ft-rel-a", "ft-rel-a-results", function (id) { relPick.a = id; if (id) computeRelate(); });
  var relBoxB = personSearchBox("ft-rel-b", "ft-rel-b-results", function (id) { relPick.b = id; if (id) computeRelate(); });

  document.getElementById("ft-rel-swap").addEventListener("click", function () {
    var t = relPick.a; relPick.a = relPick.b; relPick.b = t;
    relBoxA.set(relPick.a); relBoxB.set(relPick.b);
    if (relPick.a && relPick.b) computeRelate();
  });

  function openRelate(a, b, fromUrl) {
    relateEl.hidden = false;
    if (state.view === "list") setListView(false, true);
    if (!pickerEl.hidden && state.line !== null) pickerEl.hidden = true;
    relPick.a = a || relPick.a; relPick.b = b || relPick.b;
    relBoxA.set(relPick.a); relBoxB.set(relPick.b);
    if (isPhone()) { setSheetHeight(relateEl, SHEET_HALF); closeMenu(); }
    if (relPick.a && relPick.b) computeRelate(fromUrl);
    else {
      relResult.textContent = "";
      var first = relPick.a ? relBoxB.input : relBoxA.input;
      if (!fromUrl) first.focus({ preventScroll: true });
    }
  }
  function closeRelate(fromUrl) {
    relateEl.hidden = true;
    state.rel = null;
    clearRelHighlight();
    if (!fromUrl) syncUrl(true);
  }
  document.getElementById("ft-relate-btn").addEventListener("click", function () {
    if (!relateEl.hidden) { closeRelate(false); return; }
    openRelate(state.selected && !relPick.a ? state.selected : null, null, false);
  });
  document.getElementById("ft-relate-close").addEventListener("click", function () { closeRelate(false); });

  function computeRelate(fromUrl) {
    var A = relPick.a, B = relPick.b;
    relResult.textContent = "";
    if (!A || !B) return;
    state.rel = [A, B];
    var r = relate(A, B);
    var box = h("div", { "class": "rel-answer" });
    box.appendChild(h("p", { "class": "rel-label-main", text: r.label }));
    if (r.alt && r.alt.length) box.appendChild(h("p", { "class": "rel-alt", text: "Also: " + r.alt.join(", ") + "." }));
    if (pathHasPossibleLink(r.path)) box.appendChild(h("p", { "class": "rel-possible", text: "This relationship depends on a possible, unproven link (dotted on the chart)." }));
    if (r.path.length > 1) {
      var ol = h("ol", { "class": "rel-path" });
      r.path.forEach(function (id, i) {
        var li = h("li");
        if (i) {
          var via = pathStepKind(r.path[i - 1], id);
          li.appendChild(h("span", { "class": "rel-via", text: via }));
        }
        var btn = h("button", { type: "button", "class": "crumb-btn", text: displayName(model.people.get(id)) });
        btn.addEventListener("click", function () { goToPerson(id, false); });
        li.appendChild(btn);
        ol.appendChild(li);
      });
      box.appendChild(ol);
      box.appendChild(h("p", { "class": "rel-alt", text: "\u2191 parent \u00b7 \u2193 child \u00b7 = spouse" }));
    }
    if (r.path.length) {
      var show = h("button", { type: "button", "class": "tbtn wide", text: "Show path on chart" });
      show.addEventListener("click", function () { showRelPath(); });
      box.appendChild(show);
    }
    relResult.appendChild(box);
    showRelPath();
    if (!fromUrl) syncUrl(true);
  }
  // ft14: does a relationship path cross a possible parent-child link?
  function pathHasPossibleLink(path) {
    for (var i = 1; i < path.length; i++) {
      var a = path[i - 1], b = path[i], pa = model.people.get(a), pb = model.people.get(b);
      if (pb.parents.indexOf(a) >= 0 && possibleParentLink(b)) return true;
      if (pa.parents.indexOf(b) >= 0 && possibleParentLink(a)) return true;
    }
    return false;
  }
  function pathStepKind(prev, id) {
    var p = model.people.get(id);
    if (p.parents.indexOf(prev) >= 0) return "\u2193";          // down to a child
    if (model.people.get(prev).parents.indexOf(id) >= 0) return "\u2191";   // up to a parent
    if (p.spouses.indexOf(prev) >= 0) return "=";           // married
    return "\u2192";
  }
  // Make sure every person on the path is laid out: leave focus/line scopes that exclude them, expand branches.
  function showRelPath() {
    var r = state.rel; if (!r) return;
    var res = relate(r[0], r[1]);
    var ids = res.path.slice();
    if (state.view === "list") setListView(false, true);
    ensureScopeFor(ids);
    var outside = ids.some(function (id) { return !S.unitOf.has(id); });
    if (outside || state.line === null) {
      if (state.line === null || ids.some(function (id) { var set = lineScopeSet(state.line); return set && !set.has(id); })) setLine("all", { keepView: true });
      if (state.mode !== "all" && ids.some(function (id) { return !S.unitOf.has(id); })) {
        state.mode = "all"; state.focusId = null; S = baseStructure();
        expanded = savedAll ? new Set(savedAll) : new Set(); savedAll = null;
        document.getElementById("ft-focusbar").hidden = true;
      }
    }
    ids.forEach(function (id) { revealPerson(id); });
    current = computeLayout();
    render();
    updateCount();
    setRelHighlight(ids);
    fitToPeople(ids);
    updateCrumbs();
    syncUrl(false);
  }
  function fitToPeople(ids) {
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    ids.forEach(function (id) {
      var p = current.pos.get(id); if (!p) return;
      x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x + NODE_W + (current.horiz ? 40 : 0)); y2 = Math.max(y2, p.y + NODE_H + (current.horiz ? 0 : 44));
    });
    if (!isFinite(x1)) return;
    var ins = insets(), pad = 50;
    var r = relateEl.getBoundingClientRect(), st = stage.getBoundingClientRect();
    var top = isPhone() ? 64 : Math.max(0, r.bottom - st.top) + 10;   // phone: the dialog is a bottom sheet (already in the insets)
    var W = stage.clientWidth - ins.r, H = stage.clientHeight - ins.b;
    var aw = Math.max(80, W - pad * 2), ah = Math.max(80, H - top - pad);
    var k = clamp(Math.min(aw / (x2 - x1), ah / (y2 - y1), 1), MIN_K, MAX_K);
    touched = true;
    animateTo({ k: k, x: pad + (aw - (x2 - x1) * k) / 2 - x1 * k, y: top + (ah - (y2 - y1) * k) / 2 - y1 * k }, 0);
  }
  function setRelHighlight(ids) {
    relHighlight.people = new Set(ids);
    relHighlight.edges = new Set(); relHighlight.links = new Set();
    var P = model.people;
    for (var i = 1; i < ids.length; i++) {
      var a = ids[i - 1], b = ids[i];
      var spouse = P.get(b).spouses.indexOf(a) >= 0 && P.get(b).parents.indexOf(a) < 0 && P.get(a).parents.indexOf(b) < 0;
      current.edges.forEach(function (e, j) {
        if ((e.child === b && e.from.indexOf(a) >= 0) || (e.child === a && e.from.indexOf(b) >= 0)) relHighlight.edges.add(j);
      });
      if (spouse) current.links.forEach(function (l, j) {
        if (l.pair && ((l.pair[0] === a && l.pair[1] === b) || (l.pair[0] === b && l.pair[1] === a))) relHighlight.links.add(j);
      });
    }
    // spouse pairs that are not adjacent in a unit (chain of spouses) — draw connector overlay
    updatePathOverlay(ids);
    updateClasses();
    refreshRenderedHighlights();
  }
  function clearRelHighlight() {
    relHighlight = { people: new Set(), edges: new Set(), links: new Set() };
    if (pathOverlay) pathOverlay.textContent = "";
    updateClasses();
    refreshRenderedHighlights();
  }
  var pathOverlay = null;
  function updatePathOverlay(ids) {
    if (!layers) return;
    if (!pathOverlay || !pathOverlay.parentNode) { pathOverlay = svgEl("g", { "class": "path-overlay" }); layers.ctls.parentNode.insertBefore(pathOverlay, layers.ctls); }
    pathOverlay.textContent = "";
    var P = model.people;
    for (var i = 1; i < ids.length; i++) {
      var a = ids[i - 1], b = ids[i];
      var pa = current.pos.get(a), pb = current.pos.get(b);
      if (!pa || !pb) continue;
      var spouse = P.get(b).spouses.indexOf(a) >= 0;
      var covered = false;
      current.edges.forEach(function (e, j) { if (relHighlight.edges.has(j) && ((e.child === b && e.from.indexOf(a) >= 0) || (e.child === a && e.from.indexOf(b) >= 0))) covered = true; });
      current.links.forEach(function (l, j) { if (relHighlight.links.has(j) && l.pair && ((l.pair[0] === a && l.pair[1] === b) || (l.pair[0] === b && l.pair[1] === a))) covered = true; });
      if (covered) continue;
      // spouses in the same unit but not drawn as a link (e.g. separated by another spouse), or cross-unit links
      var d;
      if (current.horiz) {
        if (spouse && Math.abs(pa.x - pb.x) < 1) {
          var rx = pa.x + NODE_W, ya = pa.y + NODE_H / 2, yb = pb.y + NODE_H / 2;
          d = "M" + rx + " " + ya + "C" + (rx + 26) + " " + ya + " " + (rx + 26) + " " + yb + " " + rx + " " + yb;
        } else {
          var par = pa.x < pb.x ? pa : pb, kid = pa.x < pb.x ? pb : pa;
          var pr = par.x + NODE_W, busX = kid.x - pr > H_COL_GAP + 1 ? kid.x - 28 : pr + H_BUS;
          d = "M" + pr + " " + (par.y + NODE_H / 2) + "H" + busX + "V" + (kid.y + NODE_H / 2) + "H" + kid.x;
        }
      } else if (spouse && Math.abs(pa.y - pb.y) < 1) {
        var y = pa.y + NODE_H;
        var x1 = pa.x + NODE_W / 2, x2 = pb.x + NODE_W / 2;
        d = "M" + x1 + " " + y + "C" + x1 + " " + (y + 26) + " " + x2 + " " + (y + 26) + " " + x2 + " " + y;
      } else {
        var parent = pa.y < pb.y ? pa : pb, child = pa.y < pb.y ? pb : pa;
        var ax = parent.x + NODE_W / 2, ay = parent.y + NODE_H, cx = child.x + NODE_W / 2, cy = child.y;
        var busY = cy - 28;
        d = "M" + ax + " " + ay + "V" + busY + "H" + cx + "V" + cy;
      }
      pathOverlay.appendChild(svgEl("path", { "class": "rel-link", d: d }));
    }
  }
  function refreshRenderedHighlights() {
    rendered.forEach(function (el, key) {
      var kind = key.charAt(0), i = +key.slice(2);
      if (kind === "e") el.classList.toggle("on-path", relHighlight.edges.has(i));
      else if (kind === "l") (el.classList.contains("spouse-link") ? el : el.querySelector(".spouse-link")).classList.toggle("on-path", relHighlight.links.has(i));
    });
  }

  /* ---------- breadcrumb: ancestral path from the family-line root to the selected person ---------- */
  var crumbsEl = document.getElementById("ft-crumbs");
  function crumbChain(id) {
    // layout-parent chain in the full structure, so it is stable across collapsed branches
    var u = G.unitOf.get(id);
    if (u == null) return [];
    var chain = [];
    while (u != null) { chain.push(u); u = G.units[u].parent; }
    chain.reverse();
    // if a family line is chosen and its root unit is on the chain, start there
    if (state.line && state.line !== "all" && lineByKey.has(state.line)) {
      var r = lineByKey.get(state.line).root, k = chain.indexOf(r);
      if (k > 0) chain = chain.slice(k);
    }
    return chain;
  }
  function unitLabel(uid, preferId) {
    var members = G.units[uid].members;
    if (preferId && members.indexOf(preferId) >= 0) return displayName(model.people.get(preferId));
    var names = members.map(function (m) { return displayName(model.people.get(m)); }).filter(function (n) { return !isPlaceholderName(n); });
    if (!names.length) names = members.map(function (m) { return displayName(model.people.get(m)); });
    return names.join(" & ");
  }
  function updateCrumbs() {
    updateLayoutToggle();
    crumbsEl.textContent = "";
    var id = state.selected;
    if (!id || state.line === null || state.view === "list" || !G) { crumbsEl.hidden = true; return; }
    var chain = crumbChain(id);
    if (!chain.length) { crumbsEl.hidden = true; return; }
    var ol = h("ol", { "class": "crumb-list" });
    chain.forEach(function (uid, i) {
      var li = h("li");
      var members = G.units[uid].members;
      var target = (i === chain.length - 1 && members.indexOf(id) >= 0) ? id : members.filter(function (m) { return !isPlaceholderName(model.people.get(m).name); })[0] || members[0];
      var label = unitLabel(uid, target);
      // ancestor crumbs: show the blood ancestors of the selected person in that unit (both parents of a couple)
      if (i < chain.length - 1) {
        var anc = ancestorDists(id);
        var blood = members.filter(function (m) { return anc.has(m); });
        if (blood.length) {
          target = blood[0];
          var bn = blood.map(function (m) { return displayName(model.people.get(m)); }).filter(function (n) { return !isPlaceholderName(n); });
          if (bn.length) label = bn.join(" & ");
        }
      }
      var b = h("button", { type: "button", "class": "crumb-btn", text: label });
      if (i === chain.length - 1) b.setAttribute("aria-current", "location");
      b.addEventListener("click", function () { goToPerson(target, false); });
      li.appendChild(b);
      ol.appendChild(li);
    });
    crumbsEl.appendChild(ol);
    crumbsEl.hidden = false;
  }

  /* ---------- minimap ---------- */
  var miniEl = document.getElementById("ft-minimap"), miniSvg = document.getElementById("ft-minimap-svg");
  var miniToggle = document.getElementById("ft-minimap-toggle");
  var miniT = { s: 1, ox: 0, oy: 0 }, miniRect = null, miniNodes = null, miniPending = false;
  var MINI_W = 200, MINI_H = 140;
  function miniCollapsed() { return miniEl.classList.contains("collapsed"); }
  function setMiniCollapsed(c) {
    miniEl.classList.toggle("collapsed", c);
    miniToggle.setAttribute("aria-expanded", c ? "false" : "true");
    if (!c) drawMinimap();
  }
  miniToggle.addEventListener("click", function () { setMiniCollapsed(!miniCollapsed()); });
  if (isMobile()) { miniEl.classList.add("collapsed"); miniToggle.setAttribute("aria-expanded", "false"); }
  function drawMinimap() {
    if (!current || miniCollapsed() || state.line === null || state.view === "list") { miniEl.hidden = state.line === null || state.view === "list"; return; }
    miniEl.hidden = false;
    var bd = current.bounds;
    var bw = Math.max(1, bd.maxX - bd.minX), bh = Math.max(1, bd.maxY - bd.minY);
    var pad = 6;
    var s = Math.min((MINI_W - pad * 2) / bw, (MINI_H - pad * 2) / bh);
    miniT = { s: s, ox: pad + ((MINI_W - pad * 2) - bw * s) / 2 - bd.minX * s, oy: pad + ((MINI_H - pad * 2) - bh * s) / 2 - bd.minY * s };
    miniSvg.setAttribute("viewBox", "0 0 " + MINI_W + " " + MINI_H);
    miniSvg.textContent = "";
    miniNodes = svgEl("g");
    current.pos.forEach(function (p, id) {
      var person = model.people.get(id);
      var r = svgEl("rect", {
        x: r1(p.x * s + miniT.ox), y: r1(p.y * s + miniT.oy),
        width: Math.max(1.2, r1(NODE_W * s)), height: Math.max(1, r1(NODE_H * s)),
        fill: SEX_COLOR[person.sex], opacity: 0.75
      });
      if (relHighlight.people.has(id)) { r.setAttribute("fill", "#F0E442"); r.setAttribute("opacity", 1); }
      else if (id === state.selected) { r.setAttribute("stroke", "#ffffff"); r.setAttribute("stroke-width", 1.5); }
      miniNodes.appendChild(r);
    });
    miniSvg.appendChild(miniNodes);
    miniRect = svgEl("rect", { "class": "mini-view", x: 0, y: 0, width: 0, height: 0 });
    miniSvg.appendChild(miniRect);
    updateMiniRect();
  }
  function updateMiniRect() {
    if (!miniRect || !miniRect.parentNode) return;
    var W = stage.clientWidth, H = stage.clientHeight;
    var wx1 = -view.x / view.k, wy1 = -view.y / view.k, wx2 = (W - view.x) / view.k, wy2 = (H - view.y) / view.k;
    var x1 = wx1 * miniT.s + miniT.ox, y1 = wy1 * miniT.s + miniT.oy, x2 = wx2 * miniT.s + miniT.ox, y2 = wy2 * miniT.s + miniT.oy;
    // clip to the minimap area a little
    miniRect.setAttribute("x", r1(x1)); miniRect.setAttribute("y", r1(y1));
    miniRect.setAttribute("width", r1(Math.max(2, x2 - x1))); miniRect.setAttribute("height", r1(Math.max(2, y2 - y1)));
  }
  function scheduleMinimap() {
    if (miniPending) return;
    miniPending = true;
    requestAnimationFrame(function () { miniPending = false; drawMinimap(); });
  }
  var miniDrag = false;
  function miniMoveTo(e) {
    var r = miniSvg.getBoundingClientRect();
    var mx = (e.clientX - r.left) * (MINI_W / r.width), my = (e.clientY - r.top) * (MINI_H / r.height);
    var wx = (mx - miniT.ox) / miniT.s, wy = (my - miniT.oy) / miniT.s;
    stop(); touched = true;
    view.x = stage.clientWidth / 2 - wx * view.k;
    view.y = stage.clientHeight / 2 - wy * view.k;
    applyView();
  }
  miniSvg.addEventListener("pointerdown", function (e) {
    miniDrag = true;
    try { miniSvg.setPointerCapture(e.pointerId); } catch (err) {}
    miniMoveTo(e);
    e.preventDefault();
  });
  miniSvg.addEventListener("pointermove", function (e) { if (miniDrag) miniMoveTo(e); });
  miniSvg.addEventListener("pointerup", function () { miniDrag = false; });
  miniSvg.addEventListener("pointercancel", function () { miniDrag = false; });

  /* ---------- list view (virtualized table) ---------- */
  var listEl = document.getElementById("ft-list"), listScroll = document.getElementById("ft-list-scroll");
  var listRows = document.getElementById("ft-list-rows"), listSpacer = document.getElementById("ft-list-spacer");
  var listHead = document.getElementById("ft-list-head");
  function listRowH() { return isPhone() ? 44 : 40; }
  var listData = [];   // row records
  var listShown = [];  // filtered + sorted indexes into listData
  var listSort = { col: "name", dir: 1 };
  var LIST_COLS = [
    { key: "name", label: "Name" }, { key: "born", label: "Born" }, { key: "died", label: "Died" },
    { key: "age", label: "Age" }, { key: "birthplace", label: "Birthplace" }, { key: "lines", label: "Family line" }
  ];
  function buildListData() {
    var sc = scopeFor(state.side);
    listData = model.order.filter(function (id) { return inSide(id, state.side); }).sort(function (a, b) {
      // unnamed ("?") people go last in the default name order
      var ua = isPlaceholderName(displayName(model.people.get(a))) ? 1 : 0, ub = isPlaceholderName(displayName(model.people.get(b))) ? 1 : 0;
      if (ua !== ub) return ua - ub;
      var x = fold(displayName(model.people.get(a))), y = fold(displayName(model.people.get(b)));
      return x < y ? -1 : x > y ? 1 : 0;
    }).map(function (id) {
      var p = model.people.get(id);
      var age = p.living ? "" : ageAtDeath(p).replace(/^Age /, "");
      var born = p.living ? "" : p.birth.date;
      var died = p.living ? "" : p.death.date;
      var lines = (sc.personLines.get(id) || []).map(function (k) { return sc.lineByKey.get(k).name; });
      return {
        id: id, name: displayName(p), nee: neeText(p), born: born, died: died, age: age, birthplace: p.birth.place, lines: lines.join(", "),
        bornY: yearOf(born), diedY: yearOf(died), ageN: (function () { var m = /\d+/.exec(age); return m ? +m[0] : null; })(),
        hay: fold(searchStrings(p).join(" ")), lineKeys: sc.personLines.get(id) || [], living: p.living
      };
    });
  }
  function rebuildListData() {
    buildListData();
    var sel = document.getElementById("ft-list-line");
    sel.textContent = ""; delete sel.dataset.touched;
    sel.appendChild(h("option", { value: "", text: "All family lines" }));
    scopeFor(state.side).LINES.forEach(function (l) { sel.appendChild(h("option", { value: l.key, text: l.name + " (" + fmt(l.count) + ")" })); });
    if (state.view === "list") applyListFilter();
  }
  function buildListControls() {
    var sel = document.getElementById("ft-list-line");
    rebuildListData();
    listHead.textContent = "";
    LIST_COLS.forEach(function (c) {
      var b = h("button", { type: "button", "class": "lcol lcol-" + c.key, "data-col": c.key }, [h("span", { text: c.label })]);
      b.addEventListener("click", function () {
        if (listSort.col === c.key) listSort.dir = -listSort.dir; else listSort = { col: c.key, dir: 1 };
        applyListFilter();
      });
      listHead.appendChild(b);
    });
    document.getElementById("ft-list-q").addEventListener("input", applyListFilter);
    sel.addEventListener("change", applyListFilter);
    listScroll.addEventListener("scroll", renderListRows);
  }
  function cmpNullable(a, b) {
    if (a == null && b == null) return 0;
    if (a == null) return 1;   // unknown last
    if (b == null) return -1;
    return a - b;
  }
  function applyListFilter() {
    var q = fold(document.getElementById("ft-list-q").value).split(/\s+/).filter(Boolean);
    var lk = document.getElementById("ft-list-line").value;
    listShown = [];
    listData.forEach(function (r, i) {
      if (lk && r.lineKeys.indexOf(lk) < 0) return;
      if (q.length && !q.every(function (t) { return r.hay.indexOf(t) >= 0; })) return;
      listShown.push(i);
    });
    var col = listSort.col, dir = listSort.dir;
    listShown.sort(function (ia, ib) {
      var a = listData[ia], b = listData[ib], c = 0;
      if (col === "born") c = cmpNullable(a.bornY, b.bornY);
      else if (col === "died") c = cmpNullable(a.diedY, b.diedY);
      else if (col === "age") c = cmpNullable(a.ageN, b.ageN);
      else { var x = fold(a[col]), y = fold(b[col]); if (!x && y) return 1; if (x && !y) return -1; c = x < y ? -1 : x > y ? 1 : 0; }
      if (c === 0) {
        var ua = isPlaceholderName(a.name) ? 1 : 0, ub = isPlaceholderName(b.name) ? 1 : 0;
        if (ua !== ub) return ua - ub;   // unnamed ("?") people last
        var n1 = fold(a.name), n2 = fold(b.name); return n1 < n2 ? -1 : n1 > n2 ? 1 : 0;
      }
      return c * dir;
    });
    listHead.querySelectorAll(".lcol").forEach(function (b) {
      var on = b.getAttribute("data-col") === col;
      b.classList.toggle("sorted", on);
      b.setAttribute("aria-sort", on ? (dir > 0 ? "ascending" : "descending") : "none");
    });
    listSpacer.style.height = (listShown.length * listRowH()) + "px";
    document.getElementById("ft-list-count").textContent = fmt(listShown.length) + " of " + fmt(listData.length) + " people";
    renderListRows();
  }
  function renderListRows() {
    var top = listScroll.scrollTop, vh = listScroll.clientHeight || 600;
    var headH = listHead.offsetHeight || 0;
    var start = Math.max(0, Math.floor((top - headH) / listRowH()) - 6);
    var end = Math.min(listShown.length, Math.ceil((top - headH + vh) / listRowH()) + 6);
    listRows.style.transform = "translateY(" + (start * listRowH()) + "px)";
    listRows.textContent = "";
    for (var i = start; i < end; i++) {
      var r = listData[listShown[i]];
      var row = h("div", { "class": "lrow", role: "row", tabindex: "0", "data-id": r.id });
      LIST_COLS.forEach(function (c) {
        var v = r[c.key];
        if (c.key === "died" && r.living) v = "";
        var cell = h("span", { "class": "lcol lcol-" + c.key, role: "cell", text: v });
        if (c.key === "name" && r.nee) cell.appendChild(h("span", { "class": "nee-inline", text: r.nee }));
        if (c.key === "name" && r.living) cell.appendChild(h("span", { "class": "living-tag", text: "Living" }));
        row.appendChild(cell);
      });
      (function (id) {
        row.addEventListener("click", function () { openFromList(id); });
        row.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFromList(id); } });
      })(r.id);
      listRows.appendChild(row);
    }
  }
  function openFromList(id) {
    setListView(false, true);
    goToPerson(id, false);
  }
  function setListView(on, fromUrl) {
    on = !!on;
    if (on && state.line === null) {
      // list from the landing picker: list everyone (whole tree)
      state.line = "all";
      pickerEl.hidden = true;
      updateLineButton();
    }
    state.view = on ? "list" : "chart";
    listEl.hidden = !on;
    var b = document.getElementById("ft-list-btn");
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.textContent = on ? "Chart view" : "List view";
    if (on) {
      var sel = document.getElementById("ft-list-line");
      if (state.line && state.line !== "all" && !sel.dataset.touched) sel.value = state.line;
      applyListFilter();
    }
    miniEl.hidden = on || state.line === null;
    updateCrumbs();
    if (!on) scheduleMinimap();
    if (!fromUrl) syncUrl(true);
    refreshMenu();
  }
  document.getElementById("ft-list-btn").addEventListener("click", function () { setListView(state.view !== "list", false); });
  document.getElementById("ft-list-line").addEventListener("change", function () { this.dataset.touched = "1"; });

  /* ---------- load ---------- */
  function setStatus(msg) { statusEl.textContent = msg || ""; statusEl.hidden = !msg; }
  function getJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("status " + r.status);
      return r.json();
    });
  }
  var detailsState = "none", detailsPromise = null, detailsUrl = "details.json";
  function srcList(v) {
    if (v == null) return [];
    return (Array.isArray(v) ? v : [v]).map(function (x) { return typeof x === "object" && x ? str(x.text || x.source || x.name || x.url) : str(x); }).filter(Boolean);
  }
  // ft14: the link from a child to their parents is possible when the child says so, or when a parent is a possible person
  function possibleParentLink(childId) {
    var c = model.people.get(childId); if (!c) return false;
    if (c.parentLinkStatus === "possible") return true;
    return c.parents.some(function (pp) { var q = model.people.get(pp); return q && q.possible; });
  }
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
        if (r.possible_note) p.possibleNote = str(r.possible_note);
        if (r.parent_link && typeof r.parent_link === "object") {
          if (r.parent_link.note) p.parentLinkNote = str(r.parent_link.note);
          var pls = srcList(r.parent_link.sources != null ? r.parent_link.sources : r.parent_link.source);
          if (pls.length) p.parentLinkSources = pls;
          if (r.parent_link.status && !p.parentLinkStatus) p.parentLinkStatus = str(r.parent_link.status).toLowerCase();
        }
        var si = r.spouseInfo;
        if (si && typeof si === "object" && !Array.isArray(si)) {
          people_ref = model.people;
          Object.keys(si).forEach(function (sid) {
            sid = str(sid);
            if (model.people.has(sid) && p.spouses.indexOf(sid) >= 0 && si[sid] && typeof si[sid] === "object") mergeSpouseInfo(id, sid, si[sid]);
          });
        }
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
      state.layout = initialLayout();
      syncLayoutButtons();
      buildSides();
      state.side = hasSides ? initialSide() : "k";
      syncSideButtons();
      activateScope(state.side);
      S = G;
      expanded = new Set();
      current = computeLayout();
      render();
      updateCount();
      defaultView();
      buildLinePicker();
      buildListControls();
      applyUrlState(parseUrl(), true);
    }).catch(function (e) {
      console.error("load error", e && e.stack || e);
      setStatus("Family tree data could not be loaded.");
    });
  }
  window.__ftRelate = function (a, b) { var r = relate(a, b); return r && { kind: r.kind, label: r.label, path: r.path.map(function (id) { return model.people.get(id).name; }) }; };
  window.addEventListener("popstate", function () { if (model && G) applyUrlState(parseUrl(), false); });
  window.addEventListener("hashchange", function () { if (model && G) applyUrlState(parseUrl(), false); });
  load();
})();

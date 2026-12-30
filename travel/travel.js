(function () {
  "use strict";

  var state = {
    deals: [],
    direction: "outbound",
    origin: "all",
    region: "all",
    alliance: "all",
    airline: "all",
    search: "",
    sort: "availability",
  };

  var $ = function (id) { return document.getElementById(id); };

  function str(v) {
    if (v === null || v === undefined) return "";
    if (Array.isArray(v)) return v.map(str).filter(Boolean).join(", ");
    return String(v).trim();
  }

  function num(v) {
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (typeof v === "string") {
      var n = parseFloat(v.replace(/[^0-9.]/g, ""));
      return isFinite(n) ? n : null;
    }
    return null;
  }

  function originsOf(deal) {
    var o = deal.origin;
    var parts = [];
    if (Array.isArray(o)) parts = o.map(str);
    else parts = str(o).split(/[\/,;&+]|\bor\b|\band\b/i);
    return parts.map(function (p) { return p.trim().toUpperCase(); }).filter(Boolean);
  }

  var homeCities = { LAX: "Los Angeles", PSP: "Palm Springs", ONT: "Ontario" };

  function directionOf(deal) {
    return str(deal.direction).toLowerCase() === "return" ? "return" : "outbound";
  }

  function inDirection(deal, direction) {
    return direction === "both" || directionOf(deal) === direction;
  }

  function homeAirportsOf(deal) {
    var home = str(deal.homeAirport).toUpperCase();
    if (home) return [home];
    if (directionOf(deal) === "return") {
      var dest = str(deal.destinationCode).toUpperCase();
      return dest ? [dest] : [];
    }
    return originsOf(deal);
  }

  function homeCity(code) {
    return Object.prototype.hasOwnProperty.call(homeCities, code) ? homeCities[code] : "";
  }

  function endpoint(city, code) {
    city = str(city);
    code = str(code);
    if (city && code) return city + " (" + code + ")";
    return city || code || "—";
  }

  function metroLabel(deal, label) {
    var metro = str(deal.metro);
    return metro ? metro + " · " + label : label;
  }

  function departureLabel(deal) {
    var label = departureEndpoint(deal);
    return directionOf(deal) === "return" ? metroLabel(deal, label) : label;
  }

  function departureEndpoint(deal) {
    var origins = originsOf(deal);
    var city = str(deal.originCity);
    if (city) return endpoint(city, origins.join(" / "));
    if (!origins.length) return "—";
    return origins.map(function (code) {
      return endpoint(directionOf(deal) === "outbound" ? homeCity(code) : "", code);
    }).join(" / ");
  }

  function arrivalLabel(deal) {
    var code = str(deal.destinationCode);
    var city = str(deal.destinationCity);
    if (!city && directionOf(deal) === "return") city = homeCity(code.toUpperCase());
    var label = endpoint(city, code);
    return directionOf(deal) === "outbound" ? metroLabel(deal, label) : label;
  }

  function safeUrl(u) {
    var s = str(u);
    if (!s) return "";
    try {
      var url = new URL(s, location.href);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (e) {
      return "";
    }
  }

  function formatArizona(value) {
    if (!value) return "";
    var d = new Date(value);
    if (isNaN(d.getTime())) return str(value);
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Phoenix",
        month: "short", day: "numeric", year: "numeric",
        hour: "numeric", minute: "2-digit",
        timeZoneName: "short",
      }).formatToParts(d);
      var get = function (t) {
        var p = parts.find(function (x) { return x.type === t; });
        return p ? p.value : "";
      };
      return get("month") + " " + get("day") + ", " + get("year") + ", " +
        get("hour") + ":" + get("minute") + " " + get("dayPeriod") + " " + get("timeZoneName");
    } catch (e) {
      return d.toLocaleString();
    }
  }

  function formatMiles(v) {
    var n = num(v);
    if (n === null) return str(v) || "—";
    return n.toLocaleString("en-US") + " miles";
  }

  function feesText(v) {
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number") return "~$" + v.toLocaleString("en-US") + " fees";
    var s = str(v);
    if (/^\$?[0-9,.]+$/.test(s)) return "~$" + s.replace(/^\$/, "") + " fees";
    return s;
  }

  function availClass(a) {
    var s = str(a).toLowerCase();
    if (s.indexOf("wide") !== -1 || s.indexOf("high") !== -1) return "wide";
    if (s.indexOf("good") !== -1 || s.indexOf("moderate") !== -1 || s.indexOf("medium") !== -1) return "good";
    if (s.indexOf("limited") !== -1 || s.indexOf("low") !== -1 || s.indexOf("scarce") !== -1) return "limited";
    return "other";
  }

  function availRank(a) {
    var c = availClass(a);
    return { wide: 0, good: 1, limited: 2, other: 3 }[c];
  }

  function ratingRank(r) {
    var s = str(r).toLowerCase();
    if (s.indexOf("excellent") !== -1) return 0;
    if (s.indexOf("great") !== -1) return 1;
    if (s.indexOf("good") !== -1) return 2;
    return 3;
  }

  function milesSort(a, b) {
    var ma = num(a.milesOneWay), mb = num(b.milesOneWay);
    if (ma === null && mb === null) return 0;
    if (ma === null) return 1;
    if (mb === null) return -1;
    return ma - mb;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function isFiltered() {
    return state.origin !== "all" || state.region !== "all" || state.alliance !== "all" ||
      state.airline !== "all" || state.search.trim() !== "";
  }

  function matches(deal) {
    if (!inDirection(deal, state.direction)) return false;
    if (state.origin !== "all" && homeAirportsOf(deal).indexOf(state.origin) === -1) return false;
    if (state.region !== "all" && str(deal.region).toLowerCase() !== state.region.toLowerCase()) return false;
    if (state.alliance !== "all" && str(deal.alliance) !== state.alliance) return false;
    if (state.airline !== "all" && str(deal.airline) !== state.airline) return false;
    var q = state.search.trim().toLowerCase();
    if (q) {
      var hay = [deal.metro, deal.originCity, deal.destinationCity, deal.destinationCode, deal.airline, deal.program, deal.notes, deal.origin, deal.alliance, deal.homeAirport, departureLabel(deal), arrivalLabel(deal)]
        .map(str).join(" ").toLowerCase();
      var words = q.split(/\s+/);
      for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) === -1) return false;
    }
    return true;
  }

  function sortDeals(list) {
    var out = list.slice();
    out.sort(function (a, b) {
      var d = 0;
      if (state.sort === "availability") d = availRank(a.availability) - availRank(b.availability) || milesSort(a, b);
      else if (state.sort === "miles") d = milesSort(a, b);
      else if (state.sort === "rating") d = ratingRank(a.dealRating) - ratingRank(b.dealRating) || milesSort(a, b);
      else if (state.sort === "destination") {
        d = str(a.destinationCity).localeCompare(str(b.destinationCity)) || milesSort(a, b);
      }
      return d;
    });
    return out;
  }

  function metaItem(label, value, valueNode) {
    var wrap = el("div");
    wrap.appendChild(el("dt", null, label));
    var dd = el("dd");
    if (valueNode) dd.appendChild(valueNode);
    else dd.textContent = value || "—";
    wrap.appendChild(dd);
    return wrap;
  }

  function shortDateLabel(sd) {
    var lbl = str(sd.label);
    if (lbl) return lbl.replace(/,\s*20\d{2}$/, "");
    var iso = str(sd.date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
      var parts = iso.split("-");
      var months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
      var mi = parseInt(parts[1], 10) - 1;
      if (mi >= 0 && mi < 12) return months[mi] + " " + parseInt(parts[2], 10);
    }
    return iso;
  }

  function shortMonthLabel(m) {
    return str(m).replace(/\s+20(\d{2})$/, " '$1");
  }

  function seenText(sd) {
    var age = null;
    var raw = sd.ageDays;
    if (typeof raw === "number" && isFinite(raw)) {
      age = Math.floor(raw);
    } else if (typeof raw === "string" && /^\s*\d+\s*$/.test(raw)) {
      age = parseInt(raw, 10);
    } else if (str(sd.observedAt)) {
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(sd.observedAt));
      if (m) {
        var observed = Date.UTC(+m[1], +m[2] - 1, +m[3]);
        var check = new Date(observed);
        if (check.getUTCFullYear() === +m[1] && check.getUTCMonth() === +m[2] - 1 && check.getUTCDate() === +m[3]) {
          var parts = new Intl.DateTimeFormat("en-US", {
            timeZone: "America/Phoenix", year: "numeric", month: "2-digit", day: "2-digit"
          }).formatToParts(new Date());
          var get = function (t) {
            return +parts.find(function (x) { return x.type === t; }).value;
          };
          var today = Date.UTC(get("year"), get("month") - 1, get("day"));
          age = Math.max(0, Math.round((today - observed) / 86400000));
        }
      }
    }
    if (age === null || age < 0) return "";
    return age === 0 ? "seen today" : "seen " + age + "d ago";
  }

  function renderSampleDates(deal, fallbackUrl) {
    if (!Array.isArray(deal.sampleDates) || !deal.sampleDates.length) return null;
    var items = deal.sampleDates.filter(function (sd) {
      return sd && typeof sd === "object" && (str(sd.label) || str(sd.date));
    });
    if (!items.length) return null;

    var sec = el("div", "card-section");
    sec.appendChild(el("span", "sub-label", "Confirmed open dates (tap to search the airline)"));
    var row = el("div", "date-chips");
    items.forEach(function (sd) {
      var href = safeUrl(sd.bookingUrl) || fallbackUrl;
      var chip = href ? el("a", "date-chip") : el("span", "date-chip");
      if (href) {
        chip.href = href;
        chip.target = "_blank";
        chip.rel = "noopener noreferrer";
      }
      var dateText = shortDateLabel(sd);
      chip.appendChild(el("span", null, dateText));
      var seats = num(sd.seats);
      if (seats !== null && seats > 0) {
        chip.appendChild(el("span", "chip-seats", "· " + seats + (seats === 1 ? " seat" : " seats")));
      }
      if (href) chip.appendChild(el("span", "chip-arrow", "↗"));

      var seen = seenText(sd);
      if (seen) {
        var mainLine = el("span", "chip-main");
        while (chip.firstChild) mainLine.appendChild(chip.firstChild);
        chip.appendChild(mainLine);
        chip.appendChild(el("span", "chip-age", seen));
        chip.classList.add("has-age");
      }

      var tip = [str(sd.label) || str(sd.date)];
      if (seen) tip.push(seen.charAt(0).toUpperCase() + seen.slice(1));
      if (seats !== null && seats > 0) tip.push(seats + (seats === 1 ? " seat" : " seats"));
      if (num(sd.miles) !== null) tip.push(formatMiles(sd.miles));
      if (str(sd.stops)) tip.push(str(sd.stops));
      chip.title = tip.join(" · ");
      row.appendChild(chip);
    });
    sec.appendChild(row);
    return sec;
  }

  function renderMonthlyCounts(deal) {
    if (!Array.isArray(deal.monthlyCounts) || !deal.monthlyCounts.length) return null;
    var items = deal.monthlyCounts.filter(function (mc) {
      return mc && typeof mc === "object" && str(mc.month) && num(mc.dates) !== null && num(mc.dates) > 0;
    });
    if (!items.length) return null;

    var p = el("p", "month-line");
    p.appendChild(el("span", "month-line-label", "Open dates per month: "));
    items.forEach(function (mc, i) {
      if (i) p.appendChild(document.createTextNode(" \u00b7 "));
      p.appendChild(el("span", "month-item", shortMonthLabel(mc.month) + " \u2013 " + Math.round(num(mc.dates))));
    });
    return p;
  }

  function renderCard(deal) {
    var card = el("article", "deal");
    if (deal.id) card.dataset.id = str(deal.id);

    var head = el("div", "deal-head");
    var left = el("div");
    var route = el("h3", "route");
    route.appendChild(el("span", "route-part", departureLabel(deal)));
    route.appendChild(document.createTextNode(" "));
    var arrival = el("span", "route-part", "→ " + arrivalLabel(deal));
    route.appendChild(arrival);
    left.appendChild(route);
    head.appendChild(left);

    var badges = el("div", "badges");
    if (state.direction === "both") {
      badges.appendChild(el("span", "badge direction", directionOf(deal) === "return" ? "Return home" : "Outbound"));
    }
    if (str(deal.region)) badges.appendChild(el("span", "badge region", str(deal.region)));
    if (str(deal.availability)) {
      badges.appendChild(el("span", "badge avail-" + availClass(deal.availability), str(deal.availability) + " availability"));
    }
    head.appendChild(badges);
    card.appendChild(head);

    if (deal.confidence === "verify") {
      var verify = el("div", "verify-info");
      var verifyBadge = el("span", "badge verify", "Verify first");
      var confidenceNote = str(deal.confidenceNote);
      if (confidenceNote) {
        verifyBadge.title = confidenceNote;
        verify.title = confidenceNote;
      }
      verify.appendChild(verifyBadge);
      if (confidenceNote) verify.appendChild(el("p", "verify-note", confidenceNote));
      card.appendChild(verify);
    }

    var mb = el("div", "miles-block");
    mb.appendChild(el("span", "miles", formatMiles(deal.milesOneWay)));
    mb.appendChild(el("span", "miles-unit", "one-way"));
    var fees = feesText(deal.taxesFees);
    if (fees) mb.appendChild(el("span", "fees", "· " + fees));
    var feesWarning = str(deal.feesWarning);
    if (feesWarning) {
      var feeBadge = el("span", "fees-warning");
      var feeIcon = el("span", "fees-warning-icon", "⚠");
      feeIcon.setAttribute("aria-hidden", "true");
      feeBadge.appendChild(feeIcon);
      feeBadge.appendChild(document.createTextNode(" "));
      var feeText = el("span");
      feeText.appendChild(el("strong", null, "High fees: "));
      feeText.appendChild(document.createTextNode(feesWarning));
      feeBadge.appendChild(feeText);
      mb.appendChild(feeBadge);
    }
    var cs = [str(deal.cabin), str(deal.stops)].filter(Boolean).join(" · ");
    if (cs) mb.appendChild(el("span", "cabin-stops", cs));
    card.appendChild(mb);

    var meta = el("dl", "meta");
    meta.appendChild(metaItem("Airline", str(deal.airline)));
    meta.appendChild(metaItem("Program", str(deal.program)));
    meta.appendChild(metaItem("Alliance", str(deal.alliance)));
    meta.appendChild(metaItem("Seen available in", str(deal.dateWindow)));
    if (str(deal.dealRating)) {
      var r = str(deal.dealRating);
      var rn = el("span", "rating r-" + r.toLowerCase().replace(/[^a-z]/g, ""), r);
      meta.appendChild(metaItem("Deal rating", null, rn));
    }
    card.appendChild(meta);

    var url = safeUrl(deal.airlineUrl);
    var sdSec = renderSampleDates(deal, url);
    if (sdSec) card.appendChild(sdSec);
    var mcSec = renderMonthlyCounts(deal);
    if (mcSec) card.appendChild(mcSec);

    if (str(deal.notes)) card.appendChild(el("p", "notes", str(deal.notes)));
    if (url) {
      var cta = el("a", "cta", "Search on " + (str(deal.airline) || "the airline") + " ↗");
      cta.href = url;
      cta.target = "_blank";
      cta.rel = "noopener noreferrer";
      card.appendChild(cta);
    }

    var foot = el("div", "deal-foot");
    var verified = formatArizona(deal.verifiedAt);
    if (verified) foot.appendChild(el("span", null, "Verified " + verified));
    var src = safeUrl(deal.sourceUrl);
    if (str(deal.sourceName) || src) {
      if (src) {
        var a = el("a", null, "Source: " + (str(deal.sourceName) || "link"));
        a.href = src;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        foot.appendChild(a);
      } else {
        foot.appendChild(el("span", null, "Source: " + str(deal.sourceName)));
      }
    }
    if (foot.childNodes.length) card.appendChild(foot);
    return card;
  }

  function stateCard(title, text, opts) {
    opts = opts || {};
    var c = el("div", "state-card" + (opts.error ? " error" : ""));
    c.appendChild(el("h2", null, title));
    if (text) c.appendChild(el("p", null, text));
    if (opts.reset) {
      var b = el("button", "btn", "Reset filters");
      b.type = "button";
      b.addEventListener("click", resetFilters);
      c.appendChild(b);
    }
    return c;
  }

  function renderKpis() {
    var box = $("kpis");
    box.innerHTML = "";
    if (!state.deals.length) { box.hidden = true; return; }
    var deals = state.deals.filter(function (d) { return inDirection(d, state.direction); });
    var miles = deals.map(function (d) { return num(d.milesOneWay); }).filter(function (n) { return n !== null; });
    var wide = deals.filter(function (d) { return availClass(d.availability) === "wide"; }).length;
    var airlines = {};
    deals.forEach(function (d) { var a = str(d.airline); if (a) airlines[a] = true; });
    var totalLabel = state.direction === "return" ? "Return deals" :
      state.direction === "both" ? "Total deals, both directions" : "Outbound deals";
    var items = [
      [String(deals.length), totalLabel],
      [miles.length ? Math.min.apply(null, miles).toLocaleString("en-US") : "—", "Lowest one-way miles"],
      [String(wide), "Wide availability"],
      [String(Object.keys(airlines).length), "Airlines covered"],
    ];
    items.forEach(function (it) {
      var k = el("div", "kpi");
      k.appendChild(el("span", "kpi-value", it[0]));
      k.appendChild(el("span", "kpi-label", it[1]));
      box.appendChild(k);
    });
    box.hidden = false;
  }

  function fillSelect(sel, values, allLabel) {
    var current = sel.value;
    sel.innerHTML = "";
    var o = el("option", null, allLabel);
    o.value = "all";
    sel.appendChild(o);
    values.forEach(function (v) {
      var op = el("option", null, v);
      op.value = v;
      sel.appendChild(op);
    });
    sel.value = values.indexOf(current) !== -1 ? current : "all";
  }

  function populateDropdowns() {
    var alliances = {}, airlines = {};
    state.deals.forEach(function (d) {
      if (str(d.alliance)) alliances[str(d.alliance)] = true;
      if (str(d.airline)) airlines[str(d.airline)] = true;
    });
    var cmp = function (a, b) { return a.localeCompare(b); };
    fillSelect($("alliance-select"), Object.keys(alliances).sort(cmp), "All Alliances");
    fillSelect($("airline-select"), Object.keys(airlines).sort(cmp), "All Airlines");
  }

  function render() {
    var grid = $("deals-grid");
    grid.innerHTML = "";
    var filtered = isFiltered();
    $("reset-btn").hidden = !filtered;

    if (!state.deals.length) {
      $("controls").hidden = true;
      $("result-count").textContent = "";
      grid.appendChild(stateCard("No deals posted yet", "New business class mileage deals will appear here after the next scan."));
      return;
    }
    $("controls").hidden = false;

    document.querySelectorAll("#direction-toggle .direction-btn").forEach(function (b) {
      var dir = b.dataset.direction;
      var count = state.deals.filter(function (d) { return inDirection(d, dir); }).length;
      b.querySelector(".direction-count").textContent = String(count);
      b.setAttribute("aria-label", b.firstElementChild.textContent + ", " + count + (count === 1 ? " deal" : " deals"));
    });
    renderKpis();

    var list = sortDeals(state.deals.filter(matches));
    var total = state.deals.filter(function (d) { return inDirection(d, state.direction); }).length;
    var noun = state.direction === "return" ? "return" : state.direction === "outbound" ? "outbound" : "deals";
    if (state.direction === "both") {
      $("result-count").textContent = "Showing " + list.length + " of " + total + " deals";
    } else {
      $("result-count").textContent = "Showing " + list.length + " of " + total + " " + noun + (total === 1 ? " deal" : " deals");
    }

    if (!total) {
      var empty = state.direction === "return" ? "No return deals yet." : "No outbound deals yet.";
      grid.appendChild(stateCard(empty, ""));
      return;
    }

    if (!list.length) {
      grid.appendChild(stateCard("No deals match these filters", "Try a different home airport, region, airline, or search.", { reset: true }));
      return;
    }
    list.forEach(function (d) { grid.appendChild(renderCard(d)); });
  }

  function syncPills() {
    document.querySelectorAll("#direction-toggle .direction-btn").forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.direction === state.direction ? "true" : "false");
    });
    document.querySelectorAll("#origin-pills .pill").forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.origin === state.origin ? "true" : "false");
    });
    document.querySelectorAll("#region-pills .pill").forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.region === state.region ? "true" : "false");
    });
  }

  function resetFilters() {
    state.origin = "all";
    state.region = "all";
    state.alliance = "all";
    state.airline = "all";
    state.search = "";
    $("alliance-select").value = "all";
    $("airline-select").value = "all";
    $("search-input").value = "";
    syncPills();
    render();
  }

  function bind() {
    document.querySelectorAll("#direction-toggle .direction-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.direction = b.dataset.direction;
        syncPills();
        render();
      });
    });
    document.querySelectorAll("#origin-pills .pill").forEach(function (b) {
      b.addEventListener("click", function () { state.origin = b.dataset.origin; syncPills(); render(); });
    });
    document.querySelectorAll("#region-pills .pill").forEach(function (b) {
      b.addEventListener("click", function () { state.region = b.dataset.region; syncPills(); render(); });
    });
    $("alliance-select").addEventListener("change", function (e) { state.alliance = e.target.value; render(); });
    $("airline-select").addEventListener("change", function (e) { state.airline = e.target.value; render(); });
    $("sort-select").addEventListener("change", function (e) { state.sort = e.target.value; render(); });
    $("search-input").addEventListener("input", function (e) { state.search = e.target.value; render(); });
    $("reset-btn").addEventListener("click", resetFilters);
  }

  function renderSummary(text) {
    var box = $("summary");
    box.innerHTML = "";
    var raw = str(text) || "Outbound and return business class mileage deals between LAX, PSP, and ONT and Europe and Asia.";
    var lines = raw.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    var ul = null;
    lines.forEach(function (line) {
      if (/^[-•*]\s+/.test(line)) {
        if (!ul) {
          ul = document.createElement("ul");
          box.appendChild(ul);
        }
        var li = document.createElement("li");
        li.textContent = line.replace(/^[-•*]\s+/, "");
        ul.appendChild(li);
      } else {
        ul = null;
        var p = document.createElement("p");
        p.textContent = line;
        box.appendChild(p);
      }
    });
  }

  function showError() {
    renderSummary("Outbound and return business class mileage deals between LAX, PSP, and ONT and Europe and Asia.");
    $("updated").textContent = "Last updated: unavailable";
    $("kpis").hidden = true;
    $("controls").hidden = true;
    var grid = $("deals-grid");
    grid.innerHTML = "";
    grid.appendChild(stateCard("Deals could not be loaded", "Please refresh the page in a few minutes to try again.", { error: true }));
  }

  function load() {
    var url = "./deals.json?t=" + Math.floor(Date.now() / 60000);
    fetch(url, { cache: "no-store" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data || typeof data !== "object") throw new Error("bad data");
        state.deals = Array.isArray(data.deals) ? data.deals.filter(function (d) { return d && typeof d === "object"; }) : [];
        renderSummary(data.summary);
        var when = formatArizona(data.updatedAt);
        $("updated").textContent = when ? "Last updated: " + when : "Last updated: Awaiting first scan";
        renderKpis();
        populateDropdowns();
        render();
      })
      .catch(function () { showError(); });
  }

  function watchStickyFilters() {
    var head = document.querySelector(".controls-head");
    var bar = $("primary-filters");
    var controls = $("controls");
    var mq = window.matchMedia("(max-width: 860px)");
    var queued = false;

    function update() {
      queued = false;
      var stuck = mq.matches && !controls.hidden && head.getBoundingClientRect().bottom <= 0;
      if (!stuck && mq.matches && !controls.hidden) {
        var b = bar.getBoundingClientRect();
        stuck = window.scrollY > 0 && b.top <= 0;
      }
      bar.classList.toggle("is-stuck", !!stuck);
    }

    function schedule() {
      if (!queued) {
        queued = true;
        window.requestAnimationFrame(update);
      }
    }

    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    if (mq.addEventListener) mq.addEventListener("change", schedule);
    update();
  }

  watchStickyFilters();
  bind();
  load();
})();

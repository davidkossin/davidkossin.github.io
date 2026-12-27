(function () {
  "use strict";

  const API_BASE = window.CELEB_API_BASE || "https://celeb-watch.dkossin.workers.dev";
  const POLL_MS = 20000;

  let state = null;
  const pending = new Map(); // pick id -> desired checked, while a save is in flight
  const lastTap = new Map(); // pick id -> timestamp, guards accidental double taps
  let loading = false;

  const $ = (id) => document.getElementById(id);

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function api(path, options = {}) {
    const opts = { ...options, headers: { ...(options.headers || {}) }, cache: "no-store" };
    if (opts.body && typeof opts.body === "object") {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(API_BASE + path, opts);
    let data;
    try {
      data = await res.json();
    } catch {
      data = { error: "Bad response from server." };
    }
    if (!res.ok) {
      const err = new Error(data.error || res.statusText);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function ordinal(n) {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function ranked(players) {
    const order = new Map(players.map((p, i) => [p.id, i]));
    const sorted = [...players].sort((a, b) => b.score - a.score || order.get(a.id) - order.get(b.id));
    const counts = new Map();
    for (const p of sorted) counts.set(p.score, (counts.get(p.score) || 0) + 1);
    let rank = 0;
    let prev = null;
    return sorted.map((p, i) => {
      if (prev === null || p.score !== prev) rank = i + 1;
      prev = p.score;
      const tied = counts.get(p.score) > 1;
      return { ...p, rank, rankLabel: (tied ? "T-" : "") + ordinal(rank) };
    });
  }

  function isTbd(p) {
    return p.status === "tbd" && p.total === 0;
  }

  function formatWhen(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
  }

  function setStatus() {
  }

  function renderScoreboard() {
    const list = $("scoreboard");
    const rows = ranked(state.players);
    const anyPoints = rows.some((p) => p.score > 0);
    list.innerHTML = rows
      .map((p) => {
        return (
          '<li class="score-row' + (anyPoints && p.rank === 1 ? " leader" : "") + '" data-player="' + escapeHtml(p.id) + '">' +
          '<a class="score-link" href="#player-' + escapeHtml(p.id) + '" aria-label="' + escapeHtml(p.name) + ', go to list">' +
          '<span class="player-name">' + escapeHtml(p.name) + "</span>" +
          '<span class="points">' + p.score + "<small>" + (p.score === 1 ? "pt" : "pts") + "</small></span>" +
          "</a>" +
          "</li>"
        );
      })
      .join("");
  }

  const CELEB_DESCRIPTIONS = {
    "Al Pacino": "Film actor",
    "Alan Alda": "Actor, M*A*S*H star",
    "Andrew Young": "Civil rights leader, politician",
    "Angie Dickinson": "Actress, Police Woman star",
    "Anthony Hopkins": "Film actor",
    "Barbara Bain": "Actress, Mission: Impossible star",
    "Barbara Eden": "Actress, I Dream of Jeannie",
    "Berry Gordy": "Motown Records founder",
    "Bill Clinton": "Former U.S. President",
    "Billy Dee Williams": "Actor, Lando Calrissian",
    "Bruce Willis": "Actor, Die Hard star",
    "Buzz Aldrin": "Apollo 11 astronaut",
    "Christopher Lloyd": "Actor, Back to the Future",
    "Chubby Checker": "Singer, The Twist",
    "Chuck Grassley": "U.S. Senator from Iowa",
    "Carol Burnett": "Comedian, Carol Burnett Show",
    "Don King": "Boxing promoter",
    "Donald Trump": "U.S. President",
    "Eric Idle": "Comedian, Monty Python",
    "Herb Alpert": "Trumpeter, A&M Records co-founder",
    "Ian McKellen": "Actor, Gandalf and Magneto",
    "Jack Nicholson": "Actor, The Shining & Chinatown",
    "Joe Biden": "Former U.S. President",
    "John Astin": "Actor, The Addams Family",
    "John Williams": "Film composer",
    "Judi Dench": "British stage and film actress",
    "King Charles": "King of the United Kingdom",
    "Lionel Richie": "Singer-songwriter",
    "Liza Minnelli": "Singer and actress",
    "Mamie Van Doren": "1950s film actress",
    "Marion Ross": "Actress, Happy Days star",
    "Marla Gibbs": "Actress, The Jeffersons star",
    "Mavis Staples": "Soul and gospel singer",
    "Maxine Waters": "U.S. Representative from California",
    "Mitch McConnell": "U.S. Senator from Kentucky",
    "Morgan Freeman": "Film actor",
    "Oscar Robertson": "NBA Hall of Famer",
    "Pat Boone": "1950s pop singer",
    "Raul Castro": "Former Cuban leader",
    "Robert Wagner": "TV and film actor",
    "Rosey Grier": "NFL player and actor",
    "Rupert Murdoch": "Media mogul",
    "Sonia Sanchez": "Poet and activist",
    "Tina Louise": "Actress, Gilligan's Island star",
    "Tippi Hedren": "Actress, The Birds star",
    "Tom Brokaw": "Former NBC News anchor",
    "Vanessa Redgrave": "British stage and film actress",
    "William Shatner": "Actor, Captain Kirk",
    "Willie Nelson": "Country singer-songwriter",
    "Yoko Ono": "Artist and musician",
    "Francis Ford Coppola": "Film director, The Godfather",
    "Jane Fonda": "Actress and activist",
    "Joan Ganz Cooney": "Sesame Street co-creator",
    "José Sarney": "Former President of Brazil",
    "Kim Novak": "Actress, Vertigo star",
    "Louis Farrakhan": "Nation of Islam leader",
    "Neil Diamond": "Singer-songwriter",
    "Noam Chomsky": "Linguist and political commentator",
    "Roman Polanski": "Film director",
    "Ron Paul": "Former U.S. Representative",
  };

  // Verified ages as of January 1, 2027 (deceased entries show age at death)
  const CELEB_AGES = {
    "Al Pacino": { age: 86 },
    "Alan Alda": { age: 90 },
    "Andrew Young": { age: 94 },
    "Angie Dickinson": { age: 95 },
    "Anthony Hopkins": { age: 89 },
    "Barbara Bain": { age: 95 },
    "Barbara Eden": { age: 95 },
    "Berry Gordy": { age: 97 },
    "Bill Clinton": { age: 80 },
    "Billy Dee Williams": { age: 89 },
    "Bruce Willis": { age: 71 },
    "Buzz Aldrin": { age: 96 },
    "Christopher Lloyd": { age: 88 },
    "Chubby Checker": { age: 85 },
    "Chuck Grassley": { age: 93 },
    "Carol Burnett": { age: 93 },
    "Don King": { age: 95 },
    "Donald Trump": { age: 80 },
    "Eric Idle": { age: 83 },
    "Francis Ford Coppola": { age: 87 },
    "Herb Alpert": { age: 91 },
    "Ian McKellen": { age: 87 },
    "Jane Fonda": { age: 89 },
    "Jack Nicholson": { age: 89 },
    "Joan Ganz Cooney": { age: 97 },
    "Joe Biden": { age: 84 },
    "John Astin": { age: 96 },
    "John Williams": { age: 94 },
    "José Sarney": { age: 96 },
    "Judi Dench": { age: 92 },
    "Kim Novak": { age: 93 },
    "King Charles": { age: 78 },
    "Lionel Richie": { age: 77 },
    "Liza Minnelli": { age: 80 },
    "Louis Farrakhan": { age: 93 },
    "Mamie Van Doren": { age: 95 },
    "Marion Ross": { age: 98 },
    "Marla Gibbs": { age: 95 },
    "Mavis Staples": { age: 87 },
    "Maxine Waters": { age: 88 },
    "Mitch McConnell": { age: 84 },
    "Morgan Freeman": { age: 89 },
    "Neil Diamond": { age: 85 },
    "Noam Chomsky": { age: 98 },
    "Oscar Robertson": { age: 88 },
    "Pat Boone": { age: 92 },
    "Raul Castro": { age: 95 },
    "Robert Wagner": { age: 96 },
    "Roman Polanski": { age: 93 },
    "Ron Paul": { age: 91 },
    "Rosey Grier": { age: 94 },
    "Rupert Murdoch": { age: 95 },
    "Sonia Sanchez": { age: 92 },
    "Tina Louise": { age: 92 },
    "Tippi Hedren": { age: 96 },
    "Tom Brokaw": { age: 86 },
    "Vanessa Redgrave": { age: 89 },
    "William Shatner": { age: 95 },
    "Willie Nelson": { age: 93 },
    "Yoko Ono": { age: 93 },
  };

  const CHECK_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4.5 12.5l5 5 10-11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function renderLists() {
    const grid = $("lists-grid");
    grid.innerHTML = state.players
      .map((p) => {
        const tbd = isTbd(p);
        const badge = tbd ? "TBD" : p.score + " / " + p.total;
        let body;
        if (tbd) {
          body = '<p class="tbd-note">2027 picks coming soon (TBD)</p>';
        } else {
          const rows = p.picks
            .map((k) => {
              const ageInfo = CELEB_AGES[k.name];
              const isDeceased = Boolean(k.checked || (ageInfo && ageInfo.deceased));
              const ageBadge = ageInfo
                ? isDeceased
                  ? '<span class="celeb-age deceased">' + ageInfo.age + " · deceased</span>"
                  : '<span class="celeb-age" title="Age on Jan 1, 2027">' + ageInfo.age + "</span>"
                : isDeceased
                  ? '<span class="celeb-age deceased">deceased</span>'
                  : "";
              const desc = CELEB_DESCRIPTIONS[k.name]
                ? '<span class="celeb-desc">' + escapeHtml(CELEB_DESCRIPTIONS[k.name]) + "</span>"
                : "";
              const busy = pending.has(k.id) ? ' aria-busy="true"' : "";
              return (
                '<tr class="' + (k.checked ? "checked" : "") + '" data-pick="' + k.id + '">' +
                '<td class="celeb-name"><span class="celeb-title">' + escapeHtml(k.name) + ageBadge + "</span>" + desc + "</td>" +
                '<td class="check-col"><button type="button" class="check-btn" role="checkbox" aria-checked="' + (k.checked ? "true" : "false") + '"' + busy +
                ' data-pick="' + k.id + '" aria-label="' + escapeHtml(k.name + ", " + p.name + "'s list") + '">' +
                '<span class="box" aria-hidden="true"></span>' + CHECK_SVG +
                "</button></td></tr>"
              );
            })
            .join("");
          body =
            '<table class="pick-table"><thead class="visually-hidden"><tr><th scope="col">Name</th><th scope="col" class="check-col">Checked</th></tr></thead><tbody>' +
            rows +
            "</tbody></table>";
        }
        return (
          '<article class="panel list-card" id="player-' + escapeHtml(p.id) + '" tabindex="-1" aria-labelledby="list-heading-' + escapeHtml(p.id) + '">' +
          '<div class="list-head"><h3 id="list-heading-' + escapeHtml(p.id) + '">' + escapeHtml(p.name) + "</h3>" +
          '<span class="score-badge">' + badge + "</span></div>" +
          body +
          "</article>"
        );
      })
      .join("");
  }

  function render() {
    if (!state) return;
    renderScoreboard();
    renderLists();
  }

  function findPick(id) {
    for (const p of state.players) {
      const k = p.picks.find((x) => x.id === id);
      if (k) return { player: p, pick: k };
    }
    return null;
  }

  function recompute(player) {
    player.score = player.picks.filter((k) => k.checked).length;
  }

  // Apply in-flight optimistic values on top of a server state.
  function applyPending(next) {
    for (const p of next.players) {
      for (const k of p.picks) {
        if (pending.has(k.id)) k.checked = pending.get(k.id);
      }
      recompute(p);
    }
    return next;
  }

  async function refresh(manual) {
    if (loading) return;
    loading = true;
    if (manual) setStatus("Refreshing…");
    try {
      const data = await api("/api/state");
      state = applyPending(data);
      render();
      const t = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date());
      setStatus("Live · updated " + t, "ok");
    } catch (err) {
      setStatus("Could not sync. Tap Refresh to try again.", "error");
    } finally {
      loading = false;
    }
  }

  let toastTimer = null;
  function toast(msg) {
    let el = document.querySelector(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      el.setAttribute("role", "alert");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 4000);
  }

  async function toggle(id) {
    if (!state || pending.has(id)) return;
    const now = Date.now();
    if (now - (lastTap.get(id) || 0) < 350) return;
    lastTap.set(id, now);

    const found = findPick(id);
    if (!found) return;
    const before = { checked: found.pick.checked, checked_at: found.pick.checked_at };
    const next = !found.pick.checked;

    pending.set(id, next);
    found.pick.checked = next;
    found.pick.checked_at = next ? new Date().toISOString() : null;
    recompute(found.player);
    render();
    const btn = document.querySelector('.check-btn[data-pick="' + id + '"]');
    if (btn) btn.focus({ preventScroll: true });

    try {
      const data = await api("/api/toggle", { method: "POST", body: { pick_id: id, checked: next } });
      pending.delete(id);
      state = applyPending(data);
      render();
      const t = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date());
      setStatus("Live · updated " + t, "ok");
    } catch (err) {
      pending.delete(id);
      const again = findPick(id);
      if (again) {
        again.pick.checked = before.checked;
        again.pick.checked_at = before.checked_at;
        recompute(again.player);
      }
      render();
      setStatus("Save failed.", "error");
      toast("Could not save that checkmark. It was changed back.");
    }
    const refocus = document.querySelector('.check-btn[data-pick="' + id + '"]');
    if (refocus && document.activeElement === document.body) refocus.focus({ preventScroll: true });
  }


  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let highlightTimer = null;
  function jumpToPlayer(hash, updateUrl) {
    if (!hash || hash.indexOf("#player-") !== 0) return false;
    const card = document.getElementById(hash.slice(1));
    if (!card) return false;
    card.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
    document.querySelectorAll(".list-card.jump-highlight").forEach((el) => el.classList.remove("jump-highlight"));
    void card.offsetWidth;
    card.classList.add("jump-highlight");
    clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => card.classList.remove("jump-highlight"), 1800);
    if (updateUrl && history.replaceState) history.replaceState(null, "", hash);
    try { card.focus({ preventScroll: true }); } catch (_) {}
    return true;
  }

  document.addEventListener("click", (e) => {
    const link = e.target.closest && e.target.closest("a.score-link");
    if (!link) return;
    if (jumpToPlayer(link.getAttribute("href"), true)) e.preventDefault();
  });

  document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest(".check-btn");
    if (btn) toggle(Number(btn.dataset.pick));
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh(false);
  });

  setInterval(() => {
    if (!document.hidden) refresh(false);
  }, POLL_MS);

  refresh(false);
})();

// The Death recap pop-up: builds recaps from the combat feed, shows the card when you die, and
// shares each recap on the plugin's channel for the Last death window.
"use strict";
(function () {
  const R = window.deathRecap;
  const CH = "darkharasho.death-recap";
  const PLUGIN = "darkharasho.death-recap";
  const W = 1100, H = 420;
  const $ = id => document.getElementById(id);
  const esc = s => (axidps.esc ? axidps.esc(String(s)) : String(s));
  const fmt = n => (axidps.fmt ? axidps.fmt(n) : String(n));
  const canPop = typeof axidps.window.show === "function";

  let settings = {before: 10, modes: "All modes", stay: "Until respawn"};
  let game = null;
  let showing = false;
  let forDeath = false;      // the card on screen is for a death (not brought back by the hotkey)
  let popupOn = true;        // the player allows the pop-up (Windows tab)
  let flushTimer = 0;
  let stayTimer = 0, outTimer = 0;
  const tracker = R.create({before: settings.before});

  // ---- size: drawn at W x H, scaled to the screen (about 43% of its width, at most 1000 px) -----
  // axidps caps a window at 1000 px wide, so the card never scales past that (on 2560 px and wider
  // screens it would be 1100 and lose its right edge).
  const MAX_W = 1000;
  function scale() {
    const sw = game && game.screen && game.screen.w ? game.screen.w : 1920;
    return Math.min(MAX_W / W, Math.max(0.55, (sw * 0.43) / W));
  }
  function fit() {
    const s = scale();
    $("stage").style.transform = `scale(${s})`;
    $("size").style.width = Math.round(W * s) + "px";
    $("size").style.height = Math.round(H * s) + "px";
  }

  // ---- drawing --------------------------------------------------------------------------------
  const COLOURS = ["#f2a03d", "#c98ee0", "#9aa1ab", "#ecdfc6"];
  function colourOf(src, i) { return src.condi ? "#9a6be0" : COLOURS[i % COLOURS.length]; }

  // A fall's emblem: someone tumbling head first, limbs everywhere, with speed lines above.
  // Plain shapes only (no filters: Servo draws those differently).
  const FALLER = `<svg class="faller" viewBox="0 0 70 70" fill="none" stroke="#f2a03d" stroke-linecap="round"
    stroke-linejoin="round"><g stroke-width="2" opacity=".55"><path d="M10 10v12M18 3v9M54 2v10M61 12v10"/></g>
    <g transform="rotate(-14 35 36)" stroke-width="4.5"><circle cx="35" cy="58" r="6.5" fill="#f2a03d" stroke="none"/>
    <path d="M35 49V33M35 33l-9-10-3-11M35 33l10-9 7-8M35 46l-11-3-8-9M35 46l11 1 7 7"/></g></svg>`;
  function emblem(r) {
    const C = 2 * Math.PI * 52;
    let off = 0, arcs = "";
    r.sources.slice(0, 4).forEach((s, i) => {
      const len = Math.max(0, s.share * C - 3);
      arcs += `<circle cx="70" cy="70" r="52" fill="none" stroke="${colourOf(s, i)}" stroke-width="8" ` +
        `stroke-dasharray="${len.toFixed(1)} ${C.toFixed(1)}" stroke-dashoffset="${(-off).toFixed(1)}" transform="rotate(-90 70 70)"/>`;
      off += s.share * C;
    });
    // The emblem is whoever the headline names: the biggest contributor.
    const who = r.credit || r.killer;
    const name = who ? who.name : (r.sources[0] && !r.sources[0].condi ? r.sources[0].name : "");
    // Only another player has a spec icon; an NPC or the world gets its initial.
    const icon = who && who.player && axidps.specIcon ? axidps.specIcon(name) : "";
    // The SVG is sharp at this size; axidps before 1.0.13 has only the small PNG, so fall back to it.
    const svg = icon ? icon.replace(/\.png$/, ".svg") : "";
    return `<svg viewBox="0 0 140 140"><circle cx="70" cy="70" r="62" fill="#120709" stroke="#ecdfc6" stroke-width="3"/>${arcs}</svg>` +
      (icon ? `<img src="${esc(svg)}" data-png="${esc(icon)}" alt="">` : (r.fall ? FALLER : `<div class="glyph">${esc((name || "?").charAt(0))}</div>`));
  }

  // A pin's circle is wider than its line: one at either end of the trail is pulled in to fit.
  const MIN_PIN = 0.012, MAX_PIN = 0.985;
  function ticks(r) {
    const max = Math.max(1, ...r.buckets.map(b => b.strike + b.condi));
    const cols = r.buckets.map(b => {
      const hs = (b.strike / max) * 100, hc = (b.condi / max) * 100;
      const min = b.strike + b.condi > 0 ? 6 : 3;
      return `<div class="col${b.downed ? " d" : ""}"><i class="c" style="height:${hc.toFixed(1)}%"></i>` +
        `<i style="height:${Math.max(hs, hc > 0 ? 0 : min).toFixed(1)}%"></i></div>`;
    }).join("");
    // Pins: a label close to the one before it drops a row, and late ones read leftward.
    let lastPos = -1, low = false;
    const pins = r.moments.map(m => {
      low = m.pos - lastPos < 0.22 ? !low : false;
      lastPos = m.pos;
      const glyph = m.kind === "down" ? "✕" : m.kind === "strip" ? "S" : m.kind === "cc" ? "!" : "·";
      const cls = ["mark", m.kind === "down" ? "down" : "", low ? "lo" : "", m.pos > 0.72 ? "flip" : ""].join(" ");
      return `<div class="${cls}" style="left:${(Math.min(MAX_PIN, Math.max(MIN_PIN, m.pos)) * 100).toFixed(1)}%"><b>${glyph}</b><span>${esc(m.text)}</span></div>`;
    }).join("");
    return cols + pins;
  }

  // Pins are laid out once their labels can be measured: each takes the first row, reading
  // rightward or else leftward, where its label covers no other label, circle or pin line.
  const PIN_ROWS = [-30, -4, 22];
  const GAP = 6;
  function placePins() {
    const marks = [...$("ticks").querySelectorAll(".mark")];
    const W = $("ticks").offsetWidth;
    if (!marks.length || !W) return; // not measurable: keep the classes ticks() gave them
    const placed = []; // {row, x0, x1} boxes, plus each pin's line in the rows below it
    const free = (row, x0, x1) => !placed.some(b => b.row === row && x0 < b.x1 + GAP && x1 > b.x0 - GAP);
    for (const m of marks) {
      const x = m.offsetLeft, w = m.querySelector("span").offsetWidth;
      const right = [x + 14, x + 14 + w], left = [x - 14 - w, x - 14];
      const sides = x + 14 + w <= W ? [right, left] : [left, right];
      let pick = null;
      for (let row = 0; row < PIN_ROWS.length && !pick; row++) {
        if (!free(row, x - 11, x + 7)) continue; // its circle
        for (const [a, b] of sides) {
          if (a >= 0 && b <= W && free(row, a, b)) { pick = {row, a, b, flip: a < x}; break; }
        }
      }
      // Nowhere clear: the row with the least overlap is the last one; read it inward.
      if (!pick) pick = {row: PIN_ROWS.length - 1, a: sides[0][0], b: sides[0][1], flip: sides[0][0] < x};
      m.classList.remove("lo", "flip");
      if (pick.flip) m.classList.add("flip");
      m.style.top = PIN_ROWS[pick.row] + "px";
      placed.push({row: pick.row, x0: pick.a, x1: pick.b}, {row: pick.row, x0: x - 11, x1: x + 7});
      for (let row = pick.row + 1; row < PIN_ROWS.length; row++) placed.push({row, x0: x - 1, x1: x + 1});
    }
  }

  function who(r) {
    return r.sources.slice(0, 3).map((s, i) =>
      `<div style="color:${colourOf(s, i)}"><span class="dot">${s.condi ? "~" : s.count}</span>` +
      `${esc(s.condi ? s.name : s.count > 1 ? s.name + "s" : s.name)} <em>${Math.round(s.share * 100)}%</em></div>`).join("");
  }

  function draw(r) {
    const d = R.describe(r, fmt);
    $("emb").innerHTML = emblem(r);
    const img = $("emb").querySelector("img");
    if (img) img.addEventListener("error", () => { if (img.src.endsWith(".svg")) img.src = img.dataset.png; }, {once: true});
    $("felled").textContent = d.headline;
    $("blow").innerHTML = !d.blow ? "" : esc(d.blow.lead) + (d.blow.value ? ` <strong>${esc(d.blow.value)}</strong>` : "");
    $("sub").textContent = d.sub;
    $("ticks").innerHTML = ticks(r);
    placePins();
    $("from").textContent = `${Math.round((r.span.end - r.span.start) / 1000)} seconds before`;
    $("who").innerHTML = who(r);
    $("missed").textContent = r.missed ? "Some combat events were missed." : "";
  }

  // ---- showing and clearing -------------------------------------------------------------------
  function modeOk() {
    const mode = game && game.mode;
    if (settings.modes === "WvW only") return mode === "wvw";
    if (settings.modes === "WvW and PvP") return mode === "wvw" || mode === "pvp";
    return true;
  }
  function stayMs() {
    const m = /^(\d+) seconds$/.exec(settings.stay || "");
    return m ? Number(m[1]) * 1000 : 0;
  }
  // The pop-up can't show (an older axidps, or switched off): the Last death window instead.
  const popupUsable = () => canPop && popupOn;
  function show(r, death) {
    clearTimeout(stayTimer); clearTimeout(outTimer);
    fit();
    draw(r);
    const st = $("stage");
    st.classList.remove("in", "out");
    void st.offsetWidth; // restart the sweep
    st.classList.add("in");
    showing = true;
    forDeath = !!death;
    if (popupUsable()) axidps.window.show();
    else if (death && axidps.toast) axidps.toast(R.describe(r, fmt).headline, "bad");
    const ms = stayMs();
    if (ms) stayTimer = setTimeout(clear, ms);
  }
  function clear() {
    if (!showing) return;
    showing = false;
    forDeath = false;
    clearTimeout(stayTimer);
    const st = $("stage");
    st.classList.remove("in");
    st.classList.add("out");
    outTimer = setTimeout(() => {
      st.classList.remove("out");
      if (canPop) axidps.window.hide();
    }, 400);
  }
  function share(r) { if (r && axidps.send) axidps.send(CH, {kind: "recap", recap: r}); }

  // ---- events ---------------------------------------------------------------------------------
  axidps.on("settings", s => {
    settings = Object.assign(settings, s || {});
    tracker.setBefore(settings.before);
  });
  axidps.on("game", g => {
    game = g;
    if (showing && g && g.in_world === false) clear();
    fit();
  });
  function recapped(r) {
    if (!r) return;
    share(r);
    if (modeOk()) show(r, true);
  }
  axidps.on("combat", batch => {
    const before = tracker.state();
    recapped(tracker.push(batch));
    // Back up after the death this card is for: it clears. A card the hotkey brought back stays.
    if (showing && forDeath && before === "dead" && tracker.state() === "up") clear();
    // A death waits a moment for its killing blow; if no batch comes, build it anyway.
    clearTimeout(flushTimer);
    if (tracker.pending()) flushTimer = setTimeout(() => recapped(tracker.flush()), 700);
  });
  // The host hides a pop-up on its own only when the page loads, so only the switch matters here.
  axidps.on("popup", p => { popupOn = !(p && p.on === false); });
  axidps.on("hotkey", h => {
    if (!h || h.id !== "show-last") return;
    const r = tracker.last();
    if (!popupUsable()) { if (typeof axidps.window.toggle === "function") axidps.window.toggle("last"); return; }
    if (showing) clear();
    else if (r) show(r, false);
    else if (axidps.toast) axidps.toast("No death yet this session.");
  });
  axidps.on("channel", m => {
    // Only this plugin's own Last death window may ask.
    if (m && m.channel === CH && m.from === PLUGIN && m.data && m.data.kind === "ask") share(tracker.last());
  });
  axidps.ready(() => {
    if (!(axidps.events || []).includes("combat")) {
      $("felled").textContent = "Needs a newer axidps";
    }
    fit();
  });
  // A test page can hand a recap straight in (dev only: nothing in axidps sends this).
  window.__showRecap = show;
})();

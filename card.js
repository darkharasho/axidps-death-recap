// The Death recap pop-up: builds recaps from the combat feed, shows the card when you die, and
// shares each recap on the plugin's channel for the Last death window.
"use strict";
(function () {
  const R = window.deathRecap;
  const CH = "darkharasho.death-recap";
  const W = 1100, H = 420;
  const $ = id => document.getElementById(id);
  const esc = s => (axidps.esc ? axidps.esc(String(s)) : String(s));
  const fmt = n => (axidps.fmt ? axidps.fmt(n) : String(n));
  const canPop = typeof axidps.window.show === "function";

  let settings = {before: 10, modes: "All modes", stay: "Until respawn"};
  let game = null;
  let showing = false;
  let stayTimer = 0, outTimer = 0;
  const tracker = R.create({before: settings.before});

  // ---- size: drawn at W x H, scaled to the screen (about 43% of its width, never larger) -----
  function scale() {
    const sw = game && game.screen && game.screen.w ? game.screen.w : 1920;
    return Math.min(1, Math.max(0.55, (sw * 0.43) / W));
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

  function emblem(r) {
    const C = 2 * Math.PI * 52;
    let off = 0, arcs = "";
    r.sources.slice(0, 4).forEach((s, i) => {
      const len = Math.max(0, s.share * C - 3);
      arcs += `<circle cx="70" cy="70" r="52" fill="none" stroke="${colourOf(s, i)}" stroke-width="8" ` +
        `stroke-dasharray="${len.toFixed(1)} ${C.toFixed(1)}" stroke-dashoffset="${(-off).toFixed(1)}" transform="rotate(-90 70 70)"/>`;
      off += s.share * C;
    });
    const name = r.killer ? r.killer.name : (r.sources[0] && !r.sources[0].condi ? r.sources[0].name : "");
    const icon = name && axidps.specIcon ? axidps.specIcon(name) : "";
    return `<svg viewBox="0 0 140 140"><circle cx="70" cy="70" r="62" fill="#120709" stroke="#ecdfc6" stroke-width="3"/>${arcs}</svg>` +
      (icon ? `<img src="${esc(icon)}" alt="">` : `<div class="glyph">${esc((name || "?").charAt(0))}</div>`);
  }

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
      return `<div class="${cls}" style="left:${(m.pos * 100).toFixed(1)}%"><b>${glyph}</b><span>${esc(m.text)}</span></div>`;
    }).join("");
    return cols + pins;
  }

  function who(r) {
    return r.sources.slice(0, 3).map((s, i) =>
      `<div style="color:${colourOf(s, i)}"><span class="dot">${s.condi ? "~" : s.count}</span>` +
      `${esc(s.condi ? s.name : s.count > 1 ? s.name + "s" : s.name)} <em>${Math.round(s.share * 100)}%</em></div>`).join("");
  }

  function draw(r) {
    const d = R.describe(r, fmt);
    $("emb").innerHTML = emblem(r);
    $("felled").textContent = d.headline;
    $("blow").innerHTML = d.blow ? `${esc(d.blow.lead)} <strong>${esc(d.blow.value)}</strong>` : "";
    $("sub").textContent = d.sub;
    $("ticks").innerHTML = ticks(r);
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
  function show(r) {
    clearTimeout(stayTimer); clearTimeout(outTimer);
    fit();
    draw(r);
    const st = $("stage");
    st.classList.remove("in", "out");
    void st.offsetWidth; // restart the sweep
    st.classList.add("in");
    showing = true;
    if (canPop) axidps.window.show();
    else if (axidps.toast) axidps.toast(R.describe(r, fmt).headline, "bad");
    const ms = stayMs();
    if (ms) stayTimer = setTimeout(clear, ms);
  }
  function clear() {
    if (!showing) return;
    showing = false;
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
  axidps.on("combat", batch => {
    const r = tracker.push(batch);
    if (r) {
      share(r);
      if (modeOk()) show(r);
    } else if (showing && tracker.state() === "up") clear();
  });
  axidps.on("hotkey", h => {
    if (!h || h.id !== "show-last") return;
    const r = tracker.last();
    if (!canPop) { if (typeof axidps.window.toggle === "function") axidps.window.toggle("last"); return; }
    if (showing) clear();
    else if (r) show(r);
    else if (axidps.toast) axidps.toast("No death yet this session.");
  });
  axidps.on("channel", m => {
    if (m && m.channel === CH && m.data && m.data.kind === "ask") share(tracker.last());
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

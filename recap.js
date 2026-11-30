// Death recap: what killed you, built from axidps's combat feed (pure, tested with node).
// Loaded in a page it sets `deathRecap`; under node it is the module's export.
(function (root) {
  "use strict";

  const PROF = ["", "Guardian", "Warrior", "Engineer", "Ranger", "Thief", "Elementalist", "Mesmer",
    "Necromancer", "Revenant"];
  // Boons whose removal by someone else counts as a strip; the first two lead the key moments.
  const BOONS = {1122: "stability", 743: "aegis", 717: "protection", 873: "resolution", 1187: "quickness",
    30328: "alacrity", 740: "might", 725: "fury", 719: "swiftness", 726: "vigor", 718: "regeneration"};
  const KEY_BOONS = [1122, 743];
  const MAX_MOMENTS = 4;
  const NOHEAL_MS = 4000;
  const FINISH_MS = 2000;

  const article = name => (/^[aeiou]/i.test(name) ? "an " : "a ") + name;
  const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

  function create(opts) {
    let beforeMs = Math.max(1, Number(opts && opts.before) || 10) * 1000;
    const agents = new Map();
    const skills = new Map();
    let me = null;
    let buf = [];          // {t, type, src, dst, skill, value, result}
    let tDown = null;
    let st = "up";
    let lastT = 0;
    let missedAt = null;   // core time of the latest batch that lost events
    let latest = null;

    function nameOf(id) {
      let a = agents.get(id);
      if (a && a.master != null && agents.has(a.master)) a = agents.get(a.master);
      if (!a) return "Unknown";
      if (a.kind === "player" || a.kind === "squad") return a.spec || PROF[a.prof] || "Unknown";
      return a.name || "Unknown";
    }
    // The agent a hit counts for: a pet's master.
    function ownerOf(id) {
      const a = agents.get(id);
      return a && a.master != null && agents.has(a.master) ? a.master : id;
    }
    const skillOf = id => skills.get(id) || "";

    function keep(e) {
      if (e.type === "state") return e.src === me;
      if (e.dst !== me) return false;
      if (e.type === "strike") return e.value > 0 || ["down", "kill", "cc"].includes(e.result);
      if (e.type === "condi") return e.value > 0;
      if (e.type === "heal") return e.value > 0;
      if (e.type === "buff_end") return e.src !== 0 && e.src !== me && BOONS[e.skill] !== undefined;
      return false;
    }

    function prune() {
      const from = tDown != null ? tDown - beforeMs : lastT - beforeMs - 1000;
      if (buf.length && buf[0].t < from) buf = buf.filter(e => e.t >= from);
    }

    function build(tDead) {
      const start = (tDown != null ? tDown : tDead) - beforeMs;
      const evs = buf.filter(e => e.t >= start && e.t <= tDead);
      const strikes = evs.filter(e => e.type === "strike" && e.value > 0);
      const condis = evs.filter(e => e.type === "condi");
      const total = strikes.reduce((n, e) => n + e.value, 0) + condis.reduce((n, e) => n + e.value, 0);
      const blow = e => e ? {name: nameOf(e.src), skill: skillOf(e.skill), value: e.value} : null;
      const lastOf = res => [...evs].reverse().find(e => e.type === "strike" && e.result === res) || null;
      let killer = blow(lastOf("kill"));
      const downer = tDown != null ? blow(lastOf("down")) : null;

      // Condition damage: one row, named by its two largest conditions.
      const condiRow = () => {
        if (!condis.length) return null;
        const by = new Map();
        for (const e of condis) by.set(e.skill, (by.get(e.skill) || 0) + e.value);
        const names = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
          .map(([id]) => skillOf(id).toLowerCase() || "conditions");
        const value = condis.reduce((n, e) => n + e.value, 0);
        return {name: cap(names.join(", ")), value, count: new Set(condis.map(e => ownerOf(e.src))).size, condi: true};
      };

      let finishedBy;
      if (killer) finishedBy = article(killer.name);
      else {
        // No killing blow seen: the largest source in the last two seconds.
        const near = evs.filter(e => e.t >= tDead - FINISH_MS);
        const by = new Map();
        for (const e of near.filter(e => e.type === "strike" && e.value > 0)) {
          const k = nameOf(e.src), v = by.get(k) || {value: 0, best: null};
          v.value += e.value;
          if (!v.best || e.value > v.best.value) v.best = e;
          by.set(k, v);
        }
        const top = [...by.entries()].sort((a, b) => b[1].value - a[1].value)[0];
        const condiNear = near.filter(e => e.type === "condi");
        const condiSum = condiNear.reduce((n, e) => n + e.value, 0);
        if (top && top[1].value >= condiSum) {
          killer = blow(top[1].best);
          finishedBy = article(top[0]);
        } else if (condiSum > 0) {
          const by2 = new Map();
          for (const e of condiNear) by2.set(e.skill, (by2.get(e.skill) || 0) + e.value);
          const id = [...by2.entries()].sort((a, b) => b[1] - a[1])[0][0];
          finishedBy = skillOf(id).toLowerCase() || "conditions";
        } else finishedBy = "your fall";
      }

      // Damage by source: strikes by spec (distinct agents counted), conditions as one row.
      const bySrc = new Map();
      for (const e of strikes) {
        const k = nameOf(e.src), v = bySrc.get(k) || {name: k, value: 0, ids: new Set(), condi: false};
        v.value += e.value;
        v.ids.add(ownerOf(e.src));
        bySrc.set(k, v);
      }
      const sources = [...bySrc.values()].map(v => ({name: v.name, value: v.value, count: v.ids.size, condi: false}));
      const cr = condiRow();
      if (cr) sources.push(cr);
      sources.sort((a, b) => b.value - a.value);
      for (const s of sources) s.share = total > 0 ? s.value / total : 0;

      // Per-second damage.
      const n = Math.max(1, Math.ceil((tDead - start) / 1000));
      const buckets = Array.from({length: n}, (_, i) => ({strike: 0, condi: 0,
        downed: tDown != null && start + i * 1000 >= tDown}));
      const at = t => Math.min(n - 1, Math.max(0, Math.floor((t - start) / 1000)));
      for (const e of strikes) buckets[at(e.t)].strike += e.value;
      for (const e of condis) buckets[at(e.t)].condi += e.value;

      // Key moments, most telling first, then shown in time order.
      const pos = t => (tDead > start ? (t - start) / (tDead - start) : 1);
      const cands = [];
      const moment = (t, kind, text, rank) => cands.push({t: tDead - t, pos: pos(t), kind, text, rank, at: t});
      if (tDown != null) moment(tDown, "down", "downed", 0);
      for (const e of evs) {
        if (e.type === "buff_end") {
          moment(e.t, "strip", `${BOONS[e.skill]} stripped by ${article(nameOf(e.src))}`,
            KEY_BOONS.includes(e.skill) ? 1 : 4);
        } else if (e.type === "strike" && e.result === "cc") {
          const sk = skillOf(e.skill);
          moment(e.t, "cc", `crowd control from ${article(nameOf(e.src))}${sk ? ", " + sk : ""}`, 2);
        }
      }
      const until = tDown != null ? tDown : tDead;
      const heals = evs.filter(e => e.type === "heal" && e.t <= until);
      const lastHeal = heals.length ? heals[heals.length - 1].t : start;
      if (until - lastHeal >= NOHEAL_MS) {
        moment(lastHeal, "noheal", `no heals for ${Math.round((until - lastHeal) / 1000)} seconds`, 3);
      }
      const moments = cands.sort((a, b) => a.rank - b.rank || a.at - b.at).slice(0, MAX_MOMENTS)
        .sort((a, b) => a.at - b.at).map(({t, pos: p, kind, text}) => ({t, pos: p, kind, text}));

      return {at: tDead, killer, downer, finishedBy, total, downedMs: tDown != null ? tDead - tDown : 0,
        span: {start, down: tDown, end: tDead}, buckets, sources, moments,
        missed: missedAt != null && missedAt >= start};
    }

    return {
      push(batch) {
        if (!batch || typeof batch !== "object") return null;
        for (const [id, a] of Object.entries(batch.agents || {})) {
          agents.set(Number(id), a);
          if (a && a.me) me = Number(id);
        }
        for (const [id, s] of Object.entries(batch.skills || {})) if (s) skills.set(Number(id), s);
        const events = Array.isArray(batch.events) ? batch.events : [];
        if (batch.missed > 0) missedAt = events.length ? events[0].t : lastT;
        let out = null;
        for (const e of events) {
          if (typeof e.t === "number") lastT = Math.max(lastT, e.t);
          if (me == null || !keep(e)) continue;
          if (e.type === "state") {
            if (e.state === "down") { tDown = e.t; st = "down"; }
            else if (e.state === "up") { tDown = null; st = "up"; }
            else if (e.state === "dead") {
              st = "dead";
              out = latest = build(e.t);
              tDown = null;
            }
            continue;
          }
          buf.push(e);
        }
        prune();
        return out;
      },
      state: () => st,
      last: () => latest,
      setBefore(s) { beforeMs = Math.max(1, Number(s) || 10) * 1000; },
    };
  }

  // The card's words for a recap. `fmt` formats numbers (axidps.fmt in a page).
  function describe(r, fmt) {
    const f = fmt || (n => String(n));
    const secs = ms => Math.max(1, Math.round(ms / 1000));
    const headline = r.finishedBy === "your fall" ? "Defeated" : `Felled by ${r.finishedBy}`;
    const blow = r.killer ? {lead: `${r.killer.skill || "A hit"}, finishing blow`, value: f(r.killer.value)} : null;
    let sub = "";
    if (r.downer) {
      const how = r.downer.skill ? `${article(r.downer.name)}'s ${r.downer.skill}` : article(r.downer.name);
      sub += `Downed by ${how} ${secs(r.downedMs)} seconds earlier. `;
    }
    sub += r.total > 0 ? `${f(r.total)} damage in ${secs(r.span.end - r.span.start)} seconds.`
      : "Nothing hit you that axidps saw.";
    return {headline, blow, sub};
  }

  const api = {create, article, describe, PROF, BOONS};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.deathRecap = api;
})(typeof window !== "undefined" ? window : globalThis);

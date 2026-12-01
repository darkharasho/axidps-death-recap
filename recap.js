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
  // A killing blow can arrive just after the "dead" event: the recap waits for it this long.
  const LATE_KILL_MS = 1000;
  // Core restarted (its clock went back this far): start over.
  const RESTART_MS = 60000;
  // A down or death with no killer and no skill: arcdps (and axidps) name it skill 23288,
  // "Generic Kill". With nobody else hitting you just before, that's a fall.
  const NO_SKILL = 23288;
  // A fall's card is a bit mean about it; picked by the death's time so every window agrees.
  const FALL_HEADLINES = ["Felled by gravity", "The ground won", "Gravity: 1, you: 0", "Forgot to glide",
    "Floor is undefeated", "Splat", "Down you go", "Felled by the floor"];
  const FALL_LINES = [
    "It's not the high speed that did it. It's the suddenly stopping.",
    "Nobody pushed you. axidps checked.",
    "A short trip and a sudden stop.",
    "The floor did all the damage. It usually does.",
    "Next time, try landing.",
    "Bold of you to assume you could fly.",
    "Your glider was right there.",
    "Terminal velocity: reached. Ground: also reached.",
    "That ledge didn't need you to test it.",
    "You have been defeated by a very ordinary hill.",
    "Physics doesn't care how much toughness you have.",
    "The fall was fine. The landing, less so.",
    "Your squad saw that. They all saw that.",
    "Somewhere, a commander is sighing.",
    "Ten out of ten dive. Zero out of ten landing.",
    "Gravity has no cooldown.",
  ];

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
    let pendingDead = null; // the time of a death whose recap waits for the next batch

    const ownerAgent = id => {
      const a = agents.get(id);
      return a && a.master != null && agents.has(a.master) ? agents.get(a.master) : a;
    };
    function nameOf(id) {
      const a = ownerAgent(id);
      if (!a) return "Unknown";
      if (a.kind === "player" || a.kind === "squad") return a.spec || PROF[a.prof] || "Unknown";
      return a.name || "Unknown";
    }
    // Another player (or their pet): named by spec, with a spec icon.
    function isPlayer(id) {
      const a = ownerAgent(id);
      return !!a && (a.kind === "player" || a.kind === "squad") && !a.me;
    }
    // Your own hits on yourself, and hits from nobody: the world (falling, drowning).
    const fromWorld = id => id === 0 || id === me || !agents.has(id);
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
      const from = (tDown != null ? tDown : pendingDead != null ? pendingDead : lastT) - beforeMs - 1000;
      if (buf.length && buf[0].t < from) buf = buf.filter(e => e.t >= from);
    }

    function build(tDead) {
      const start = (tDown != null ? tDown : tDead) - beforeMs;
      const evs = buf.filter(e => e.t >= start && (e.t <= tDead ||
        (e.type === "strike" && e.result === "kill" && e.t <= tDead + LATE_KILL_MS)));
      const strikes = evs.filter(e => e.type === "strike" && e.value > 0);
      const condis = evs.filter(e => e.type === "condi");
      const total = strikes.reduce((n, e) => n + e.value, 0) + condis.reduce((n, e) => n + e.value, 0);
      const blow = e => {
        if (!e) return null;
        if (fromWorld(e.src)) return {name: skillOf(e.skill) || "your fall", skill: skillOf(e.skill), value: e.value, player: false};
        return {name: nameOf(e.src), skill: skillOf(e.skill), value: e.value, player: isPlayer(e.src)};
      };
      // "a Berserker", "a Veteran Guard", or the world's own cause ("falling damage").
      const phrase = (b, src) => fromWorld(src) ? (b.skill ? b.skill.toLowerCase() : "your fall") : article(b.name);
      const lastOf = res => [...evs].reverse().find(e => e.type === "strike" && e.result === res) || null;
      // "Generic Kill" from nobody isn't a blow worth naming: a fall, or bleeding out while downed.
      const generic = e => !!e && fromWorld(e.src) && e.skill === NO_SKILL;
      const rawKill = lastOf("kill"), rawDown = tDown != null ? lastOf("down") : null;
      const downEv = generic(rawDown) ? null : rawDown;
      // Downed by someone, then killed by nobody (the game names it "Downed"): you bled out, and
      // the one who downed you gets the credit.
      const bledOut = !!rawKill && fromWorld(rawKill.src) && tDown != null && !!downEv && !fromWorld(downEv.src);
      const killEv = generic(rawKill) || bledOut ? null : rawKill;
      // A fall: the down (or death) came from nowhere, and nobody else hurt you just before it.
      const fellAt = tDown != null ? tDown : tDead;
      const hurtBy = evs.some(e => (e.type === "strike" || e.type === "condi") && e.value > 0 &&
        !fromWorld(e.src) && e.t >= fellAt - FINISH_MS && e.t <= fellAt);
      const fall = (generic(rawDown) || (tDown == null && generic(rawKill)) ||
        (rawDown == null && tDown != null && generic(rawKill))) && !downEv && !hurtBy;
      let killer = fall ? null : blow(killEv);
      const downer = fall ? null : blow(downEv);

      // Condition damage: one row, named by its two largest conditions.
      const condiRow = list => {
        if (!list.length) return null;
        const by = new Map();
        for (const e of list) by.set(e.skill, (by.get(e.skill) || 0) + e.value);
        const names = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
          .map(([id]) => skillOf(id).toLowerCase() || "conditions");
        const value = list.reduce((n, e) => n + e.value, 0);
        return {name: cap(names.join(", ")), value, count: new Set(list.map(e => ownerOf(e.src))).size, condi: true};
      };

      let finishedBy;
      if (fall) finishedBy = "the ground";
      else if (bledOut) finishedBy = phrase(downer, downEv.src);
      else if (killer) finishedBy = phrase(killer, killEv.src);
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
          finishedBy = phrase(killer, top[1].best.src);
        } else if (condiSum > 0) {
          const by2 = new Map();
          for (const e of condiNear) by2.set(e.skill, (by2.get(e.skill) || 0) + e.value);
          const id = [...by2.entries()].sort((a, b) => b[1] - a[1])[0][0];
          finishedBy = skillOf(id).toLowerCase() || "conditions";
        } else if (downer && downEv) finishedBy = phrase(downer, downEv.src); // bled out
        else finishedBy = "your fall";
      }

      // The headline credits whoever did the most damage (strikes and their conditions, pets for
      // their master, grouped by spec like the sources below), so it names a class whenever one
      // hurt you. If you were downed, only the lead-up to the down counts: that's the fight you
      // lost, not what landed while you lay there. Only damage from nobody at all leaves the old
      // cause (a skill, a condition).
      let credit = null;
      if (!fall) {
        const tally = upTo => {
          const by = new Map();
          for (const e of strikes.concat(condis)) {
            if (fromWorld(e.src) || e.t > upTo) continue;
            const k = nameOf(e.src), v = by.get(k) || {name: k, value: 0, player: isPlayer(e.src)};
            v.value += e.value;
            by.set(k, v);
          }
          return [...by.values()].sort((a, b) => b.value - a.value)[0] || null;
        };
        credit = (tDown != null && tally(tDown)) || tally(Infinity);
        if (credit) finishedBy = article(credit.name);
      }

      // Damage by source: strikes by spec (distinct agents counted), conditions as one row. Like
      // the headline, only the lead-up to the down counts (unless nothing hit you before it), so
      // the shares agree with who the card says felled you.
      const cut = tDown != null && strikes.concat(condis).some(e => e.t <= tDown) ? tDown : Infinity;
      const leadStrikes = strikes.filter(e => e.t <= cut), leadCondis = condis.filter(e => e.t <= cut);
      const leadTotal = leadStrikes.concat(leadCondis).reduce((n, e) => n + e.value, 0);
      const bySrc = new Map();
      for (const e of leadStrikes) {
        const k = nameOf(e.src), v = bySrc.get(k) || {name: k, value: 0, ids: new Set(), condi: false};
        v.value += e.value;
        v.ids.add(ownerOf(e.src));
        bySrc.set(k, v);
      }
      const sources = [...bySrc.values()].map(v => ({name: v.name, value: v.value, count: v.ids.size, condi: false}));
      const cr = condiRow(leadCondis);
      if (cr) sources.push(cr);
      sources.sort((a, b) => b.value - a.value);
      for (const s of sources) s.share = leadTotal > 0 ? s.value / leadTotal : 0;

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
      if (!fall && until - lastHeal >= NOHEAL_MS) {
        moment(lastHeal, "noheal", `no heals for ${Math.round((until - lastHeal) / 1000)} seconds`, 3);
      }
      const moments = cands.sort((a, b) => a.rank - b.rank || a.at - b.at).slice(0, MAX_MOMENTS)
        .sort((a, b) => a.at - b.at).map(({t, pos: p, kind, text}) => ({t, pos: p, kind, text}));

      return {at: tDead, killer, downer, credit, finishedBy, fall, bledOut, total, leadTotal, downedMs: tDown != null ? tDead - tDown : 0,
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
        // A death from an earlier batch: this batch may hold its killing blow.
        const waiting = pendingDead;
        for (const e of events) {
          if (typeof e.t === "number") {
            if (e.t < lastT - RESTART_MS) { buf = []; tDown = null; pendingDead = null; st = "up"; lastT = e.t; }
            lastT = Math.max(lastT, e.t);
          }
          if (me == null || !keep(e)) continue;
          if (e.type === "state") {
            if (e.state === "down") { tDown = e.t; st = "down"; }
            else if (e.state === "up") {
              if (pendingDead != null) out = this.flush();
              tDown = null; st = "up";
            } else if (e.state === "dead") {
              if (pendingDead != null) out = this.flush();
              st = "dead";
              pendingDead = e.t;
            }
            continue;
          }
          buf.push(e);
        }
        if (waiting != null && pendingDead === waiting) out = this.flush();
        prune();
        return out;
      },
      // Build a waiting death's recap now (the page calls this when no batch came for a moment).
      flush() {
        if (pendingDead == null) return null;
        const r = latest = build(pendingDead);
        pendingDead = null;
        tDown = null;
        return r;
      },
      pending: () => pendingDead != null,
      state: () => st,
      last: () => latest,
      setBefore(s) { beforeMs = Math.max(1, Number(s) || 10) * 1000; },
    };
  }

  // The card's words for a recap. `fmt` formats numbers (axidps.fmt in a page).
  function describe(r, fmt) {
    const f = fmt || (n => String(n));
    const secs = ms => Math.max(1, Math.round(ms / 1000));
    if (r.fall) {
      const i = Math.abs(Math.floor(Number(r.at) || 0));
      const tail = r.total > 0 ? ` ${f(r.total)} damage in ${secs(r.span.end - r.span.start)} seconds.` : "";
      return {headline: FALL_HEADLINES[i % FALL_HEADLINES.length], blow: {value: "", lead: "Hit the ground"},
        sub: FALL_LINES[(i >> 3) % FALL_LINES.length] + tail};
    }
    const headline = r.finishedBy === "your fall" ? "Defeated" : `Felled by ${r.finishedBy}`;
    // A finisher (a stomp) does no damage: no number, and the game's "Generic Kill" isn't worth naming.
    const k = r.killer;
    const finisher = k && !(k.value > 0);
    // The headline names the biggest contributor; a finisher who isn't them is named here.
    const by = k && k.player && r.credit && r.credit.name !== k.name ? article(k.name) : "";
    const blow = r.bledOut ? {value: "", lead: "Bled out while downed"} : !k ? null
      : finisher ? {value: "", lead: by ? `Finished off by ${by}` : r.downer ? "Finished off while downed" : "Finishing blow"}
      : {value: f(k.value), lead: (k.skill && k.skill !== k.name ? `${k.skill}${by ? " from " + by : ""}, finishing blow`
        : by ? `Finishing blow from ${by}` : "Finishing blow")};
    let sub = "";
    if (r.downer) {
      const how = r.downer.skill ? `${article(r.downer.name)}'s ${r.downer.skill}` : article(r.downer.name);
      sub += `Downed by ${how} ${secs(r.downedMs)} seconds earlier. `;
    }
    // After a down, count what led to it, like the headline and the shares; hits on the downed
    // body would make the finisher look like the biggest threat.
    const lead = r.span.down != null && r.leadTotal != null;
    const dmg = lead ? r.leadTotal : r.total;
    sub += dmg > 0 ? (lead ? `${f(dmg)} damage in the ${secs(r.span.down - r.span.start)} seconds before going down.`
      : `${f(dmg)} damage in ${secs(r.span.end - r.span.start)} seconds.`)
      : r.total > 0 ? "" : "Nothing hit you that axidps saw.";
    return {headline, blow, sub: sub.trim()};
  }

  const api = {create, article, describe, PROF, BOONS, FALL_HEADLINES, FALL_LINES};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.deathRecap = api;
})(typeof window !== "undefined" ? window : globalThis);

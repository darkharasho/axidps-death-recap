const test = require("node:test");
const assert = require("node:assert");
const R = require("./recap.js");

// Agents: you (1), enemies by spec, a pet of the Reaper 22.
const AGENTS = {
  1: {kind: "squad", name: "You", account: ":you.1", prof: 1, elite: 62, spec: "Firebrand", group: 1, me: true},
  20: {kind: "player", team: 5, prof: 2, elite: 18, spec: "Berserker"},
  21: {kind: "player", team: 5, prof: 2, elite: 61, spec: "Spellbreaker"},
  22: {kind: "player", team: 5, prof: 8, elite: 34, spec: "Reaper"},
  23: {kind: "player", team: 5, prof: 8, elite: 34, spec: "Reaper"},
  30: {kind: "npc", species: 1, name: "Jagged Horror", master: 22},
};
const SKILLS = {1: "Greatsword Swing", 2: "Arc Divider", 3: "Ravenous Swarm", 4: "Disrupting Stab",
  736: "Bleeding", 737: "Burning", 1122: "Stability", 743: "Aegis", 718: "Regeneration"};
let seq = 0;
const ev = (t, type, src, dst, extra) => Object.assign({seq: ++seq, t, type, src, dst}, extra);
const hit = (t, src, value, skill = 1, result = "normal") => ev(t, "strike", src, 1, {skill, value, result});
const condi = (t, src, value, skill = 736) => ev(t, "condi", src, 1, {skill, value, barrier: 0});
const state = (t, s) => ev(t, "state", 1, 0, {state: s});
const batch = (events, missed = 0) => ({events, agents: AGENTS, skills: SKILLS, missed});
function run(events, opts = {}) {
  const tr = R.create(Object.assign({before: 10}, opts));
  let out = null;
  for (const e of events) { const r = tr.push(batch([e])); if (r) out = r; }
  return tr.flush() || out;
}

test("normal_death", () => {
  const r = run([hit(1000, 20, 1200), hit(2000, 22, 3000, 3), hit(3000, 22, 900, 3, "down"),
    state(3000, "down"), hit(8000, 20, 8412, 2, "kill"), state(8000, "dead")]);
  assert.ok(r);
  assert.deepStrictEqual(r.killer, {name: "Berserker", skill: "Arc Divider", value: 8412, player: true});
  assert.deepStrictEqual(r.downer, {name: "Reaper", skill: "Ravenous Swarm", value: 900, player: true});
  assert.strictEqual(r.finishedBy, "a Reaper", "the Reaper did most before the down; the Berserker hit a downed body");
  assert.strictEqual(r.downedMs, 5000);
  assert.strictEqual(r.total, 1200 + 3000 + 900 + 8412);
  assert.deepStrictEqual(r.span, {start: -7000, down: 3000, end: 8000});
  assert.strictEqual(r.buckets.length, 15);
  assert.ok(r.buckets.at(-1).downed && !r.buckets[0].downed);
});

test("death_without_down", () => {
  const r = run([hit(19000, 20, 5000), hit(20000, 20, 9000, 2, "kill"), state(20000, "dead")]);
  assert.deepStrictEqual(r.span, {start: 10000, down: null, end: 20000});
  assert.strictEqual(r.downer, null);
  assert.strictEqual(r.downedMs, 0);
});

test("rally_shows_no_card", () => {
  const tr = R.create({before: 10});
  assert.strictEqual(tr.push(batch([state(1000, "down")])), null);
  assert.strictEqual(tr.state(), "down");
  assert.strictEqual(tr.push(batch([state(4000, "up")])), null);
  assert.strictEqual(tr.state(), "up");
  assert.strictEqual(tr.push(batch([hit(29000, 20, 100, 2, "kill"), state(30000, "dead")])), null, "built a moment later");
  const r = tr.flush();
  assert.deepStrictEqual(r.span, {start: 20000, down: null, end: 30000}, "the old down is forgotten");
});

test("pets_count_for_master", () => {
  const r = run([hit(1000, 30, 500), hit(1500, 22, 500), hit(2000, 20, 100, 2, "kill"), state(2000, "dead")]);
  const reaper = r.sources.find(s => s.name === "Reaper");
  assert.strictEqual(reaper.value, 1000);
  assert.strictEqual(reaper.count, 1);
});

test("groups_by_spec_counts_agents", () => {
  const r = run([hit(1000, 22, 4000), hit(1100, 23, 2920), hit(2000, 20, 5010, 2, "kill"), state(2000, "dead")]);
  assert.deepStrictEqual(r.sources.map(s => [s.name, s.count, s.value]), [["Reaper", 2, 6920], ["Berserker", 1, 5010]]);
  assert.ok(Math.abs(r.sources[0].share - 6920 / 11930) < 1e-9);
});

test("condi_row", () => {
  const r = run([condi(1000, 22, 1500, 737), condi(1500, 22, 770, 736), condi(1600, 22, 100, 736),
    hit(2000, 20, 5000, 2, "kill"), state(2000, "dead")]);
  const c = r.sources.find(s => s.condi);
  assert.deepStrictEqual([c.name, c.value, c.count], ["Burning, bleeding", 2370, 1]);
});

test("no_killer_headline", () => {
  let r = run([condi(1000, 22, 500, 736), condi(1900, 22, 700, 736), state(2000, "dead")]);
  assert.strictEqual(r.killer, null);
  assert.strictEqual(r.finishedBy, "a Reaper", "a condition death names who applied them");
  assert.deepStrictEqual(r.credit, {name: "Reaper", value: 1200, player: true});
  r = run([state(2000, "dead")]);
  assert.strictEqual(r.killer, null);
  assert.strictEqual(r.finishedBy, "your fall");
  r = run([hit(1500, 21, 300), hit(1900, 20, 700), state(2000, "dead")]);
  assert.deepStrictEqual(r.killer, {name: "Berserker", skill: "Greatsword Swing", value: 700, player: true});
  assert.strictEqual(r.finishedBy, "a Berserker");
});

test("strip_moment", () => {
  const strip = (t, skill) => ev(t, "buff_end", 21, 1, {skill});
  const r = run([strip(1000, 718), strip(1100, 718), strip(1200, 718), hit(1300, 21, 10, 4, "cc"),
    strip(1400, 1122), strip(1500, 743), hit(3000, 20, 9000, 2, "kill"), state(3000, "dead")]);
  assert.ok(r.moments.length <= 4);
  const texts = r.moments.map(m => m.text);
  assert.ok(texts.includes("stability stripped by a Spellbreaker"), texts.join("|"));
  assert.ok(texts.includes("aegis stripped by a Spellbreaker"), texts.join("|"));
  assert.ok(r.moments.some(m => m.kind === "cc"));
  // In time order, each with its place on the strip.
  for (let i = 1; i < r.moments.length; i++) assert.ok(r.moments[i].pos >= r.moments[i - 1].pos);
  assert.strictEqual(r.moments.find(m => m.text.startsWith("stability")).t, 1600);
  // A boon running out (src 0) or one you removed yourself isn't a strip.
  const r2 = run([ev(1000, "buff_end", 0, 1, {skill: 1122}), ev(1100, "buff_end", 1, 1, {skill: 1122}),
    hit(2000, 20, 100, 2, "kill"), state(2000, "dead")]);
  assert.strictEqual(r2.moments.filter(m => m.kind === "strip").length, 0);
});

test("noheal_moment", () => {
  const heal = t => ev(t, "heal", 22, 1, {skill: 1, value: 300, barrier: 0});
  let r = run([heal(1000), hit(2000, 20, 100), hit(7000, 22, 100, 3, "down"), state(7000, "down"),
    hit(9000, 20, 100, 2, "kill"), state(9000, "dead")]);
  assert.ok(r.moments.some(m => m.kind === "noheal" && m.text === "no heals for 6 seconds"), JSON.stringify(r.moments));
  r = run([heal(1000), heal(3000), heal(5000), hit(6000, 22, 100, 3, "down"), state(6000, "down"),
    hit(9000, 20, 100, 2, "kill"), state(9000, "dead")]);
  assert.ok(!r.moments.some(m => m.kind === "noheal"));
});

test("second_death_replaces", () => {
  const tr = R.create({before: 10});
  tr.push(batch([hit(1000, 20, 100, 2, "kill"), state(1000, "dead")]));
  assert.strictEqual(tr.state(), "dead");
  const a = tr.push(batch([state(5000, "up")]));
  tr.push(batch([hit(9000, 22, 200, 3, "kill"), state(9000, "dead")]));
  const b = tr.flush();
  assert.ok(a && b && b !== a);
  assert.strictEqual(b.killer.name, "Reaper");
  assert.strictEqual(tr.last(), b);
});

test("missed_flag", () => {
  const tr = R.create({before: 10});
  tr.push(batch([hit(1000, 20, 100)], 3));
  tr.push(batch([hit(2000, 20, 100, 2, "kill"), state(2000, "dead")]));
  assert.strictEqual(tr.flush().missed, true);
  const tr2 = R.create({before: 10});
  tr2.push(batch([hit(1000, 20, 100)], 3));
  tr2.push(batch([hit(30000, 20, 100, 2, "kill"), state(30000, "dead")]));
  assert.strictEqual(tr2.flush().missed, false, "missed long before the span");
});

test("buffer_keeps_long_downed", () => {
  const evs = [hit(1000, 22, 777), hit(10000, 22, 50, 3, "down"), state(10000, "down")];
  for (let t = 11000; t < 35000; t += 1000) evs.push(hit(t, 20, 10));
  evs.push(hit(35000, 20, 100, 2, "kill"), state(35000, "dead"));
  const r = run(evs);
  assert.strictEqual(r.span.start, 0);
  assert.ok(r.sources.find(s => s.name === "Reaper").value >= 777, "hits from before the down are kept");
});

test("bled out: the biggest contributor gets the credit, not \"downed\"", () => {
  // The game's kill when downed health runs out comes from nobody, with the "Downed" skill.
  const tr = R.create({before: 10});
  const evs = [hit(1000, 20, 1200), hit(3000, 21, 900, 2, "down"), state(3000, "down"),
    hit(2000, 21, 500), condi(5000, 22, 400, 737), ev(9000, "strike", 0, 1, {skill: 770, value: 0, result: "kill"}), state(9000, "dead")];
  let out = null;
  for (const e of evs) { const r = tr.push({events: [e], agents: AGENTS, skills: Object.assign({770: "Downed"}, SKILLS), missed: 0}); if (r) out = r; }
  const r = tr.flush() || out;
  assert.strictEqual(r.bledOut, true);
  assert.strictEqual(r.finishedBy, "a Spellbreaker");
  const d = R.describe(r, String);
  assert.strictEqual(d.headline, "Felled by a Spellbreaker");
  assert.deepStrictEqual(d.blow, {value: "", lead: "Bled out while downed"});
  // Stomped: the Reaper did all the damage, so it's theirs; the stomper is named on the blow line.
  const s = run([hit(1000, 22, 900, 3, "down"), state(1000, "down"), hit(4000, 20, 0, 2, "kill"), state(4000, "dead")]);
  assert.strictEqual(s.bledOut, false);
  assert.strictEqual(s.finishedBy, "a Reaper");
  assert.deepStrictEqual(R.describe(s, String).blow, {value: "", lead: "Finished off by a Berserker"});
});

test("credit: the lead-up to the down counts, not what hit you while downed", () => {
  // A Spellbreaker does most of the work and downs you; a Reaper then pours damage into your
  // downed body and you bleed out. The Spellbreaker felled you.
  const tr = R.create({before: 10});
  const evs = [hit(1000, 21, 3000), hit(1500, 20, 800), hit(3000, 21, 900, 2, "down"), state(3000, "down"),
    hit(4000, 22, 9000, 3), condi(5000, 22, 4000, 737),
    ev(9000, "strike", 0, 1, {skill: 770, value: 0, result: "kill"}), state(9000, "dead")];
  let out = null;
  for (const e of evs) { const r = tr.push({events: [e], agents: AGENTS, skills: Object.assign({770: "Downed"}, SKILLS), missed: 0}); if (r) out = r; }
  const r = tr.flush() || out;
  assert.strictEqual(r.credit.name, "Spellbreaker");
  assert.strictEqual(R.describe(r, String).headline, "Felled by a Spellbreaker");
  assert.deepStrictEqual(R.describe(r, String).blow, {value: "", lead: "Bled out while downed"});
  // The shares cover the same lead-up, so the top one is the headline's; the total is still everything.
  assert.strictEqual(r.sources[0].name, "Spellbreaker");
  assert.ok(!r.sources.some(x => x.name === "Reaper" || x.condi), "nothing from after the down");
  assert.strictEqual(Math.round(r.sources[0].share * 4700), 3900);
  assert.strictEqual(r.total, 17700);
  // Stomped by the Reaper instead: still the Spellbreaker's, and the Reaper is named as the finisher.
  const s = run([hit(1000, 21, 3000), hit(3000, 21, 900, 2, "down"), state(3000, "down"),
    hit(4000, 22, 9000, 3), hit(6000, 22, 0, 3, "kill"), state(6000, "dead")]);
  assert.strictEqual(s.finishedBy, "a Spellbreaker");
  assert.deepStrictEqual(R.describe(s, String).blow, {value: "", lead: "Finished off by a Reaper"});
});

test("article and names", () => {
  assert.strictEqual(R.article("Elementalist"), "an Elementalist");
  assert.strictEqual(R.article("Reaper"), "a Reaper");
  const r = run([hit(1000, 30, 100, 1, "kill"), state(1000, "dead")]);
  assert.strictEqual(r.killer.name, "Reaper", "a pet's kill is its master's");
});

test("describe: the card's words", () => {
  const fmt = n => String(n);
  let r = run([hit(1000, 20, 1200), hit(3000, 22, 900, 3, "down"), state(3000, "down"),
    hit(8000, 20, 8412, 2, "kill"), state(8000, "dead")]);
  assert.deepStrictEqual(R.describe(r, fmt), {
    headline: "Felled by a Berserker",
    blow: {lead: "Arc Divider, finishing blow", value: "8412"},
    sub: "Downed by a Reaper's Ravenous Swarm 5 seconds earlier. 2100 damage in the 10 seconds before going down.",
  });
  // After a down the line counts the lead-up, like the shares, not the hits on the downed body.
  assert.strictEqual(r.leadTotal, 2100);
  assert.strictEqual(r.total, 10512);
  r = run([condi(1000, 22, 500, 736), state(2000, "dead")]);
  assert.deepStrictEqual(R.describe(r, fmt), {headline: "Felled by a Reaper", blow: null,
    sub: "500 damage in 10 seconds."});
  // A stomp: the finisher does no damage, so no number and no "Generic Kill".
  r = run([hit(1000, 22, 900, 3, "down"), state(1000, "down"), hit(4000, 20, 0, 2, "kill"), state(4000, "dead")]);
  assert.strictEqual(R.describe(r, fmt).headline, "Felled by a Reaper");
  assert.deepStrictEqual(R.describe(r, fmt).blow, {value: "", lead: "Finished off by a Berserker"});
  // The most damage wins the headline, even when someone else landed the last hit.
  r = run([hit(1000, 22, 9000, 3), hit(1500, 20, 800, 2, "kill"), state(1500, "dead")]);
  assert.strictEqual(R.describe(r, fmt).headline, "Felled by a Reaper");
  assert.deepStrictEqual(R.describe(r, fmt).blow, {value: "800", lead: "Arc Divider from a Berserker, finishing blow"});
  r = run([state(2000, "dead")]);
  assert.strictEqual(R.describe(r, fmt).headline, "Defeated");
  assert.strictEqual(R.describe(r, fmt).sub, "Nothing hit you that axidps saw.");
});

test("late_kill: the killing blow after the dead event still counts", () => {
  const tr = R.create({before: 10});
  assert.strictEqual(tr.push(batch([hit(1000, 22, 500), state(2000, "dead")])), null);
  assert.ok(tr.pending());
  const r = tr.push(batch([hit(2000, 20, 8412, 2, "kill")]));
  assert.ok(r, "built when the next batch comes");
  assert.deepStrictEqual(r.killer, {name: "Berserker", skill: "Arc Divider", value: 8412, player: true});
  assert.ok(!tr.pending());
});

test("self_and_world_kills", () => {
  SKILLS[9] = "Falling Damage";
  let r = run([ev(1000, "strike", 1, 1, {skill: 9, value: 9000, result: "kill"}), state(1000, "dead")]);
  assert.strictEqual(r.killer.player, false);
  assert.strictEqual(r.finishedBy, "falling damage");
  r = run([ev(1000, "strike", 0, 1, {skill: 9, value: 9000, result: "kill"}), state(1000, "dead")]);
  assert.strictEqual(r.finishedBy, "falling damage");
  AGENTS[40] = {kind: "npc", species: 2, name: "Veteran Guard"};
  r = run([hit(1000, 40, 3000, 1, "kill"), state(1000, "dead")]);
  assert.deepStrictEqual([r.killer.name, r.killer.player, r.finishedBy], ["Veteran Guard", false, "a Veteran Guard"]);
});

test("core_restart_resets", () => {
  const tr = R.create({before: 10});
  tr.push(batch([hit(900000, 20, 100)]));
  tr.push(batch([hit(1000, 22, 400), hit(2000, 20, 100, 2, "kill"), state(2000, "dead")]));
  const r = tr.flush();
  assert.deepStrictEqual(r.span, {start: -8000, down: null, end: 2000});
  assert.strictEqual(r.total, 500, "the old session's hit is gone, the new ones are kept");
});

test("falls: a down and death from nobody, skill 23288, is the ground's doing", () => {
  const fmt = n => String(n);
  const gk = (t, res) => ev(t, "strike", 1, 1, {skill: 23288, value: 0, result: res});
  let r = run([gk(5000, "down"), state(5000, "down"), gk(5300, "kill"), state(5300, "dead")]);
  assert.strictEqual(r.fall, true);
  assert.strictEqual(r.downer, null);
  assert.strictEqual(r.killer, null);
  let d = R.describe(r, fmt);
  assert.ok(R.FALL_HEADLINES.includes(d.headline), d.headline);
  assert.deepStrictEqual(d.blow, {value: "", lead: "Hit the ground"});
  assert.ok(!/Generic Kill/i.test(d.headline + d.sub), d.sub);
  // A fatal fall with no down at all.
  r = run([ev(1000, "strike", 0, 1, {skill: 23288, value: 0, result: "kill"}), state(1000, "dead")]);
  assert.strictEqual(r.fall, true);
  // Someone hit you just before: not a fall, and never "Felled by generic kill".
  r = run([hit(4000, 20, 3000), gk(5000, "down"), state(5000, "down"), gk(5300, "kill"), state(5300, "dead")]);
  assert.strictEqual(r.fall, false);
  assert.ok(!/generic/i.test(R.describe(r, fmt).headline), R.describe(r, fmt).headline);
  // Bled out: downed by a Reaper, then the no-skill death; the Reaper gets the credit.
  r = run([hit(1000, 22, 900, 3, "down"), state(1000, "down"), gk(9000, "kill"), state(9000, "dead")]);
  assert.strictEqual(r.fall, false);
  assert.strictEqual(R.describe(r, fmt).headline, "Felled by a Reaper");
});

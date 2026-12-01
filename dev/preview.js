// Writes dev/preview.html: card.html with a stand-in SDK and a sample death, for checking the look
// outside the game. `node dev/preview.js`, then open dev/preview.html.
const fs = require("fs"), path = require("path");
const R = require("../recap.js");
const AG = {1: {kind: "squad", me: true, prof: 1, spec: "Firebrand"},
  20: {kind: "player", prof: 2, spec: "Berserker"}, 21: {kind: "player", prof: 2, spec: "Spellbreaker"},
  22: {kind: "player", prof: 8, spec: "Reaper"}, 23: {kind: "player", prof: 8, spec: "Reaper"}};
const SK = {1: "Greatsword Swing", 2: "Arc Divider", 3: "Ravenous Swarm", 4: "Disrupting Stab", 736: "Bleeding", 737: "Burning"};
let s = 0;
const e = (t, type, src, x) => Object.assign({seq: ++s, t, type, src, dst: 1}, x);
const evs = [e(1000, "strike", 20, {skill: 1, value: 400, result: "normal"}), e(2000, "buff_end", 21, {skill: 1122}),
  e(2600, "strike", 21, {skill: 4, value: 300, result: "cc"}), e(3500, "strike", 22, {skill: 3, value: 2200, result: "crit"}),
  e(4200, "condi", 22, {skill: 737, value: 900}), e(5000, "strike", 23, {skill: 3, value: 3900, result: "normal"}),
  e(5500, "strike", 20, {skill: 1, value: 3100, result: "crit"}), e(6100, "condi", 22, {skill: 736, value: 1370}),
  e(6400, "strike", 22, {skill: 3, value: 820, result: "down"}), e(6400, "state", 1, {state: "down", dst: 0}),
  e(8000, "strike", 20, {skill: 1, value: 1500, result: "normal"}), e(12500, "strike", 20, {skill: 2, value: 8412, result: "kill"}),
  e(12500, "state", 1, {state: "dead", dst: 0})];
// `node dev/preview.js fall`: a fall instead (down and death from nobody, skill 23288).
if (process.argv[2] === "fall") {
  evs.length = 0;
  evs.push(e(9000, "strike", 1, {skill: 23288, value: 0, result: "down"}), e(9000, "state", 1, {state: "down", dst: 0}),
    e(9300, "strike", 1, {skill: 23288, value: 0, result: "kill"}), e(9300, "state", 1, {state: "dead", dst: 0}));
}
const tr = R.create({before: 10});
let rec = null;
for (const x of evs) rec = tr.push({events: [x], agents: AG, skills: SK, missed: 0}) || rec;
rec = tr.flush() || rec;
// `node dev/preview.js crowded`: pins bunched up like a real WvW death, to check they don't overlap.
if (process.argv[2] === "crowded") {
  rec.moments = [{t: 0, pos: 0.02, kind: "noheal", text: "no heals for 10 seconds"},
    {t: 0, pos: 0.07, kind: "cc", text: "crowd control from a Virtuoso, Generic Kill"},
    {t: 0, pos: 0.4, kind: "strip", text: "fury stripped by a Spellbreaker"},
    {t: 0, pos: 0.42, kind: "down", text: "downed"}];
}
const dir = path.join(__dirname, "..");
let html = fs.readFileSync(path.join(dir, "card.html"), "utf8");
const stub = `<script>window.axidps = {window: {show() {}, hide() {}, toggle() {}}, on() {}, ready(f) { f(); },
  send() {}, toast() {}, events: ["combat"], esc: s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]),
  fmt: n => n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n), specIcon: () => ""};</script>`;
html = html.replace('<script src="/_sdk/axidps.js"></script>', stub).replace(/src="(recap|card)\.js"/g, 'src="../$1.js"')
  .replace(/url\("fonts\//g, 'url("../fonts/').replace('src="band.png"', 'src="../band.png"');
html += `<style>body{background:#2b2d2f}</style><script>window.__showRecap(${JSON.stringify(rec)});</script>`;
fs.writeFileSync(path.join(__dirname, "preview.html"), html);
console.log("wrote dev/preview.html");

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [out, tests] = process.argv.slice(2);
const WMS = ["openbox", "xfwm4", "metacity", "none"];
const X11 = 23;
const XWAYLAND = 13;
const BAR = /Ctrl\+[LT],|Ctrl\+L after|held key|Korean|bar open|XWayland: (click-C-)?bar-open|right-click-C-bar-open/;
const changed = [];
const AS_BEFORE = /Space after|Ctrl\+Tab held/;
const REACHES_C = /X11 .*(no bar, pointer|to another window and back three times)/;
const different = [];
const before_and_now = [];
const said = new Map();
const read = (name) => (existsSync(join(out, name)) ? JSON.parse(readFileSync(join(out, name), "utf8")) : []);
const checks = new Map();
const add = (id, side, verdict) => {
  const both = checks.get(id) ?? { with: [], without: [] };
  both[side].push(verdict);
  checks.set(id, both);
};
for (const wm of WMS) for (const side of ["with", "without"]) for (const row of read(`${side}-${wm}.json`)) {
  const id = `X11 ${wm}: ${row.name}`;
  add(id, side, row.verdict);
  if (AS_BEFORE.test(id) && !row.error) said.set(id, { ...said.get(id), [side]: [...(said.get(id)?.[side] ?? []), row.letters] });
}
const xwayland = read("results.json");
for (const row of xwayland) if (row.side !== "control") add(`XWayland: ${row.id}`, row.side, row.verdict);
const missing = [];
for (const wm of WMS) {
  const found = [...checks.keys()].filter((id) => id.startsWith(`X11 ${wm}:`)).length;
  const wanted = wm === "openbox" ? X11 + 1 : X11;
  if (found !== wanted) missing.push(`X11 ${wm} has ${found} of ${wanted} checks`);
}
const found = [...checks.keys()].filter((id) => id.startsWith("XWayland:")).length;
if (found !== XWAYLAND) missing.push(`XWayland has ${found} of ${XWAYLAND} checks`);
const control = xwayland.filter((row) => row.side === "control");
if (control.length !== 6 || control.some((row) => row.verdict !== "PASS")) missing.push(`the control passed ${control.filter((row) => row.verdict === "PASS").length} of 6`);
const passes = (list) => list.filter((verdict) => verdict === "PASS").length;
const sum = (list) => (!list.length || list.includes("NOT RUN") ? "NOT RUN" : passes(list) === list.length ? "PASS" : "FAIL") + ` ${passes(list)}/${list.length}`;
const worse = [];
const goals = [];
const parts = [];
for (const [id, both] of checks) {
  const [now, before] = [sum(both.with), sum(both.without)];
  parts.push(`${id}: with=${now}, without=${before}`);
  if (now.startsWith("NOT RUN") || before.startsWith("NOT RUN")) missing.push(id);
  else if (passes(both.with) / both.with.length < passes(both.without) / both.without.length) worse.push(id);
  if (REACHES_C.test(id) && !now.startsWith("PASS")) goals.push(id);
  if (BAR.test(id) && !now.startsWith("PASS")) goals.push(id);
  if (!BAR.test(id) && passes(both.with) / both.with.length !== passes(both.without) / both.without.length) changed.push(id);
}
for (const [id, both] of said) {
  const [now, before] = [both.with, both.without].map((list) => [...new Set(list ?? ["NOT RUN"])].sort().join(" / "));
  before_and_now.push(`${id}: with "${now}", without "${before}"`);
  if (now !== before) different.push(id);
}
for (const line of before_and_now) console.log(line);
const lines = tests ? tests.split("\n").filter(Boolean) : [];
for (const line of lines) if (/=(FAIL|NOT PROVEN)\b/.test(line)) (line.includes("NOT PROVEN") ? missing : goals).push(line);
for (const part of parts) console.log(part);
if (different.length) worse.push("the keys that must stay as in nightly.5");
const list = (name, items) => `${name}: ${items.length ? items.join("; ") : "none"}`;
console.log(`VERDICT ${missing.length ? "INCOMPLETE" : worse.length || goals.length ? "FAIL" : "PASS"} | ${[list("worse with the change", worse), list("goals missed", goals), list("must be as in nightly.5 but differs", different), list("changed outside the bar", changed), list("not run", missing), ...lines, ...parts].join(" | ")}`);

import { appendFileSync, copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
export const WANTED = { before: "/icon-16.png", after: "/icon-32.png" };
const ICONS = ["/icon-16.png", "/icon-32.png", "/favicon.ico"];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const say = (folder, line) => {
  console.log(line);
  appendFileSync(join(folder, "events.txt"), `${line}\n`);
};
export function askedIcons(folder, url) {
  const file = join(folder, "requests.txt");
  const port = new URL(url).port;
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").map((line) => line.split(" ")).filter(([at, path]) => at === port && ICONS.includes(path)).map(([, path]) => path);
}
export async function untilIcon({ side, url, folder, limitMs = 90_000, afterMs = 3_000, now = Date.now, wait = sleep }) {
  const began = now();
  while (now() - began < limitMs) {
    const asked = askedIcons(folder, url);
    if (asked.length) {
      say(folder, `EVENT ${side}: the app asked for ${asked[0]} after ${((now() - began) / 1000).toFixed(1)} s`);
      await wait(afterMs);
      return asked[0];
    }
    await wait(200);
  }
  say(folder, `EVENT ${side}: no icon was asked for in ${limitMs / 1000} s`);
  return null;
}
export function keepSide({ side, video, session, folder }) {
  copyFileSync(video, join(folder, `raw-${side}.mp4`));
  for (const tab of JSON.parse(readFileSync(session, "utf8")).tabs) {
    if (tab.url.startsWith("http://127.0.0.1")) say(folder, `REPORTED ${side}: page ${tab.url}, icon ${tab.favicon ?? "none"}`);
  }
}
export function verdict(events, drawn) {
  const problems = [];
  for (const side of ["before", "after"]) {
    const icon = new RegExp(`^REPORTED ${side}: page \\S+, icon (\\S+)$`, "m").exec(events)?.[1];
    const path = icon?.startsWith("http") ? new URL(icon).pathname : null;
    if (!icon) problems.push(`${side}: nothing was filmed`);
    else if (!path) problems.push(`${side}: the tab reported no icon`);
    else if (path !== WANTED[side]) problems.push(`${side}: the tab reported ${path}, not ${WANTED[side]}: THE EXPLANATION OF THE BUG IS WRONG`);
    if (!new RegExp(`^ICON ${side}: \\d`, "m").test(drawn)) problems.push(`${side}: no icon is drawn in the video`);
  }
  return problems;
}
if (process.argv[2] === "verdict") {
  const read = (name) => (existsSync(join(process.argv[3], name)) ? readFileSync(join(process.argv[3], name), "utf8") : "");
  const problems = verdict(read("events.txt"), read("drawn.txt"));
  console.log(read("events.txt") + read("drawn.txt"));
  for (const problem of problems) console.log(`PROBLEM ${problem}`);
  console.log(problems.length ? "FILM RESULT: FAILED" : "FILM RESULT: PASSED, before reported the 16 px file and after the 32 px one, both are drawn");
  process.exitCode = problems.length ? 1 : 0;
}

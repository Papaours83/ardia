import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const launcher = process.env.ARDIA_PROOF_APP;
const out = process.env.ARDIA_PROOF_OUT;
const side = process.env.ARDIA_PROOF_SIDE;
if (!["before", "after"].includes(side)) throw new Error("ARDIA_PROOF_SIDE is before or after");
const font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
const root = mkdtempSync(join(tmpdir(), "ardia-keys-"));
const data = join(root, "config", "ardia-keys");
mkdirSync(data, { recursive: true });
mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const lines = [];
const failures = [];
const say = (text) => {
  lines.push(`${new Date().toISOString().slice(11, 23)}  ${text}`);
  console.log(lines.at(-1));
  writeFileSync(join(out, `${side}-report.txt`), `${lines.join("\n")}\n`);
};
const check = (passed, text) => {
  say(`${passed ? "PASS" : "FAIL"}  ${text}`);
  if (!passed) failures.push(text);
};
async function until(test, seconds, what) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const value = await test();
    if (value) return value;
    await wait(100);
  }
  throw new Error(`${what} didn't happen in ${seconds} s`);
}

const field = (name) => `<!doctype html><title>${name}: empty</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#25406b;color:#fff;font:32px sans-serif"><label>${name}<br><input id=f autofocus style="font:32px sans-serif;width:460px;padding:8px;margin-top:12px"></label><script>f.oninput = () => { document.title = "${name}: " + f.value; };</script>`;
let release = null;
const server = createServer((request, response) => {
  response.setHeader("content-type", "text/html; charset=utf-8");
  if (request.url === "/slow") release = () => response.end(field("Slow page"));
  else if (request.url === "/first") response.end(field("First page"));
  else response.writeHead(404).end();
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const site = `http://127.0.0.1:${server.address().port}`;

writeFileSync(join(data, "session.json"), JSON.stringify({
  version: 2,
  profiles: { default: { id: "default", name: "Personal", color: "#E8833A", icon: null, createdAt: 1 } },
  profileOrder: ["default"],
  windows: [{ id: "keys-w1", profileId: "default", incognito: false, sidebarOpen: true, frame: [8, 8, 900, 640], createdAt: 1, tabIds: [], activeTabIds: {} }],
  windowOrder: ["keys-w1"], focusedWindowId: "keys-w1",
  tabs: [], groups: [], splits: [], closedTabs: [], closedWindows: [], closedGroups: [], cleanedTabs: [],
  settings: { defaultProfileId: "default", onboardingCompleted: true, cliControl: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false, warnBeforeClosingLastTab: false },
}));

const x = (...args) => spawnSync("xdotool", args.map(String), { encoding: "utf8" }).stdout.trim();
async function click(left, top) {
  x("mousemove", left, top);
  await wait(700);
  x("click", 1);
}
function field_at() {
  const id = x("getactivewindow");
  const shape = Object.fromEntries(x("getwindowgeometry", "--shell", id).split("\n").map((line) => line.split("=")));
  const [left, top, width, height] = ["X", "Y", "WIDTH", "HEIGHT"].map((key) => Number(shape[key]));
  say(`INFO  the active window is ${id} at ${left},${top}, ${width}x${height}`);
  if (!width) throw new Error("no active window");
  return [Math.round(left + 190 + (width - 190) / 2), Math.round(top + 74 + (height - 60) / 2)];
}
const holder = (when) => say(`INFO  ${when}: X keyboard focus ${x("getwindowfocus", "-f")}, active window ${x("getactivewindow")}`);
function caption(text) {
  writeFileSync(join(out, `${side}-caption.part`), text);
  renameSync(join(out, `${side}-caption.part`), join(out, `${side}-caption.txt`));
}
const grab = ["-f", "x11grab", "-video_size", "1280x900", "-i", process.env.DISPLAY];
const shot = (name) => spawnSync("ffmpeg", ["-v", "error", "-y", ...grab, "-frames:v", "1", join(out, `${side}-${name}.png`)]);

let app;
let socket;
let asked = 0;
const waiting = new Map();
async function ask(method, params = {}) {
  const id = ++asked;
  const reply = await Promise.race([
    new Promise((done) => { waiting.set(id, done); socket.write(`${JSON.stringify({ id, method, params })}\n`); }),
    wait(30_000).then(() => ({ error: { message: "no reply in 30 s" } })),
  ]);
  if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
  return reply.result;
}
async function start() {
  const env = { ...process.env, ARDIA_DATA_DIR: data, ARDIA_TEST_INPUT: "1", XDG_CONFIG_HOME: join(root, "config"), XDG_CACHE_HOME: join(root, "cache"), XDG_SESSION_TYPE: "x11" };
  delete env.ARDIA_BACKGROUND;
  app = spawn(launcher, ["--no-onboarding", "--ozone-platform=x11"], { env, cwd: dirname(launcher), detached: true, stdio: "ignore" });
  const path = join(data, "ArdiaControl.sock");
  await until(() => existsSync(path), 90, "the control socket");
  socket = await until(() => new Promise((done) => {
    const made = net.createConnection(path);
    made.once("connect", () => done(made));
    made.once("error", () => done(null));
  }), 30, "a control connection");
  let text = "";
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    text += chunk;
    for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n")) {
      const line = text.slice(0, at).trim();
      text = text.slice(at + 1);
      if (!line) continue;
      const reply = JSON.parse(line);
      waiting.get(reply.id)?.(reply);
      waiting.delete(reply.id);
    }
  });
  await ask("hello", { protocol: 4 });
  await until(async () => (await ask("status")).windows >= 1, 60, "a window");
  await wait(2000);
}
async function scene() {
  const began = Date.now();
  const at = (seconds) => wait(Math.max(0, began + seconds * 1000 - Date.now()));
  caption("1. A page with a text field");
  const made = await ask("windows.create", {});
  const tab = { id: made.activeTab };
  const read = async () => (await ask("list_tabs")).find((one) => one.id === tab.id);
  await wait(2000);
  await ask("tabs.navigate", { tab: tab.id, url: `${site}/first` });
  await until(async () => (await read()).title === "First page: empty", 20, "the first page");
  await wait(1000);
  await click(...field_at());
  holder("after a click in the page");
  x("mousemove", 95, 700);
  await wait(500);
  x("type", "--delay", 80, "works");
  await wait(1000);
  const control = (await read()).title;
  shot("first");
  check(control === "First page: works", `Control: typing on a page works, its title is ${JSON.stringify(control)}`);
  await at(8);
  caption("2. Type an address, press Enter, open Downloads while it loads");
  x("key", "ctrl+l");
  await wait(700);
  holder("with the address bar open");
  x("type", "--delay", 40, `${site.slice(7)}/slow`);
  await wait(700);
  shot("address");
  const kept = (await read()).title;
  check(kept === "First page: works", `Control: an address typed in the address bar stays out of the page, its title is ${JSON.stringify(kept)}`);
  x("key", "Return");
  await until(() => release, 15, "the slow request");
  await wait(500);
  x("key", "ctrl+j");
  await wait(1500);
  shot("popover");
  await at(14);
  caption("3. The slow page finishes under Downloads");
  release();
  await until(async () => (await read()).title === "Slow page: empty", 20, "the slow page");
  await wait(1500);
  shot("finished");
  await at(18);
  caption("4. Close Downloads with Escape");
  x("key", "Escape");
  await wait(1500);
  shot("closed");
  holder("after Downloads closed");
  await at(21);
  caption("5. Type, without clicking the page");
  x("type", "--delay", 120, "hello");
  await wait(1500);
  const typed = (await read()).title;
  shot("typed");
  const works = typed === "Slow page: hello";
  check(works === (side === "after"), `Typing after Downloads closes: the page's title is ${JSON.stringify(typed)}`);
  caption(`5. Type, without clicking the page: ${works ? "it arrives" : "nothing arrives"}`);
  await at(26);
}

let recorder = null;
const film = () => {
  caption(`A page that finishes loading under Downloads, ${side} the fix`);
  recorder = spawn("ffmpeg", ["-hide_banner", "-loglevel", "warning", "-y", "-framerate", "30", ...grab, "-vf", `drawtext=fontfile=${font}:textfile=${side}-caption.txt:reload=1:expansion=none:fontcolor=white:fontsize=22:box=1:boxcolor=black@0.7:boxborderw=8:x=12:y=8`, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", `${side}.mp4`], { cwd: out, stdio: ["pipe", "inherit", "inherit"] });
};
try {
  await start();
  film();
  await wait(1000);
  await scene();
} catch (problem) {
  shot("problem");
  check(false, problem.message);
} finally {
  if (recorder) {
    const ended = new Promise((done) => recorder.once("exit", done));
    recorder.stdin.end("q");
    await Promise.race([ended, wait(15_000)]);
    recorder = null;
  }
  try { process.kill(-app.pid, "SIGKILL"); } catch {}
  server.close();
}
say(failures.length ? `${failures.length} check(s) failed` : `every check of the ${side} side passed`);
process.exit(failures.length ? 1 : 0);

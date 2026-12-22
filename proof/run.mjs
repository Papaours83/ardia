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
const root = mkdtempSync(join(tmpdir(), "ardia-stop-"));
const data = join(root, "config", "ardia-stop");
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

const stopAndReload = [312, 69];
const asks = { "/slow": 0, "/pinned": 0 };
const server = createServer((request, response) => {
  if (!(request.url in asks)) return response.writeHead(404).end();
  asks[request.url] += 1;
  if (asks[request.url] === 1) return;
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(`<!doctype html><title>It loaded</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#1f4d33;color:#fff;font:36px sans-serif">The page loaded`);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const site = `http://127.0.0.1:${server.address().port}`;

writeFileSync(join(data, "session.json"), JSON.stringify({
  version: 2,
  profiles: { default: { id: "default", name: "Personal", color: "#E8833A", icon: null, createdAt: 1 } },
  profileOrder: ["default"],
  windows: [{ id: "stop-w1", profileId: "default", incognito: false, sidebarOpen: true, frame: [8, 8, 900, 640], createdAt: 1, tabIds: [], activeTabIds: {} }],
  windowOrder: ["stop-w1"], focusedWindowId: "stop-w1",
  tabs: [], groups: [], splits: [], closedTabs: [], closedWindows: [], closedGroups: [], cleanedTabs: [],
  settings: { defaultProfileId: "default", onboardingCompleted: true, cliControl: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false, warnBeforeClosingLastTab: false },
}));

const x = (...args) => spawnSync("xdotool", args.map(String), { encoding: "utf8" }).stdout.trim();
async function click(left, top) {
  x("mousemove", left, top);
  await wait(700);
  x("click", 1);
}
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
async function scene(path, pinned) {
  const what = pinned ? "Pinned tab. " : "New tab. ";
  const address = `${site}${path}`;
  const began = Date.now();
  const at = (seconds) => wait(Math.max(0, began + seconds * 1000 - Date.now()));
  caption(`${what}1. Open it`);
  const known = new Set((await ask("list_tabs")).map((tab) => tab.id));
  const made = await ask("windows.create", {});
  await wait(2500);
  const tab = (await ask("list_tabs")).find((one) => !known.has(one.id));
  if (!tab) throw new Error(`the new window has no tab: ${JSON.stringify(made)}`);
  const read = async () => (await ask("list_tabs")).find((one) => one.id === tab.id);
  await at(4);
  caption(`${what}2. Load a page that is slow to answer`);
  await ask("tabs.navigate", { tab: tab.id, url: address });
  await until(() => asks[path] === 1, 15, "the first request");
  if (pinned) {
    say(`pin: ${JSON.stringify(await ask("apply", { ops: [{ op: "tab.pin", tabs: [tab.id], as: "row" }] }))}`);
    check((await read()).pinned === true, "the tab is pinned");
  }
  await at(9);
  shot(`loading-${path.slice(1)}`);
  caption(`${what}3. Click Stop`);
  await click(...stopAndReload);
  await wait(1500);
  const stopped = await read();
  say(`after Stop: ${JSON.stringify(stopped)}`);
  shot(`stopped-${path.slice(1)}`);
  check(stopped.loading === false, "the click stops the load");
  const kept = stopped.url === address;
  check(kept === (side === "after"), `${what}After Stop the address is ${JSON.stringify(stopped.url)}`);
  caption(`${what}3. Click Stop: ${kept ? "the address stays" : "the address is gone"}`);
  await at(15);
  caption(`${what}4. Click Reload`);
  await click(...stopAndReload);
  await wait(3000);
  const again = await read();
  say(`after Reload: ${JSON.stringify(again)}, requests ${asks[path]}`);
  shot(`reloaded-${path.slice(1)}`);
  const loaded = again.title === "It loaded";
  check(loaded === (side === "after"), `${what}After Reload the page ${loaded ? "loads" : "doesn't load"}, requests ${asks[path]}`);
  caption(`${what}4. Click Reload: ${loaded ? "the page loads" : "nothing loads"}`);
  await at(22);
  if (made.id ?? made.window) await ask("windows.close", { window: made.id ?? made.window });
  await at(24);
}

let recorder = null;
const film = () => {
  caption(`A page stopped while it loads, ${side} the fix`);
  recorder = spawn("ffmpeg", ["-hide_banner", "-loglevel", "warning", "-y", "-framerate", "30", ...grab, "-vf", `drawtext=fontfile=${font}:textfile=${side}-caption.txt:reload=1:expansion=none:fontcolor=white:fontsize=22:box=1:boxcolor=black@0.7:boxborderw=8:x=12:y=8`, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", `${side}.mp4`], { cwd: out, stdio: ["pipe", "inherit", "inherit"] });
};
try {
  await start();
  film();
  await wait(1000);
  await scene("/slow", false);
  await scene("/pinned", true);
} catch (problem) {
  shot("problem");
  check(false, problem.message);
} finally {
  if (recorder) {
    const ended = new Promise((done) => recorder.once("exit", done));
    recorder.stdin.end("q");
    await Promise.race([ended, wait(15_000)]);
  }
  try { process.kill(-app.pid, "SIGKILL"); } catch {}
  server.close();
}
say(failures.length ? `${failures.length} check(s) failed` : `every check of the ${side} side passed`);
process.exit(failures.length ? 1 : 0);

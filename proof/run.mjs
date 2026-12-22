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
const closeButton = { name: "close button", from: "right", x: 27, y: 26 };
const returnButton = { name: "return button", from: "left", x: 26, y: 26 };
const font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
const root = mkdtempSync(join(tmpdir(), "ardia-pip-"));
const data = join(root, "config", "ardia-pip");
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

const page = {
  document: `<title>Tab A</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#25406b;color:#fff;font:36px sans-serif"><p id=t>Tab A: click to open a document window</p><script>
onclick = async () => {
  const open = documentPictureInPicture.window;
  if (open) { open.close(); t.textContent = "Tab A: document window closed"; document.title = "Tab A closed it"; return; }
  const made = await documentPictureInPicture.requestWindow({ width: 320, height: 180 });
  made.document.body.textContent = "Document window from tab A";
  document.title = "Tab A opened it";
};
</script>`,
  video: `<title>Tab B</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#1f4d33;color:#fff;font:36px sans-serif"><p>Tab B: click to pop the video out</p><video id=v muted autoplay style="width:320px;height:180px"></video><script>
const c = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
const g = c.getContext("2d");
let n = 0;
setInterval(() => { g.fillStyle = "#b3541e"; g.fillRect(0, 0, 640, 360); g.fillStyle = "#fff"; g.font = "64px sans-serif"; g.fillText("Video " + n++, 150, 200); }, 50);
v.srcObject = c.captureStream(20);
onclick = async () => { await v.requestPictureInPicture(); document.title = "Tab B popped out"; };
v.onleavepictureinpicture = () => { document.title = "Tab B has its video back"; };
</script>`,
};
const server = createServer((request, response) => {
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(`<!doctype html>${page[request.url.slice(1)] ?? ""}`);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const site = `http://127.0.0.1:${server.address().port}`;

writeFileSync(join(data, "session.json"), JSON.stringify({
  version: 2,
  profiles: { default: { id: "default", name: "Personal", color: "#E8833A", icon: null, createdAt: 1 } },
  profileOrder: ["default"],
  windows: [{ id: "pip-w1", profileId: "default", incognito: false, sidebarOpen: true, frame: [8, 8, 900, 640], createdAt: 1, tabIds: [], activeTabIds: {} }],
  windowOrder: ["pip-w1"], focusedWindowId: "pip-w1",
  tabs: [], groups: [], splits: [], closedTabs: [], closedWindows: [], closedGroups: [], cleanedTabs: [],
  settings: { defaultProfileId: "default", onboardingCompleted: true, cliControl: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false, warnBeforeClosingLastTab: false },
}));

const x = (...args) => spawnSync("xdotool", args.map(String), { encoding: "utf8" }).stdout.trim();
const shown = () => new Set(x("search", "--onlyvisible", "--name", ".").split("\n").filter(Boolean));
function box(id) {
  const text = x("getwindowgeometry", "--shell", id);
  const read = (name) => Number(text.match(new RegExp(`^${name}=(-?\\d+)`, "m"))?.[1]);
  return { left: read("X"), top: read("Y"), width: read("WIDTH"), height: read("HEIGHT") };
}
async function click(left, top) {
  x("mousemove", left, top);
  await wait(700);
  x("click", 1);
}
async function clickPage(id) {
  const at = box(id);
  await click(at.left + Math.round(at.width * 0.6), at.top + Math.round(at.height * 0.75));
}
function caption(text) {
  writeFileSync(join(out, `${side}-caption.part`), text);
  renameSync(join(out, `${side}-caption.part`), join(out, `${side}-caption.txt`));
}
async function clickButton(id, button) {
  const at = box(id);
  x("mousemove", at.left + Math.round(at.width / 2), at.top + Math.round(at.height / 2));
  await wait(600);
  shot(`hover-${Date.now()}`);
  await click(button.from === "right" ? at.left + at.width - button.x : at.left + button.x, at.top + button.y);
}
async function newWindow(before, what) {
  return until(() => [...shown()].find((id) => !before.has(id) && box(id).width > 100), 20, what);
}
const isGone = (id, seconds) => until(() => !shown().has(id), seconds, "closing").then(() => true, () => false);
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
const titled = (title) => until(async () => (await ask("list_tabs")).some((tab) => tab.title === title), 20, `the title "${title}"`);
async function open(kind, title) {
  const before = shown();
  const made = await ask("windows.create", { url: `${site}/${kind}` });
  const id = await newWindow(before, `the window of ${title}`);
  await titled(title);
  await wait(1200);
  return { id, state: made.id ?? made.window };
}
async function popOut(tab) {
  const before = shown();
  await clickPage(tab.id);
  await titled("Tab B popped out");
  const id = await newWindow(before, "the video window");
  await wait(1200);
  return id;
}

async function controlScene(button) {
  say(`control: a video window with no document window before it, ${button.name}`);
  const b = await open("video", "Tab B");
  const video = await popOut(b);
  await clickButton(video, button);
  const worked = await isGone(video, 5);
  shot(`control-${button.name.replaceAll(" ", "-")}`);
  if (worked) await titled("Tab B has its video back");
  await ask("windows.close", { window: b.state });
  if (!worked) throw new Error(`the control click missed the ${button.name}: look at the hover picture`);
  say(`PASS  the click reaches the ${button.name}`);
  await wait(800);
}
async function bugScene(button) {
  const began = Date.now();
  const at = (seconds) => wait(Math.max(0, began + seconds * 1000 - Date.now()));
  say(`scene: ${button.name}`);
  caption("1. Tab A opens a document Picture in Picture window");
  const a = await open("document", "Tab A");
  const before = shown();
  await clickPage(a.id);
  await titled("Tab A opened it");
  const documentWindow = await newWindow(before, "the document window");
  await at(5);
  caption("2. Tab A closes that window");
  await clickPage(a.id);
  check(await isGone(documentWindow, 5), "the document window closes");
  await at(8);
  caption("3. Tab B pops its video out");
  const b = await open("video", "Tab B");
  const video = await popOut(b);
  await at(14);
  caption("4. Tab A is closed");
  await ask("windows.close", { window: a.state });
  say("tab A is closed");
  await at(17);
  caption(`5. Click the video window's ${button.name}`);
  await clickButton(video, button);
  const closed = await isGone(video, 5);
  shot(button.name.replaceAll(" ", "-"));
  check(closed === (side === "after"), `${button.name}: the video window ${closed ? "closed" : "is still there after 5 s"}`);
  if (closed) {
    const back = await titled("Tab B has its video back").then(() => true, () => false);
    check(back, `${button.name}: the video is back in its tab`);
  }
  caption(`5. Click the video window's ${button.name}: ${closed ? "it closes" : "nothing happens"}`);
  await at(25);
  await ask("windows.close", { window: b.state }).catch(() => {});
  await isGone(video, 5);
  await at(27);
}

let recorder = null;
const film = () => {
  caption(`Picture in Picture, ${side} the fix`);
  recorder = spawn("ffmpeg", ["-hide_banner", "-loglevel", "warning", "-y", "-framerate", "30", ...grab, "-vf", `drawtext=fontfile=${font}:textfile=${side}-caption.txt:reload=1:expansion=none:fontcolor=white:fontsize=22:box=1:boxcolor=black@0.7:boxborderw=8:x=12:y=8`, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", `${side}.mp4`], { cwd: out, stdio: ["pipe", "inherit", "inherit"] });
};
try {
  await start();
  await controlScene(closeButton);
  await controlScene(returnButton);
  film();
  await wait(1000);
  await bugScene(closeButton);
  await bugScene(returnButton);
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

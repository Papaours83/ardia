import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { clientEnv, displayLaunch, focusedSwayView, quitOnceReady, resolveAppLayout, seedSession, startSway } from "./scripts/linux/smoke-gpui.mjs";

const [, , display, build, app, passes = "3"] = process.argv;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const run = (command, args, env) => spawnSync(command, args, { env, encoding: "utf8", timeout: 15_000 });

async function until(test, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = await test();
    if (found) return found;
    await wait(20);
  }
  return null;
}

async function launch(pass) {
  const scratch = mkdtempSync(join(tmpdir(), "typing-"));
  const typed = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/s") typed.push(url.searchParams.get("q"));
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><title>typing</title>ok");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const data = join(scratch, "data");
  const home = join(scratch, "home");
  mkdirSync(data, { mode: 0o700 });
  mkdirSync(home, { mode: 0o700 });
  seedSession(data);
  const session = JSON.parse(readFileSync(join(data, "session.json"), "utf8"));
  Object.assign(session.settings, { searchEngine: "typing", customSearchEngines: [{ id: "typing", name: "Typing", keyword: "typing", url: `http://127.0.0.1:${server.address().port}/s?q=%s` }] });
  writeFileSync(join(data, "session.json"), JSON.stringify(session));
  const base = { ...process.env, LC_CTYPE: "en_US.UTF-8" };
  let sway = null, screen = null, held = null, input;
  if (display === "wayland") {
    sway = await startSway(join(scratch, "sway"));
    input = clientEnv(sway);
    held = spawn("wtype", ["-"], { env: input, stdio: ["pipe", "ignore", "ignore"] });
  } else {
    const name = `:${90 + pass + (build === "new" ? 5 : 0)}`;
    screen = spawn("Xvfb", [name, "-screen", "0", "1280x1024x24"], { stdio: "ignore" });
    input = { ...base, DISPLAY: name };
    if (!(await until(() => run("setxkbmap", ["-layout", "us", "-variant", "intl", "-option", "compose:ralt"], input).status === 0, 10_000))) throw new Error("no X display");
  }
  const { command, args, env } = displayLaunch({ xvfb: false, wayland: sway, noSandbox: true }, resolveAppLayout(resolve(app)).launcher, { ...base, DISPLAY: input.DISPLAY, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"), XDG_DATA_HOME: join(home, ".local/share"), ARDIA_DATA_DIR: data });
  const began = Date.now();
  const proc = spawn(command, args, { env, detached: true, stdio: "ignore" });
  let ended = null;
  proc.on("exit", (code, signal) => { ended = { code, signal }; });
  const focused = () => {
    if (sway) {
      try { return focusedSwayView(JSON.parse(run("swaymsg", ["-s", sway.ipc, "-t", "get_tree", "-r"], input).stdout))?.appId === "ardia"; } catch { return false; }
    }
    const window = Number(run("xdotool", ["getwindowfocus", "-f"], input).stdout);
    const root = Number(/Window id: (0x[0-9a-f]+)/.exec(run("xwininfo", ["-root"], input).stdout)?.[1] ?? 0);
    return window > 1 && window !== root;
  };
  let first = true;
  const press = (...keys) => {
    const chord = (key) => {
      const parts = key.split("+");
      const last = parts.pop();
      return [...parts.flatMap((part) => ["-M", part]), "-k", last, ...parts.flatMap((part) => ["-m", part])];
    };
    const settle = first || keys[0] === "ctrl+t" ? [] : ["-k", "Shift_L", "-s", "200"];
    first = false;
    const done = sway ? run("wtype", ["-d", "25", ...settle, ...keys.flatMap(chord)], input) : run("xdotool", ["key", "--delay", "25", ...keys], input);
    if (done.status !== 0) throw new Error(`typing failed: ${done.stderr}`);
  };
  const result = async (name, ...keys) => {
    const before = typed.length;
    press(...keys);
    await until(() => typed.length > before || ended, 6_000);
    console.log(JSON.stringify({ display, build, pass, step: name, got: typed.length > before ? typed.at(-1) : null, ms: Date.now() - began }));
    await wait(400);
  };
  const field = async () => {
    press("ctrl+t");
    await wait(700);
  };
  try {
    const up = await until(() => focused() || ended, 30_000);
    console.log(JSON.stringify({ display, build, pass, step: "focused", got: up === true, ms: Date.now() - began }));
    await result("first keys", "dead_acute", "e", "Return");
    await field();
    await result("sequence", "a", "dead_diaeresis", "u", "b", "Return");
    await field();
    await result("compose key", "Multi_key", "s", "s", "x", "Return");
    if (!sway) run("setxkbmap", ["-layout", "de", "-option", "compose:ralt"], input);
    await field();
    await result("after a layout switch", "o", "dead_acute", "e", "Return");
    await field();
    press("dead_acute");
    await wait(300);
    if (!sway) run("setxkbmap", ["-layout", "us", "-variant", "intl", "-option", "compose:ralt"], input);
    await wait(300);
    await result("switch inside a sequence", "e", "m", "Return");
    writeFileSync(join(home, ".XCompose"), 'include "%L"\n<dead_acute> <e> : "Q" Q\n');
    if (sway) press("Shift_L");
    else run("setxkbmap", ["-layout", "de", "-option", "compose:ralt"], input);
    await wait(700);
    await field();
    await result("after editing .XCompose", "y", "dead_acute", "e", "Return");
    await quitOnceReady(data, { until: Date.now() + 10_000 });
    await until(() => ended, 10_000);
    console.log(JSON.stringify({ display, build, pass, step: "quit", got: ended }));
  } finally {
    try { process.kill(-proc.pid, "SIGKILL"); } catch {}
    held?.kill("SIGKILL");
    screen?.kill("SIGKILL");
    await sway?.stop();
    server.closeAllConnections();
    server.close();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
}

for (let pass = 1; pass <= Number(passes); pass += 1) {
  try {
    await launch(pass);
  } catch (error) {
    console.log(JSON.stringify({ display, build, pass, step: "ERROR", got: String(error.stack ?? error).slice(0, 600) }));
  }
}
process.exit(0);

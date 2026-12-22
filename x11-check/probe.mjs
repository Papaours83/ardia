import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { COMMAND_BAR_MIN_POINTS, CONTROL_PROTOCOL, FIELD_BOX, FIELD_COLOR, PAGE_COLOR, RUN_MARKER, SOCKET_NAME, captureX11Frame, clickX11, coveredPagePixels, encodePng, findPage, holdVirtualPointer, isTransientStartupTimeout, keysX11, latestViewport, pagePressAway, parsePpm, resolveAppLayout, seedSession, statusReady, tryConnectUnix, watchProcessFamily } from "../scripts/linux/smoke-gpui.mjs";

const [app, out, label, wm, rounds] = process.argv.slice(2);
const css = (c) => `rgb(${c.join(",")})`;
const PAGE = `<!doctype html><title>Keyboard check</title><style>html,body{margin:0;height:100%;overflow:hidden;background:${css(PAGE_COLOR)}}div{position:fixed;left:${FIELD_BOX.x}px;top:${FIELD_BOX.y}px;width:${FIELD_BOX.width}px;height:${FIELD_BOX.height}px;background:${css(FIELD_COLOR)}}</style><div></div><script>
const report=(p)=>fetch("/event?"+new URLSearchParams(p),{cache:"no-store"}).catch(()=>{});
const layout=()=>report({type:"ready",width:innerWidth,height:innerHeight,scale:devicePixelRatio});
addEventListener("click",()=>report({type:"click"}));
addEventListener("keydown",(e)=>report({type:"key",key:e.key}),true);
addEventListener("keyup",(e)=>report({type:"up",key:e.key}),true);
addEventListener("load",()=>requestAnimationFrame(()=>requestAnimationFrame(layout)));addEventListener("resize",layout);
</script>`;
const CASES = [
  { name: "Ctrl+L, pointer over C", click: "page", at: "page", open: "ctrl+l" },
  { name: "Ctrl+L, pointer over A", click: "page", at: "sidebar", open: "ctrl+l" },
  { name: "Ctrl+L, pointer outside", click: "page", at: "outside", open: "ctrl+l" },
  { name: "Ctrl+L after a click on A, pointer over C", click: "sidebar", at: "page", open: "ctrl+l" },
  { name: "Ctrl+T, pointer over C", click: "page", at: "page", open: "ctrl+t", setting: true },
  { name: "no bar, pointer over C", click: "page", at: "page" },
  { name: "no bar, pointer over A", click: "page", at: "sidebar" },
  { name: "no bar, pointer outside", click: "page", at: "outside" },
  { name: "held key, pointer over C", click: "page", at: "page", open: "ctrl+l", hold: true },
  { name: "Korean, pointer over C", click: "page", at: "page", open: "ctrl+l", korean: true },
  { name: "Korean, pointer over A", click: "page", at: "sidebar", open: "ctrl+l", korean: true },
  { name: "click into C with the bar open", click: "page", at: "page", open: "ctrl+l", into: 1 },
  { name: "click into C with Find open", click: "page", at: "page", open: "ctrl+f", find: true, into: 1 },
  { name: "right click C with the bar open, Escape", click: "page", at: "page", open: "ctrl+l", into: 3 },
  { name: "right click C with no bar, Escape", click: "page", at: "page", into: 3 },
  { name: "to another window and back three times, pointer over A", click: "page", at: "sidebar", trips: 3 },
  { name: "to another window and back three times, pointer outside", click: "page", at: "outside", trips: 3 },
  { name: "Ctrl+L, to another window and back, pointer over C", click: "page", at: "page", open: "ctrl+l", back: true },
  { name: "Ctrl+L and letters at once, pointer over C", click: "page", at: "page", rapid: 20, only: "openbox", rounds: 2 },
  { name: "Find open, pointer over C", click: "page", at: "page", open: "ctrl+f", find: true },
  { name: "no bar after a click on A, pointer over C", click: "sidebar", at: "page" },
  { name: "Space after a middle click on A, pointer over C", click: "sidebar", at: "page", space: true, rounds: 2 },
  { name: "Ctrl+Tab held, pointer over C", click: "page", at: "page", tabs: true, held: true, rounds: 2 },
  { name: "Ctrl+Tab to another C, pointer over A", click: "page", at: "sidebar", tabs: true },
].filter((plan) => !(plan.korean && wm === "xwayland") && (!plan.only || plan.only === wm));

async function once(plan, round) {
  const row = { label, wm, name: plan.name, round };
  const scratch = mkdtempSync(join(tmpdir(), "keys-"));
  const marker = randomUUID();
  const env = { ...process.env, XDG_SESSION_TYPE: "x11", GSETTINGS_BACKEND: "memory", LC_ALL: "C.UTF-8", RUST_LOG: "info", [RUN_MARKER]: marker };
  for (const n of ["DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS", "GNOME_KEYRING_CONTROL", "ARDIA_BACKGROUND", "XMODIFIERS"]) delete env[n];
  for (const [n, d] of Object.entries({ HOME: "home", XDG_RUNTIME_DIR: "run", XDG_CONFIG_HOME: "config", XDG_DATA_HOME: "share", XDG_CACHE_HOME: "cache", XDG_STATE_HOME: "state", ARDIA_DATA_DIR: "data" })) mkdirSync((env[n] = join(scratch, d)), { mode: 0o700 });
  const file = `${label}-${wm}-${plan.name.replace(/\W+/g, "-")}-${round}`;
  const events = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/event") events.push(Object.fromEntries(url.searchParams));
    res.writeHead(url.pathname === "/page" ? 200 : 204, { "Content-Type": "text/html", "Cache-Control": "no-store" });
    res.end(url.pathname === "/page" ? PAGE : undefined);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  let client = null;
  let pointer = null;
  let family = null;
  const start = (command, args, { answers = false, cwd, env: own = env } = {}) => {
    const log = openSync(join(out, `${file}.log`), "a");
    const proc = spawn(command, args, { env: own, cwd, detached: true, stdio: ["ignore", log, log, ...(answers ? ["pipe"] : [])] });
    closeSync(log);
    proc.on("error", (error) => (row.error ??= `${command} didn't start: ${error.message}`));
    if (!family && proc.pid) family = watchProcessFamily(proc.pid, { marker });
    let text = "";
    proc.stdio[3]?.on("data", (c) => (text += c));
    return () => /^(.+)\n/.exec(text)?.[1];
  };
  const wait = async (what, ms, probe) => {
    for (const end = Date.now() + ms; ; await sleep(50)) {
      const found = await probe();
      if (found) return found;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    }
  };
  const tool = (c, a, input) => spawnSync(c, a, { env, input, encoding: "utf8", timeout: 10_000 });
  try {
    const sway = wm === "xwayland";
    env.DBUS_SESSION_BUS_ADDRESS = await wait("dbus", 10_000, start("dbus-daemon", ["--session", "--nofork", "--print-address=3"], { answers: true }));
    if (sway) {
      Object.assign(env, { WLR_BACKENDS: "headless", WLR_RENDERER: "pixman", WLR_LIBINPUT_NO_DEVICES: "1" });
      const config = join(scratch, "sway.config");
      writeFileSync(config, 'output * mode 1280x1024 position 0 0 scale 1\nxwayland force\ndefault_border none\ndefault_floating_border none\nfocus_follows_mouse no\nfor_window [class=".*"] floating enable, move position 0 0\n');
      start("sway", ["-c", config]);
      const named = (pattern) => () => readdirSync(env.XDG_RUNTIME_DIR).find((n) => pattern.test(n));
      env.SWAYSOCK = join(env.XDG_RUNTIME_DIR, await wait("sway", 15_000, named(/^sway-ipc\..+\.sock$/)));
      env.WAYLAND_DISPLAY = await wait("its display", 10_000, named(/^wayland-\d+$/));
      const exported = join(scratch, "sway.env");
      tool("swaymsg", ["exec", `env > ${exported}`]);
      env.DISPLAY = await wait("XWayland", 15_000, () => {
        try {
          return /^DISPLAY=(.+)$/m.exec(readFileSync(exported, "utf8"))?.[1];
        } catch {
          return null;
        }
      });
      pointer = await holdVirtualPointer({ runtimeDir: env.XDG_RUNTIME_DIR, name: env.WAYLAND_DISPLAY });
    } else {
      env.DISPLAY = `:${await wait("Xvfb", 15_000, start("Xvfb", ["-displayfd", "3", "-screen", "0", "1280x1024x24", "-nolisten", "tcp", "-noreset"], { answers: true }))}`;
      if (wm !== "none") {
        start(wm, wm === "xfwm4" ? ["--sm-client-disable"] : ["--sm-disable"]);
        await wait(wm, 10_000, () => /window id/.test(tool("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"]).stdout));
      }
    }
    tool("gnome-keyring-daemon", ["--unlock", "--components=secrets"], randomBytes(16).toString("hex"));
    if (plan.korean) {
      env.XMODIFIERS = "@im=ibus";
      start("ibus-daemon", ["--xim", "--panel", "disable"]);
      await wait("the Korean engine", 20_000, () => tool("ibus", ["list-engine", "--name-only"]).stdout?.includes("hangul"));
      await wait("Korean to be on", 15_000, () => tool("ibus", ["engine", "hangul"]).status === 0);
    }
    const display = { DISPLAY: env.DISPLAY };
    const seat = (...a) => tool("swaymsg", ["seat", "-", "cursor", ...a]);
    const shot = () => {
      if (!sway) return captureX11Frame(display, join(scratch, "f.ppm"));
      tool("grim", ["-t", "ppm", join(scratch, "g.ppm")]);
      return parsePpm(readFileSync(join(scratch, "g.ppm")));
    };
    const move = ({ x, y }) => (sway ? seat("set", String(x), String(y)) : tool("xdotool", ["mousemove", String(x), String(y)]));
    const click = async (at) => {
      if (!sway) return clickX11(display, at, 1);
      move(at);
      await sleep(150);
      seat("press", "button1");
      await sleep(50);
      seat("release", "button1");
    };
    const typed = (...a) => tool("wtype", ["-k", "Shift_L", "-s", "150", ...a, "-s", "100"]);
    const key = (chord) => {
      if (!sway) return keysX11(display, chord);
      const mods = chord.split("+");
      const last = mods.pop();
      typed(...mods.flatMap((m) => ["-M", m]), "-k", last, ...mods.flatMap((m) => ["-m", m]));
    };
    seedSession(env.ARDIA_DATA_DIR);
    writeFileSync(join(env.ARDIA_DATA_DIR, "telemetry.json"), JSON.stringify({ sharing: false, installId: null, decidedAt: 1, askDoneAt: 1 }));
    const layout = resolveAppLayout(app);
    const { WAYLAND_DISPLAY, SWAYSOCK, ...appEnv } = env;
    start(layout.launcher, ["--no-onboarding", "--ozone-platform=x11"], { cwd: layout.runtime, env: appEnv });
    client = await wait("the control socket", 90_000, () => tryConnectUnix(join(env.ARDIA_DATA_DIR, SOCKET_NAME)).catch(() => null));
    let id = 0;
    const call = (m, p = {}) => client.request((id += 1), m, p);
    const early = (m, p) => call(m, p).catch((e) => (isTransientStartupTimeout(e) ? null : Promise.reject(e)));
    await wait("hello", 30_000, () => early("hello", { protocol: CONTROL_PROTOCOL }));
    await wait("a window", 30_000, async () => statusReady(await early("status")));
    if (plan.setting) await call("settings.set", { values: { newTabOpens: "commandBar" } });
    await call("new_tab", { url: `http://127.0.0.1:${server.address().port}/page` });
    if (plan.tabs) {
      await wait("the first page", 30_000, () => events.some((e) => e.type === "ready"));
      await call("new_tab", { url: `http://127.0.0.1:${server.address().port}/page` });
      await wait("the second page", 30_000, () => events.filter((e) => e.type === "ready").length > 1);
      await sleep(1_000);
    }
    const { page } = await wait("the page on screen", 40_000, () => {
      const v = latestViewport(events.filter((e) => e.type === "ready"));
      const f = v && findPage(shot(), v);
      return f?.ok && f;
    });
    const spots = { page: pagePressAway(page), sidebar: { x: page.x - 96, y: page.y + page.height - 200 }, outside: { x: 1270, y: 1014 } };
    await sleep(700);
    await click(spots[plan.click]);
    if (plan.click === "page") await wait("the click", 8_000, () => events.some((e) => e.type === "click"));
    await sleep(500);
    move(spots[plan.at]);
    await sleep(500);
    if (plan.at === "outside") {
      const image = shot();
      const at = (spots.outside.y * image.width + spots.outside.x) * 3;
      const far = [0, 1, 2].map((c) => image.pixels[at + c]);
      if (far.some((c) => c > 12)) throw new Error(`the pointer isn't outside the window: the screen shows ${far} there`);
    }
    const covered = () => coveredPagePixels(shot(), page);
    const barOpen = () => covered() >= (plan.find ? 3_000 : COMMAND_BAR_MIN_POINTS);
    if (plan.open) {
      key(plan.open);
      await wait("the bar to open", 5_000, barOpen);
      await sleep(500);
    }
    const heard = () => events.filter((e) => e.type === "key" && !["Control", "Shift"].includes(e.key)).map((e) => e.key);
    const copied = async () => {
      key("ctrl+a");
      key("ctrl+c");
      await sleep(500);
      return (tool("xclip", ["-o", "-selection", "clipboard"]).stdout ?? "").trim();
    };
    const enter = async () => {
      if (plan.hold && sway) typed("-P", "a", "-s", "900", "-p", "a");
      else if (plan.hold) {
        tool("xdotool", ["keydown", "a"]);
        await sleep(900);
        tool("xdotool", ["keyup", "a"]);
      } else for (const k of plan.korean ? ["g", "k", "s"] : ["a", "b", "c"]) key(k);
      await sleep(800);
    };
    const lines = [];
    const travel = async (trips, after) => {
      const switcher = spawn("python3", ["-I", fileURLToPath(new URL("./switch.py", import.meta.url))], { env, stdio: ["pipe", "pipe", "inherit"] });
      try {
        switcher.on("error", () => {});
        switcher.stdin.on("error", () => {});
        switcher.stdout.on("data", (c) => lines.push(...String(c).trim().split("\n")));
        await wait("the other window", 10_000, () => lines.includes("ready"));
        for (let n = 1; n <= trips; n += 1) {
          for (const to of ["away", "back"]) {
            const seen = lines.length;
            switcher.stdin.write(`${to}\n`);
            await wait(`the switch ${to}`, 8_000, () => lines.length > seen);
            if (lines.at(-1) !== "done") throw new Error(`trip ${n}: ${lines.at(-1)}`);
            await sleep(700);
          }
          await after?.();
        }
      } finally {
        switcher.kill();
      }
    };
    if (plan.back) await travel(1);
    if (plan.rapid) {
      const tries = [];
      for (let n = 0; n < plan.rapid; n += 1) {
        const from = heard().length;
        tool("xdotool", ["key", "--delay", "12", "ctrl+l", "a", "b", "c"]);
        await wait("the bar to open", 5_000, barOpen);
        await sleep(500);
        const leaked = heard().slice(from).filter((k) => /^[abc]$/.test(k)).length;
        tool("xclip", ["-i", "-selection", "clipboard"], "none");
        tries.push({ leaked, kept: (await copied()).length });
        if (n === 0) writeFileSync(join(out, `${file}.png`), encodePng(shot()));
        await click(spots.page);
        await wait("the bar to close", 5_000, () => !barOpen());
        await sleep(300);
      }
      const clean = tries.filter((t) => t.leaked === 0 && t.kept === 3).length;
      const all = tries.filter((t) => t.leaked === 3).length;
      row.letters = `${clean} of ${tries.length} tries right, C got every letter in ${all} and some in ${tries.filter((t) => t.leaked > 0 && t.leaked < 3).length}, bar lengths ${tries.map((t) => t.kept).join(",")}`;
      row.escape = "not checked";
      row.ok = clean === tries.length;
      return finished();
    }
    if (plan.space) {
      clickX11(display, spots.sidebar, 2);
      await sleep(500);
      move(spots.page);
      await sleep(500);
      const from = heard().length;
      key("space");
      await sleep(700);
      const got = heard().slice(from).filter((k) => k === " ").length;
      row.letters = `C had ${got} of 1 Space`;
      row.escape = "not checked";
      row.ok = got === 1;
      return finished();
    }
    if (plan.held) {
      const from = events.length;
      const tab = async () => JSON.parse(JSON.stringify(await call("status"))).activeTab;
      const first = await tab();
      tool("xdotool", ["keydown", "ctrl"]);
      tool("xdotool", ["key", "Tab"]);
      await sleep(900);
      const during = await tab();
      tool("xdotool", ["keyup", "ctrl"]);
      await sleep(900);
      const after = await tab();
      const ups = events.slice(from).filter((e) => e.type === "up").map((e) => e.key).join(" ") || "none";
      const downs = events.slice(from).filter((e) => e.type === "key").map((e) => e.key).join(" ") || "none";
      const typed = heard().length;
      for (const k of ["a", "b", "c"]) key(k);
      await sleep(700);
      const text = heard().slice(typed).join("");
      row.letters = `tab changed while held ${during !== first}, after the release ${after !== first}, C heard presses ${downs} and releases ${ups}, then ${text.length} of 3 letters`;
      row.escape = "not checked";
      row.ok = after !== first && text === "abc";
      return finished();
    }
    if (plan.into || plan.trips || plan.tabs) {
      const letters = async () => {
        const from = heard().length;
        for (const k of ["a", "b", "c"]) key(k);
        await sleep(700);
        return heard().slice(from).join("");
      };
      const got = [];
      if (plan.into) {
        if (plan.into === 3) {
          clickX11(display, spots.page, 3);
          await sleep(800);
          row.menu = `${covered()} px covered after the right click`;
          key("Escape");
        } else {
          await click(spots.page);
        }
        await sleep(500);
        row.menu = `${row.menu ? `${row.menu}, ` : ""}${covered()} px covered before typing`;
        got.push(await letters());
      } else if (plan.tabs) {
        key("ctrl+Tab");
        await sleep(1_200);
        got.push(await letters());
      } else {
        await travel(plan.trips, async () => got.push(await letters()));
      }
      writeFileSync(join(out, `${file}.png`), encodePng(shot()));
      row.keyboard = got.every((text) => text === "abc") ? "page" : `C had ${got.map((text) => `${text.length} of 3`).join(", ")}`;
      row.letters = `C had ${got.map((text) => `${text.length} of 3`).join(", ")}`;
      row.escape = row.menu ?? "not checked";
      row.ok = row.keyboard === "page";
      return finished();
    }
    if (plan.korean) key("shift+space");
    const before = heard().length;
    await enter();
    let atPage = heard().slice(before).join("");
    row.bar = plan.open ? await copied() : "";
    if (plan.korean && row.bar === "gks") {
      key("shift+space");
      await enter();
      row.bar = await copied();
      atPage = heard().slice(before).join("");
    }
    writeFileSync(join(out, `${file}.png`), encodePng(shot()));
    const wanted = plan.hold ? /^a{3,20}$/ : plan.korean ? /^\ud55c$/ : /^abc$/;
    const barHas = wanted.test(row.bar);
    row.keyboard = atPage && barHas ? "both" : barHas ? "bar" : atPage ? "page" : "neither";
    row.letters = `bar has ${row.bar.length} characters, C had ${[...atPage].length} keys`;
    row.ok = row.keyboard === (plan.open ? "bar" : "page") && (Boolean(plan.open) || wanted.test(atPage));
    if (plan.open) {
      row.escape = "still open";
      for (let n = 1; n <= 3 && row.escape === "still open"; n += 1) {
        key("Escape");
        for (const end = Date.now() + 1_500; Date.now() < end && row.escape === "still open"; await sleep(100)) if (!barOpen()) row.escape = `closed at press ${n}`;
      }
      row.ok &&= row.escape === "closed at press 1";
    } else {
      const count = heard().length;
      key("Escape");
      await sleep(500);
      row.escape = heard().slice(count).join(" ") === "Escape" ? "went to C once" : "didn't go to C once";
      row.ok &&= row.escape === "went to C once";
    }
  } catch (error) {
    row.error ??= error.message;
  } finally {
    client?.close();
    pointer?.close();
    server.close();
    server.closeAllConnections();
    await family?.stop();
    try {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      console.log(`      left ${scratch} behind: ${error.code}`);
    }
  }
  return finished();
  function finished() {
  const verdict = row.error ? "NOT RUN" : row.ok ? "PASS" : "FAIL";
  console.log(`${verdict} | ${label} | ${wm} | ${plan.name} | ${row.letters ?? "?"} | Escape: ${row.escape ?? "?"}${row.error ? ` | ${row.error}` : ""}`);
  return { ...row, verdict };
  }
}

mkdirSync(out, { recursive: true });
const rows = [];
for (let round = 1; round <= 3; round += 1) for (const plan of CASES) if (round <= (plan.rounds ?? Number(rounds))) rows.push(await once(plan, round));
writeFileSync(join(out, `${label}-${wm}.json`), JSON.stringify(rows, null, 1));
const count = (verdict) => rows.filter((row) => row.verdict === verdict).length;
console.log(`TOTAL | ${label} | ${wm} | ${count("PASS")} pass, ${count("FAIL")} fail, ${count("NOT RUN")} not run, of ${rows.length}`);
process.exitCode = count("NOT RUN") ? 2 : count("FAIL") ? 1 : 0;

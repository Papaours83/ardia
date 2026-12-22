const [appDir, out, side] = process.argv.slice(2);
const wanted = [["Name", "Pat Example"], ["Street Address", "1 Sample Street"], ["City", "Sampletown"], ["ZIP / Postal Code", "10001"], ["Country / Region", "US"]];
const [WIDTH, HEIGHT] = [720, 480];
const FIELDS = ["Name", "Organization", "Street Address", "Apt, Suite, etc.", "City", "State / Province", "ZIP / Postal Code", "Country / Region", "Phone", "Email"];
const fixed = side === "after";
mkdirSync(out, { recursive: true });
const scrub = scrubber(wanted.map(([, text]) => text).filter((text) => text.length > 2));
const say = (line) => console.log(scrub(line));
const right = [];
const check = (passed, line) => {
  right.push(passed);
  say(`${passed ? "PASS" : "FAIL"}  ${side}: ${line}`);
};
const blank = createServer((req, res) => res.setHeader("Content-Type", "text/html").end("<title>Test page</title>"));
await new Promise((ready) => blank.listen(0, "127.0.0.1", ready));
let app;
try {
  app = await openOnLinux(resolve(appDir), `http://127.0.0.1:${blank.address().port}/`);
  const settings = settingsOf(app);
  const x11 = (...args) => spawnSync("xdotool", args, { env: app.env, encoding: "utf8", timeout: 20_000 }).stdout.trim();
  const nodes = () => (app.tree().windows ?? []).filter((window) => /settings/i.test(window.title)).flatMap((window) => window.nodes);
  const box = (name) => nodes().find((node) => (node.label || node.title) === name && node.w > 0 && node.h > 0);
  const buttons = () => ["Cancel", "Save"].map((name) => {
    const at = box(name);
    return { name, shown: Boolean(at) && at.y >= 0 && at.y + at.h <= HEIGHT, says: at ? `${name} from ${Math.round(at.y)} to ${Math.round(at.y + at.h)}` : `${name} not found` };
  });
  const visible = (when, want) => {
    const now = buttons();
    check(now.every((one) => one.shown) === want, `${when}, ${now.map((one) => one.says).join(" and ")} of ${HEIGHT}: ${now.every((one) => one.shown) ? "both fit in" : "not both in"} the window`);
  };
  const walk = async (key, names, mark) => {
    const wrong = [];
    for (const [index, name] of names.entries()) {
      if (index || mark === "up") await settings.send({ type: "key", key });
      await sleep(500);
      const at = nodes().find((node) => (node.label || node.title) === name && /text|entry|field/i.test(node.role));
      const save = box("Save");
      const [top, bottom] = at ? [Math.round(at.y), Math.round(at.y + at.h)] : [-1, -1];
      const limit = Math.min(HEIGHT, save && save.y > 0 ? Math.round(save.y) : HEIGHT);
      const inView = Boolean(at) && at.h > 0 && top >= 0 && bottom <= limit;
      const typed = `${mark}${index}`;
      await settings.send({ type: "text", text: typed });
      await sleep(250);
      const focused = nodes().some((node) => (node.label || node.title) === name && String(node.value ?? "").includes(typed));
      say(`${side}: ${key} to ${name}: ${focused ? "focused" : "NOT focused"}, from ${top} to ${bottom}, room until ${limit}: ${inView ? "in view" : "OUT OF VIEW"}`);
      if (!inView || !focused) {
        wrong.push(name);
        app.picture(join(out, `tab-${mark}-${index}.png`));
      }
    }
    return wrong;
  };
  const resize = async (width, height) => {
    const id = x11("search", "--onlyvisible", "--name", "[Ss]ettings").split("\n").at(-1);
    x11("windowsize", id, String(width), String(height));
    await until(`the Settings window didn't take ${width} x ${height}`, () => /WIDTH=(\d+)\nHEIGHT=(\d+)/.exec(x11("getwindowgeometry", "--shell", id))?.slice(1).join("x") === `${width}x${height}`, { timeoutMs: 10_000 }).catch((error) => {
      const names = [...(spawnSync("xwininfo", ["-root", "-tree"], { env: app.env, encoding: "utf8", timeout: 20_000 }).stdout ?? "").matchAll(/0x[0-9a-f]+ "([^"]*)"/g)].map((one) => one[1]);
      throw new Error(`${error.message}; the windows are ${[...new Set(names)].join(" | ")}`);
    });
    await sleep(800);
  };
  const saved = async () => (await app.control.must("autofill.list")).addresses.length;
  await app.control.must("open_url", { url: "ardia://settings/addresses" });
  await settings.named("Add Address…");
  await resize(WIDTH, HEIGHT);
  const stop = await app.record(join(out, "short-window.mp4"));
  try {
    await settings.press("Add Address…");
    await sleep(2500);
    visible("after opening Add Address", fixed);
    app.picture(join(out, "opened.png"));
    const down = await walk("tab", FIELDS, "down");
    app.picture(join(out, "tab-last.png"));
    const up = await walk("shift-tab", FIELDS.slice(0, -1).reverse(), "up");
    app.picture(join(out, "tab-first.png"));
    const lost = [...down.map((name) => `${name} on the way down`), ...up.map((name) => `${name} on the way up`)];
    const line = lost.length ? `with Tab, not in view or not focused: ${lost.join(", ")}` : "with Tab and Shift-Tab every address field is focused and in view";
    if (fixed) check(!lost.length, line);
    else say(`${side}: ${line}`);
    for (let i = 0; i < 8; i += 1) {
      await settings.send({ type: "scroll", x: WIDTH / 2 + 60, y: HEIGHT / 2, dx: 0, dy: -60 });
      await sleep(150);
    }
    await sleep(1200);
    visible("after scrolling down over the rows", fixed);
    app.picture(join(out, "scrolled.png"));
    if (fixed) {
      const email = box("Email");
      check(Boolean(email) && email.y >= 0 && email.y + email.h <= (box("Save")?.y ?? 0), "the last row, Email, can be scrolled into view above the buttons");
      for (let i = 0; i < 8; i += 1) await settings.send({ type: "scroll", x: WIDTH / 2 + 60, y: HEIGHT / 2, dx: 0, dy: 60 });
      await sleep(800);
      await settings.click(await settings.field("Name"));
      await settings.send({ type: "key", key: SELECT_ALL }, { type: "text", text: wanted[0][1] });
      await sleep(500);
      await settings.press("Save");
      await settings.gone("Save");
      await until("the address wasn't saved", async () => (await saved()) === 1);
      check(true, "Save works in the short window: 1 address is saved");
    }
    await sleep(3000);
  } finally {
    await stop();
  }
  if (fixed) {
    await resize(900, 660);
    for (const expected of [2, 2]) {
      await settings.press("Add Address…");
      for (const [name, text] of wanted) {
        await settings.click(await settings.field(name));
        await settings.send({ type: "text", text });
        await sleep(200);
      }
      await settings.press("Save");
      await sleep(3500);
      check((await saved()) === expected, `${await saved()} addresses are saved`);
    }
    const cancel = box("Cancel");
    const save = box("Save");
    check(Boolean(cancel && save) && Math.max(cancel.y + cancel.h, save.y + save.h) <= 660, "with the message showing at 900 x 660, Cancel and Save are in the window; the picture shows whether they are inside the dialog");
    app.picture(join(out, "message.png"));
    await resize(WIDTH, HEIGHT);
    visible("with the message showing in the short window", true);
    app.picture(join(out, "message-short.png"));
  }
} catch (error) {
  right.push(false);
  say(`FAIL  ${side}: ${error.message}`);
  app?.picture(join(out, "failed.png"));
} finally {
  await app?.close();
  blank.closeAllConnections();
  blank.close();
}
process.exitCode = right.length && right.every(Boolean) ? 0 : 1;

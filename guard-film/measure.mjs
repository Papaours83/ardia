import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dataRoot, desk, finish, mainWindow, out, say, seed, start } from "./lib.mjs";

const measured = async (label, dir) => {
  let box = null;
  await start(label, dir, async (run) => { await run.until(4_000); box = mainWindow(await desk("list")); return "measured"; });
  return box;
};
const empty = path.join(dataRoot, "never-used");
mkdirSync(empty, { recursive: true });
const wanted = await measured("size-of-a-fresh-window", empty);
if (!wanted) throw new Error("Ardia's own window was not found");
let same = false;
let frame = [wanted.left + 8, wanted.top, wanted.width - 16, wanted.height - 8];
let got = null;
for (let round = 1; round <= 3; round++) {
  got = await measured(`size-of-a-seeded-window-${round}`, seed(`seeded-${round}`, frame));
  const off = [wanted.left - got.left, wanted.top - got.top, wanted.width - got.width, wanted.height - got.height];
  say("SIZE", { round, wanted, got, frame, off });
  same = off.every((n) => n === 0);
  if (same) break;
  frame = frame.map((n, i) => n + off[i]);
}
if (!same) throw new Error("a seeded window never got the fresh window's size");
writeFileSync(path.join(out, "frame.json"), JSON.stringify({ frame, wanted }));
finish(0);

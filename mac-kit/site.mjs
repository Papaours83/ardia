import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { join } from "node:path";

const INK = [232, 96, 24];
function paint(x, y) {
  const dx = x - 0.5, dy = y - 0.5, r = Math.hypot(dx, dy);
  if (Math.max(Math.abs(dx), Math.abs(dy)) > 0.47) return [0, 0, 0, 0];
  const petals = r < 0.4 && r > 0.1 && Math.cos(Math.atan2(dy, dx) * 8) > 0.35;
  const ring = Math.abs(r - 0.42) < 0.02;
  return petals || ring || r < 0.055 ? [255, 255, 255, 255] : [...INK, 255];
}
export function png(side) {
  const fine = 8, rows = Buffer.alloc(side * (side * 4 + 1));
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const sum = [0, 0, 0, 0];
    for (let v = 0; v < fine; v++) for (let u = 0; u < fine; u++) {
      const c = paint((x + (u + 0.5) / fine) / side, (y + (v + 0.5) / fine) / side);
      for (let i = 0; i < 3; i++) sum[i] += c[i] * c[3];
      sum[3] += c[3];
    }
    const at = y * (side * 4 + 1) + 1 + x * 4;
    for (let i = 0; i < 3; i++) rows[at + i] = sum[3] ? sum[i] / sum[3] : 0;
    rows[at + 3] = sum[3] / (fine * fine);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(side, 0); head.writeUInt32BE(side, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
function ico(side) {
  const image = png(side), head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = side; head[7] = side; head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
  head.writeUInt32LE(image.length, 14); head.writeUInt32LE(22, 18);
  return Buffer.concat([head, image]);
}
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Garden Almanac</title>
<link rel="shortcut icon" href="/favicon.ico">
<link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="/icon-16.png">
</head><body style="font:18px system-ui;margin:48px"><h1>Garden Almanac</h1><p>A made-up page that offers its icon in three files.</p></body></html>`;
export function serve() {
  const files = { "/": ["text/html; charset=utf-8", PAGE], "/favicon.ico": ["image/x-icon", ico(16)], "/icon-32.png": ["image/png", png(32)], "/icon-16.png": ["image/png", png(16)] };
  const server = createServer((request, response) => {
    appendFileSync(join(process.env.ICON_LOG, "requests.txt"), `${server.address().port} ${request.url} ${request.headers["user-agent"] ?? "no user agent"}\n`);
    const found = files[request.url];
    response.writeHead(found ? 200 : 404, { "Content-Type": found?.[0] ?? "text/plain", "Cache-Control": "no-store" });
    response.end(found?.[1] ?? "");
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } })));
}

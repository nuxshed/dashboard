// Builds the client into a single self-contained dist/index.html (JS + CSS inlined)
// targeting Safari 12, plus the home-screen icon. Fails if over the size budget.
import { build } from "esbuild";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { watch } from "node:fs";
import { deflateSync, gzipSync } from "node:zlib";

const BUDGET = 30 * 1024; // gzipped bytes, all JS + CSS + HTML
const TARGET = ["safari12"];
const src = new URL("../client/", import.meta.url);
const out = new URL("../dist/", import.meta.url);

async function buildOnce() {
  const [js, css, html] = await Promise.all([
    build({
      entryPoints: [new URL("app.ts", src).pathname],
      bundle: true,
      minify: true,
      format: "iife",
      target: TARGET,
      write: false,
      legalComments: "none",
    }),
    build({
      entryPoints: [new URL("styles.css", src).pathname],
      bundle: true,
      minify: true,
      target: TARGET,
      write: false,
    }),
    readFile(new URL("index.html", src), "utf8"),
  ]);

  const page = html
    .replace("<!-- styles -->", () => `<style>${css.outputFiles[0].text.trim()}</style>`)
    .replace("<!-- script -->", () => `<script>${js.outputFiles[0].text.trim()}</script>`);

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await writeFile(new URL("index.html", out), page);
  await writeFile(new URL("apple-touch-icon.png", out), icon(180));

  const gz = gzipSync(page).length;
  const pct = ((gz / BUDGET) * 100).toFixed(0);
  console.log(`dist/index.html  ${(page.length / 1024).toFixed(1)} KB, ${(gz / 1024).toFixed(1)} KB gzip (${pct}% of budget)`);
  if (gz > BUDGET) throw new Error(`client payload ${gz} B gzip exceeds ${BUDGET} B budget`);
}

/** Black square with an accent ring: a dependency-free PNG encoder. */
function icon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const c = size / 2, outer = size * 0.3, inner = size * 0.22;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      const a = Math.max(0, Math.min(1, outer - d + 0.5)) * Math.max(0, Math.min(1, d - inner + 0.5));
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = Math.round(0x4c * a);
      raw[i + 1] = Math.round(0x8d * a);
      raw[i + 2] = Math.round(0xff * a);
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

await buildOnce();

if (process.argv.includes("--watch")) {
  let pending;
  console.log("watching client/ ...");
  watch(src, { recursive: true }, () => {
    clearTimeout(pending);
    pending = setTimeout(() => buildOnce().catch((e) => console.error(e.message)), 50);
  });
}

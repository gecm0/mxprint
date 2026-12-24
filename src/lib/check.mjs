// Run: bun web/check.mjs
// Compares our packets with literal hex strings copied from the original app.
import { createHmac } from "node:crypto";
import { cmd, hex, signResponse, buildJob, WIDTH } from "./protocol.js";
import { texts, initialLang } from "./i18n.js";

const eq = (got, want, name) => {
  if (hex(got) !== want.toUpperCase()) throw new Error(`${name}: got ${hex(got)} want ${want}`);
};

eq(cmd.status(), "5178A30001000000FF", "status");
eq(cmd.feed(48), "5178A10002003000F9FF", "feed");
eq(cmd.quality(4), "5178A4000100348CFF", "quality");
eq(cmd.energy(10000), "5178AF0002001027A2FF", "energy");
eq(cmd.speed(10), "5178BD0001000A36FF", "speed");
eq(cmd.imageMode(), "5178BE0001000000FF", "mode");
eq(cmd.latticeStart(), "5178A6000B00AA551738445F5F5F44382CA1FF", "lattice start");
eq(cmd.latticeEnd(), "5178A6000B00AA5517000000000000001711FF", "lattice end");

// Signature must match CryptoJS HmacSHA256(string, string) as used by the app.
const challenge = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const xorMask = [129, 217, 163, 7, 68, 52, 65, 250, 146, 52];
const msg = hex(challenge.map((b, i) => b ^ xorMask[i]));
const want = createHmac("sha256", "9062a7d93f72be92067af127cf445e89").update(msg).digest();
const got = await signResponse(challenge);
eq(got.slice(6, 38), hex(want), "sign");

// One black dot at the far left lands in bit 0 of the first byte.
const bits = new Uint8Array(WIDTH);
bits[0] = 1;
const job = buildJob(bits, 1);
const a2 = hex(job).indexOf("5178A2003000");
if (hex(job).slice(a2 + 12, a2 + 14) !== "01") throw new Error("bit order");

console.log("ok");

// Density command must lead the job, built like the app: "5178F2000200" + crc8([01, NN]) + "FF".
const job2 = hex(buildJob(new Uint8Array(WIDTH), 1, { density: 180 }))
if (!job2.startsWith("5178F2000200" + "01B4")) throw new Error("density first")
console.log("ok density");

// Both languages must have the same texts: same keys, same kind (string or function), none empty.
const shape = (lang) =>
  Object.entries(texts[lang])
    .map(([key, text]) => {
      if (!text) throw new Error(`empty text: ${lang}.${key}`)
      return `${key}: ${typeof text}/${typeof text === "function" ? text.length : ""}`
    })
    .sort()
const only = (a, b) => shape(a).filter((entry) => !shape(b).includes(entry))
const mismatch = [...only("es", "en"), ...only("en", "es")]
if (mismatch.length) throw new Error(`texts differ between languages: ${mismatch.join(", ")}`)

for (const [saved, browser, want] of [
  [null, "es", "es"],
  [null, "es-MX", "es"],
  [null, "en-US", "en"],
  [null, "pt-BR", "en"],
  [null, undefined, "en"],
  ["en", "es-ES", "en"],
  ["es", "en-US", "es"],
  ["fr", "es-ES", "es"],
]) {
  const got = initialLang(saved, browser)
  if (got !== want) throw new Error(`initialLang(${saved}, ${browser}): got ${got} want ${want}`)
}
console.log("ok texts")

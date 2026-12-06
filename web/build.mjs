// Builds the static site into web/dist: bundles web/src/main.ts and copies the data it reads.
// Usage: node web/build.mjs [testnet|mainnet]
import { build } from "esbuild";
import { mkdirSync, copyFileSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const net = process.argv[2] ?? process.env.TRIKAL_NETWORK ?? "testnet";
const out = "web/dist";
mkdirSync(`${out}/data`, { recursive: true });
const abi = JSON.parse(readFileSync("contracts/out/TrikalArena.sol/TrikalArena.json", "utf8")).abi;
writeFileSync("web/src/vault-abi.json", JSON.stringify(abi));
// Script and stylesheet get a content hash in their names. Cloudflare and browsers keep .js and .css
// for hours, so a fixed name would keep serving an old script after a deploy.
for (const f of readdirSync(out)) if (/^(app|style)(\.[0-9a-f]{10})?\.(js|css)$/.test(f)) rmSync(`${out}/${f}`);
const js = (await build({ entryPoints: ["web/src/main.ts"], bundle: true, format: "esm", minify: true, target: "es2022", write: false, logLevel: "warning" })).outputFiles[0].contents;
const css = readFileSync("web/style.css");
const h = (b) => createHash("sha256").update(b).digest("hex").slice(0, 10);
const jsName = `app.${h(js)}.js`;
const cssName = `style.${h(css)}.css`;
writeFileSync(`${out}/${jsName}`, js);
writeFileSync(`${out}/${cssName}`, css);
writeFileSync(`${out}/index.html`, readFileSync("web/index.html", "utf8").replace('href="style.css"', `href="${cssName}"`).replace('src="app.js"', `src="${jsName}"`));
for (const f of ["robots.txt", "llms.txt", "llm.txt", "sitemap.xml", "og.png"]) if (existsSync(`web/${f}`)) copyFileSync(`web/${f}`, `${out}/${f}`);
if (existsSync(`${out}/hero-bg.jpg`)) rmSync(`${out}/hero-bg.jpg`);
if (existsSync("deployments/governed.json")) copyFileSync("deployments/governed.json", `${out}/data/governed.json`);
if (existsSync("deployments/agents.json")) copyFileSync("deployments/agents.json", `${out}/data/agents.json`);
if (existsSync("web/agents")) {
  mkdirSync(`${out}/agents`, { recursive: true });
  for (const f of ["rule", "v1", "v2"]) if (existsSync(`web/agents/${f}.json`)) copyFileSync(`web/agents/${f}.json`, `${out}/agents/${f}.json`);
}
for (const f of ["preregistration.json", "baselines.json", "result.json", "vault-replay.json", "preregistration-v2.json", "result-v2.json", "preregistration-v3.json", "result-v3.json"]) if (existsSync(`replay/data/${f}`)) copyFileSync(`replay/data/${f}`, `${out}/data/${f}`);
const dep = existsSync(`deployments/${net}.json`) ? JSON.parse(readFileSync(`deployments/${net}.json`, "utf8")) : {};
const ens = existsSync("deployments/ens.json") ? JSON.parse(readFileSync("deployments/ens.json", "utf8")) : {};
// test 1's disagreements, each with the hourly price path around it (8 h before, the 4 scored hours after)
if (existsSync("replay/data/result.json") && existsSync("replay/data/pool9-hourly.json")) {
  const r = JSON.parse(readFileSync("replay/data/result.json", "utf8"));
  const candles = JSON.parse(readFileSync("replay/data/pool9-hourly.json", "utf8")).candles;
  const at = new Map(candles.map((c, i) => [c.t, i]));
  const windows = r.disagreements.map((d) => {
    const t = Date.parse(d.t) / 1000;
    const i = at.get(t);
    const path = i === undefined ? [] : candles.slice(Math.max(0, i - 8), i + 5).map((c) => [c.t, +(1 / c.p).toFixed(6)]);
    return { t, ai: d.ai, rule: d.rule, why: d.why, aiBps: d.aiWindowBps, ruleBps: d.ruleWindowBps, path };
  });
  writeFileSync(`${out}/data/replay-windows.json`, JSON.stringify({ model: r.model, total: r.testWindows, aiWins: r.aiWinsDisagreements, windows }));
}
const files = (await import("node:fs")).readdirSync(`${out}/data`);
writeFileSync(`${out}/data/site.json`, JSON.stringify({ network: net, vault: dep.vault ?? null, vaultAccountId: dep.vaultAccountId ?? null, topicId: dep.topicId ?? null, ens: ens.name ?? null, files }));
console.log(`built ${out} for ${net}`);

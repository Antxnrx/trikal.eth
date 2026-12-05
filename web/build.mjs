// Builds the static site into web/dist: bundles web/src/main.ts and copies the data it reads.
// Usage: node web/build.mjs [testnet|mainnet]
import { build } from "esbuild";
import { mkdirSync, copyFileSync, writeFileSync, readFileSync, existsSync } from "node:fs";

const net = process.argv[2] ?? process.env.TRIKAL_NETWORK ?? "testnet";
const out = "web/dist";
mkdirSync(`${out}/data`, { recursive: true });
const abi = JSON.parse(readFileSync("contracts/out/TrikalArena.sol/TrikalArena.json", "utf8")).abi;
writeFileSync("web/src/vault-abi.json", JSON.stringify(abi));
await build({ entryPoints: ["web/src/main.ts"], bundle: true, format: "esm", minify: true, target: "es2022", outfile: `${out}/app.js`, logLevel: "warning" });
for (const f of ["index.html", "style.css"]) copyFileSync(`web/${f}`, `${out}/${f}`);
if (existsSync("deployments/governed.json")) copyFileSync("deployments/governed.json", `${out}/data/governed.json`);
if (existsSync("deployments/agents.json")) copyFileSync("deployments/agents.json", `${out}/data/agents.json`);
if (existsSync("web/agents")) {
  mkdirSync(`${out}/agents`, { recursive: true });
  for (const f of ["rule", "v1", "v2"]) if (existsSync(`web/agents/${f}.json`)) copyFileSync(`web/agents/${f}.json`, `${out}/agents/${f}.json`);
}
for (const f of ["preregistration.json", "baselines.json", "result.json", "vault-replay.json", "preregistration-v2.json", "result-v2.json"]) if (existsSync(`replay/data/${f}`)) copyFileSync(`replay/data/${f}`, `${out}/data/${f}`);
const dep = existsSync(`deployments/${net}.json`) ? JSON.parse(readFileSync(`deployments/${net}.json`, "utf8")) : {};
const ens = existsSync("deployments/ens.json") ? JSON.parse(readFileSync("deployments/ens.json", "utf8")) : {};
const files = (await import("node:fs")).readdirSync(`${out}/data`);
writeFileSync(`${out}/data/site.json`, JSON.stringify({ network: net, vault: dep.vault ?? null, vaultAccountId: dep.vaultAccountId ?? null, topicId: dep.topicId ?? null, ens: ens.name ?? null, files }));
console.log(`built ${out} for ${net}`);

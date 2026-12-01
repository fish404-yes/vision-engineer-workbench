import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";

const url = process.env.SUPABASE_URL?.trim() || "";
const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || "";
if (Boolean(url) !== Boolean(key) ||
    (url && !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)) ||
    (key && !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))) {
  throw Error("Supply a Supabase HTTPS project URL and a publishable key together.");
}
const target = new URL("../_dist/", import.meta.url);
const root = new URL("../", import.meta.url);
await rm(target, { recursive: true, force: true });
await mkdir(new URL("assets/", target), { recursive: true });
const files = [
  "manifest.webmanifest",
  "assets/cloud.js", "assets/cloud.css", "assets/workbench.js", "assets/workbench.css",
  "assets/rules.json", "assets/camera.png", "assets/records.js", "assets/records.css",
  "assets/reports.js", "assets/report-center.js", "assets/report-center.css",
  "assets/machine-ui.js", "assets/machine-data.js", "assets/machine-excel.js", "assets/machine.css", "assets/progress-sync.js",
  "assets/machine-workflow.js", "assets/machine-workflow-ui.js",
  "assets/machine-operations.js", "assets/machine-operations-ui.js", "assets/machine-backup.js",
  "assets/project-close.js", "assets/project-close-ui.js",
  "assets/app-192.png", "assets/app-512.png",
];
for (const file of files) await copyFile(new URL(file, root), new URL(file, target));
await copyFile(new URL("node_modules/@supabase/supabase-js/dist/umd/supabase.js", root), new URL("assets/supabase.js", target));
await copyFile(new URL("node_modules/exceljs/dist/exceljs.min.js", root), new URL("assets/exceljs.js", target));
await writeFile(new URL("assets/config.js", target), "window.VISION_CONFIG = " + JSON.stringify({ url, key }) + ";\n");
await writeFile(new URL(".nojekyll", target), "");
for (const page of ["index.html", "report-center.html"]) {
  let html = await readFile(new URL(page,root), "utf8");
  const assets = [...html.matchAll(/(?:src|href)="(assets\/[^"]+\.(?:js|css))"/g)];
  for (const [,asset] of assets) {
    const hash = createHash("sha256").update(await readFile(new URL(asset,target))).digest("hex").slice(0,12);
    html = html.replaceAll('"' + asset + '"','"' + asset + "?v=" + hash + '"');
  }
  await writeFile(new URL(page, target), html);
}
if (!url) console.log("Built setup screen. Configure Supabase variables before enabling sign-in.");

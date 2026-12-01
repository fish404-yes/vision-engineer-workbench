import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";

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
  "index.html", "report-center.html", "manifest.webmanifest",
  "assets/cloud.js", "assets/cloud.css", "assets/workbench.js", "assets/workbench.css",
  "assets/rules.json", "assets/camera.png", "assets/records.js", "assets/records.css",
  "assets/reports.js", "assets/report-center.js", "assets/report-center.css",
  "assets/machine-ui.js", "assets/machine-data.js", "assets/machine-excel.js", "assets/machine.css",
  "assets/app-192.png", "assets/app-512.png",
];
for (const file of files) await copyFile(new URL(file, root), new URL(file, target));
await copyFile(new URL("node_modules/@supabase/supabase-js/dist/umd/supabase.js", root), new URL("assets/supabase.js", target));
await copyFile(new URL("node_modules/exceljs/dist/exceljs.min.js", root), new URL("assets/exceljs.js", target));
await writeFile(new URL("assets/config.js", target), "window.VISION_CONFIG = " + JSON.stringify({ url, key }) + ";\n");
await writeFile(new URL(".nojekyll", target), "");
if (!url) console.log("Built setup screen. Configure Supabase variables before enabling sign-in.");
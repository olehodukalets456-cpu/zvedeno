import fs from "node:fs";
import path from "node:path";

const ROOT = "apps/web/app";
// Do not bake old or future domains into the Next.js build.
const replacement = '(process.env.APP_URL ?? "http://localhost:3000")';
const patterns = [
  'process.env.APP_URL ?? "http://localhost:3000"',
  'process.env.APP_URL ?? "https://etarget.site"',
  "process.env.APP_URL ?? 'http://localhost:3000'",
  "process.env.APP_URL ?? 'https://etarget.site'"
];

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

let filesChanged = 0;
let replacements = 0;
for (const file of walk(ROOT)) {
  const source = fs.readFileSync(file, "utf8");
  let next = source;
  for (const pattern of patterns) {
    const count = next.split(pattern).length - 1;
    if (count > 0) {
      replacements += count;
      next = next.split(pattern).join(replacement);
    }
  }
  if (next !== source) {
    fs.writeFileSync(file, next);
    filesChanged += 1;
    console.log(`Normalized runtime redirect origin in ${file}`);
  }
}

if (replacements === 0) {
  console.log("No stale APP_URL redirect origins found");
} else {
  console.log(`Normalized ${replacements} redirect origin reference(s) across ${filesChanged} file(s) to configurable APP_URL`);
}

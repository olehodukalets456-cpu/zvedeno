import { execSync } from "node:child_process";

// Deterministic build: the former patch-*.mjs chain was applied once and committed
// to source. Never rewrite source files during a build again.
// Schema migrations are an explicit operator step, never executed on each Vercel build.
execSync("npx -y pnpm@9.15.9 --filter @zvedeno/web build", { stdio: "inherit", shell: "/bin/bash" });

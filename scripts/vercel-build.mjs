import { execSync } from "node:child_process";

function run(command) {
  execSync(command, { stdio: "inherit", shell: "/bin/bash" });
}

run("node scripts/patch-weekly-report.mjs");
run("node scripts/patch-confusable-direction-tabs.mjs");
run("node scripts/patch-strict-result-metric.mjs");
run("node scripts/patch-job-funnel-column.mjs");
run("node scripts/patch-report-date-format.mjs");
run("node scripts/patch-analytics-linked-account-filter.mjs");
run("node scripts/patch-keitaro-offers-ui.mjs");
run("node scripts/patch-analytics-stable-grid.mjs");
run("node scripts/patch-project-ai-module-paths.mjs");
run("node scripts/patch-project-ai-deep-context.mjs");
run("node scripts/patch-project-scoped-analytics.mjs");
run("node scripts/patch-project-ai-dashboard.mjs");
run("node scripts/patch-adaptive-report-types.mjs");
run("node scripts/patch-adaptive-dynamic-metrics.mjs");
run("node scripts/patch-adaptive-dynamic-metrics-fix.mjs");
run("node scripts/patch-adaptive-result-labels.mjs");
run("node scripts/patch-adaptive-tab-visibility.mjs");
run("node scripts/patch-report-interview-deep-context.mjs");
run("node scripts/patch-report-metric-categories.mjs");
run("node scripts/patch-report-result-value-separation.mjs");
run("node scripts/patch-report-interview-questions.mjs");
run("node scripts/patch-report-interview-state-safety.mjs");
run("node scripts/patch-report-blueprint-followups.mjs");
run("node scripts/patch-report-interview-iterative.mjs");
run("node scripts/patch-report-builder-feedback.mjs");
run("node scripts/patch-project-adaptive-panels.mjs");
run("node scripts/patch-adaptive-snapshot-skip.mjs");
run("node scripts/patch-meta-complete-metrics.mjs");
run("node scripts/patch-client-report-experience.mjs");
run("node scripts/patch-traftarget-domain.mjs");
run("node scripts/patch-runtime-redirect-origin.mjs");
run("node scripts/patch-public-report-sharing.mjs");
// Schema migrations are an explicit operator step, never executed on each Vercel build.
run("npx -y pnpm@9.15.9 --filter @zvedeno/web build");

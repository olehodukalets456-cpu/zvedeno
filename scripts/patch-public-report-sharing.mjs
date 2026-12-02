import { readFileSync, writeFileSync } from "node:fs";

function patchProjectAnalyticsV2() {
  const path = "apps/web/app/projects/[projectId]/project-analytics-v2.tsx";
  let source = readFileSync(path, "utf8");
  if (source.includes("publicBasePath?: string")) {
    console.log("Public report mode already applied to Analytics V2");
    return;
  }

  if (!source.includes('import { ShareReportButton } from "./analytics/share-report-button";')) {
    const propsMarker = "type ProjectAnalyticsV2Props = {";
    if (!source.includes(propsMarker)) throw new Error("Public report patch: Analytics V2 props marker not found");
    source = source.replace(propsMarker, `import { ShareReportButton } from "./analytics/share-report-button";\n\n${propsMarker}`);
  }

  source = source.replace(
    `type ProjectAnalyticsV2Props = {\n  projectId: string;\n  query: Record<string, string | string[] | undefined>;\n};`,
    `type ProjectAnalyticsV2Props = {\n  projectId: string;\n  query: Record<string, string | string[] | undefined>;\n  publicMode?: boolean;\n  publicBasePath?: string;\n};`
  );

  source = source.replace(
    `function tabHref(projectId: string, tab: ReportTab, range: { key: DatePresetKey; from: string; to: string }): string {`,
    `function tabHref(basePath: string, tab: ReportTab, range: { key: DatePresetKey; from: string; to: string }): string {`
  );
  source = source.replace(
    '  return `/projects/${projectId}/analytics?${params.toString()}`;',
    '  return `${basePath}?${params.toString()}`;'
  );

  source = source.replace(
    `export async function ProjectAnalyticsV2({ projectId, query }: ProjectAnalyticsV2Props) {`,
    `export async function ProjectAnalyticsV2({ projectId, query, publicMode = false, publicBasePath }: ProjectAnalyticsV2Props) {`
  );

  source = source.replace(
    `    const resetTab = tabs.find((tab) => tab.key === (isLooqme ? "overview" : "all")) ?? activeTab;`,
    `    const resetTab = tabs.find((tab) => tab.key === (isLooqme ? "overview" : "all")) ?? activeTab;\n    const analyticsBasePath = publicMode ? (publicBasePath ?? "/") : \`/projects/\${project.id}/analytics\`;`
  );

  const oldHeader = `<header className="trackerHeader">\n        <div className="trackerTitle"><span>ID: {project.id.slice(0, 8).toUpperCase()}</span><strong>{project.name.toLocaleUpperCase("uk-UA")} · AI REPORT</strong></div>\n        <div className="trackerHeaderActions"><Link className="trackerButton trackerButtonGhost" href={\`/projects/\${project.id}\`}>До проєкту</Link><form action={\`/api/projects/\${project.id}/sync\`} method="post"><button className="trackerButton trackerButtonGreen" type="submit">Оновити</button></form></div>\n      </header>`;
  const newHeader = `<header className="trackerHeader">\n        <div className="trackerTitle">{publicMode ? <><span>PUBLIC REPORT</span><strong>{project.name.toLocaleUpperCase("uk-UA")} · REPORT</strong></> : <><span>ID: {project.id.slice(0, 8).toUpperCase()}</span><strong>{project.name.toLocaleUpperCase("uk-UA")} · AI REPORT</strong></>}</div>\n        <div className="trackerHeaderActions">{publicMode ? <span className="trackerButton trackerButtonGhost" style={{ cursor: "default" }}>Тільки перегляд</span> : <>{!project.slug.startsWith("looqme-") && <ShareReportButton projectId={project.id} />}<Link className="trackerButton trackerButtonGhost" href={\`/projects/\${project.id}\`}>До проєкту</Link><form action={\`/api/projects/\${project.id}/sync\`} method="post"><button className="trackerButton trackerButtonGreen" type="submit">Оновити</button></form></>}</div>\n      </header>`;
  if (!source.includes(oldHeader)) throw new Error("Public report patch: Analytics V2 header marker not found");
  source = source.replace(oldHeader, newHeader);

  source = source.replaceAll("tabHref(project.id,", "tabHref(analyticsBasePath,");
  source = source.replace(
    `{!isLooqme && <span>AI: <strong>{aiReport?.status ?? "fallback"}</strong></span>}`,
    `{!publicMode && !isLooqme && <span>AI: <strong>{aiReport?.status ?? "fallback"}</strong></span>}`
  );

  writeFileSync(path, source);
  console.log("Applied secure public read-only mode to Analytics V2");
}

function patchLegacyAnalyticsShareButton() {
  const path = "apps/web/app/projects/[projectId]/analytics/page.tsx";
  let source = readFileSync(path, "utf8");
  if (!source.includes('import { ShareReportButton } from "./share-report-button";')) {
    const marker = 'import { ProjectAnalyticsV2 } from "../project-analytics-v2";\n';
    if (source.includes(marker)) {
      source = source.replace(marker, `${marker}import { ShareReportButton } from "./share-report-button";\n`);
    } else {
      const controlsMarker = '} from "./analytics-controls";\n';
      if (!source.includes(controlsMarker)) throw new Error("Public report patch: legacy import marker not found");
      source = source.replace(controlsMarker, `${controlsMarker}import { ShareReportButton } from "./share-report-button";\n`);
    }
  }

  const actionMarker = `<div className="trackerHeaderActions">\n            <Link className="trackerButton trackerButtonGhost" href={\`/projects/\${project.id}\`}>До проєкту</Link>`;
  if (source.includes(actionMarker)) {
    source = source.replace(
      actionMarker,
      `<div className="trackerHeaderActions">\n            <ShareReportButton projectId={project.id} />\n            <Link className="trackerButton trackerButtonGhost" href={\`/projects/\${project.id}\`}>До проєкту</Link>`
    );
  } else if (!source.includes("<ShareReportButton projectId={project.id}")) {
    console.warn("Public report patch: legacy header marker not found; Analytics V2 sharing remains available");
  }

  writeFileSync(path, source);
  console.log("Added report sharing control to private analytics header");
}

patchProjectAnalyticsV2();
patchLegacyAnalyticsShareButton();

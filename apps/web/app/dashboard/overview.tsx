import { displayCurrency } from "@zvedeno/reporting/looqme-report";
/** Custom dashboard body: KPI cards per direction (vs the previous period of the same length) and bar charts by one breakdown. */

export type Kpi = {
  name: string;
  resultLabel: string;
  /** What the results consist of, e.g. "Ліди 3 · Реєстрації 2". */
  parts: string;
  spend: number;
  results: number | null;
  impressions: number;
  clicks: number;
  prev: { spend: number; results: number | null; impressions: number; clicks: number };
};

export type BarPoint = { key: string; label: string; spend: number; results: number | null; extra: Record<string, number> };

const n0 = new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 0 });
const n2 = new Intl.NumberFormat("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (value: number | null) => value === null ? "—" : n0.format(value) + " " + displayCurrency();
const moneyExact = (value: number | null) => value === null ? "—" : n2.format(value) + " " + displayCurrency();
const ratio = (a: number | null, b: number | null) => a === null || b === null || !b ? null : a / b;

function Delta({ now, before, lowerIsBetter = false }: { now: number | null; before: number | null; lowerIsBetter?: boolean }) {
  if (now === null || before === null || before === 0) return <span className="ovDelta ovFlat">—</span>;
  const change = (now - before) / before * 100;
  if (Math.abs(change) < 0.5) return <span className="ovDelta ovFlat">≈ 0%</span>;
  const good = lowerIsBetter ? change < 0 : change > 0;
  return <span className={"ovDelta " + (good ? "ovGood" : "ovBad")} title="Порівняно з попереднім періодом такої ж довжини">
    {change > 0 ? "▲" : "▼"} {n0.format(Math.abs(change))}%
  </span>;
}

function Card({ kpi }: { kpi: Kpi }) {
  const cpa = ratio(kpi.spend, kpi.results), prevCpa = ratio(kpi.prev.spend, kpi.prev.results);
  const ctr = ratio(kpi.clicks * 100, kpi.impressions), prevCtr = ratio(kpi.prev.clicks * 100, kpi.prev.impressions);
  return <section className="ovCard">
    <header><strong>{kpi.name}</strong><span>Результат: {kpi.resultLabel}</span></header>
    <div className="ovMain">
      <div><small>Витрати</small><b>{money(kpi.spend)}</b><Delta now={kpi.spend} before={kpi.prev.spend} /></div>
      <div><small>Результати{kpi.parts ? " · " + kpi.parts : ""}</small><b>{kpi.results === null ? "—" : n0.format(kpi.results)}</b><Delta now={kpi.results} before={kpi.prev.results} /></div>
      <div><small>Ціна результату</small><b>{moneyExact(cpa)}</b><Delta now={cpa} before={prevCpa} lowerIsBetter /></div>
    </div>
    <div className="ovSub">
      <span>Покази {n0.format(kpi.impressions)}</span>
      <span>Кліки {n0.format(kpi.clicks)}</span>
      <span>CTR {ctr === null ? "—" : n2.format(ctr) + "%"} <Delta now={ctr} before={prevCtr} /></span>
    </div>
  </section>;
}

/** Single-series bar chart (one measure per chart: never two y-scales). */
function Bars({ title, points, format, color }: {
  title: string; points: Array<{ key: string; label: string; value: number | null }>; format: (v: number) => string; color: string;
}) {
  const W = 760, H = 170, left = 56, right = 8, top = 12, bottom = 24;
  const max = Math.max(0, ...points.map((p) => p.value ?? 0));
  const scaleMax = max > 0 ? niceMax(max) : 1;
  const step = (W - left - right) / Math.max(points.length, 1);
  const barW = Math.max(2, Math.min(28, step * 0.62));
  const y = (v: number) => top + (H - top - bottom) * (1 - v / scaleMax);
  const labelEvery = Math.ceil(points.length / 10);
  const short = (text: string) => text.length > 14 ? text.slice(0, 13) + "…" : text;
  return <figure className="ovChart">
    <figcaption>{title}</figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
      {[0, 0.5, 1].map((t) => <g key={t}>
        <line x1={left} x2={W - right} y1={y(scaleMax * t)} y2={y(scaleMax * t)} className="ovGrid" />
        <text x={left - 6} y={y(scaleMax * t) + 4} textAnchor="end" className="ovAxis">{format(scaleMax * t)}</text>
      </g>)}
      {points.map((p, i) => {
        const x = left + i * step + (step - barW) / 2;
        const v = p.value ?? 0;
        const h = Math.max(0, y(0) - y(v));
        const r = Math.min(4, barW / 2, h);
        return <g key={p.key} className="ovBar">
          <title>{p.label + ": " + (p.value === null ? "—" : format(v))}</title>
          <rect x={left + i * step} y={top} width={step} height={H - top - bottom} className="ovHit" />
          {h > 0 && <path fill={color} d={`M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + barW - r} Q${x + barW},${y(v)} ${x + barW},${y(v) + r} V${y(0)} Z`} />}
          {i % labelEvery === 0 && <text x={x + barW / 2} y={H - 6} textAnchor="middle" className="ovAxis">{short(p.label)}</text>}
        </g>;
      })}
      <line x1={left} x2={W - right} y1={y(0)} y2={y(0)} className="ovBase" />
    </svg>
  </figure>;
}

function niceMax(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * power >= value) return m * power;
  return 10 * power;
}

export function Overview({ kpis, points, by, resultsComparable, resultLabel, extra }: {
  kpis: Kpi[]; points: BarPoint[]; by: string; resultsComparable: boolean; resultLabel: string;
  extra: Array<{ key: string; label: string }>;
}) {
  const compact = (v: number) => v >= 1000 ? n0.format(Math.round(v / 100) / 10) + "k" : n0.format(v);
  const count = (v: number) => Number.isInteger(v) ? n0.format(v) : n2.format(v);
  return <div className="ovWrap">
    <div className="ovCards">{kpis.map((kpi) => <Card key={kpi.name} kpi={kpi} />)}</div>
    <div className="ovCharts">
      <Bars title={"Витрати, " + displayCurrency() + " · " + by} points={points.map((p) => ({ key: p.key, label: p.label, value: p.spend }))} format={compact} color="#3ecf8e" />
      {resultsComparable
        ? <Bars title={"Результати (" + resultLabel + ") · " + by} points={points.map((p) => ({ key: p.key, label: p.label, value: p.results }))} format={count} color="#5b9bff" />
        : <figure className="ovChart ovChartEmpty"><figcaption>Результати · {by}</figcaption><p>У вибраних напрямів різні результати — додай конверсії в дашборд або обери один напрям.</p></figure>}
      {extra.map((e) => <Bars key={e.key} title={e.label + " · " + by} points={points.map((p) => ({ key: p.key, label: p.label, value: p.extra[e.key] ?? 0 }))} format={count} color="#b48cff" />)}
    </div>
  </div>;
}

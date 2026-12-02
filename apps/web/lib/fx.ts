import type { createDatabase } from "@zvedeno/database";

type Pool = ReturnType<typeof createDatabase>["pool"];

/**
 * Official NBU UAH rates, cached per calendar day in Postgres.
 * Spend is converted with the rate of the day it was spent, so past days never
 * change when the hryvnia moves.
 */
const NBU_URL = "https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange";
let tableReady: Promise<void> | null = null;

function ensureTable(pool: Pool): Promise<void> {
  tableReady ??= pool.query(`
    CREATE TABLE IF NOT EXISTS fx_rates (
      currency text NOT NULL,
      rate_date date NOT NULL,
      uah_per_unit numeric(14,6) NOT NULL,
      source text NOT NULL DEFAULT 'nbu',
      fetched_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (currency, rate_date)
    )`).then(() => undefined).catch((error) => { tableReady = null; throw error; });
  return tableReady;
}

function days(from: string, to: string): string[] {
  const out: string[] = [];
  const cursor = new Date(from + "T00:00:00Z");
  const end = new Date(to + "T00:00:00Z");
  while (cursor <= end && out.length < 1000) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

async function fetchNbu(currency: string, date: string): Promise<number | null> {
  const url = `${NBU_URL}?valcode=${encodeURIComponent(currency)}&date=${date.replaceAll("-", "")}&json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) return null;
    const body = await response.json() as Array<{ rate?: number; cc?: string }>;
    const rate = body.find((item) => item.cc === currency)?.rate;
    return typeof rate === "number" && rate > 0 ? rate : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export type FxTable = {
  /** UAH per 1 unit of currency for every day in the range (carried forward over gaps). */
  rate(currency: string, date: string): number | null;
  /** Days for which no published rate existed and the previous known rate was used. */
  approximated: boolean;
  missing: boolean;
};

export async function loadUahRates(pool: Pool, currencies: string[], from: string, to: string): Promise<FxTable> {
  const wanted = Array.from(new Set(currencies.filter((code) => code && code !== "UAH")));
  const byCurrency = new Map<string, Map<string, number>>();
  let approximated = false;
  let missing = false;
  if (!wanted.length) return { rate: (currency) => (currency === "UAH" ? 1 : null), approximated, missing };

  try {
    await ensureTable(pool);
    // Start a week earlier so the first days of the range can carry a rate forward.
    const start = new Date(from + "T00:00:00Z");
    start.setUTCDate(start.getUTCDate() - 7);
    const queryFrom = start.toISOString().slice(0, 10);

    const stored = await pool.query<{ currency: string; rate_date: string; uah_per_unit: string }>(
      "SELECT currency, rate_date::text, uah_per_unit::text FROM fx_rates WHERE currency = ANY($1::text[]) AND rate_date BETWEEN $2::date AND $3::date",
      [wanted, queryFrom, to]
    );
    for (const row of stored.rows) {
      const map = byCurrency.get(row.currency) ?? new Map<string, number>();
      map.set(row.rate_date, Number(row.uah_per_unit));
      byCurrency.set(row.currency, map);
    }

    // Fetch only what is missing, at most 62 days per request to keep the page fast.
    for (const currency of wanted) {
      const map = byCurrency.get(currency) ?? new Map<string, number>();
      byCurrency.set(currency, map);
      const gaps = days(from, to).filter((day) => !map.has(day)).slice(-62);
      const fetched = await Promise.all(gaps.map(async (day) => [day, await fetchNbu(currency, day)] as const));
      const found = fetched.filter((item): item is readonly [string, number] => item[1] !== null);
      for (const [day, rate] of found) map.set(day, rate);
      if (found.length) {
        await pool.query(
          `INSERT INTO fx_rates (currency, rate_date, uah_per_unit)
           SELECT $1, d, r FROM unnest($2::date[], $3::numeric[]) AS t(d, r)
           ON CONFLICT (currency, rate_date) DO UPDATE SET uah_per_unit = EXCLUDED.uah_per_unit, fetched_at = now()`,
          [currency, found.map(([day]) => day), found.map(([, rate]) => rate)]
        );
      }
    }
  } catch (error) {
    console.error("FX rates unavailable", error instanceof Error ? error.message : "unknown");
  }

  const cache = new Map<string, number | null>();
  function rate(currency: string, date: string): number | null {
    if (currency === "UAH") return 1;
    const key = currency + date;
    if (cache.has(key)) return cache.get(key)!;
    const map = byCurrency.get(currency);
    let value: number | null = map?.get(date) ?? null;
    if (value === null && map?.size) {
      const earlier = Array.from(map.keys()).filter((day) => day <= date).sort();
      const later = Array.from(map.keys()).filter((day) => day > date).sort();
      const fallback = earlier.at(-1) ?? later[0];
      if (fallback) { value = map.get(fallback)!; approximated = true; }
    }
    if (value === null) missing = true;
    cache.set(key, value);
    return value;
  }
  return {
    rate,
    get approximated() { return approximated; },
    get missing() { return missing; }
  };
}

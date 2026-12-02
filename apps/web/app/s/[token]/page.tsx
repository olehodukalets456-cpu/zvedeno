import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createDatabase } from "@zvedeno/database";
import { resolveShare } from "../../../lib/dashboard-shares";
import { LooqmeAnalytics } from "../../projects/[projectId]/looqme-analytics";
import "../../dashboard/dashboard.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Звіт · Zvedeno", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** "Anyone with the link can view": no login, scoped to the directions chosen by the owner. */
export default async function SharedReportPage({ params, searchParams }: Props) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  const { pool } = createDatabase();
  let share;
  try {
    // Count a view when the link itself is opened, not on every filter change.
    share = await resolveShare(pool, token, Object.keys(query).length === 0);
  } finally {
    await pool.end();
  }
  if (!share) notFound();
  return <LooqmeAnalytics unified query={query} share={{ token, ...share }} />;
}

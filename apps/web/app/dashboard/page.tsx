import "../projects/[projectId]/analytics/analytics.module.css";
import "../projects/[projectId]/analytics/analytics-overrides.css";
import "./dashboard.css";
import { LooqmeAnalytics } from "../projects/[projectId]/looqme-analytics";

export const dynamic = "force-dynamic";

type Props = { searchParams:Promise<Record<string,string|string[]|undefined>> };

export default async function LooqmeDashboardPage({searchParams}:Props) {
  return <LooqmeAnalytics unified query={await searchParams}/>;
}

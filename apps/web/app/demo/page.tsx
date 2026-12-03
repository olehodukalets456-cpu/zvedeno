import { redirect } from "next/navigation";

/** The public synthetic demo has been retired. Review the authenticated live product. */
export default function LooqmeDemoRedirect() {
  redirect("/projects");
}

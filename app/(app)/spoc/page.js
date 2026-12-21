import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import SubmissionsList from "@/components/papers/SubmissionsList";

export const dynamic = "force-dynamic";
export const metadata = { title: "SPOC papers — Research Publication Portal" };

/**
 * SPOC papers — only the papers this user is assigned to as SPOC
 * (the API re-checks the role and the per-paper assignment).
 */
export default async function SpocPapersPage() {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  if (!(u.roles || []).includes("SPOC")) redirect("/dashboard");
  return (
    <SubmissionsList
      scope="spoc"
      manage
      eyebrow="SPOC"
      title="Papers assigned to me"
      emptyMessage="Papers assigned to you as SPOC will appear here."
    />
  );
}

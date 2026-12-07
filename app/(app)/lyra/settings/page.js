import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import LyraSettings from "@/components/agents/LyraSettings";

export const dynamic = "force-dynamic";
export const metadata = { title: "LYRA settings — Research Publication Portal", robots: { index: false } };

/**
 * LYRA settings — administrators only (gated here and again in /api/lyra/settings):
 * the per-role access policy (enabled, daily questions, actions, data read,
 * missions) and the Full access switch (default OFF).
 */
export default async function LyraSettingsPage() {
  const me = await getSessionUser();
  if (!me) redirect("/login");
  if (!me.isAdmin) redirect("/lyra");
  return <LyraSettings />;
}

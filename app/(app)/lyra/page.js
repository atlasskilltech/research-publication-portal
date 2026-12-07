import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import { db } from "@/lib/db";
import { programChairEmails } from "@/lib/config/env";
import { resolveViewer } from "@/lib/agentApi/access.mjs";
import { lyraState } from "@/lib/agentApi/lyra/actions.mjs";
import { policyFor, voiceConfig, llmConfig } from "@/lib/lyraChat/config.mjs";
import { loadAgentSettings } from "@/lib/lyraChat/settings.mjs";
import { unseenCount } from "@/lib/lyraChat/missions.mjs";
import LyraChat from "@/components/agents/LyraChat";

export const dynamic = "force-dynamic";
export const metadata = { title: "LYRA — Research Publication Portal", robots: { index: false } };

/**
 * LYRA, the portal's in-app agent (Chat / Agent modes, voice). Every signed-in
 * person may use it within their role's policy; every answer is scoped to what
 * that person can see in the portal (re-checked in /api/lyra/*).
 */
export default async function LyraPage({ searchParams }) {
  const me = await getSessionUser();
  if (!me) redirect("/login");
  let viewer;
  try {
    viewer = await resolveViewer(db, me.email, { chairEmails: programChairEmails() });
  } catch {
    redirect("/dashboard");
  }
  const settings = await loadAgentSettings(db);
  const policy = policyFor(viewer);
  if (!policy.enabled) redirect("/dashboard");
  let observations = [];
  try {
    const b = await lyraState().brain.get(db, viewer);
    observations = (b.observations || []).map((o) => ({ id: o.id, title: o.title, question: o.question }));
  } catch { observations = []; }
  const unseen = await unseenCount(db, viewer).catch(() => 0);
  const sp = (await searchParams) || {};
  return (
    <LyraChat
      user={{ name: viewer.name, email: viewer.email }}
      policy={{ role: policy.role, actions: policy.actions, dailyQuestions: policy.dailyQuestions, dataRead: policy.dataRead, missions: policy.missions }}
      isAdmin={!!viewer.isAdmin}
      fullAccess={!!settings.fullAccess && !!policy.actions}
      initialPanel={sp.panel === "missions" ? "missions" : null}
      unseenMissions={unseen}
      voice={voiceConfig()}
      llm={llmConfig().enabled}
      observations={observations}
    />
  );
}

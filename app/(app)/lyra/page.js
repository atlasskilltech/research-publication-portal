import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import { db } from "@/lib/db";
import { programChairEmails } from "@/lib/config/env";
import { resolveViewer } from "@/lib/agentApi/access.mjs";
import { lyraState } from "@/lib/agentApi/lyra/actions.mjs";
import { policyFor, voiceConfig, llmConfig } from "@/lib/lyraChat/config.mjs";
import LyraChat from "@/components/agents/LyraChat";

export const dynamic = "force-dynamic";
export const metadata = { title: "LYRA — Research Publication Portal", robots: { index: false } };

/**
 * LYRA, the portal's in-app agent (Chat / Agent modes, voice). Every signed-in
 * person may use it within their role's policy; every answer is scoped to what
 * that person can see in the portal (re-checked in /api/lyra/*).
 */
export default async function LyraPage() {
  const me = await getSessionUser();
  if (!me) redirect("/login");
  let viewer;
  try {
    viewer = await resolveViewer(db, me.email, { chairEmails: programChairEmails() });
  } catch {
    redirect("/dashboard");
  }
  const policy = policyFor(viewer);
  if (!policy.enabled) redirect("/dashboard");
  let observations = [];
  try {
    const b = await lyraState().brain.get(db, viewer);
    observations = (b.observations || []).map((o) => ({ id: o.id, title: o.title, question: o.question }));
  } catch { observations = []; }
  return (
    <LyraChat
      user={{ name: viewer.name, email: viewer.email }}
      policy={{ role: policy.role, actions: policy.actions, dailyQuestions: policy.dailyQuestions, dataRead: policy.dataRead }}
      voice={voiceConfig()}
      llm={llmConfig().enabled}
      observations={observations}
    />
  );
}

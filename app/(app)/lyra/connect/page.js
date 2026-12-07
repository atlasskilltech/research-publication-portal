import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import LyraConnect from "@/components/agents/LyraConnect";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect AI tools to LYRA — Research Publication Portal", robots: { index: false } };

/** Mint / revoke personal MCP tokens and copy the Claude Code / Claude Desktop snippets. */
export default async function LyraConnectPage() {
  const me = await getSessionUser();
  if (!me) redirect("/login");
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "https://research.atlasskilltech.app").replace(/\/+$/, "");
  return <LyraConnect mcpUrl={`${site}/mcp`} />;
}

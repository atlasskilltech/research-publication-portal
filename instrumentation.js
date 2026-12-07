// Runs once when the Next.js server starts. Validates the email configuration
// and logs one secret-free status line ("email: configured" / "email: not
// configured" + reason), so a missing SENDGRID_API_KEY or EMAIL_FROM shows up in
// the pm2 log at startup instead of at the first failed email. Never blocks or
// crashes startup. (The Node-only import sits inside the NEXT_RUNTIME check so
// the edge build drops it.)
//
// It also schedules LYRA's opt-in daily watcher (LYRA_WATCHER=on, lib/lyraChat/watcher.mjs):
// a read-only check every 15 minutes that emails administrators once a day, only
// when something needs attention.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { checkEmailConfig } = await import("./lib/email/send.js");
      checkEmailConfig();
    } catch {
      console.error("email: startup configuration check could not run");
    }
    if (String(process.env.LYRA_WATCHER || "").toLowerCase() === "on") {
      try {
        const [{ runWatcher }, { db }, { sendEmail }, { resolveViewer }, { lyraState }, { programChairEmails, siteUrl }] = await Promise.all([
          import("./lib/lyraChat/watcher.mjs"),
          import("./lib/db/index.js"),
          import("./lib/email/send.js"),
          import("./lib/agentApi/access.mjs"),
          import("./lib/agentApi/lyra/actions.mjs"),
          import("./lib/config/env.js"),
        ]);
        const tick = () => runWatcher({
          db,
          sendEmail,
          siteUrl: siteUrl(),
          viewerFor: (email) => resolveViewer(db, email, { chairEmails: programChairEmails() }),
          brainFor: (viewer) => lyraState().brain.get(db, viewer),
        }).catch((e) => console.error("lyra watcher:", e?.code || e?.message));
        const t = setInterval(tick, 15 * 60_000);
        t.unref?.();
        console.info("lyra watcher: on");
      } catch {
        console.error("lyra watcher: could not start");
      }
    }
  }
}

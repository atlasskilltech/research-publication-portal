# IntelligenceOS Agent API

Lets ATLAS IntelligenceOS (https://intelligence.atlasskilltech.app) connect to the portal with an admin-issued key.
It implements spec `atlas-agent-api/1` v1.1 (atlas-Intelligence-os `docs/AGENT_API_SPEC.md`), including §2a "acting as the user".

- **Agent API URL:** `https://research.atlasskilltech.app/agent-api`. It is HTTPS and JSON only.
- **Auth:** send `Authorization: Bearer atl_…` on every request.
  - A missing, wrong, revoked or expired key returns `401`.
  - A valid key calling an action outside its permissions returns `403`.
  - A call that names no person (no or blank `X-IntelligenceOS-User`) returns `403` with
    `{ "error": "IntelligenceOS must name the signed-in user (X-IntelligenceOS-User). Calls without a user are refused.", "code": "USER_REQUIRED" }`.
    The only call allowed without a user is `GET /manifest`.
  - An unknown, disabled or malformed `X-IntelligenceOS-User` returns `403` with a plain reason.
  - Bad parameters return `400`. An unknown action or record returns `404`. A record the acting user may not see also returns `404`.
  - Going over the rate limit returns `429` with a `Retry-After` header.
  - Every error is `{ "error": "…" }` (the user-required refusal adds `"code": "USER_REQUIRED"`).
- **Log:** each request is written to `research_agent_api_log`. A row holds the time, key, action, `X-IntelligenceOS-Agent`, `X-IntelligenceOS-Run`, `X-IntelligenceOS-User` (column `acting_email`), status and IP.
- **Rate limit:** 120 requests per minute per key by default. Change it with `AGENT_API_RATE_LIMIT_PER_MINUTE`. The counter is in memory, so the limit applies separately to each app process.

## Creating a key (admins)

1. Open **IntelligenceOS keys** in the admin sidebar (`/intelligence-keys`).
2. Click **Create key**, then:
   - Enter a name.
   - Choose permissions: either click a preset (**Read only**, the default, or **Read + write**) or tick the boxes yourself.
   - Set an expiry date.
3. Copy the key. It is shown **once**. The portal stores only `sha256(key)` and the last 4 characters.
4. In IntelligenceOS, go to **Connectors → Connect project** and enter:
   - name: `ATLAS Research`
   - URL: the Agent API URL above
   - the key you copied
   - tick **This project acts as the signed-in user**
5. The list shows the last time each key was used. **Revoke** stops a key immediately: its next request gets `401`.

## Acting as the signed-in user (role-based access)

With **This project acts as the signed-in user** ticked, IntelligenceOS sends
`X-IntelligenceOS-User: <email of the agent's owner>` on every call. For a scheduled agent this is still the agent's owner, not the person who pressed Run.

- The email is matched to an **active** portal account, ignoring case. The person's IntelligenceOS email must be the same as their portal email.
- `GET /manifest` with the header lists only the actions that person's account can use.
- Every action returns only what that person sees in the portal.
- **A call must name a person.** Without the header (or with a blank one) every action is refused with `403` / `code: "USER_REQUIRED"`. A key never acts on its own and is never treated as an administrator.
- **Exempt:** `GET /manifest` works without the header (IntelligenceOS reads it while an admin connects the project). Without a user it is a catalogue only: the actions the key's permissions cover, and no user data.

**Security:** with this setup, whoever holds the key can name any portal user. Keep the key only in IntelligenceOS, give it an expiry and revoke it if in doubt.

### Who sees what

A person with several roles sees all of them together. Each paper is shown through the role they hold on **that** paper.

| Person | Papers | View of a paper |
|---|---|---|
| Administrator | Every paper | Manager. On a paper they submitted themselves: author view. |
| Program Chair (role + email in `PROGRAM_CHAIR_EMAILS`) | Papers with a final-approval request | Manager |
| Editor (per paper) | Papers they edit | Manager |
| Desk / Peer Reviewer, SPOC (per paper) | Papers assigned to them | Reviewer |
| Anyone who submitted a paper (student, faculty, AIDC author) | Their own papers | Author |

- **Manager view:** reviewers (display names), review progress and recommendations, decisions with their approval status, revisions, IntelligenceOS notes, status history.
- **Author view:** decisions released to the author, the reviewer comments meant for the author (shown as "Reviewer 1", "Reviewer 2"), revision requests, and the milestones of their own paper. It never includes reviewer identity, assignments or unreleased decisions.
- **Reviewer view:** the paper and the person's own assignment and review. It never includes other reviewers, the desk review or the editor's decision.

Other rules:

- **Achievements:** faculty and students see their own. Administrators see everyone's, with names. AIDC authors have none.
- **People and AIDC registration numbers:** administrators only.
- **Publications and volumes:** everyone sees what is published. Administrators and editors also see drafts and scheduled ones. Authors also see their own scheduled publication.
- **Writes** (`research.write` key only): an administrator, or the editor of that paper. Never on a paper the person submitted. Writes are recorded with the person as actor and `onBehalfOf` = their email.

### Data the API never returns

- Author names or emails, including the `authors` list of a publication. This applies to every role.
- User ids or emails, except the acting user's own email in `whoami` and `/manifest`.
- Confidential reviewer comments and confidential decision notes.
- File names or storage keys.
- AIDC registration names, emails or phone numbers. Only counts are returned.

There are no delete, password or bulk-export actions.

## Actions

All read actions need `research.read` and are `GET`.

| id | path | What it answers | Who (acting user) |
|---|---|---|---|
| `whoami` | `/me` | Who am I, my roles, my submissions by status, my assignments, reviews still to submit, approvals waiting | everyone |
| `list_submissions` | `/submissions?status&department&myRole&from&to&limit` | Papers I can see, with `myRoles` per paper. `myRole` = SUBMITTER, EDITOR, PEER_REVIEWER, DESK_REVIEWER, SPOC or PROGRAM_CHAIR | everyone |
| `get_submission` | `/submissions/{id}` (UUID or reference ID such as `ISDI-2026-0001`) | One paper, in the view above | everyone |
| `submission_stats` | `/stats/submissions?from&to` | Counts by status and department | everyone (own scope) |
| `list_review_assignments` | `/reviews?reviewStatus&overdue&role&mine&submission&limit` | Review assignments, deadlines, overdue, totals | not AIDC authors |
| `list_revisions` | `/revisions?status&open&mine&submission&limit` | Revision requests and their status | everyone |
| `list_decisions` | `/decisions?decision&released&submission&from&to&limit` | Editorial decisions | everyone (authors: released, own) |
| `list_approvals` | `/approvals?status&submission&limit` | Program Chair final approvals | Program Chair, administrators |
| `list_publications` | `/publications?status&year&volume&search&limit` | Journal publications | everyone |
| `list_volumes` | `/volumes?year&status` | Volumes and issues with paper counts | everyone |
| `list_achievements` | `/achievements?type&status&school&mine&from&to&limit` | Faculty achievements with details | not AIDC authors |
| `achievement_stats` | `/stats/achievements?from&to&school` | Achievement counts and amounts by type, status and school | not AIDC authors |
| `list_activity` | `/activity?submission&from&to&limit` | Recent activity on papers | everyone (own scope) |
| `list_users` | `/users?role&accountType&status&search&limit` | Faculty and students with roles and status (no emails) | administrators |
| `registration_stats` | `/stats/registrations` | AIDC author counts | administrators |

`limit` is at most 200 and defaults to 50.

### LYRA — the portal's own agent

In ATLAS IntelligenceOS the portal is represented by **LYRA** ("Literature & Your Research Assistant", role
"Research Guide · Research Publication", colour `#be123c`). The manifest carries an `agent` block
`{ name, meaning, role, color, avatarUrl }` (avatar: `public/agents/lyra.svg`, copied byte-for-byte from IntelligenceOS;
the admin **IntelligenceOS keys** page shows it in its header). Four read actions, behind `research.read`, `GET`, each within the
acting user's normal visibility:

| id | path | What it answers |
|---|---|---|
| `ask_lyra` | `/lyra/ask?question` | A plain-language question (≤ 2000 characters). The portal has **no AI model**, so LYRA answers deterministically: it routes the question to the read actions above (run as the acting user, same `allow` rules) or to its brain, and composes the answer from their numbers only. Returns `{ agent, persona, answer, mode: "deterministic", note, topics, sources, notAvailableToYou?, data, greeting, localTime, timeZone, asOf, scope, waiting_for_confirmation: [] }`. Never writes. Uses `X-IntelligenceOS-Timezone` for the greeting (IST otherwise); the question is not echoed or logged. |
| `lyra_brain` | `/lyra/brain` | Counts only: `submissions` (by status / school), `workflow` (waiting for a reviewer, desk review, overdue reviews, awaiting decision, final approvals, accepted not scheduled, waiting > 7 days), `revisions`, `publications`, `volumes`, `achievements` (admins), `myWork` (own papers as author, own reviews), `observations[]` `{ id, severity, area, count, title, question, fix }`, plus `builtAt`, `stale` (> 26 h), `building`, `gaps[]`, `scope`. Administrators / the key: `scope: "organisation"`; anyone else: `"personal"` (own papers, own review assignments, papers they edit or approve — an author never gets reviewer-side numbers). Cached in memory per person, rebuilt at most every 5 minutes. |
| `lyra_memory` | `/lyra/memory?refresh` | Read-only scan of the portal's own `research_*` tables (the database is shared, other tables are never read): rows, newest / oldest, columns with `kind` (`value`, `personal`, `text`, `secret`, `id`, `time`, `other`), fill rate and top values of vocabulary columns only, declared + likely links, purpose; `orgRules` (the portal's fixed vocabulary); `status { builtAt, building, version, collections, gaps, state }`; `gaps[] { table, error }`. Redaction follows IntelligenceOS Part B1 + Amendments 1 and 2 plus portal extras: reviewer / user references and free text (comments, confidential notes, titles …) are probed with `IS NOT NULL` only; secrets, file names and storage keys are never read; session / token / key / pending-registration tables are counted, not sampled. 5 s statement timeout, 2 min budget with resume, single-flight (per process + MySQL `GET_LOCK`). **Stored in memory** (no settings table exists; no table or migration added): built in the background on first use, refreshed after 24 h, `refresh=1` (administrators / the key, at most every 5 minutes). Non-admins get `scope: "structure"` (no counts, fill rates, values or dates). |
| `lyra_activity` | `/lyra/activity?since&limit` | AGENT_ACTIVITY C4: `{ persona, status { state, workingNow, waitingConfirmations, lastActivityAt }, today { asks, proposals, actions, missions, failures }, recent[] }`, newest first (`limit` ≤ 100, default 30). Derived — no new table — from `research_agent_api_log` (polling of `manifest` / `lyra_activity` excluded), the agent writes in `research_paper_activity`, and an in-process ring of brain rebuilds / memory scans. Titles are fixed phrases with the asker's role ("an administrator"), never names, emails or questions. Administrators / the key see everything; others only their own requests. `waitingConfirmations` counts proposals on the in-app agent's action ledger (`research_agent_actions`, migration 012) that still wait for the person's confirm. |

Write actions need `research.write` and are `POST`:

| id | path | permission |
|---|---|---|
| `add_review_note` | `/submissions/{id}/notes` with body `{ note }` (≤ 2000 characters) | `research.write` |
| `update_submission_status` | `/submissions/{id}/status` with body `{ status, reason? }` | `research.write` |

### Allowed status changes

`update_submission_status` permits only these changes:

- `SUBMITTED` → `UNDER_REVIEW` or `ARCHIVED`
- `UNDER_REVIEW` → `ARCHIVED`
- `REJECTED` → `ARCHIVED`

Accept, reject, revision and publish decisions still go through the editorial and Program Chair workflow.

### Where writes are recorded

Notes and status changes are stored in the paper's audit trail (`research_paper_activity`) under these actions:

- `AGENT_NOTE_ADDED`
- `AGENT_STATUS_CHANGED`

Each record includes the agent name, run id and, when acting as a person, `onBehalfOf`. Admins can see these records. Authors cannot.

## LYRA in-app agent, MCP server

LYRA also runs inside the portal (`/lyra`: Chat / Agent modes, voice) and as an MCP server (`/mcp`, personal tokens from `/lyra/connect`). See `docs/AGENT_STANDARD_CONFORMANCE.md`. Changes LYRA prepares there are proposals on the ledger and run through the two write actions below only after the person confirms them.

## Code

- `lib/agentApi/keys.mjs`: scopes, presets, key generation and hashing, the key repository and the request log.
- `lib/agentApi/access.mjs`: the acting user (`X-IntelligenceOS-User`), paper scope in SQL, and the per-paper view (manager, author, reviewer).
- `lib/agentApi/actions.mjs`: the submission actions, the write actions, parameter validation and routing.
- `lib/agentApi/readActions.mjs`: the other read-only actions.
- `lib/agentApi/common.mjs`: shared helpers.
- `lib/agentApi/handler.mjs`: authentication, rate limit, acting user, manifest (with the LYRA `agent` block), routing and logging. It passes `X-IntelligenceOS-Timezone` to actions. It does not depend on the framework.
- `lib/agentApi/lyra/`: LYRA — `persona.mjs`, `actions.mjs` (the four actions), `brain.mjs`, `memory.mjs`, `activity.mjs`, `ask.mjs`, `redact.mjs` (column classification, value filter, title scrubber), `etiquette.mjs` (greeting, Indian formats).
- `components/agents/LyraAvatar.jsx`, `public/agents/lyra.svg`: the LYRA avatar.
- `app/agent-api/[[...path]]/route.js`: the Next route. It passes `PROGRAM_CHAIR_EMAILS`.
- `app/api/admin/agent-keys/*`, `app/(app)/intelligence-keys`, `components/manage/AgentKeysAdmin.jsx`: the admin page and its API.
- `database/migrations/010_agent_api.mjs`: creates the tables `research_agent_api_keys` and `research_agent_api_log`.
- `database/migrations/011_agent_api_acting_user.mjs`: adds `research_agent_api_log.acting_email`.

## Tests

The suites below are run with `npm run`:

- `npm run test:agent-api-user` runs 38 offline checks (no database): every action without `X-IntelligenceOS-User` → `403 USER_REQUIRED`, the manifest still works, a named user is scoped, and no null-user path is admin-equivalent.
- `npm run test:agent-api` runs 78 checks against a throwaway database on a local MySQL or MariaDB server.
- `npm run test:agent-api-roles` runs 92 checks against a throwaway database. Every role asks as itself: administrator, Program Chair, editor, peer and desk reviewer, SPOC, student, AIDC author and a multi-role faculty member. The suite also checks that no response leaks author identity, confidential text, file names or user ids.
- `npm run test:agent-api-lyra` runs 72 checks against a throwaway database: LYRA manifest gating, brain / memory / activity / ask per role, memory redaction on the real schema, budget + resume, the scan lock, and no leaks in any LYRA answer.
- `npm run test:lyra-logic` runs 120 offline checks (no database): redaction rules, value filter, status derivation, greeting bands, routing, observations, caches, manifest gating, avatar.
- `npm run test:agent-api-http -- http://localhost:3001` runs 28 checks against a running app.

## Deploying

1. Run the migration: `node scripts/db-migrate.mjs --apply`. It adds one nullable column.
2. Deploy the app.
3. In IntelligenceOS, edit the ATLAS Research connection and tick **This project acts as the signed-in user**.

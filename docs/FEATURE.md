# Habits Features

## Scope and Shared Rules

Habits tracks personal routines. A local user can track on the standalone web app or the desktop and Android shells. A hosted browser account signs in and syncs its own encrypted habits. A self-hosting operator configures the installation, and an account administrator manages hosted accounts. Taskies, Milestones and assistant access are optional. An event has an assigned local calendar day and a separate recorded instant. Keeping a past event across time zones preserves its original assigned day. A calendar week for accounting is always Monday to Sunday.

## Feature Index

| ID | Outcome | Status | Applies to |
| --- | --- | --- | --- |
| [F-001](#f-001-define-a-schedule) | Define a schedule | Supported | Local and hosted users |
| [F-002](#f-002-log-and-undo-completions) | Log and undo completions | Supported | Local and hosted users |
| [F-003](#f-003-find-due-completed-and-upcoming-work) | Find due, completed and upcoming work | Supported | Local and hosted users |
| [F-004](#f-004-archive-and-restore-habits) | Archive and restore habits | Supported | Local and hosted users |
| [F-005](#f-005-show-totals-frequency-and-success) | Show totals, frequency and success | Supported | Local and hosted users |
| [F-006](#f-006-calculate-daily-and-weekly-streaks) | Calculate daily and weekly streaks | Supported | Local and hosted users |
| [F-007](#f-007-customize-presentation-and-day-boundaries) | Customize presentation and day boundaries | Supported | Local and hosted users |
| [F-008](#f-008-view-reminders-while-habits-is-open) | View reminders while Habits is open | Supported | Local and hosted interfaces |
| [F-009](#f-009-export-events-or-restore-a-local-profile) | Export events or restore a local profile | Supported | Local profiles and eligible export controls |
| [F-010](#f-010-sign-in-and-administer-hosted-accounts) | Sign in and administer hosted accounts | Supported | Hosted browser account holders and authorized administrators |
| [F-011](#f-011-sync-encrypted-records-across-devices) | Sync encrypted records across devices | Supported | Hosted accounts and authorized clients |
| [F-012](#f-012-change-who-can-open-a-hosted-vault) | Change who can open a hosted vault | Supported | Hosted browser account owners |
| [F-013](#f-013-read-a-habit-summary-from-milestones) | Read a habit summary from Milestones | Supported | Authorized Milestones clients and hosted accounts permitting server access |
| [F-014](#f-014-review-habits-through-hosted-mcp) | Review habits through hosted MCP | Supported | Hosted account owners who permit server access and their read-only clients |
| [F-015](#f-015-review-habits-in-on-device-copilot) | Review habits in on-device Copilot | Supported | Copilot users with an unlocked Habits account |
| [F-016](#f-016-synchronize-scheduled-habits-with-taskies) | Synchronize scheduled habits with Taskies | Required | Users who enable the connection in Habits and Taskies |
| [F-017](#f-017-restore-an-installation-without-reviving-old-access) | Restore an installation without reviving old access | Supported | Operators |

## Set Up and Track a Habit

### F-001 Define a schedule

**Supported** — Local and hosted users.

Start a habit with a required trimmed name of up to 120 characters, a group (Health, Mind or Home) and optional reminder time. Defaults are Health, today, Every Day and one completion per day. Choose Every Day, Selected Days with at least one weekday, Every Few Days with an integer interval of 1–365 days, or Times Per Week with 1–7 distinct credited days. Interval 2 is every other day, counted from the revision's start. Set a daily target of 1–20 completions even for flexible weekly schedules. The create form accepts a start from 3,650 days before today through 365 days after today and previews the schedule. An edit keeps the original start and takes effect on today's local day or an existing future start. Earlier days keep their schedule revisions.

**Acceptance.** Create Exercise on Monday, with Monday, Wednesday and Friday selected and a target of two each day. Tuesday is off. Editing the cadence on Thursday does not change how Monday was judged.

### F-002 Log and undo completions

**Supported** — Local and hosted users.

Check today from Home or open a day in the tracker, detailed history or year planner. A check fills the day's target and unchecking reopens it. The day controls can add or undo one event. Each day accepts up to 20 events, including voluntary events on days off. Reject future dates and dates before the habit's beginning. An event's date and timestamp survive sync and replay. Checking a recurring habit records the occurrence while leaving its future schedule intact.

**Acceptance.** On a two-event day, check from Home and see two events and a successful day. Undo only one in the day dialog and see one event and a day that is below target.

### F-003 Find due, completed and upcoming work

**Supported** — Local and hosted users.

Home groups habits into Due Today, Any Day This Week and At Risk Tonight where applicable, and shows daily figures, a tracker and weekly completions. Find habits by search, open their details or browse day and year history. The next date follows the effective schedule and the open day's completion. Distinct calendar states represent successful, open, missed, off and unavailable days. A missed day affects streak only after the configured local day boundary.

**Acceptance.** Check a daily habit at noon. It stops appearing as unfinished today, after which the next due date is tomorrow. An open unfinished day remains eligible for completion until the day closes.

### F-004 Archive and restore habits

**Supported** — Local and hosted users.

Archive a habit from its detail controls to take it out of the active lists. Settings shows archived habits and allows restoration. The restored habit retains its schedule and completion history. Whole-profile export includes archived habits.

**Acceptance.** Archive a habit with six completions. It leaves active due lists, and restoring it from Settings returns the same six completions.

## Understand History and Customize the App

### F-005 Show totals, frequency and success

**Supported** — Local and hosted users.

Show completion history by calendar and frequency, with totals for week, month, quarter and year. Count every logged event, including additional and off-day events. A scheduled day counts once for success if it reaches its daily target. The success percentage is successful scheduled days divided by elapsed scheduled days, rounded to a whole percent. An unfinished open day joins the denominator once it is completed or closes. Show a dash when the denominator is empty. For weekly targets, use credited and expired slots; each belongs to a specific date, also across months and years. This Week shows progress against the full Monday–Sunday goal.

**Acceptance.** With two needed each Monday, Wednesday and Friday, log 2, 1 and 2 respectively. After the week, show five events and 67% success. Add Wednesday's missing event and see six and 100%. Voluntary Sunday activity can raise the total without raising the scheduled success count.

### F-006 Calculate daily and weekly streaks

**Supported** — Local and hosted users.

A successful scheduled day adds one to the daily streak, a closed missed scheduled day breaks it, and off days leave it unchanged. A flexible week counts distinct days meeting the daily target up to the weekly goal. A miss counts only once every remaining day through Sunday is needed. A partial first week requires at most its remaining days. A later edit preserves prior credits and expired slots, and a change between daily and weekly units starts a new run. Report the best streak using the current unit. An unfinished open week is still eligible through Sunday.

**Acceptance.** A three-day weekly goal starts Saturday. Complete the daily target on Saturday and Sunday and see one successful week. Three events on Saturday alone credit one day.

### F-007 Customize presentation and day boundaries

**Supported** — Local and hosted users.

Settings offers Match System, Light and Dark, Sage/Lake/Plum/Clay/Slate accent colors, Monday or Sunday display start, and tracker ranges of 2, 4 or 8 weeks, with 4 by default. Set the local day end from midnight through 05:00. Configure the order and visibility of Day Figures, Tracker, Due Today, Any Day This Week, At Risk Tonight and Completions By Week using drag or move controls. Local profiles can save a display name. Invalid stored settings fall back to valid defaults.

**Acceptance.** Change week display to Sunday and day end to 03:00. A check at 02:00 is assigned to the previous day, while flexible week statistics still group Monday through Sunday.

### F-008 View reminders while Habits is open

**Supported** — Local and hosted interfaces.

Set a reminder time per habit and optional Morning Summary, Streak At Risk and Weekly Review in Settings. General reminders start disabled and default to 08:00, 20:00 and Sunday 18:00 respectively. Set a new time or review weekday, or turn each off. An alert appears within an hour after its time while the interface is open. The application can be installed on supported browsers and standalone tracking works offline. A hosted browser opens the shell and shows that the server is away, since its sealed cache is for download efficiency. Show an update notice when an installed web release is ready and reload only when the user chooses it.

**Acceptance.** Open Habits 15 minutes after an enabled reminder and see the prompt. Open two hours later and it does not issue the expired prompt.

## Keep and Recover Records

### F-009 Export events or restore a local profile

**Supported** — Local profiles and eligible export controls.

Download a private JSON profile with habits, schedules, events and archived habits. Import validates the entire file and asks before replacing all local habits. Reject more than 1,000 habits, more than 36,600 events for one habit, or duplicate IDs within the corresponding profile or habit. Settings stay in place. Download CSV lists event rows with Habit, Group, Date and Recorded At, escapes CSV values and protects formula-like text. An invalid older local profile remains intact and blocks edits. Download Saved Data preserves the original content for repair and later reimport. Storage denial, concurrent changes or an uncertain save prevent blind repeat submission.

**Acceptance.** Export local JSON, archive or add a habit, then import and confirm. Habits return to the export state; theme and day boundary remain unchanged. Import an invalid file and verify that the active profile is untouched.

### F-010 Sign in and administer hosted accounts

**Supported** — Hosted browser account holders and authorized administrators.

On a fresh self-hosted installation, finish the RSAuth setup and create the first administrator; subsequent sign-in uses the configured public origin. Session requests use the signed-in account and cannot access other account records. Use account settings to manage password, authentication factors, verified recovery email and sessions. A recovery link or code is redeemed at the configured origin. When email sign-in is configured, a verified email enables this separately from password recovery. An authorized administrator who verifies the person can issue a password enrollment when enabled. Issuing it invalidates the old password immediately, and the owner uses the link to set a replacement then signs in again. Account changes and sign-out clear that account's opened view and cached keys. A distinct local profile remains independent of hosted records.

**Acceptance.** Sign in to two accounts in separate sessions. Completing a hosted habit in one account never appears in the other. End one session and confirm its active tab closes access without ending the other.

### F-011 Sync encrypted records across devices

**Supported** — Hosted accounts and authorized clients.

Sync via authenticated `POST /api/v1/sync`. Start at cursor zero with an empty push. Push at most 500 habits or completions per call, each with opaque URL-safe ID, Unix-millisecond `updatedAt`, most recent record sequence as `base` or null for a new ID, and encrypted `{kid,sealed}` data or explicit null for deletion. Continue from the returned cursor with an empty push while `more` is true. Reject a stale base, malformed ID or data, plaintext, wrong key, missing vault and forged or nonadvancing responses. Updates compare revisions and do not award the latest wall-clock timestamp. A repeated scheduled completion counts once, while intentional voluntary entries remain independent. Concurrent undo honors the current tombstone. On reconnect or return to the app, refresh before accepting conflicting edits and do not resend an uncertain write blindly.

**Acceptance.** Two devices submit the same scheduled check. The refreshed habit has one event. Undo on one device and retry a stale check from the other; the latter cannot erase the tombstone.

### F-012 Change who can open a hosted vault

**Supported** — Hosted browser account owners.

By default the server can open account records after authorized sign-in. An installation can start new accounts device-only, in which case the browser waits for recovery confirmation before writing its vault. End-to-end mode removes the server copy, rotates keys and keeps direct access on approved devices. Unlock with a configured password slot, recovery key or another approved method. Manage or replace stale slots and end remembered sessions. A current trusted device can approve a QR transfer to the correct account and vault. An expired, canceled or mismatched transfer stays locked. An unexpected older vault requires recovery review. A failed rotation or interrupted sync can resume; hosted read jobs remain blocked until access is explicitly restored.

**Acceptance.** Sign in on a fresh browser to a device-only account, cancel a QR transfer and verify no habit opens. Repeat with approval from a trusted browser and verify the correct account appears.

## Connect Other Apps

### F-013 Read a habit summary from Milestones

**Supported** — Authorized Milestones clients and hosted accounts permitting server access.

At the configured Habits instance, list owned habits with limit (1–100) and offset, including archived records and their archive flag. The list has no search argument. Read a summary by habit ID with total completions and last completion date. If `on=YYYY-MM-DD` is supplied, also return the next occurrence relative to that day. Archived habits remain readable through this endpoint. Use an authorized account session. The client can link back to Habits for detailed streaks and frequency graphs. Malformed input returns HTTP 400, a missing habit returns 404, a device-only vault returns 403, and a timed-out read returns 504.

**Acceptance.** Link a Milestones task to Exercise, then follow the count into the habits history. Switch Habits to device-only access and the hosted summary no longer exposes records.

### F-014 Review habits through hosted MCP

**Supported** — Hosted account owners who permit server access and their read-only clients.

The operator enables access tokens and serves Habits at its configured HTTPS origin. Connect to `/api/v1/mcp` with OAuth or a dedicated read-only token shown once. OAuth displays the account and callback address, uses `habits.read`, a PKCE S256 proof, the exact resource URL and an approved HTTPS or loopback callback. Codes expire after two minutes and work once against the same server process. Tokens last up to 30 days with no refresh token. MCP exposes `search_habits` and `habit_summary` to read only. Search matches a case-insensitive substring (up to 120 characters and 100 results), returns ID, name and archive flag, and skips archived habits for an empty query. Summary takes an ID and a day in `YYYY-MM-DD`, and returns total events, last completion and next occurrence. Hosted tool jobs have a five-second deadline and read up to 50,000 records and 32 MiB of encoded envelopes; account and sync operations still require an account session. Device-only encryption blocks existing hosted calls. Disconnect in Settings → Linked Apps to revoke access if server-held access is restored later.

**Acceptance.** Connect a read-only assistant and ask for Exercise's monthly summary. A write request cannot log an event. Disconnect and confirm the previous token cannot read.

### F-015 Review habits in on-device Copilot

**Supported** — Copilot users with an unlocked Habits account.

Install the Habits plugin on a compatible Copilot host and enter the exact Habits origin and sign-in details. Read via the same search and summary inputs and results as F-014. Device-only accounts use a password slot or recovery key. A missing or inconsistent vault, or any record still encrypted under an old key, prevents partial results. Open Habits and finish resealing before retry. The device stores the key and session in its secret storage. Browser hosts require their exact origin to be allowed by Habits. Tool output is available to the chat provider. End the Habits session to remove plugin access.

**Acceptance.** Query a fully current device-only vault and see the summary. Repeat during incomplete key rotation and see an error without a partial count.

### F-016 Synchronize scheduled habits with Taskies

**Required** — Users who enable the connection in Habits and Taskies.

Reconnect Taskies to encrypted accounts under both key-access settings. A scheduled habit can show up in Taskies; completing an occurrence on either side yields one corresponding habit event and advances the linked due date. Respect current revisions and undo, including replayed delivery and concurrent undo. Each app can operate independently and authorizes only the owner's linked records.

**Acceptance.** Link Exercise and complete today's entry in Taskies. The habit gains one event and Taskies advances to the next occurrence. Retry the same update or a stale change after undo; neither creates an extra event nor overwrites the latest correction.

## Operate a Self-hosted Installation

### F-017 Restore an installation without reviving old access

**Supported** — Operators.

Back up the entire database including its authentication schema and store the matching application revision and required server secrets separately. Restore into a fresh volume with every application listener and job stopped, then end all restored sessions and personal access tokens and clear unfinished password exchanges, enrollments, email proofs and second-factor challenges. Reconcile approved accounts, roles, disabled users, passwords, verified emails and factors before reopening the reverse proxy. Account deletion removes its Habits data. A validated, reconciled account can sign in and inspect its completion history after restore.

**Acceptance.** Restore a disposable backup which contains a known signed-in session. Complete the access cleanup, verify the old session receives HTTP 401 and verify a separately signed-in reconciled account can open its prior habit and history.

## Open Questions

- Does hosted sign-in and sync extend to desktop and Android packages, and which packaged builds are verified outside shared UI or emulator checks?
- Should reminder delivery while the app is closed become a requirement? Which languages and accessibility targets apply?
- F-016 needs a published encrypted Taskies contract and paired-deployment verification for both key modes. F-013 needs live integration verification for all supported deployment combinations.

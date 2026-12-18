# WeRead Status Investigation: 2026-09-18

## Live Evidence

- Inspected `data/app.db` with SQLite `readonly: true` and `fileMustExist: true`.
- Confirmed the vault comes from `app_settings.vaultPath`, not an assumed environment default.
- Both the official API Key and legacy Cookie exist. No credential values were printed.
- Official import state: `failure=null`, `failures=0`, `pending=0`, `completed=22`, `total=22`, not paused.
- Last attempt: `2026-09-18T00:46:27.997Z`; last success: `2026-09-18T00:46:39.798Z`; next attempt: `2026-09-18T01:16:39.798Z`.
- The saved setup fingerprint matches the current Key; confirmation is not required.
- The legacy Cookie state is `expired`, with last success `2026-09-09T07:48:53.403Z`. This is not the active status source while an official Key exists.
- Authenticated, read-only requests to the running local app returned HTTP 200 for `/api/weread` and `/api/settings/integrations`. Both reported WeRead `state=ok` and the same last success above. The former also reported `running=false`, `paused=false`, `requiresConfirmation=false`.

## Trace and Fix

`WereadCard` delegates its badge to `CardShell`, which maps `card.state` directly. The integrations handler uses `wereadStatus`, which prefers the official import state over the legacy Cookie state. The library-goal summary independently uses `/api/library/progress`; it does not determine the WeRead connection badge.

Both status hooks lacked periodic revalidation. A foreground page could retain an old error after the background scheduler successfully retried. Manual sync also omitted the settings integration cache from invalidation. These are confirmed refresh defects, although the user's original browser cache was unavailable for inspection.

Added 30-second local status polling to both hooks and settings-cache invalidation after successful manual sync. Polling uses existing GET status routes, not the remote WeRead gateway or sync POST. SWR's default hidden/offline polling restrictions remain unchanged. Failures still display according to server state.

## Limits and Safety

The official state stores the latest outcome, not error history. Its previous failure was already overwritten by a successful background run before inspection. The original failure cannot be attributed to network, authorization, or a library fence from this evidence.

No browser visual verification was available. No extra remote API test was needed given the recent full sync and matching live status responses. No credentials were rotated, errors cleared, books reimported, bindings changed, or backfills initiated. No new authorization is indicated by the current evidence.

## Verification

- New regression tests failed first for both missing polling configurations and missing settings invalidation, then passed after the fix.
- `npx vitest run tests/weread tests/settings`: 18 files, 140 tests passed. Existing Vite config compatibility warning remains.
- `npm run typecheck`: passed.
- `git diff --check`: passed before adding this report.

# Apple Calendar CalDAV

## Current Scope (2026-09-14)

iCloud CalDAV synchronizes **calendar events only** with Taskbook. Apple Reminders synchronization has been retired. There is no EventKit replacement in this change.

Existing local tasks and remote reminders are retained. No migration performs remote writes or deletions. Legacy reminder mappings remain stored but inactive, including rows whose kind is unknown. They cannot trigger immediate push, reconciliation writes/deletes, or unlink deletion. Disconnect removes event mappings only and preserves legacy mappings.

## Usage

1. Open the Apple Calendar configuration dialog in Settings. Supply an Apple ID and an app-specific password, not the account login password.
2. Diagnose the connection. This discovers calendars without importing tasks or writing remote objects.
3. Select event calendars and confirm to perform the initial import.
4. Background reconciliation runs every 30 minutes. Taskbook edits are also pushed on a best-effort basis for confirmed, selected event mappings.
5. Use the plan dialog's calendar action to create an event with a start time, duration, and target calendar. The row unlink control is available only for mapped events; it deletes the remote event after confirmation, retaining the local task.
6. Disconnect stops synchronization and retains local tasks and remote objects.

There is no reminder-list selection or one-click reminder creation. Old API requests with `target: "reminder"` return 400; direct service calls also reject that target.

## Protocol And Safety

- Fixed server: `https://caldav.icloud.com`, Basic authentication, 20-second timeout, Apple-domain redirect restriction.
- Discovery accepts collections explicitly advertising `VEVENT`. Missing component metadata is excluded rather than probed for reminders. Such calendars may require provider metadata correction before they appear.
- VTODO discovery probes, fetching, parsing, building, and pushing are removed. Mixed collections import only VEVENT objects.
- Event fetch window: `[today-30d, today+180d]`. RRULE instances use `${href}#${recurrenceId}`.
- Unknown legacy mapping kinds are promoted only after a matching fetched event UID/href, not from collection metadata alone. Until then they remain inert, even if the remote object is absent.
- Existing `todo` kind values remain in SQLite and persisted collection formats for safe retention, not as supported synchronization targets.
- The client rejects object creation into persisted reminder collections before sending a write request.
- Credentials use source `calendar`, with `CALDAV_USERNAME` / `CALDAV_APP_PASSWORD` fallbacks.

## Calendar Semantics

- Completion has no remote calendar meaning: reconciliation absorbs state-only changes without remote writes.
- Local cancellation deletes the mapped event; remote event deletion removes the local mapped task inside the fetch window. These rules do not apply to retired reminders.
- Single recurring-instance edits are not pushed; they are logged rather than creating exceptions.
- Concurrent edits resolve in favor of the remote event. ETag conflicts retry once using the current ETag.
- All-day event end dates are inclusive locally and exclusive in ICS. Time handling uses Asia/Shanghai. Event patches preserve unrelated fields such as VALARM.

## API

`GET /api/caldav` returns calendar-only active collections/selections, without network access or creating a database. POST requires exact same-origin Origin. Responses use `Cache-Control: no-store`.

Actions: `configure`, `diagnose`, `select`, `sync`, `disconnect`, `linkItem`, `unlinkItem`.

`linkItem` accepts `planId`, `target: "event"`, and `startTime` (`HH:mm`); optional `durationMinutes` defaults to 60, and `collectionUrl` defaults to the first selected event calendar.

`GET /api/taskbook` exposes `appleSynced` for confirmed event mappings and `appleEvents` for pulled events. Legacy reminders do not appear as actively synchronized. Successful Taskbook mutations still trigger calendar-only best-effort push.

## Operations And Verification

- `CALDAV_SCHEDULER_DISABLED=1` disables the scheduler. It polls every minute; success interval is 30 minutes, failure backoff grows from one minute up to six hours. Authentication failures pause the connection.
- State is stored in `app.db` table `caldav_connection`; mappings are in `caldav_items`. Retirement does not rewrite local task provenance or discard historical mapping rows.
- `scripts/diagnose-caldav.ts` is a read-only calendar discovery diagnostic. Do not run it against a live account as part of automated verification.
- Run `npm test -- tests/caldav` and `npm run typecheck`. Tests use temporary vaults/databases and local fake CalDAV servers. Reminder fixtures verify non-import and preservation, not supported reminder functionality.
- Real iCloud and browser interaction have not been tested for this retirement.

# UAT activity log and starter projects

Built for the online user acceptance test (December 2026). Both features are on by default; set `VITE_ACTIVITY_LOG=0` or `VITE_UAT_MODE=0` in `.env.production` (or the host's build variables) to switch them off after testing.

## What is recorded

From the moment Elera opens, `src/persistence/activity-log.js` records timestamped events. Each event has a session id (one per page load), a sequence number, the UAT task it belongs to, the participant label and a small `detail` object.

| Area | Events |
| --- | --- |
| App | `app_opened`, `signed_in`, `signed_out`, `tab_hidden`, `tab_visible`, `page_closed`, `browser_error` |
| Projects | `project_opened`, `project_saved`, `project_deleted`, `project_imported`, `project_exported`, `shared_link_loaded`, `shared_link_opened`, `share_link_copied` |
| Building | `part_added`, `part_deleted`, `part_moved`, `wire_added`, `wire_deleted`, `undo`, `redo`, `canvas_cleared`, `clean_wires`, `reset_wires` |
| Automation | `auto_wire` and `auto_layout` with their result |
| Checks | `validation` (each change in the bar's errors, warnings and notes), `message_shown` (every toast) |
| Lessons | `lessons_opened`, `lesson_started`, `lesson_step_done`, `lesson_hint_shown`, `lesson_show_me`, `lesson_step_skipped`, `lesson_completed`, `lesson_closed` |
| Code | `code_panel_opened`, `run_pressed`, `run_started`, `run_failed` (circuit, compile or start), `run_stopped` |
| AI | `ai_panel_opened`, `ai_request`, `ai_reply`, `ai_error`, `ai_change_applied`, `ai_change_rejected`, `ai_retry` (the model's plan could not be made and it tried again; the tester does not see this) |
| Part builder | `part_builder_opened`, `custom_part_created`, `custom_part_updated`, `part_builder_closed` |

Events are kept in `localStorage` first and uploaded to the Supabase `uat_events` table every few seconds once someone is signed in (events from before sign-in go up with that account). A failed upload stays on the device and retries; a batch sent twice is stored once.

The upload is an upsert that skips duplicates (`ON CONFLICT (session_id, seq) DO NOTHING`), which Postgres only allows when the user can also select the rows. So besides adding their own events, signed-in testers can read their own events (and only their own). Run `supabase/migrations/20261224000000_uat_events_select_own.sql` after `20261218000000_uat_events.sql`; without it every upload is rejected.

## Task boundaries

`inferUatTask` labels every event with a task:

- **T1** starts when the Blink lesson starts.
- **T2, T3, T4** start when the tester opens "Task 2 circuit", "Task 3 circuit" or "Task 4 circuit" from Projects (or imports a file carrying `properties.uatTask`).
- **T3b** starts with the first part added to the Task 3 circuit after Auto Wire or Auto Layout ran. This split is inferred; check it against the observer sheet.
- **T5** starts when the part builder opens.

A task lasts until the next task starts. `uat_task_times.seconds` is the time from a task's first to its last event, so idle time after the tester said "done" is not counted, but time spent reading the card before acting is.

## Starter projects

With UAT mode on, every account (and a guest on a device with no account) gets the three task circuits in Projects: "Task 2 circuit" (broken Blink), "Task 3 circuit" (empty breadboard) and "Task 4 circuit" (breadboard and Uno). They are added once, after the first good sync, with an old timestamp so a copy already in the account always wins. Deleted ones come back on the next sign-in.

## Participant numbers

Open `https://circuitsense.imad-addin.workers.dev/?p=P3` on the tester's device and every event from that browser is labelled P3. Without it, rows are labelled by the account's email.

## Getting the data out

In the Supabase dashboard, SQL editor:

```sql
-- One row per tester and task (paste into the tally sheet)
select tester, task, mm_ss, seconds, first_automation, auto_wire_presses, auto_layout_presses,
       ai_changes_applied, show_me_used, steps_skipped, runs_ok, runs_failed, warnings_shown,
       first_no_issues_at, lesson_completed, custom_part_created
from uat_task_times order by tester, task;

-- Full timeline for one tester
select minutes_in, task, event, detail from uat_timeline where tester = 'P3' order by client_at;
```

Use "Download CSV" on the result to get a spreadsheet. As a backup on the tester's own browser, More > Download activity log saves every event recorded there as a CSV.

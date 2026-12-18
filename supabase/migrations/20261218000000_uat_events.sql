-- Activity log for user acceptance testing (src/persistence/activity-log.js).
-- Signed-in testers can only add their own events; nobody can read them through
-- the app. The researcher reads them in the Supabase dashboard (SQL editor or
-- Table editor, "Export to CSV"), which bypasses row level security.
-- Safe to run twice.

create table if not exists public.uat_events (
    id bigint generated always as identity primary key,
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    email text,
    participant text check (participant is null or char_length(participant) <= 12),
    session_id text not null check (char_length(session_id) between 1 and 64),
    seq integer not null,
    event text not null check (char_length(event) between 1 and 60),
    task text check (task is null or char_length(task) <= 12),
    detail jsonb not null default '{}'::jsonb,
    client_at timestamptz not null,
    created_at timestamptz not null default now(),
    -- A batch sent twice (retry after a dropped connection) is stored once.
    unique (session_id, seq),
    constraint uat_events_detail_size check (pg_column_size(detail) < 16 * 1024)
);

create index if not exists uat_events_user_time on public.uat_events (user_id, client_at);

alter table public.uat_events enable row level security;

drop policy if exists "Testers add their own events" on public.uat_events;
create policy "Testers add their own events" on public.uat_events
    for insert to authenticated with check ((select auth.uid()) = user_id);

-- One row per event, in order, with minutes since that tester's first event.
create or replace view public.uat_timeline with (security_invoker = true) as
select
    coalesce(e.participant, e.email, e.user_id::text) as tester,
    e.email,
    e.participant,
    e.task,
    e.client_at,
    round(extract(epoch from e.client_at - min(e.client_at) over (partition by e.user_id)) / 60.0, 2) as minutes_in,
    e.event,
    e.detail,
    e.session_id,
    e.seq,
    e.user_id
from public.uat_events e;

-- One row per tester and task: when the task started (its first event), its
-- last event, how long that took, and what the tester did during it.
create or replace view public.uat_task_times with (security_invoker = true) as
select
    coalesce(max(e.participant), max(e.email), e.user_id::text) as tester,
    max(e.email) as email,
    e.task,
    min(e.client_at) as started_at,
    max(e.client_at) as last_event_at,
    round(extract(epoch from max(e.client_at) - min(e.client_at))::numeric, 0) as seconds,
    to_char(max(e.client_at) - min(e.client_at), 'MI:SS') as mm_ss,
    count(*) as events,
    count(*) filter (where e.event = 'part_added') as parts_added,
    count(*) filter (where e.event = 'part_deleted') as parts_deleted,
    count(*) filter (where e.event = 'wire_added') as manual_wire_events,
    count(*) filter (where e.event = 'auto_wire') as auto_wire_presses,
    count(*) filter (where e.event = 'auto_layout') as auto_layout_presses,
    (array_agg(e.event order by e.client_at) filter (where e.event in ('auto_wire', 'auto_layout')))[1] as first_automation,
    count(*) filter (where e.event = 'undo') as undos,
    count(*) filter (where e.event = 'lesson_show_me') as show_me_used,
    count(*) filter (where e.event = 'lesson_step_skipped') as steps_skipped,
    count(*) filter (where e.event = 'ai_request') as ai_requests,
    count(*) filter (where e.event = 'ai_change_applied') as ai_changes_applied,
    count(*) filter (where e.event = 'run_started') as runs_ok,
    count(*) filter (where e.event = 'run_failed') as runs_failed,
    count(*) filter (where e.event = 'message_shown' and e.detail->>'tone' in ('warning', 'error')) as warnings_shown,
    min(e.client_at) filter (where e.event = 'validation' and (e.detail->>'clean')::boolean) as first_no_issues_at,
    (array_agg(e.detail order by e.client_at desc) filter (where e.event = 'validation'))[1] as last_validation,
    bool_or(e.event = 'lesson_completed') as lesson_completed,
    bool_or(e.event = 'custom_part_created') as custom_part_created
from public.uat_events e
where e.task is not null
group by e.user_id, e.task;

revoke all on public.uat_timeline, public.uat_task_times from anon, authenticated;

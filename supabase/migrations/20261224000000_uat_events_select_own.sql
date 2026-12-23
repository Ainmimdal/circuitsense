-- Let signed-in testers read their own UAT events.
-- The activity log uploads with an upsert that ignores duplicates
-- (ON CONFLICT (session_id, seq) DO NOTHING). Postgres needs a SELECT policy
-- for that, so with only the INSERT policy every upload was rejected.
-- Testers can see only their own rows; the researcher still reads everything
-- in the Supabase dashboard. Safe to run twice.

drop policy if exists "Testers read their own events" on public.uat_events;
create policy "Testers read their own events" on public.uat_events
    for select to authenticated
    using ((select auth.uid()) = user_id);

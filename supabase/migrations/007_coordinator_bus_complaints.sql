-- 007_coordinator_bus_complaints.sql
-- Updates coordinator RLS policies on public.complaints and public.complaint_replies
-- so Bus Coordinators handle non-sensitive Bus / Transport complaints.
-- Sensitive complaints remain strictly visible ONLY to the warden (and writer via secret code).
-- Does NOT modify public.profiles.

drop policy if exists "complaints_select_authenticated" on public.complaints;
create policy "complaints_select_authenticated"
  on public.complaints for select
  to authenticated
  using (
    -- 1. Anyone signed in can read APPROVED, PUBLIC, NON-SENSITIVE complaints (Complaint Board).
    (
      is_sensitive = false
      and is_public = true
      and approved = true
    )
    -- 2. Sensitive complaints are visible ONLY to the warden.
    or (
      is_sensitive = true
      and public.current_app_role() = 'warden'
    )
    -- 3. Warden reads all Room & Other complaints (plus sensitive via rule 2).
    or (
      public.current_app_role() = 'warden'
      and public.is_room_or_other_category(category)
    )
    -- 4. Bus Coordinator reads non-sensitive Bus / Transport complaints.
    or (
      is_sensitive = false
      and public.current_app_role() in ('coordinator', 'bus_coordinator')
      and public.is_bus_category(category)
    )
    -- 5. Mess staff read non-sensitive Mess / Food complaints.
    or (
      is_sensitive = false
      and public.current_app_role() in ('mess', 'mess_staff')
      and public.is_mess_category(category)
    )
    -- 6. Drivers read non-sensitive Bus / Transport complaints.
    or (
      is_sensitive = false
      and public.current_app_role() = 'driver'
      and public.is_bus_category(category)
    )
    -- 7. Admins can view non-sensitive complaints only.
    or (
      is_sensitive = false
      and public.current_app_role() = 'admin'
    )
  );

drop policy if exists "complaints_coordinator_update" on public.complaints;
create policy "complaints_coordinator_update"
  on public.complaints for update
  to authenticated
  using (
    public.current_app_role() in ('coordinator', 'bus_coordinator')
    and is_sensitive = false
    and public.is_bus_category(category)
  )
  with check (
    public.current_app_role() in ('coordinator', 'bus_coordinator')
    and is_sensitive = false
    and public.is_bus_category(category)
  );

drop policy if exists "complaint_replies_coordinator_insert" on public.complaint_replies;
create policy "complaint_replies_coordinator_insert"
  on public.complaint_replies for insert
  to authenticated
  with check (
    public.current_app_role() in ('coordinator', 'bus_coordinator')
    and responder_role = 'coordinator'
    and exists (
      select 1 from public.complaints c
      where c.id = complaint_id
        and c.is_sensitive = false
        and public.is_bus_category(c.category)
    )
  );

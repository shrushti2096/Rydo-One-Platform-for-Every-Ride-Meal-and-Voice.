-- 009_admin_hide_complaints.sql
-- Allows Admins to hide abusive non-sensitive posts from the public Complaint Board
-- (sets is_public = false, approved = false). Sensitive complaints remain strictly warden-only.
-- Does NOT modify public.profiles.

drop policy if exists "complaints_admin_hide_update" on public.complaints;
create policy "complaints_admin_hide_update"
  on public.complaints for update
  to authenticated
  using (
    public.current_app_role() = 'admin'
    and is_sensitive = false
  )
  with check (
    public.current_app_role() = 'admin'
    and is_sensitive = false
    and is_public = false
    and approved = false
  );

-- ============================================================================
-- 016_ist_vote_date.sql
-- Aligns dish_votes.vote_date with Asia/Kolkata (IST) so students voting
-- between 12:00 AM and 5:30 AM IST match today's menu and demand prediction.
-- Also exposes public.get_current_vote_date() so Voting.tsx stays in sync
-- with the exact database date enforced by RLS.
-- Safe and idempotent to run multiple times.
-- ============================================================================

create or replace function public.get_current_vote_date()
returns date
language sql
stable
set search_path = public
as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

revoke all on function public.get_current_vote_date() from public;
grant execute on function public.get_current_vote_date() to anon, authenticated, service_role;

do $$
begin
  if to_regclass('public.dish_votes') is not null then
    alter table public.dish_votes
      alter column vote_date set default ((now() at time zone 'Asia/Kolkata')::date);

    drop policy if exists "dish_votes_insert_own" on public.dish_votes;
    create policy "dish_votes_insert_own"
      on public.dish_votes for insert
      to authenticated
      with check (
        student_id = auth.uid()
        and dish_id is not null
        and vote_date = (now() at time zone 'Asia/Kolkata')::date
        and meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')
        and (
          poll_id is null
          or exists (
            select 1
            from public.voting_polls p
            where p.id = poll_id
              and p.is_open = true
              and (p.closes_at is null or p.closes_at > now())
          )
        )
      );
  end if;
end $$;

notify pgrst, 'reload schema';

-- "Where to Be": Going (2026-12-03).
--
-- The card's only control was an X ("hide for everyone"), which read as "dismiss" and gave
-- the routine nothing but negative taste signal. Now each event has two:
--   Going      per person, stored here; the card shows who on the team is going.
--   Not for us the old hide, unchanged (events.hidden, for everyone).
-- event_feed now reports how many people are going, so the weekly routine learns what the
-- team actually shows up to, not only what it rejects.
--
-- event_feed keeps its signature and return type, so CREATE OR REPLACE keeps its grants
-- (CLAUDE.md, Texting). Restated anyway and checked after.

begin;

create table public.event_going (
  event_id   bigint not null references public.events(id) on delete cascade,
  user_id    uuid   not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

alter table public.event_going enable row level security;

-- TO authenticated, not the default public (which includes anon). See CLAUDE.md Tier 1.
create policy "members read going" on public.event_going
  for select to authenticated
  using (event_id in (
    select e.id from public.events e
    join public.client_users cu on cu.client_id = e.client_id
    where cu.user_id = auth.uid()));

create policy "members mark themselves going" on public.event_going
  for insert to authenticated
  with check (user_id = auth.uid() and event_id in (
    select e.id from public.events e
    join public.client_users cu on cu.client_id = e.client_id
    where cu.user_id = auth.uid()));

create policy "members unmark themselves" on public.event_going
  for delete to authenticated
  using (user_id = auth.uid());

revoke all on public.event_going from anon, authenticated;
grant select, insert, delete on public.event_going to authenticated;

create or replace function public.event_feed(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare v_client uuid := public.event_feed_client(p_token);
begin
  if v_client is null then raise exception 'invalid feed token' using errcode = '28000'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'title', e.title, 'starts_at', e.starts_at, 'host', e.host,
             'url', e.url, 'hidden', e.hidden, 'confirmed', e.confirmed,
             'going', (select count(*) from public.event_going g where g.event_id = e.id))
           order by e.starts_at)
    from public.events e
    where e.client_id = v_client and e.starts_at > now() - interval '60 days'
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.event_feed(text) from public, anon, authenticated;
grant execute on function public.event_feed(text) to anon;

commit;

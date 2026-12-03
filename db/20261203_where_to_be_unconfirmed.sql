-- "Where to Be" unconfirmed leads (2026-12-03).
--
-- The routine used to drop any event it couldn't confirm on a page it fetched, and a lot of
-- event sites block automated fetches, so the best event of the month only ever appeared in
-- a search summary and never reached the panel. It may now post those as leads with
-- confirmed = false; the panel labels them "Unconfirmed — check before going".
--
-- A later run may upgrade a lead to confirmed, but never downgrade a confirmed row: if a
-- confirmed event's page is blocked one week and the routine re-posts it from a snippet, the
-- confirmed details win and the snippet is ignored.
--
-- Both functions keep their signatures and return types, so CREATE OR REPLACE keeps their
-- grants (CLAUDE.md, Texting). The grants are restated anyway and checked after.

begin;

alter table public.events add column confirmed boolean not null default true;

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
             'url', e.url, 'hidden', e.hidden, 'confirmed', e.confirmed) order by e.starts_at)
    from public.events e
    where e.client_id = v_client and e.starts_at > now() - interval '60 days'
  ), '[]'::jsonb);
end;
$$;

-- p_events: [{title, starts_at, ends_at?, host?, venue?, url, why?, confirmed?}, ...].
-- confirmed defaults to true when omitted, so the old payload shape still works.
create or replace function public.upsert_events(p_token text, p_events jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_client uuid := public.event_feed_client(p_token);
  v_count  integer;
begin
  if v_client is null then raise exception 'invalid feed token' using errcode = '28000'; end if;
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 100 then
    raise exception 'p_events must be an array of at most 100 events';
  end if;

  insert into public.events as e (client_id, title, starts_at, ends_at, host, venue, url, why, confirmed)
  select v_client,
         left(btrim(x->>'title'), 300),
         (x->>'starts_at')::timestamptz,
         nullif(x->>'ends_at', '')::timestamptz,
         left(nullif(btrim(x->>'host'), ''), 200),
         left(nullif(btrim(x->>'venue'), ''), 300),
         left(btrim(x->>'url'), 1000),
         left(nullif(btrim(x->>'why'), ''), 500),
         coalesce((x->>'confirmed')::boolean, true)
  from jsonb_array_elements(p_events) x
  on conflict (client_id, url) do update
    set title = excluded.title, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
        host = excluded.host, venue = excluded.venue, why = excluded.why,
        confirmed = excluded.confirmed, last_seen_at = now()
    where excluded.confirmed or not e.confirmed;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.event_feed(text)              from public, anon, authenticated;
revoke all on function public.upsert_events(text, jsonb)    from public, anon, authenticated;
grant execute on function public.event_feed(text)           to anon;
grant execute on function public.upsert_events(text, jsonb) to anon;

commit;

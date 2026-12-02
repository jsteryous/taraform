-- A per-person "don't follow up" switch (2026-12-02).
--
-- Before this, the only ways off the follow-up queue were a status in
-- followUp.excludeStatuses (Not a Fit / Former Customer) or logging a note. Neither fits
-- "still In Network, but moved out of state": the status would be a lie and the note a
-- fake call, and a never-noted In Network contact is due forever under the stale rule.
--
-- applyContactFilters excludes follow_up_off = true from the queue (every reader of the
-- queue goes through it: Dashboard, Work the queue, the list checkbox, visit-day card).
-- Like updated_at, it is set by the client; nothing else writes it.
alter table public.property_crm_contacts
  add column if not exists follow_up_off boolean not null default false;

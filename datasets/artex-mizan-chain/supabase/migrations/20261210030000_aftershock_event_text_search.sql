-- Substring search over every text field through one trigram index. The
-- search compiler pairs a LIKE on search_text (index candidates) with the
-- field's own predicate (exact semantics). chr(31) separates the fields, so a
-- match never spans two of them. In production the index was first built with
-- CREATE INDEX CONCURRENTLY from a one-off pg_cron job; IF NOT EXISTS makes
-- this statement a no-op there.
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create or replace function aftershock_curated.search_text(host text, process text, parent_process text, user_name text,
  command_line text, process_id text, parent_process_id text, source_ip text, destination_ip text, trace_id text,
  event_type text, event_code text, event_action text, message text) returns text
language sql immutable parallel safe as $$
  select lower(host || chr(31) || process || chr(31) || parent_process || chr(31) || user_name || chr(31) ||
    command_line || chr(31) || process_id || chr(31) || parent_process_id || chr(31) || source_ip || chr(31) ||
    destination_ip || chr(31) || trace_id || chr(31) || event_type || chr(31) || event_code || chr(31) ||
    event_action || chr(31) || message)
$$;
revoke all on function aftershock_curated.search_text(text, text, text, text, text, text, text, text, text, text, text, text, text, text)
  from public, anon, authenticated, service_role, aftershock_curated_writer;
grant execute on function aftershock_curated.search_text(text, text, text, text, text, text, text, text, text, text, text, text, text, text)
  to aftershock_vercel_reader;

create index if not exists events_search_trgm_idx on aftershock_curated.events using gin (
  aftershock_curated.search_text(host, process, parent_process, user_name, command_line, process_id, parent_process_id,
    source_ip, destination_ip, trace_id, event_type, event_code, event_action, message) extensions.gin_trgm_ops);
analyze aftershock_curated.events;

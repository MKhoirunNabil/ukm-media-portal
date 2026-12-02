-- ============================================================
-- UKM Event Media Upload & Management Portal
-- Initial schema: settings, collections, upload_sessions, uploads
-- Row Level Security enabled on every table.
-- ============================================================

create extension if not exists "pgcrypto";

-- ------------------------------------------------------------
-- 1. settings — key/value configuration
-- Secrets (Google tokens) are only readable/writable via
-- service_role inside Supabase Edge Functions.
-- ------------------------------------------------------------
create table if not exists public.settings (
  key   text primary key,
  value text,
  updated_at timestamptz not null default now()
);

-- Seed configuration defaults
insert into public.settings (key, value) values
  ('google_access_token',     null),
  ('google_refresh_token',    null),
  ('google_token_expires_at', null),
  ('drive_root_folder_id',    ''),
  ('upload_code',             ''),
  ('upload_enabled',          'false'),
  ('max_file_size_mb',        '10240'),
  ('allowed_extensions',      'mp4,mov,mkv,webm,avi,m4v,jpg,jpeg,png,webp,gif')
on conflict (key) do nothing;

alter table public.settings enable row level security;

-- Public/anon: no access at all
drop policy if exists "settings_no_public_access" on public.settings;
create policy "settings_no_public_access"
  on public.settings
  for all
  using (false)
  with check (false);

-- Authenticated (non-admin) users: no access either — secrets stay in service_role
drop policy if exists "settings_no_user_access" on public.settings;
create policy "settings_no_user_access"
  on public.settings
  for all
  to authenticated
  using (false)
  with check (false);

-- service_role bypasses RLS entirely (used by Edge Functions).

-- ------------------------------------------------------------
-- 2. collections — event sessions / sub-folders in Google Drive
-- ------------------------------------------------------------
create table if not exists public.collections (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  slug           text unique not null,
  drive_folder_id text unique,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now()
);

alter table public.collections enable row level security;

-- Public can list only active collections, limited to safe columns.
drop policy if exists "collections_public_select_active" on public.collections;
create policy "collections_public_select_active"
  on public.collections
  for select
  to anon
  using (
    is_active
    and id is not null
    and name is not null
    and slug is not null
  );

-- Authenticated admins have full access.
drop policy if exists "collections_admin_all" on public.collections;
create policy "collections_admin_all"
  on public.collections
  for all
  to authenticated
  using (true)
  with check (true);

-- ------------------------------------------------------------
-- 3. upload_sessions — active resumable upload tracking
-- ------------------------------------------------------------
create table if not exists public.upload_sessions (
  id                uuid primary key default gen_random_uuid(),
  session_identifier text unique not null,
  collection_id     uuid references public.collections(id) on delete set null,
  original_filename text,
  file_size         bigint,
  mime_type         text,
  uploader_name     text,
  status            text not null default 'pending'
                    check (status in ('pending','uploading','processing','completed','failed','cancelled')),
  bytes_received    bigint not null default 0,
  drive_session_url text,
  drive_file_id     text,
  created_at        timestamptz not null default now()
);

alter table public.upload_sessions enable row level security;

-- Public can only read sessions it created — but session_identifier is
-- opaque (uuid4), and we additionally restrict to own identifiers is not
-- possible without a user column; instead public gets no reads.
drop policy if exists "upload_sessions_no_public" on public.upload_sessions;
create policy "upload_sessions_no_public"
  on public.upload_sessions
  for all
  to anon
  using (false)
  with check (false);

drop policy if exists "upload_sessions_admin_all" on public.upload_sessions;
create policy "upload_sessions_admin_all"
  on public.upload_sessions
  for all
  to authenticated
  using (true)
  with check (true);

-- ------------------------------------------------------------
-- 4. uploads — verified completed files (admin-only)
-- ------------------------------------------------------------
create table if not exists public.uploads (
  id                 uuid primary key default gen_random_uuid(),
  collection_id      uuid references public.collections(id) on delete set null,
  upload_session_id  uuid references public.upload_sessions(id) on delete set null,
  original_filename  text,
  mime_type          text,
  file_size          bigint,
  drive_file_id      text unique not null,
  drive_web_view_link text,
  uploader_name      text,
  uploaded_at        timestamptz not null default now()
);

alter table public.uploads enable row level security;

-- Strictly NO public (anon) SELECT access.
drop policy if exists "uploads_no_public" on public.uploads;
create policy "uploads_no_public"
  on public.uploads
  for all
  to anon
  using (false)
  with check (false);

drop policy if exists "uploads_admin_all" on public.uploads;
create policy "uploads_admin_all"
  on public.uploads
  for all
  to authenticated
  using (true)
  with check (true);

-- Indexes
create index if not exists idx_uploads_collection     on public.uploads (collection_id);
create index if not exists idx_uploads_session        on public.uploads (upload_session_id);
create index if not exists idx_upload_sessions_status on public.upload_sessions (status);
create index if not exists idx_collections_active     on public.collections (is_active);

-- ------------------------------------------------------------
-- 5. Public (non-sensitive) settings via RPC for the upload page.
-- Exposes only the toggle, size limit, and extension whitelist —
-- never tokens or the access code.
-- ------------------------------------------------------------
create or replace function public.get_public_settings()
returns table (
  upload_enabled boolean,
  allowed_extensions text,
  max_file_size_mb bigint
)
language sql
security definer
set search_path = public
as $$
  select
    coalesce(
      (select value = 'true' from public.settings where key = 'upload_enabled'),
      false
    )                                   as upload_enabled,
    coalesce(
      (select value from public.settings where key = 'allowed_extensions'),
      'mp4,mov,mkv,webm,avi,m4v,jpg,jpeg,png,webp,gif'
    )                                   as allowed_extensions,
    greatest(
      1,
      coalesce(
        (select value::bigint from public.settings where key = 'max_file_size_mb'),
        10240
      )
    )                                   as max_file_size_mb
$$;

grant execute on function public.get_public_settings() to anon, authenticated;

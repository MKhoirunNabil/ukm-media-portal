-- ============================================================
-- 002_public_gallery.sql
-- Menambahkan pengaturan Galeri Publik (kode akses sama dengan
-- upload_code) dan memperbarui RPC get_public_settings().
-- Aman dijalankan ulang (idempotent).
-- ============================================================

insert into public.settings (key, value) values
  ('gallery_enabled',        'false'),
  ('gallery_allow_download', 'false')
on conflict (key) do nothing;

drop function if exists public.get_public_settings();

create or replace function public.get_public_settings()
returns table (
  upload_enabled boolean,
  allowed_extensions text,
  max_file_size_mb bigint,
  gallery_enabled boolean,
  gallery_allow_download boolean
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
    )                                   as max_file_size_mb,
    coalesce(
      (select value = 'true' from public.settings where key = 'gallery_enabled'),
      false
    )                                   as gallery_enabled,
    coalesce(
      (select value = 'true' from public.settings where key = 'gallery_allow_download'),
      false
    )                                   as gallery_allow_download
$$;

grant execute on function public.get_public_settings() to anon, authenticated;

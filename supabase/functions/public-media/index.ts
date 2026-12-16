/**
 * public-media — read-only public gallery API gated by the shared access code.
 *
 * Routes:
 *   POST /auth                         { code } → { token, expires_at, allow_download }
 *   GET  /list?folderId=&search=&type=&sort=&pageToken=
 *   GET  /thumb/:fileId                (thumbnail bytes, image fallback)
 *   GET  /stream/:fileId               (Range-aware video/image stream; ?download=1 gated)
 *
 * Security:
 *  - Strictly read-only (no folder creation, rename, move, or delete).
 *  - Every request verifies `gallery_enabled === 'true'`.
 *  - `list`, `thumb`, and `stream` require a valid HMAC gallery token bound to
 *    the current `upload_code` (rotating the code invalidates old tokens).
 *  - Only items within `drive_root_folder_id` and active collections are exposed.
 */

import {
  assertWithinRoot,
  corsOptions,
  errorResponse,
  getRequestOrigin,
  getSettings,
  getSupabaseAdmin,
  getValidAccessToken,
  isImageMime,
  isVideoMime,
  json,
  NotFoundError,
  signGalleryToken,
  verifyGalleryToken,
  type DriveFile,
} from '../shared/lib.ts';

Deno.serve({ port: Number(Deno.env.get('PORT') ?? 8000) }, async (req: Request) => {
  try {
    if (req.method === 'OPTIONS') return corsOptions(req);

    const { pathname: rawPathname, searchParams } = new URL(req.url);
    const pathname = rawPathname
      .replace(/^\/functions\/v1\/public-media/, '')
      .replace(/^\/public-media/, '') || '/';

    const settings = await getSettings();

    // Global gallery kill-switch.
    if (settings.gallery_enabled !== 'true') {
      return errorResponse(req, 'Galeri publik saat ini ditutup oleh panitia.', 403);
    }

    // ---- POST /auth -------------------------------------------------------
    if (pathname === '/auth' && req.method === 'POST') {
      const body = await req.json().catch(() => null);
      const code = typeof body?.code === 'string' ? body.code.trim() : '';
      const expectedCode = (settings.upload_code || '').trim();
      if (!code) {
        return errorResponse(req, 'Masukkan kode akses terlebih dahulu.', 400);
      }
      if (!expectedCode || code !== expectedCode) {
        return errorResponse(req, 'Kode akses tidak valid.', 422);
      }

      const signed = await signGalleryToken(expectedCode);
      return json(req, {
        token: signed.token,
        expires_at: signed.expiresAt,
        allow_download: settings.gallery_allow_download === 'true',
      });
    }

    // ---- All read endpoints require a valid signed gallery token ----------
    const galleryToken =
      req.headers.get('X-Gallery-Token') ?? searchParams.get('token');
    const valid = await verifyGalleryToken(galleryToken, settings.upload_code);
    if (!valid) {
      return errorResponse(
        req,
        'Sesi galeri tidak valid atau kedaluwarsa. Masukkan kode akses kembali.',
        401,
      );
    }

    if (!settings.drive_root_folder_id) {
      return errorResponse(req, 'Folder utama belum dikonfigurasi oleh panitia.', 503);
    }
    const rootId = settings.drive_root_folder_id;
    const allowDownload = settings.gallery_allow_download === 'true';

    // ---- GET /list --------------------------------------------------------
    if (pathname === '/list' && req.method === 'GET') {
      return handleList(req, searchParams, rootId, allowDownload);
    }

    // ---- GET /thumb/:fileId -----------------------------------------------
    const thumbMatch = pathname.match(/^\/thumb\/([^/]+)$/);
    if (thumbMatch && req.method === 'GET') {
      return handleThumb(req, thumbMatch[1], rootId);
    }

    // ---- GET /stream/:fileId ----------------------------------------------
    const streamMatch = pathname.match(/^\/stream\/([^/]+)$/);
    if (streamMatch && req.method === 'GET') {
      return handleStream(req, streamMatch[1], rootId, searchParams, allowDownload);
    }

    return errorResponse(req, 'Rute tidak ditemukan.', 404);
  } catch (err) {
    if (err instanceof NotFoundError) {
      return errorResponse(req, err.message, 404);
    }
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan.';
    return errorResponse(req, message, 500);
  }
});

// ---------------------------------------------------------------------------
// GET /list
// ---------------------------------------------------------------------------

type SortKey = 'newest' | 'oldest' | 'name' | 'size';
type TypeFilter = 'all' | 'videos' | 'images' | 'folders';

async function getActiveCollectionFolderIds(): Promise<
  Array<{ id: string; name: string; slug: string; drive_folder_id: string; created_at: string }>
> {
  const supabase = await getSupabaseAdmin();
  const { data, error } = await supabase
    .from('collections')
    .select('id, name, slug, drive_folder_id, created_at')
    .eq('is_active', true)
    .not('drive_folder_id', 'is', null)
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Gagal memuat sesi acara: ${error.message}`);
  return (data ?? []) as Array<{
    id: string;
    name: string;
    slug: string;
    drive_folder_id: string;
    created_at: string;
  }>;
}

async function handleList(
  req: Request,
  sp: URLSearchParams,
  rootId: string,
  allowDownload: boolean,
): Promise<Response> {
  const activeCollections = await getActiveCollectionFolderIds();
  const folderIdParam = (sp.get('folderId') || '').trim();
  const search = (sp.get('search') || '').trim();
  const type = (sp.get('type') as TypeFilter | null) ?? 'all';
  const sort = (sp.get('sort') as SortKey | null) ?? 'newest';
  const pageToken = sp.get('pageToken') || undefined;

  // At root level, show only active event sessions as folders.
  if (!folderIdParam || folderIdParam === rootId) {
    let folders = activeCollections.map((c) => ({
      id: c.drive_folder_id,
      name: c.name,
      slug: c.slug,
      mimeType: 'application/vnd.google-apps.folder',
      createdTime: c.created_at,
      modifiedTime: c.created_at,
    }));
    if (search) {
      const needle = search.toLowerCase();
      folders = folders.filter((f) => f.name.toLowerCase().includes(needle));
    }
    if (type === 'videos' || type === 'images') {
      folders = [];
    }
    return json(req, {
      items: folders,
      next_page_token: null,
      allow_download: allowDownload,
    });
  }

  const token = await getValidAccessToken();
  await assertWithinRoot(token, folderIdParam, rootId);

  // Ensure the requested folder is inside one of the active collections.
  const activeSet = new Set(activeCollections.map((c) => c.drive_folder_id));
  if (!activeSet.has(folderIdParam)) {
    const insideActive = await isWithinAnyFolder(token, folderIdParam, activeSet, rootId);
    if (!insideActive) {
      throw new NotFoundError('Sesi acara tidak ditemukan atau sudah tidak aktif.');
    }
  }

  const clauses = [`'${folderIdParam}' in parents`, 'trashed = false'];
  if (search) {
    const escaped = search.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`name contains '${escaped}'`);
  }

  const orderBy =
    sort === 'name'
      ? 'folder, name'
      : sort === 'size'
        ? 'folder, size desc'
        : sort === 'oldest'
          ? 'folder, modifiedTime asc'
          : 'folder, modifiedTime desc';

  const q = new URLSearchParams({
    fields: 'nextPageToken, files(id,name,mimeType,size,parents,createdTime,modifiedTime)',
    pageSize: '200',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    q: clauses.join(' and '),
    orderBy,
  });
  if (pageToken) q.set('pageToken', pageToken);

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${q.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    return errorResponse(req, 'Gagal memuat isi folder galeri.', 502);
  }
  const data = await res.json();

  let files: DriveFile[] = (data.files ?? []) as DriveFile[];
  if (type === 'videos') files = files.filter((f) => isVideoMime(f.mimeType));
  else if (type === 'images') files = files.filter((f) => isImageMime(f.mimeType));
  else if (type === 'folders') {
    files = files.filter((f) => f.mimeType === 'application/vnd.google-apps.folder');
  }

  return json(req, {
    items: files,
    next_page_token: data.nextPageToken ?? null,
    allow_download: allowDownload,
  });
}

async function isWithinAnyFolder(
  accessToken: string,
  itemId: string,
  allowedParents: Set<string>,
  rootId: string,
): Promise<boolean> {
  let currentId: string | undefined = itemId;
  const seen = new Set<string>();
  for (let depth = 0; depth < 12 && currentId; depth++) {
    if (allowedParents.has(currentId)) return true;
    if (currentId === rootId || seen.has(currentId)) return false;
    seen.add(currentId);
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(currentId)}?fields=parents&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return false;
    const meta = (await res.json()) as { parents?: string[] };
    currentId = meta?.parents?.[0];
  }
  return false;
}

// ---------------------------------------------------------------------------
// GET /thumb/:fileId
// ---------------------------------------------------------------------------

async function handleThumb(req: Request, fileId: string, rootId: string): Promise<Response> {
  const token = await getValidAccessToken();
  const meta = await assertWithinRoot(token, fileId, rootId);

  if (meta.thumbnailLink) {
    const thumbUrl = meta.thumbnailLink.replace(/=[^=]*$/, '=s480');
    let res = await fetch(thumbUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) res = await fetch(thumbUrl);
    if (res.ok && res.body) {
      return new Response(res.body, {
        headers: {
          'Content-Type': res.headers.get('Content-Type') || 'image/jpeg',
          'Cache-Control': 'private, max-age=300',
          'Access-Control-Allow-Origin': getRequestOrigin(req),
        },
      });
    }
  }

  if (isImageMime(meta.mimeType)) {
    const rawRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (rawRes.ok && rawRes.body) {
      return new Response(rawRes.body, {
        headers: {
          'Content-Type': rawRes.headers.get('Content-Type') || meta.mimeType || 'image/jpeg',
          'Cache-Control': 'private, max-age=300',
          'Access-Control-Allow-Origin': getRequestOrigin(req),
        },
      });
    }
  }

  return errorResponse(req, 'File ini tidak memiliki thumbnail.', 404);
}

// ---------------------------------------------------------------------------
// GET /stream/:fileId
// ---------------------------------------------------------------------------

async function handleStream(
  req: Request,
  fileId: string,
  rootId: string,
  sp: URLSearchParams,
  allowDownload: boolean,
): Promise<Response> {
  const wantsDownload = sp.get('download') === '1';
  if (wantsDownload && !allowDownload) {
    return errorResponse(req, 'Download file dinonaktifkan oleh panitia.', 403);
  }

  const token = await getValidAccessToken();
  const meta = await assertWithinRoot(token, fileId, rootId);

  const incomingRange = req.headers.get('Range');
  const params = new URLSearchParams({
    alt: 'media',
    supportsAllDrives: 'true',
  });
  const driveHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (incomingRange) driveHeaders.Range = incomingRange;

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    { headers: driveHeaders },
  );

  if (res.status === 404) {
    return errorResponse(req, 'File tidak ditemukan.', 404);
  }
  if (!res.ok && res.status !== 206) {
    return errorResponse(req, `Gagal memutar file (status ${res.status}).`, 502);
  }

  const outHeaders: Record<string, string> = {};
  const contentRange = res.headers.get('Content-Range');
  if (incomingRange && contentRange) outHeaders['Content-Range'] = contentRange;
  outHeaders['Accept-Ranges'] = 'bytes';
  outHeaders['Cache-Control'] = 'private, no-store';
  const ctype = res.headers.get('Content-Type') || meta.mimeType;
  if (ctype) outHeaders['Content-Type'] = ctype;
  if (res.headers.get('Content-Length')) {
    outHeaders['Content-Length'] = res.headers.get('Content-Length')!;
  }
  if (wantsDownload) {
    const safeName = (meta.name || 'media').replace(/["\\\r\n]/g, '_');
    outHeaders['Content-Disposition'] = `attachment; filename="${safeName}"`;
  }

  const body = res.body;
  if (!body) return errorResponse(req, 'Gagal membaca stream file.', 502);
  return new Response(body, {
    status: res.status,
    headers: {
      ...outHeaders,
      'Access-Control-Allow-Origin': getRequestOrigin(req),
      'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    },
  });
}

/**
 * admin-media — authenticated admin API over Google Drive.
 *
 * Every request must carry a valid Supabase user JWT.
 * Routes:
 *   GET    /list?folderId=&search=&type=&sort=&pageToken=
 *   GET    /stream/:fileId           (proxied media bytes, Range-aware)
 *   GET    /thumb/:fileId            (thumbnail bytes)
 *   POST   /folder                    { name }
 *   PATCH  /rename                    { itemId, newName }
 *   PATCH  /move                      { itemId, targetFolderId }
 *   DELETE /item                      { itemId, confirm: "DELETE" }
 *
 * Security: every itemId is verified to live inside drive_root_folder_id
 * (root containment) before any read/stream/rename/move/delete.
 */

import {
  assertWithinRoot,
  corsOptions,
  errorResponse,
  getRequestOrigin,
  getSettings,
  getSupabaseAdmin,
  getValidAccessToken,
  NotFoundError,
  isImageMime,
  isVideoMime,
  json,
  verifySupabaseJwt,
  type DriveFile,
} from '../shared/lib.ts';

Deno.serve({ port: Number(Deno.env.get('PORT') ?? 8000) }, async (req: Request) => {
  try {
    if (req.method === 'OPTIONS') return corsOptions(req);

    // ---- Auth: Supabase JWT required on every request ---------------------
    // Untuk media (stream/thumb) yang dipanggil via <video src> / <img src>,
    // browser tidak bisa mengirim header Authorization — token diterima
    // melalui query param `token` sebagai alternatif.
    const { pathname: rawPathname, searchParams } = new URL(req.url);
    // Supabase Edge Functions meneruskan prefix `/admin-media` (atau `/functions/v1/admin-media`).
    const pathname = rawPathname
      .replace(/^\/functions\/v1\/admin-media/, '')
      .replace(/^\/admin-media/, '') || '/';
    const authHeader =
      req.headers.get('Authorization') ??
      (searchParams.get('token') ? `Bearer ${searchParams.get('token')}` : null);
    const userId = await verifySupabaseJwt(authHeader);
    if (!userId) {
      return errorResponse(req, 'Sesi admin tidak valid. Silakan masuk kembali.', 401);
    }

    const settings = await getSettings();

    if (!settings.drive_root_folder_id) {
      return errorResponse(req, 'Folder utama belum dikonfigurasi di Pengaturan.', 503);
    }
    const rootId = settings.drive_root_folder_id;

    // ---- GET /list --------------------------------------------------------
    if (pathname === '/list' && req.method === 'GET') {
      return handleList(req, searchParams, settings.drive_root_folder_id);
    }

    // ---- GET /stream/:fileId ----------------------------------------------
    const streamMatch = pathname.match(/^\/stream\/([^/]+)$/);
    if (streamMatch && req.method === 'GET') {
      return handleStream(req, streamMatch[1], rootId);
    }

    // ---- GET /thumb/:fileId ------------------------------------------------
    const thumbMatch = pathname.match(/^\/thumb\/([^/]+)$/);
    if (thumbMatch && req.method === 'GET') {
      return handleThumb(req, thumbMatch[1], rootId);
    }

    // ---- POST /folder ------------------------------------------------------
    if (pathname === '/folder' && req.method === 'POST') {
      const body = await req.json().catch(() => null);
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (!name) return errorResponse(req, 'Nama folder diperlukan.', 400);
      return handleCreateFolder(req, name, rootId, body);
    }

    // ---- PATCH /rename ------------------------------------------------------
    if (pathname === '/rename' && req.method === 'PATCH') {
      const body = await req.json().catch(() => null);
      const itemId = body?.itemId as string | undefined;
      const newName = typeof body?.newName === 'string' ? body.newName.trim() : '';
      if (!itemId) return errorResponse(req, 'itemId diperlukan.', 400);
      if (!newName) return errorResponse(req, 'Nama baru diperlukan.', 400);
      return handleRename(req, itemId, newName, rootId);
    }

    // ---- PATCH /move ---------------------------------------------------------
    if (pathname === '/move' && req.method === 'PATCH') {
      const body = await req.json().catch(() => null);
      const itemId = body?.itemId as string | undefined;
      const targetFolderId = body?.targetFolderId as string | undefined;
      if (!itemId) return errorResponse(req, 'itemId diperlukan.', 400);
      if (!targetFolderId) return errorResponse(req, 'targetFolderId diperlukan.', 400);
      return handleMove(req, itemId, targetFolderId, rootId);
    }

    // ---- DELETE /item ---------------------------------------------------------
    if (pathname === '/item' && req.method === 'DELETE') {
      const body = await req.json().catch(() => null);
      const itemId = body?.itemId as string | undefined;
      if (!itemId) return errorResponse(req, 'itemId diperlukan.', 400);
      if (body?.confirm !== 'DELETE') {
        return errorResponse(req, 'Hapus item memerlukan konfirmasi: confirm "DELETE".', 422);
      }
      return handleDelete(req, itemId, rootId);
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

async function handleList(
  req: Request,
  sp: URLSearchParams,
  rootId: string,
): Promise<Response> {
  const token = await getValidAccessToken();
  const folderId = sp.get('folderId') || rootId;
  const search = (sp.get('search') || '').trim();
  const type = (sp.get('type') as TypeFilter | null) ?? 'all';
  const sort = (sp.get('sort') as SortKey | null) ?? 'newest';
  const pageToken = sp.get('pageToken') || undefined;

  await assertWithinRoot(token, folderId, rootId);

  const q = new URLSearchParams({
    fields: 'nextPageToken, files(id,name,mimeType,size,webViewLink,thumbnailLink,parents,createdTime,modifiedTime)',
    pageSize: '200',
    'supportsAllDrives': 'true',
    'includeItemsFromAllDrives': 'true',
    q: `'${folderId}' in parents and trashed = false`,
    orderBy: sort === 'name' ? 'name' : sort === 'size' ? 'folder, size desc' : 'folder, modifiedTime desc',
  });
  if (pageToken) q.set('pageToken', pageToken);

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${q.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const detail = await res.text();
    return errorResponse(req, `Gagal memuat isi folder: ${detail}`, 502);
  }
  const data = await res.json();

  let files: DriveFile[] = (data.files ?? []) as DriveFile[];

  if (type === 'videos') files = files.filter((f) => isVideoMime(f.mimeType));
  else if (type === 'images') files = files.filter((f) => isImageMime(f.mimeType));
  else if (type === 'folders') files = files.filter((f) => f.mimeType === 'application/vnd.google-apps.folder');

  return json(req, {
    items: files,
    next_page_token: data.nextPageToken ?? null,
  });
}

// ---------------------------------------------------------------------------
// GET /stream/:fileId
// ---------------------------------------------------------------------------

async function handleStream(req: Request, fileId: string, rootId: string): Promise<Response> {
  const token = await getValidAccessToken();
  await assertWithinRoot(token, fileId, rootId);

  const incomingRange = req.headers.get('Range');
  const params = new URLSearchParams({
    alt: 'media',
    supportsAllDrives: 'true',
  });
  const driveHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (incomingRange) {
    driveHeaders.Range = incomingRange;
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    { headers: driveHeaders },
  );

  if (res.status === 404) {
    return errorResponse(req, 'File tidak ditemukan.', 404);
  }
  if (!res.ok && res.status !== 206) {
    return errorResponse(req, `Gagal streaming file (status ${res.status}).`, 502);
  }

  const outHeaders: Record<string, string> = {};
  const contentRange = res.headers.get('Content-Range');
  if (incomingRange && contentRange) outHeaders['Content-Range'] = contentRange;
  outHeaders['Accept-Ranges'] = 'bytes';
  outHeaders['Cache-Control'] = 'private, no-store';
  const ctype = res.headers.get('Content-Type');
  if (ctype) outHeaders['Content-Type'] = ctype;
  if (res.headers.get('Content-Length')) {
    outHeaders['Content-Length'] = res.headers.get('Content-Length')!;
  }

  // Stream body through, preserving status (200/206).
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

// ---------------------------------------------------------------------------
// GET /thumb/:fileId
// ---------------------------------------------------------------------------

async function handleThumb(req: Request, fileId: string, rootId: string): Promise<Response> {
  const token = await getValidAccessToken();
  const meta = await assertWithinRoot(token, fileId, rootId);

  if (meta.thumbnailLink) {
    // Normalize the size suffix to s480.
    const thumbUrl = meta.thumbnailLink.replace(/=[^=]*$/, '=s480');
    let res = await fetch(thumbUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      res = await fetch(thumbUrl);
    }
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

  // Fallback untuk foto yang baru diupload (thumbnail Drive belum selesai diproses):
  // kirim langsung byte gambar asli agar bisa tampil real-time.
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
// POST /folder
// ---------------------------------------------------------------------------

async function handleCreateFolder(req: Request, name: string, rootId: string, body: any): Promise<Response> {
  const token = await getValidAccessToken();

  const res = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [rootId],
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    return errorResponse(req, `Gagal membuat folder di Drive: ${detail}`, 502);
  }
  const folder = (await res.json()) as DriveFile;

  // Link to collections if requested.
  const supabase = await getSupabaseAdmin();
  const slug = slugify(body?.slug as string | undefined, name);
  const { data: existing, error: exErr } = await supabase
    .from('collections')
    .select('id')
    .eq('slug', slug)
    .maybeSingle();
  if (exErr) throw new Error(`Gagal memeriksa sesi acara: ${exErr.message}`);

  let collectionId: string | null = null;
  if (body?.collection_id) {
    collectionId = body.collection_id as string;
  } else if (!existing) {
    const { data: ins, error: insErr } = await supabase.from('collections').insert({
      name,
      slug,
      drive_folder_id: folder.id,
    });
    if (insErr) throw new Error(`Gagal membuat sesi acara: ${insErr.message}`);
    collectionId = ((ins as unknown as { id: string }[])?.[0]?.id) ?? null;
  }

  return json(req, {
    folder: { id: folder.id, name: folder.name, mimeType: folder.mimeType },
    collection_id: collectionId,
  });
}

// ---------------------------------------------------------------------------
// PATCH /rename
// ---------------------------------------------------------------------------

async function handleRename(req: Request, itemId: string, newName: string, rootId: string): Promise<Response> {
  const token = await getValidAccessToken();
  await assertWithinRoot(token, itemId, rootId);

  const isFolder = await isFolderItem(token, itemId);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({ name: newName }),
    },
  );
  if (!res.ok) {
    const detail = await res.text();
    return errorResponse(req, `Gagal mengubah nama di Drive: ${detail}`, 502);
  }

  // Keep Supabase metadata in sync.
  const supabase = await getSupabaseAdmin();
  if (isFolder) {
    await supabase.from('collections').update({ name: newName }).eq('drive_folder_id', itemId);
  } else {
    await supabase
      .from('uploads')
      .update({ original_filename: newName })
      .eq('drive_file_id', itemId);
  }

  return json(req, { ok: true, id: itemId, name: newName });
}

// ---------------------------------------------------------------------------
// PATCH /move
// ---------------------------------------------------------------------------

async function handleMove(req: Request, itemId: string, targetFolderId: string, rootId: string): Promise<Response> {
  const token = await getValidAccessToken();
  await assertWithinRoot(token, itemId, rootId);
  await assertWithinRoot(token, targetFolderId, rootId);

  // Block moving a folder into itself or into any of its descendants.
  if (itemId === targetFolderId) {
    return errorResponse(req, 'Tidak dapat memindahkan folder ke dalam dirinya sendiri.', 422);
  }
  const itemMeta = await assertWithinRoot(token, itemId, rootId);
  if (itemMeta.mimeType === 'application/vnd.google-apps.folder') {
    if (await isDescendant(token, targetFolderId, itemId)) {
      return errorResponse(req, 'Tidak dapat memindahkan folder ke dalam turunannya sendiri.', 422);
    }
  }

  const moveParams = new URLSearchParams({
    addParents: targetFolderId,
    supportsAllDrives: 'true',
  });
  const oldParents = (itemMeta.parents ?? []).join(',');
  if (oldParents) moveParams.set('removeParents', oldParents);

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?${moveParams.toString()}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({}),
    },
  );
  if (!res.ok) {
    const detail = await res.text();
    return errorResponse(req, `Gagal memindahkan item di Drive: ${detail}`, 502);
  }

  // Update collection linkage: a moved folder may no longer map to its
  // old collection — re-point the old collection row to the new location
  // (collections key on drive_folder_id, so the mapping moves with it).
  const supabase = await getSupabaseAdmin();
  await supabase
    .from('collections')
    .select('id')
    .eq('drive_folder_id', itemId)
    .maybeSingle();

  return json(req, { ok: true, id: itemId, parents: [targetFolderId] });
}

// ---------------------------------------------------------------------------
// DELETE /item
// ---------------------------------------------------------------------------

async function handleDelete(req: Request, itemId: string, rootId: string): Promise<Response> {
  if (itemId === rootId) {
    return errorResponse(req, 'Folder utama tidak dapat dihapus.', 403);
  }
  const token = await getValidAccessToken();
  await assertWithinRoot(token, itemId, rootId);

  const isFolder = await isFolderItem(token, itemId);

  if (isFolder) {
    // Delete children deepest-first: list children, recurse, then delete folder.
    const children = await listChildren(token, itemId);
    for (const child of children) {
      await handleDelete(req, child.id, rootId);
    }
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?supportsAllDrives=true`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok && res.status !== 204) {
    const detail = await res.text();
    return errorResponse(req, `Gagal menghapus item di Drive: ${detail}`, 502);
  }

  // Delete matching metadata in Supabase.
  const supabase = await getSupabaseAdmin();
  if (isFolder) {
    await supabase.from('collections').delete().eq('drive_folder_id', itemId);
  } else {
    await supabase.from('uploads').delete().eq('drive_file_id', itemId);
  }

  return json(req, { ok: true, id: itemId, deleted: true });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function isFolderItem(token: string, itemId: string): Promise<boolean> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?fields=mimeType&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return false;
  const meta = await res.json();
  return meta?.mimeType === 'application/vnd.google-apps.folder';
}

async function listChildren(token: string, folderId: string): Promise<DriveFile[]> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${folderId}' in parents and trashed = false`)}&fields=files(id,mimeType)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return [];
  const data = await res.json();
  return (data.files ?? []) as DriveFile[];
}

/** Returns true if `candidateId` is a descendant of `ancestorId` (folder). */
async function isDescendant(token: string, candidateId: string, ancestorId: string): Promise<boolean> {
  let currentId: string | undefined = candidateId;
  const seen = new Set<string>();
  for (let depth = 0; depth < 12 && currentId; depth++) {
    if (currentId === ancestorId) return true;
    if (seen.has(currentId)) return false;
    seen.add(currentId);
    const res: Response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(currentId)}?fields=parents&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) return false;
    const meta: { parents?: string[] } | null = await res.json();
    currentId = meta?.parents?.[0];
  }
  return false;
}

function slugify(input: string | undefined, fallback: string): string {
  const base = (input || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || `sesi-${crypto.randomUUID().slice(0, 8)}`;
}

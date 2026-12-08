/**
 * google-oauth — Google OAuth 2.0 connection flow for Google Drive.
 *
 * GET  /connect   → returns the OAuth consent URL (admin only)
 * GET  /callback  → exchanges the code, persists tokens into settings
 */

import {
  buildOAuthConsentUrl,
  corsOptions,
  errorResponse,
  exchangeCodeForTokens,
  getRequestOrigin,
  getSettings,
  json,
  redirect,
  updateSetting,
  verifySupabaseJwt,
} from '../shared/lib.ts';

Deno.serve({ port: Number(Deno.env.get('PORT') ?? 8000) }, async (req: Request) => {
  try {
    if (req.method === 'OPTIONS') return corsOptions(req);

    const rawPathname = new URL(req.url).pathname;
    // Supabase Edge Functions meneruskan prefix `/google-oauth` (atau `/functions/v1/google-oauth`).
    const pathname = rawPathname
      .replace(/^\/functions\/v1\/google-oauth/, '')
      .replace(/^\/google-oauth/, '') || '/';

    // ---- GET /connect -----------------------------------------------------
    if (pathname === '/connect' && req.method === 'GET') {
      // Admin-only: require a valid Supabase session.
      const userId = await verifySupabaseJwt(req.headers.get('Authorization'));
      if (!userId) {
        return errorResponse(req, 'Sesi admin tidak valid. Silakan masuk kembali.', 401);
      }
      return json(req, { url: buildOAuthConsentUrl() });
    }

    // ---- POST /callback (dipanggil oleh frontend SPA dengan JWT admin) ----
    if (pathname === '/callback' && req.method === 'POST') {
      const userId = await verifySupabaseJwt(req.headers.get('Authorization'));
      if (!userId) {
        return errorResponse(req, 'Sesi admin tidak valid. Silakan masuk kembali.', 401);
      }

      const body = await req.json().catch(() => null);
      const code = typeof body?.code === 'string' ? body.code.trim() : '';
      if (!code) {
        return errorResponse(req, 'Kode otorisasi Google tidak tersedia.', 400);
      }

      const tokens = await exchangeCodeForTokens(code);

      await updateSetting('google_access_token', tokens.access_token);
      if (tokens.refresh_token) {
        await updateSetting('google_refresh_token', tokens.refresh_token);
      }
      await updateSetting(
        'google_token_expires_at',
        new Date(tokens.expires_at).toISOString(),
      );

      const settings = await getSettings();
      return json(req, {
        connected: true,
        expires_at: new Date(tokens.expires_at).toISOString(),
        has_root_folder: Boolean(settings.drive_root_folder_id),
      });
    }

    // ---- GET /callback ----------------------------------------------------
    if (pathname === '/callback' && req.method === 'GET') {
      const url = new URL(req.url);
      const code = url.searchParams.get('code');
      const wantsJson = url.searchParams.get('format') === 'json';

      if (!code) {
        const error = url.searchParams.get('error');
        if (wantsJson) {
          return errorResponse(req, 
            error ? `Otorisasi ditolak: ${error}` : 'Kode otorisasi tidak tersedia.',
            400,
          );
        }
        // Bounce back to the settings page with an error flag for the UI.
        return redirect(req, `${getRequestOrigin(req)}/admin/settings?error=oauth`);
      }

      const tokens = await exchangeCodeForTokens(code);

      await updateSetting('google_access_token', tokens.access_token);
      if (tokens.refresh_token) {
        await updateSetting('google_refresh_token', tokens.refresh_token);
      }
      await updateSetting(
        'google_token_expires_at',
        new Date(tokens.expires_at).toISOString(),
      );

      if (wantsJson) {
        const settings = await getSettings();
        return json(req, {
          connected: true,
          expires_at: new Date(tokens.expires_at).toISOString(),
          has_root_folder: Boolean(settings.drive_root_folder_id),
        });
      }

      // Browser flow: redirect back into the app.
      return redirect(req, `${getRequestOrigin(req)}/admin/settings?connected=1`);
    }

    return errorResponse(req, 'Rute tidak ditemukan.', 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan.';
    // Don't leak env misconfiguration details to clients beyond the message.
    return errorResponse(req, message, 500);
  }
});

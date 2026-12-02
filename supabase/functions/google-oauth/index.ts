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
  getAllowedOrigin,
  getSettings,
  json,
  redirect,
  updateSetting,
  verifySupabaseJwt,
} from '../shared/lib.ts';

Deno.serve(async (req: Request) => {
  try {
    if (req.method === 'OPTIONS') return corsOptions();

    const { pathname } = new URL(req.url);

    // ---- GET /connect -----------------------------------------------------
    if (pathname === '/connect' && req.method === 'GET') {
      // Admin-only: require a valid Supabase session.
      const userId = await verifySupabaseJwt(req.headers.get('Authorization'));
      if (!userId) {
        return errorResponse('Sesi admin tidak valid. Silakan masuk kembali.', 401);
      }
      return json({ url: buildOAuthConsentUrl() });
    }

    // ---- GET /callback ----------------------------------------------------
    if (pathname === '/callback' && req.method === 'GET') {
      const url = new URL(req.url);
      const code = url.searchParams.get('code');
      const wantsJson = url.searchParams.get('format') === 'json';

      if (!code) {
        const error = url.searchParams.get('error');
        if (wantsJson) {
          return errorResponse(
            error ? `Otorisasi ditolak: ${error}` : 'Kode otorisasi tidak tersedia.',
            400,
          );
        }
        // Bounce back to the settings page with an error flag for the UI.
        return redirect(`${getAllowedOrigin()}/admin/settings?error=oauth`);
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
        return json({
          connected: true,
          expires_at: new Date(tokens.expires_at).toISOString(),
          has_root_folder: Boolean(settings.drive_root_folder_id),
        });
      }

      // Browser flow: redirect back into the app.
      return redirect(`${getAllowedOrigin()}/admin/settings?connected=1`);
    }

    return errorResponse('Rute tidak ditemukan.', 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan.';
    // Don't leak env misconfiguration details to clients beyond the message.
    return errorResponse(message, 500);
  }
});

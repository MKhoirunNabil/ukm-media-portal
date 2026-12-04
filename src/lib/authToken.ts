/**
 * Menyimpan access token Supabase secara synchronous untuk kebutuhan
 * media (<img src>, <video src>) yang tidak bisa mengirim header
 * Authorization. Token diambil dari session dan diperbarui saat
 * perubahan auth.
 */

let currentToken: string | null = null

export function setAuthToken(token: string | null): void {
  currentToken = token
}

export function getAuthToken(): string | null {
  return currentToken
}

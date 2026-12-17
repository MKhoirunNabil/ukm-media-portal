/**
 * Menyimpan JWT sesi admin secara sinkron di memori + localStorage
 * untuk header Authorization maupun tag media (<video src>).
 */

const STORAGE_KEY = 'ukm-admin-token'

let currentToken: string | null = (() => {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
})()

export function setAuthToken(token: string | null): void {
  currentToken = token
  try {
    if (token) localStorage.setItem(STORAGE_KEY, token)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore storage errors */
  }
}

export function getAuthToken(): string | null {
  return currentToken
}

export function clearAuthToken(): void {
  setAuthToken(null)
}

import type { Env } from './types'

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Constant-time string comparison via SHA-256 digest equality. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)])
  if (ha.length !== hb.length) return false
  let diff = 0
  for (let i = 0; i < ha.length; i++) {
    diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i)
  }
  return diff === 0
}

async function importHmacKey(secret: string, namespace: string): Promise<CryptoKey> {
  if (!secret) {
    throw new Error('Variabel lingkungan JWT_SECRET belum dikonfigurasi di Cloudflare Pages.')
  }
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`${namespace}:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

// ---------------------------------------------------------------------------
// Admin JWT (HMAC-SHA256, 24h)
// ---------------------------------------------------------------------------

export async function signAdminJwt(
  env: Env,
  email: string,
  ttlSeconds = 86400,
): Promise<{ token: string; expiresAt: string }> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds
  const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const payload = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ sub: email, role: 'admin', exp })),
  )
  const signingInput = `${header}.${payload}`
  const key = await importHmacKey(env.JWT_SECRET, 'ukm-admin')
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput))
  return {
    token: `${signingInput}.${toBase64Url(new Uint8Array(sig))}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  }
}

export async function verifyAdminJwt(
  env: Env,
  authHeaderOrToken: string | null,
): Promise<string | null> {
  if (!authHeaderOrToken) return null
  const token = authHeaderOrToken.startsWith('Bearer ')
    ? authHeaderOrToken.slice(7).trim()
    : authHeaderOrToken.trim()
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [header, payloadB64, sigB64] = parts
  try {
    const key = await importHmacKey(env.JWT_SECRET, 'ukm-admin')
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      fromBase64Url(sigB64),
      new TextEncoder().encode(`${header}.${payloadB64}`),
    )
    if (!ok) return null
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as {
      sub?: string
      role?: string
      exp?: number
    }
    if (payload.role !== 'admin' || !payload.sub || !payload.exp) return null
    if (payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload.sub
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Public Gallery Session Token (HMAC-SHA256, 2h, bound to upload_code hash)
// ---------------------------------------------------------------------------

export async function signGalleryToken(
  env: Env,
  uploadCode: string,
  ttlSeconds = 7200,
): Promise<{ token: string; expiresAt: string }> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds
  const h = (await sha256Hex(uploadCode.trim())).slice(0, 16)
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify({ exp, h })))
  const key = await importHmacKey(env.JWT_SECRET, 'ukm-gallery')
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return {
    token: `${payload}.${toBase64Url(new Uint8Array(sig))}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  }
}

export async function verifyGalleryToken(
  env: Env,
  token: string | null,
  currentUploadCode: string,
): Promise<boolean> {
  if (!token || !currentUploadCode.trim()) return false
  const parts = token.split('.')
  if (parts.length !== 2) return false
  const [payloadB64, sigB64] = parts
  try {
    const key = await importHmacKey(env.JWT_SECRET, 'ukm-gallery')
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      fromBase64Url(sigB64),
      new TextEncoder().encode(payloadB64),
    )
    if (!ok) return false
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as {
      exp?: number
      h?: string
    }
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return false
    const expectedH = (await sha256Hex(currentUploadCode.trim())).slice(0, 16)
    return payload.h === expectedH
  } catch {
    return false
  }
}

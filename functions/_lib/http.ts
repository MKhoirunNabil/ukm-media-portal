import type { Env } from './types'

export function getAllowedOrigin(req: Request, env: Env): string {
  const reqOrigin = req.headers.get('Origin')
  const raw = (env.ALLOWED_ORIGIN || '').trim()
  if (raw) {
    const origins = raw.split(',').map((o) => o.trim()).filter(Boolean)
    if (origins.includes('*')) return '*'
    if (reqOrigin && origins.includes(reqOrigin)) return reqOrigin
    return origins[0] ?? new URL(req.url).origin
  }
  return reqOrigin || new URL(req.url).origin
}

export function withCors(req: Request, env: Env, res: Response): Response {
  const headers = new Headers(res.headers)
  headers.set('Access-Control-Allow-Origin', getAllowedOrigin(req, env))
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS')
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Range, X-Requested-With, X-Gallery-Token',
  )
  headers.set('Access-Control-Max-Age', '86400')
  headers.set('Vary', 'Origin')
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

export function corsOptions(req: Request, env: Env): Response {
  return withCors(req, env, new Response(null, { status: 204 }))
}

export function json(
  req: Request,
  env: Env,
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return withCors(
    req,
    env,
    new Response(JSON.stringify(data), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...extraHeaders,
      },
    }),
  )
}

export function errorResponse(
  req: Request,
  env: Env,
  message: string,
  status: number,
): Response {
  return json(req, env, { error: message }, status)
}

/**
 * QR code helpers — render to <canvas> and export PNG data URLs.
 * Uses the `qrcode` package; no network access required.
 */

import QRCode from 'qrcode'

export async function renderQrToCanvas(canvas: HTMLCanvasElement, text: string): Promise<void> {
  await QRCode.toCanvas(canvas, text, {
    width: 320,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#18181b', // zinc-900
      light: '#ffffff',
    },
  })
}

export async function qrToDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, {
    width: 640,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#18181b',
      light: '#ffffff',
    },
  })
}

export function buildUploadUrl(collectionSlug?: string): string {
  const params = new URLSearchParams()
  const code = new URLSearchParams(window.location.search).get('code')
  const url = new URL(window.location.href)
  const origin = `${url.origin}${url.pathname}`
  params.set('code', code ?? '')
  if (collectionSlug) params.set('collection', collectionSlug)
  return `${origin}?${params.toString()}`
}

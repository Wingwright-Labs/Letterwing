/** What Letterwing can show itself, without another app: pictures, PDFs, and mail attached to mail */
export type PreviewKind = 'image' | 'pdf' | 'message'

/** Picture types Chromium draws, by extension, with the type to show them as */
export const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  ico: 'image/x-icon'
}

const ext = (name: string): string => {
  const n = name.replace(/[.\s]+$/, '')
  const dot = n.lastIndexOf('.')
  return dot > 0 ? n.slice(dot + 1).toLowerCase() : ''
}

export function previewKind(filename: string, contentType: string): PreviewKind | null {
  const e = ext(filename)
  const type = contentType.toLowerCase().split(';')[0].trim()
  if (e === 'eml' || e === 'msg' || type === 'message/rfc822' || type === 'application/vnd.ms-outlook') return 'message'
  if (e === 'pdf' || (!e && type === 'application/pdf')) return 'pdf'
  // The name decides when there is one: "invoice.exe" sent as image/png is not a picture
  if (e) return e in IMAGE_TYPES ? 'image' : null
  return Object.values(IMAGE_TYPES).includes(type) ? 'image' : null
}

/** The type to show a picture as: from its name, else what the sender said */
export function imageType(filename: string, contentType: string): string {
  return IMAGE_TYPES[ext(filename)] ?? contentType.toLowerCase().split(';')[0].trim()
}

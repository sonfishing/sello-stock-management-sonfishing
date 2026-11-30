const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
}

const PREFIX = 'eFlex/'
const MAX_ITEMS = 1000
const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }
  })
}

// 파일명 정리: 경로 구분자/제어문자 제거 (같은 이름이면 같은 키 → 덮어쓰기)
function safeName(value) {
  return String(value || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200) || 'file'
}

function objectKey(kind, name) {
  const folder = kind === 'original' ? 'original' : 'converted'
  return `${PREFIX}${folder}/${safeName(name)}`
}

function toItem(object) {
  const key = object.key
  const parts = key.split('/')
  const kind = parts[1] === 'original' ? 'original' : 'converted'
  const metadata = object.customMetadata || {}
  return {
    key,
    kind,
    name: metadata.name || parts.slice(2).join('/') || key,
    size: object.size || 0,
    uploaded: metadata.uploaded || object.uploaded || ''
  }
}

export async function onRequest(context) {
  const { request, env } = context

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }

  try {
    const bucket = env.EFLEX_FILES
    if (!bucket) {
      return json({ success: false, message: 'EFLEX_FILES not bound' }, 500)
    }

    const url = new URL(request.url)

    // 파일 다운로드
    const downloadKey = url.searchParams.get('download')
    if (request.method === 'GET' && downloadKey) {
      if (!downloadKey.startsWith(PREFIX) || downloadKey.includes('..')) {
        return json({ success: false, message: 'Invalid key' }, 400)
      }
      const object = await bucket.get(downloadKey)
      if (!object) {
        return json({ success: false, message: 'File not found' }, 404)
      }
      const name = (object.customMetadata || {}).name || downloadKey.split('/').pop()
      const contentType = (object.httpMetadata || {}).contentType || XLSX_CONTENT_TYPE
      const headers = new Headers({
        'Content-Type': contentType,
        'Content-Length': String(object.size || 0),
        'Content-Disposition': `attachment; filename="${safeName(name).replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(safeName(name))}`,
        'Cache-Control': 'no-store',
        ...CORS_HEADERS
      })
      return new Response(object.body, { headers })
    }

    // 저장된 파일 목록 (최신순)
    if (request.method === 'GET') {
      const items = []
      let cursor
      do {
        const list = await bucket.list({ prefix: PREFIX, max: MAX_ITEMS, cursor })
        items.push(...(list.objects || []).map(toItem))
        cursor = list.truncated ? list.cursor : undefined
      } while (cursor && items.length < MAX_ITEMS * 5)

      items.sort((a, b) => String(b.uploaded).localeCompare(String(a.uploaded)))
      return json({ success: true, data: items.slice(0, MAX_ITEMS) })
    }

    // 파일 업로드 (원본 / 변환) — multipart/form-data
    if (request.method === 'POST') {
      const form = await request.formData()
      const kind = String(form.get('kind') || '')
      if (kind !== 'original' && kind !== 'converted') {
        return json({ success: false, message: 'kind required (original|converted)' }, 400)
      }
      const upload = form.get('file')
      if (!upload || typeof upload.arrayBuffer !== 'function') {
        return json({ success: false, message: 'file required' }, 400)
      }
      const name = safeName(form.get('name') || upload.name || 'file')
      const key = objectKey(kind, name)
      const uploaded = new Date().toISOString()
      await bucket.put(key, await upload.arrayBuffer(), {
        httpMetadata: { contentType: upload.type || XLSX_CONTENT_TYPE },
        customMetadata: { kind, name, uploaded }
      })
      return json({ success: true, data: toItem({ key, size: upload.size || 0, customMetadata: { name, uploaded } }) })
    }

    return json({ success: false, message: 'Method not allowed' }, 405)
  } catch (e) {
    return json({ success: false, message: e.message }, 500)
  }
}

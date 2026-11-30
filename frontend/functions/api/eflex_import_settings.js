const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
}

const DEFAULT_KEY = 'main_settings'

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }
  })
}

function safeParse(raw) {
  if (raw == null) return null
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw)
  } catch (e) {
    return null
  }
}

export async function onRequest(context) {
  const { request, env } = context

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }

  try {
    const db = env.EFLEX_IMPORT_DB
    if (!db) {
      return json({ success: false, message: 'EFLEX_IMPORT_DB not bound' }, 500)
    }

    if (request.method === 'GET') {
      const url = new URL(request.url)
      const key = (url.searchParams.get('key') || DEFAULT_KEY).trim() || DEFAULT_KEY

      const row = await db.prepare(
        `SELECT value FROM eflex_import_settings WHERE key = ?`
      ).bind(key).first()

      return json({ success: true, key, data: row ? safeParse(row.value) : null })
    }

    if (request.method === 'POST') {
      const body = await request.json()
      const key = String(body.key || DEFAULT_KEY).trim() || DEFAULT_KEY
      if (body.value === undefined) {
        return json({ success: false, message: 'value required' }, 400)
      }

      await db.prepare(
        `INSERT INTO eflex_import_settings (key, value, updated_at)
         VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
      ).bind(key, JSON.stringify(body.value)).run()

      return json({ success: true, key, data: body.value })
    }

    return json({ success: false, message: 'Method not allowed' }, 405)
  } catch (e) {
    return json({ success: false, message: e.message }, 500)
  }
}

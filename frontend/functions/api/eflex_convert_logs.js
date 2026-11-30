const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
}

const MAX_ITEMS = 200

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }
  })
}

function toLog(row) {
  if (!row) return null
  return {
    id: row.id,
    time: row.time || '',
    filename: row.filename || '',
    unique: row.unique_count || 0,
    invoices: row.invoices || 0,
    total: row.total || 0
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

    // 다운로드/인쇄 기록 목록 조회 (최신순)
    if (request.method === 'GET') {
      const rows = await db.prepare(
        `SELECT id, time, filename, unique_count, invoices, total
         FROM eflex_convert_logs ORDER BY id DESC LIMIT ?`
      ).bind(MAX_ITEMS).all()
      return json({ success: true, data: (rows.results || []).map(toLog) })
    }

    // 기록 추가
    if (request.method === 'POST') {
      const body = await request.json()
      const time = String(body.time || '')
      const filename = String(body.filename || '')
      const unique = parseInt(body.unique, 10) || 0
      const invoices = parseInt(body.invoices, 10) || 0
      const total = parseInt(body.total, 10) || 0

      if (!filename) {
        return json({ success: false, message: 'filename required' }, 400)
      }

      const result = await db.prepare(
        `INSERT INTO eflex_convert_logs (time, filename, unique_count, invoices, total)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(time, filename, unique, invoices, total).run()

      await db.prepare(
        `DELETE FROM eflex_convert_logs
         WHERE id NOT IN (
           SELECT id FROM eflex_convert_logs ORDER BY id DESC LIMIT ?
         )`
      ).bind(MAX_ITEMS).run()

      const row = await db.prepare(
        `SELECT id, time, filename, unique_count, invoices, total
         FROM eflex_convert_logs WHERE id = ?`
      ).bind(result.meta.last_row_id).first()

      return json({ success: true, data: toLog(row) })
    }

    // 전체 삭제
    if (request.method === 'DELETE') {
      await db.prepare(`DELETE FROM eflex_convert_logs`).run()
      return json({ success: true })
    }

    return json({ success: false, message: 'Method not allowed' }, 405)
  } catch (e) {
    return json({ success: false, message: e.message }, 500)
  }
}

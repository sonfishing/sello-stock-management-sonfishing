const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }
  })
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

    // 발송 이력 전체 조회
    if (request.method === 'GET') {
      const rows = await db.prepare(
        `SELECT db_number FROM eflex_convert_history ORDER BY created_at ASC, db_number ASC`
      ).all()
      return json({ success: true, data: (rows.results || []).map(r => r.db_number) })
    }

    // 발송 이력 추가 (중복은 무시)
    if (request.method === 'POST') {
      const body = await request.json()
      const numbers = Array.isArray(body.numbers)
        ? [...new Set(body.numbers.map(n => String(n || '').trim()).filter(Boolean))]
        : []

      if (numbers.length === 0) {
        return json({ success: false, message: 'numbers required' }, 400)
      }

      for (const num of numbers) {
        await db.prepare(
          `INSERT OR IGNORE INTO eflex_convert_history (db_number) VALUES (?)`
        ).bind(num).run()
      }

      return json({ success: true, added: numbers.length })
    }

    // 전체 삭제
    if (request.method === 'DELETE') {
      await db.prepare(`DELETE FROM eflex_convert_history`).run()
      return json({ success: true })
    }

    return json({ success: false, message: 'Method not allowed' }, 405)
  } catch (e) {
    return json({ success: false, message: e.message }, 500)
  }
}

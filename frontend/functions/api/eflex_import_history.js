const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
}

const MAX_ITEMS = 500

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }
  })
}

function normalizeRecord(r) {
  return {
    center: String(r.center || ''),
    warehouseCode: String(r.warehouseCode || ''),
    round: parseInt(r.round, 10) || 1,
    code: String(r.code || ''),
    itemName: String(r.itemName || ''),
    pallets: parseInt(r.pallets, 10) || 0,
    quantity: parseInt(r.quantity, 10) || 0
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

    // 다운로드 기록 저장
    if (request.method === 'POST') {
      const body = await request.json()
      const filename = String(body.filename || '').trim()
      const records = Array.isArray(body.records) ? body.records.map(normalizeRecord) : []

      if (!filename) {
        return json({ success: false, message: 'filename required' }, 400)
      }
      if (records.length === 0) {
        return json({ success: false, message: 'records required' }, 400)
      }

      const totalPallets = records.reduce((s, r) => s + r.pallets, 0)
      const totalQuantity = records.reduce((s, r) => s + r.quantity, 0)

      const result = await db.prepare(
        `INSERT INTO eflex_import_history (filename, row_count, total_pallets, total_quantity, data)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(filename, records.length, totalPallets, totalQuantity, JSON.stringify(records)).run()

      await db.prepare(
        `DELETE FROM eflex_import_history
         WHERE id NOT IN (
           SELECT id FROM eflex_import_history ORDER BY created_at DESC, id DESC LIMIT ?
         )`
      ).bind(MAX_ITEMS).run()

      const row = await db.prepare(
        `SELECT id, filename, created_at, row_count, total_pallets, total_quantity, data
         FROM eflex_import_history WHERE id = ?`
      ).bind(result.meta.last_row_id).first()

      return json({ success: true, data: toHistory(row) })
    }

    // 기록 목록 조회 (최신순)
    if (request.method === 'GET') {
      const rows = await db.prepare(
        `SELECT id, filename, created_at, row_count, total_pallets, total_quantity, data
         FROM eflex_import_history ORDER BY created_at DESC, id DESC LIMIT ?`
      ).bind(MAX_ITEMS).all()

      return json({ success: true, data: (rows.results || []).map(toHistory) })
    }

    // 삭제: ?id= 해당 건만, 없으면 전체 삭제
    if (request.method === 'DELETE') {
      const url = new URL(request.url)
      const id = parseInt(url.searchParams.get('id') || '', 10)

      if (id) {
        const before = await db.prepare(
          `SELECT id FROM eflex_import_history WHERE id = ?`
        ).bind(id).first()
        if (!before) {
          return json({ success: false, message: 'not found' }, 404)
        }
        await db.prepare(`DELETE FROM eflex_import_history WHERE id = ?`).bind(id).run()
        return json({ success: true, deleted: id })
      }

      await db.prepare(`DELETE FROM eflex_import_history`).run()
      return json({ success: true })
    }

    return json({ success: false, message: 'Method not allowed' }, 405)
  } catch (e) {
    return json({ success: false, message: e.message }, 500)
  }
}

function toHistory(row) {
  if (!row) return null
  let records = []
  try {
    records = JSON.parse(row.data || '[]')
  } catch (e) {
    records = []
  }
  return {
    id: row.id,
    filename: row.filename,
    createdAt: row.created_at,
    rowCount: row.row_count,
    totalPallets: row.total_pallets,
    totalQuantity: row.total_quantity,
    records
  }
}

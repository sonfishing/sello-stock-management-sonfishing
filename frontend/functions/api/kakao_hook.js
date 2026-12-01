const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
}

const LIST_KEY = 'kakao_hook_list'
const CFG_KEY = 'kakao_hook_config'
const MAX_ITEMS = 1000

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }
  })
}

// 상품코드: 영어 1자 + 숫자 + '-' + 숫자 (예: A10-3, [A10-3])
function extractCodes(text) {
  const re = /\b[A-Za-z]\d+-\d+\b/g
  const found = String(text || '').match(re) || []
  const out = []
  for (const code of found) {
    const up = code.toUpperCase()
    if (out.indexOf(up) === -1) out.push(up)
  }
  return out
}

function normalizeConfig(cfg) {
  const c = cfg || {}
  return {
    enabled: c.enabled !== false,
    rooms: (Array.isArray(c.rooms) ? c.rooms : [])
      .map(r => String(r || '').trim()).filter(Boolean),
    keywords: (Array.isArray(c.keywords) ? c.keywords : [])
      .map(k => String(k || '').trim()).filter(Boolean)
  }
}

function sortItems(list) {
  return list.slice().sort((a, b) => {
    const ta = a.createdAt || ''
    const tb = b.createdAt || ''
    if (ta !== tb) return ta < tb ? -1 : 1
    return String(a.id || '').localeCompare(String(b.id || ''))
  })
}

function nextPosition(list, status) {
  return list.filter(i => i.status === status)
    .reduce((max, i) => Math.max(max, i.position || 0), 0) + 1
}

export async function onRequest(context) {
  const { request, env } = context

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }

  try {
    const kv = env.CS_MESSAGES
    const url = new URL(request.url)

    // 설정 조회
    if (request.method === 'GET' && url.searchParams.get('config')) {
      const cfg = normalizeConfig(await kv.get(CFG_KEY, { type: 'json' }))
      return json({ success: true, data: cfg })
    }

    // 목록 조회
    if (request.method === 'GET') {
      const list = sortItems((await kv.get(LIST_KEY, { type: 'json' })) || [])
      return json({ success: true, data: list, total: list.length })
    }

    if (request.method === 'POST') {
      const body = await request.json()

      // 설정 저장 (페이지에서)
      if (body.type === 'config') {
        const cfg = normalizeConfig(body)
        await kv.put(CFG_KEY, JSON.stringify(cfg))
        return json({ success: true, data: cfg })
      }

      const list = (await kv.get(LIST_KEY, { type: 'json' })) || []

      // 카드 상태/메모 수정 (페이지에서)
      if (body.action === 'update') {
        const id = String(body.id || '')
        const idx = list.findIndex(i => String(i.id) === id)
        if (idx === -1) return json({ success: false, message: 'not found' }, 404)
        const item = list[idx]
        if (body.status && ['pending', 'doing', 'done'].indexOf(body.status) !== -1) {
          if (item.status !== body.status) {
            item.status = body.status
            item.position = nextPosition(list.filter((x, i) => i !== idx), body.status)
          }
        }
        if (body.memo !== undefined) item.memo = String(body.memo || '')
        if (body.title !== undefined && String(body.title).trim()) item.code = String(body.title).trim()
        item.updatedAt = new Date().toISOString()
        await kv.put(LIST_KEY, JSON.stringify(list))
        return json({ success: true, data: item })
      }

      // 페이지에서 직접 카드 추가
      if (body.action === 'create') {
        const code = String(body.code || '').trim()
        const msg = String(body.msg || '').trim()
        if (!code && !msg) return json({ success: false, message: 'code or msg required' }, 400)
        const status = ['pending', 'doing', 'done'].indexOf(body.status) !== -1 ? body.status : 'pending'
        const item = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          code,
          room: String(body.room || ''),
          sender: String(body.sender || ''),
          keyword: String(body.keyword || ''),
          msg,
          time: String(body.time || ''),
          channelId: String(body.channelId || ''),
          status,
          position: nextPosition(list, status),
          memo: '',
          createdAt: new Date().toISOString()
        }
        list.push(item)
        while (list.length > MAX_ITEMS) list.shift()
        await kv.put(LIST_KEY, JSON.stringify(list))
        return json({ success: true, data: item })
      }

      // 봇에서 호출 (키워드 감지 → 상품코드 추출 → 카드 생성)
      const room = String(body.room || '')
      const sender = String(body.sender || '')
      const msg = String(body.msg || '')
      const keyword = String(body.keyword || '')
      const time = String(body.time || '')
      const channelId = String(body.channelId || '')

      if (!msg) return json({ success: false, message: 'msg required' }, 400)

      const cfg = normalizeConfig(await kv.get(CFG_KEY, { type: 'json' }))
      if (!cfg.enabled) return json({ success: true, skipped: 'disabled' })
      if (cfg.rooms.length && cfg.rooms.indexOf(room) === -1) {
        return json({ success: true, skipped: 'room' })
      }
      if (cfg.keywords.length && !cfg.keywords.some(k => msg.indexOf(k) !== -1)) {
        return json({ success: true, skipped: 'keyword' })
      }

      // 중복 방지: 같은 방/본문이 30초 내에 이미 접수됐으면 한 번만
      const nowMs = Date.now()
      const duplicate = list.some(i => {
        if (i.room !== room || i.msg !== msg) return false
        const t = Date.parse(i.createdAt || '')
        return Number.isFinite(t) && Math.abs(nowMs - t) < 30000
      })
      if (duplicate) return json({ success: true, duplicate: true })

      const codes = extractCodes(msg)
      const targets = codes.length ? codes : ['']
      const created = []

      for (const code of targets) {
        const item = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          code,
          room, sender, keyword, msg, time, channelId,
          status: 'pending',
          position: nextPosition(list, 'pending'),
          memo: '',
          createdAt: new Date().toISOString()
        }
        list.push(item)
        created.push(item)
      }

      while (list.length > MAX_ITEMS) list.shift()
      await kv.put(LIST_KEY, JSON.stringify(list))
      return json({ success: true, created: created.length, data: created })
    }

    // 삭제
    if (request.method === 'DELETE') {
      const list = (await kv.get(LIST_KEY, { type: 'json' })) || []
      const id = (url.searchParams.get('id') || '').trim()
      if (id) {
        const next = list.filter(i => String(i.id) !== id)
        if (next.length === list.length) return json({ success: false, message: 'not found' }, 404)
        await kv.put(LIST_KEY, JSON.stringify(next))
        return json({ success: true, deleted: id })
      }
      await kv.put(LIST_KEY, JSON.stringify([]))
      return json({ success: true })
    }

    return json({ success: false, message: 'Method not allowed' }, 405)
  } catch (e) {
    return json({ success: false, message: e.message }, 500)
  }
}

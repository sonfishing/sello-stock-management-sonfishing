<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import Chart from 'chart.js/auto'
import INITIAL_STOCK from '../data/eflex_dispatch_stock.json'

const props = defineProps({
  centers: { type: Array, required: true },
  active: { type: Boolean, default: true }
})
const emit = defineEmits(['apply'])

/* ── 품목 규격 (BX / PLT) ───────────────────────────────── */
const SPEC = {
  '180g 30매': 120,
  '180g 50매': 84,
  '180g 100매': 42,
  '100g 60매': 112
}
const ITEM_ORDER = ['180g 50매', '180g 100매', '100g 60매', '180g 30매']

/* 배차 계산 결과 → eFlex 입고 표 컬럼 매핑 */
const ITEM_TO_SON = {
  '180g 50매': 'son18050',
  '180g 30매': 'son18030',
  '180g 100매': 'son180100',
  '100g 60매': 'son10060'
}

/* ── 상태 ─────────────────────────────────────────────── */
const currentData = ref(structuredClone(INITIAL_STOCK))
const selectedLoc = ref('WT010')
const selectedTruckPlt = ref(16)
const selectedStrategy = ref('balanced')
const stockChartUnit = ref('PLT')

const mixChart = ref(null)
const stockChart = ref(null)
const daysChart = ref(null)
const detailCardEl = ref(null)
const showDispatchModal = ref(false)
const dispatchText = ref('')
const toastMsg = ref('')
const toastVisible = ref(false)
let toastTimer = null

/* 지역명은 eFlex 설정(centers) 기준으로 조회 */
const regionMap = computed(() => {
  const m = {}
  for (const c of props.centers) m[c.warehouseCode] = c.center
  return m
})
function regionName(code) {
  return regionMap.value[code] || code
}

/* ── 품목별 추천 파렛트 수동 조절 ───────────────────────
   itemOverrides[창고코드][품목] = PLT
   지정한 품목은 자동 배분값 대신 지정값을 쓰고, 나머지는 자동 배분값 유지 */
const itemOverrides = ref({})

function rawItemOverride(code, item) {
  const m = itemOverrides.value[code]
  return m ? m[item] : undefined
}

function hasItemOverride(code, item) {
  const raw = rawItemOverride(code, item)
  return raw !== undefined && raw !== null && raw !== '' && Number.isFinite(Number(raw))
}

function itemOverridePlt(code, item) {
  return Math.max(0, Math.round(Number(rawItemOverride(code, item))))
}

function setItemOverride(code, item, val) {
  const n = Number(val)
  if (val === '' || val === null || !Number.isFinite(n) || n < 0) {
    clearItemOverride(code, item)
    return
  }
  const plt = Math.round(n)
  /* 자동 배분값과 같아지면 지정 해제 */
  const auto = calculateDispatch(code, selectedTruckPlt.value, selectedStrategy.value).items[item].alloc_plt
  if (plt === auto) {
    clearItemOverride(code, item)
    return
  }
  if (!itemOverrides.value[code]) itemOverrides.value[code] = {}
  itemOverrides.value[code][item] = plt
}

function clearItemOverride(code, item) {
  const m = itemOverrides.value[code]
  if (!m) return
  delete m[item]
  if (Object.keys(m).length === 0) delete itemOverrides.value[code]
}

function clearRegionItemOverrides(code) {
  delete itemOverrides.value[code]
}

function hasRegionItemOverrides(code) {
  return ITEM_ORDER.some(it => hasItemOverride(code, it))
}

/* 화면 표시용 값: 지정값이 있으면 지정값, 없으면 자동 배분값 */
function effectiveItemPlt(code, item) {
  if (hasItemOverride(code, item)) return itemOverridePlt(code, item)
  if (code === selectedLoc.value) return basePlan.value.items[item].alloc_plt
  return calculateDispatch(code, selectedTruckPlt.value, selectedStrategy.value).items[item].alloc_plt
}

/* ± 버튼: 현재 값(지정값 또는 자동값)에서 1씩 증감 */
function bumpItem(item, delta) {
  const code = selectedLoc.value
  setItemOverride(code, item, Math.max(0, effectiveItemPlt(code, item) + delta))
}

/* ── 배차 배분 계산 (원본 로직 그대로) ───────────────── */
/* 반응형 Proxy는 structuredClone 대상이 될 수 없으므로 JSON 기반 깊은 복사 사용 */
function cloneData(value) {
  return JSON.parse(JSON.stringify(value))
}

function calculateDispatch(locCode, targetPlt, strategy) {
  const r = currentData.value[locCode]
  const metrics = {}

  ITEM_ORDER.forEach(it => {
    const itData = (r && r.items && r.items[it]) ? r.items[it] : { stock_bx: 0, daily_bx: 0 }
    const bxPerPlt = SPEC[it]
    metrics[it] = {
      stock_bx: itData.stock_bx,
      daily_bx: itData.daily_bx,
      stock_plt: itData.stock_bx / bxPerPlt,
      daily_plt: itData.daily_bx / bxPerPlt,
      days_left: itData.daily_bx > 0 ? (itData.stock_bx / itData.daily_bx) : 999,
      bx_per_plt: bxPerPlt
    }
  })

  const alloc = { '180g 50매': 0, '180g 100매': 0, '100g 60매': 0, '180g 30매': 0 }

  if (strategy === 'balanced') {
    alloc['180g 30매'] = 1
    const rem = targetPlt - 1
    const w50 = Math.max(0.2, metrics['180g 50매'].daily_plt)
    const w100 = Math.max(0.1, metrics['180g 100매'].daily_plt)
    const w60 = Math.max(0.05, metrics['100g 60매'].daily_plt)
    const totW = w50 + w100 + w60

    let p50 = Math.round(rem * (w50 / totW))
    let p100 = Math.round(rem * (w100 / totW))
    let p60 = rem - p50 - p100

    if (p60 < 1 && metrics['100g 60매'].daily_bx > 0) {
      p60 = 1
      if (p50 > p100) p50 -= 1; else p100 -= 1
    }

    alloc['180g 50매'] = Math.max(1, p50)
    alloc['180g 100매'] = Math.max(1, p100)
    alloc['100g 60매'] = Math.max(0, p60)

    const curSum = alloc['180g 50매'] + alloc['180g 100매'] + alloc['100g 60매'] + alloc['180g 30매']
    alloc['180g 50매'] += (targetPlt - curSum)
  } else {
    alloc['180g 30매'] = 1
    let rem = targetPlt - 1

    const others = ['180g 100매', '100g 60매', '180g 50매']
    others.sort((a, b) => metrics[a].days_left - metrics[b].days_left)
    const mostUrgent = others[0]
    const secondUrgent = others[1]
    const leastUrgent = others[2]

    if (metrics[mostUrgent].days_left < 7.0) {
      const pUrg1 = Math.min(rem - 3, Math.max(3, Math.round(rem * 0.45)))
      alloc[mostUrgent] = pUrg1
      rem -= pUrg1

      let pUrg2 = 0
      if (metrics[secondUrgent].days_left < 10.0) {
        pUrg2 = Math.min(rem - 1, Math.max(2, Math.round(rem * 0.55)))
      } else {
        pUrg2 = Math.max(1, Math.round(rem * 0.35))
      }
      alloc[secondUrgent] = pUrg2
      rem -= pUrg2

      alloc[leastUrgent] = Math.max(1, rem)
    } else {
      const p50 = Math.round(rem * 0.5)
      const p100 = Math.round(rem * 0.35)
      alloc['180g 50매'] = p50
      alloc['180g 100매'] = p100
      alloc['100g 60매'] = rem - p50 - p100
    }

    const curSum = alloc['180g 50매'] + alloc['180g 100매'] + alloc['100g 60매'] + alloc['180g 30매']
    if (curSum !== targetPlt) alloc[mostUrgent] += (targetPlt - curSum)
  }

  const results = {}
  let totalBx = 0, totalCurBx = 0, totalCurPlt = 0
  let totalDailyBx = 0, totalDailyPlt = 0
  let minPostDays = 999, minPreDays = 999

  ITEM_ORDER.forEach(it => {
    const m = metrics[it]
    const addPlt = alloc[it]
    const addBx = addPlt * m.bx_per_plt
    const postStockBx = m.stock_bx + addBx
    const postDays = m.daily_bx > 0 ? (postStockBx / m.daily_bx) : 999

    totalBx += addBx
    totalCurBx += m.stock_bx
    totalCurPlt += m.stock_plt
    totalDailyBx += m.daily_bx
    totalDailyPlt += m.daily_plt

    if (m.days_left < minPreDays) minPreDays = m.days_left
    if (postDays < minPostDays) minPostDays = postDays

    results[it] = {
      ...m, alloc_plt: addPlt, alloc_bx: addBx,
      post_stock_bx: postStockBx, post_days: postDays
    }
  })

  return {
    locCode, region: regionName(locCode), targetPlt,
    totalPlt: ITEM_ORDER.reduce((s, it) => s + results[it].alloc_plt, 0),
    totalBx, totalCurBx, totalCurPlt, totalDailyBx, totalDailyPlt,
    minPreDays, minPostDays, items: results
  }
}

/* ── 파생값 ─────────────────────────────────────────────── */
/* 자동 배분 결과 (수동 조절 반영 전) */
const basePlan = computed(() => calculateDispatch(selectedLoc.value, selectedTruckPlt.value, selectedStrategy.value))

/* 수동 조절값을 덮어쓴 뒤 총합/잔여일 재계산 */
function applyItemOverrides(p, code) {
  let manual = false
  ITEM_ORDER.forEach(it => {
    if (!hasItemOverride(code, it)) return
    manual = true
    const r = p.items[it]
    r.alloc_plt = itemOverridePlt(code, it)
    r.alloc_bx = r.alloc_plt * r.bx_per_plt
    r.post_stock_bx = r.stock_bx + r.alloc_bx
    r.post_days = r.daily_bx > 0 ? r.post_stock_bx / r.daily_bx : 999
  })
  if (manual) {
    p.totalPlt = ITEM_ORDER.reduce((s, it) => s + p.items[it].alloc_plt, 0)
    p.totalBx = ITEM_ORDER.reduce((s, it) => s + p.items[it].alloc_bx, 0)
    p.minPostDays = Math.min(...ITEM_ORDER.map(it => p.items[it].post_days))
  }
  return p
}

function calculatePlan(code, targetPlt, strategy) {
  return applyItemOverrides(calculateDispatch(code, targetPlt, strategy), code)
}

const plan = computed(() => applyItemOverrides(cloneData(basePlan.value), selectedLoc.value))

const priorityList = computed(() => {
  const codes = Array.from(new Set([...Object.keys(currentData.value), ...props.centers.map(c => c.warehouseCode)]))
  const list = codes.map(code => {
    const p = calculatePlan(code, selectedTruckPlt.value, selectedStrategy.value)
    let lowestItem = '-'
    let lowestDays = 999
    for (const it of ITEM_ORDER) {
      if (p.items[it].days_left < lowestDays) {
        lowestDays = p.items[it].days_left
        lowestItem = it
      }
    }
    return { ...p, lowestItem, lowestDays }
  })
  list.sort((a, b) => a.minPreDays - b.minPreDays)
  return list
})

const strategyBadge = computed(() => selectedStrategy.value === 'balanced'
  ? { cls: 'dc-badge-blue', text: '현재 적용: 소진율 균형 모드 (50매 대량소진 중심)' }
  : { cls: 'dc-badge-rose', text: '현재 적용: 부족 품목 최우선 방어형 (결품품목 대량 몰아주기)' })

function urgencyTag(days) {
  if (days <= 4.0) return { cls: 'dc-tag-critical', text: '긴급 1순위' }
  if (days <= 7.0) return { cls: 'dc-tag-warn', text: '주의 2순위' }
  return { cls: 'dc-tag-normal', text: '정기 배송' }
}

function urgencyBadge(days) {
  if (days <= 4.0) return { cls: 'dc-badge-critical pulse', text: `긴급 배송 필요 (${days.toFixed(1)}일 내 결품)` }
  if (days <= 7.0) return { cls: 'dc-badge-warn', text: `주의 배송 구역 (${days.toFixed(1)}일 잔여)` }
  return { cls: 'dc-badge-ok', text: `재고 안정 구역 (${days.toFixed(1)}일 잔여)` }
}

function fmtDays(v) { return v > 90 ? '99+' : v.toFixed(1) }
function fmtNum(v) { return v.toLocaleString() }

/* ── 컨트롤 ─────────────────────────────────────────────── */
const TRUCK_SIZES = [
  { v: 12, label: '12 PLT', sub: '(5톤)' },
  { v: 14, label: '14 PLT', sub: '(5톤축)' },
  { v: 16, label: '16 PLT', sub: '(11톤)' },
  { v: 18, label: '18 PLT', sub: '(11톤윙)' }
]
function setTruckPlt(v) { selectedTruckPlt.value = v }
function setStrategy(v) {
  selectedStrategy.value = v
  showToast(v === 'balanced'
    ? '소진율 연동 균형 배분 모드가 적용되었습니다.'
    : '부족 품목 최우선 방어형 모드가 적용되었습니다.')
}
function setStockUnit(u) { stockChartUnit.value = u }
function selectRegion(code) {
  selectedLoc.value = code
  nextTick(() => detailCardEl.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
}

/* ── 배차상차 적용 (핵심 기능) ─────────────────────────── */
function buildAlloc(targetLoc) {
  const p = calculatePlan(targetLoc, selectedTruckPlt.value, selectedStrategy.value)
  const alloc = {}
  for (const it of ITEM_ORDER) alloc[ITEM_TO_SON[it]] = p.items[it].alloc_plt
  return { locCode: targetLoc, region: regionName(targetLoc), alloc, plan: p }
}

function applyDispatch(code) {
  const target = code || selectedLoc.value
  const payload = buildAlloc(target)
  const total = Object.values(payload.alloc).reduce((a, b) => a + b, 0)
  emit('apply', payload)
  showToast(`[${payload.region}] ${target} 배차 ${total} PLT 적용 완료 — 입고 테이블 반영`)
}

/* ── 지시서 모달 ────────────────────────────────────────── */
const modeName = computed(() => selectedStrategy.value === 'balanced' ? '소진율 연동 균형형' : '부족 품목 최우선 방어형')

function buildDispatchText() {
  const p = plan.value
  return `[배차 상차 지시서 - ${modeName.value}]
목적지: [${p.region}] ${p.locCode}
차량 규격: ${p.totalPlt} 파렛트 상차 (총 ${fmtNum(p.totalBx)} 박스)
----------------------------------------
상차 내역:
- 180g 50매:  ${p.items['180g 50매'].alloc_plt} PLT (${fmtNum(p.items['180g 50매'].alloc_bx)} BX)
- 180g 100매: ${p.items['180g 100매'].alloc_plt} PLT (${fmtNum(p.items['180g 100매'].alloc_bx)} BX)
- 100g 60매:  ${p.items['100g 60매'].alloc_plt} PLT (${fmtNum(p.items['100g 60매'].alloc_bx)} BX)
- 180g 30매:  ${p.items['180g 30매'].alloc_plt} PLT (${fmtNum(p.items['180g 30매'].alloc_bx)} BX)
----------------------------------------
현재고: ${fmtNum(p.totalCurBx)} BX (${p.totalCurPlt.toFixed(2)} PLT)
입고 후 예상 지속 기간: 약 ${fmtDays(p.minPostDays)}일`
}

function openDispatchModal() {
  dispatchText.value = buildDispatchText()
  showDispatchModal.value = true
  nextTick(() => {
    const ta = document.getElementById('dcModalText')
    ta?.focus()
    ta?.select()
  })
}
function closeDispatchModal() { showDispatchModal.value = false }

async function copyDispatch() {
  const text = buildDispatchText()
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      showToast('상차 지시서가 클립보드에 복사되었습니다.')
      return
    }
  } catch (e) { /* fallback */ }
  const tmp = document.createElement('textarea')
  tmp.value = text
  tmp.style.position = 'fixed'
  tmp.style.left = '-9999px'
  document.body.appendChild(tmp)
  tmp.focus()
  tmp.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(tmp)
  showToast(ok ? '상차 지시서가 복사되었습니다.' : '복사에 실패했습니다. 모달에서 직접 선택해 주세요.')
}

function downloadText() {
  const p = plan.value
  downloadBlob(buildDispatchText(), `상차지시서_${p.region}_${p.locCode}_${p.totalPlt}PLT.txt`, 'text/plain;charset=utf-8')
}

function downloadHtml() {
  const p = plan.value
  const rowsHtml = ITEM_ORDER.map(it => {
    const r = p.items[it]
    return `<tr>
      <td style="padding:10px;border:1px solid #cbd5e1;font-weight:bold;">${it}</td>
      <td style="padding:10px;border:1px solid #cbd5e1;text-align:right;">${fmtNum(r.stock_bx)} BX (${r.stock_plt.toFixed(2)} PLT)</td>
      <td style="padding:10px;border:1px solid #cbd5e1;text-align:center;font-weight:bold;color:#1d4ed8;background:#eff6ff;">${r.alloc_plt} PLT</td>
      <td style="padding:10px;border:1px solid #cbd5e1;text-align:right;font-weight:bold;">${fmtNum(r.alloc_bx)} BX</td>
      <td style="padding:10px;border:1px solid #cbd5e1;text-align:right;">${fmtDays(r.post_days)}일</td>
    </tr>`
  }).join('')

  const doc = `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>상차지시서_${p.region}_${p.locCode}</title>
<style>body{font-family:sans-serif;padding:30px;color:#0f172a;}h1{margin-bottom:4px;}table{width:100%;border-collapse:collapse;margin-top:20px;}th{background:#f1f5f9;padding:10px;border:1px solid #cbd5e1;text-align:left;}</style>
</head><body>
<h1>배차 상차 지시서</h1>
<p><strong>목적지:</strong> [${p.region}] ${p.locCode}  |  <strong>차량 규격:</strong> ${p.totalPlt} PLT 상차 (${modeName.value})  |  <strong>총 수량:</strong> ${fmtNum(p.totalBx)} BX</p>
<table><thead><tr><th>품목명</th><th style="text-align:right;">현재고</th><th style="text-align:center;">상차 파렛트 (PLT)</th><th style="text-align:right;">상차 박스 (BX)</th><th style="text-align:right;">입고 후 지속일</th></tr></thead>
<tbody>${rowsHtml}</tbody>
<tfoot><tr><td style="padding:10px;border:1px solid #cbd5e1;font-weight:bold;background:#f8fafc;">합계</td><td style="padding:10px;border:1px solid #cbd5e1;text-align:right;background:#f8fafc;">${fmtNum(p.totalCurBx)} BX (${p.totalCurPlt.toFixed(2)} PLT)</td><td style="padding:10px;border:1px solid #cbd5e1;text-align:center;font-weight:bold;background:#dbeafe;">${p.totalPlt} PLT</td><td style="padding:10px;border:1px solid #cbd5e1;text-align:right;font-weight:bold;background:#eff6ff;">${fmtNum(p.totalBx)} BX</td><td style="padding:10px;border:1px solid #cbd5e1;text-align:right;background:#f8fafc;">약 ${fmtDays(p.minPostDays)}일</td></tr></tfoot></table>
<script>window.onload=function(){window.print();}<\/script></body></html>`
  downloadBlob(doc, `인쇄용_상차지시서_${p.region}_${p.locCode}_${p.totalPlt}PLT.html`, 'text/html;charset=utf-8')
}

function downloadBlob(content, filename, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  showToast(`${filename} 저장 완료`)
}

function printDispatch() {
  openDispatchModal()
  nextTick(() => {
    try { window.print() }
    catch (e) { showToast('인쇄가 차단된 경우 [인쇄용 전표 저장(.html)]을 이용해 주세요.') }
  })
}

function tryPrint() {
  try { window.print() }
  catch (e) { showToast('인쇄가 차단된 경우 [인쇄용 전표 저장(.html)]을 이용해 주세요.') }
}

/* ── 실시간 재고 엑셀 업로드 ───────────────────────────── */
async function onExcelUpload(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  try {
    const mod = await import('xlsx-js-style')
    const XLSX = mod.default || mod
    const buf = await file.arrayBuffer()
    const workbook = XLSX.read(new Uint8Array(buf), { type: 'array' })
    const firstSheet = workbook.Sheets[workbook.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1 })

    let locIdx = -1, nameIdx = -1, qtyIdx = -1
    for (let r = 0; r < Math.min(5, rows.length); r++) {
      const row = rows[r]
      for (let c = 0; c < row.length; c++) {
        const val = String(row[c] ?? '')
        if (val.includes('로케이션')) locIdx = c
        if (val.includes('품목명')) nameIdx = c
        if ((val.includes('합계수량') || val.includes('수량')) && qtyIdx === -1) qtyIdx = c
      }
    }
    if (locIdx === -1 || nameIdx === -1 || qtyIdx === -1) {
      showToast('엑셀 형식 인식 실패: 로케이션/품목명/수량 열을 확인해주세요.')
      return
    }

    const parsedStock = {}
    for (let r = 2; r < rows.length; r++) {
      const row = rows[r]
      const loc = String(row[locIdx] ?? '').trim()
      const name = String(row[nameIdx] ?? '').trim()
      const qty = parseFloat(row[qtyIdx] || 0)
      if (!loc || !name || isNaN(qty) || loc === 'SUM') continue

      let cleanIt = ''
      if (name.includes('180g30매')) cleanIt = '180g 30매'
      else if (name.includes('180g50매')) cleanIt = '180g 50매'
      else if (name.includes('180g100매')) cleanIt = '180g 100매'
      else if (name.includes('100g60매')) cleanIt = '100g 60매'
      if (!cleanIt) continue

      if (!parsedStock[loc]) parsedStock[loc] = {}
      parsedStock[loc][cleanIt] = (parsedStock[loc][cleanIt] || 0) + qty
    }

    const next = cloneData(currentData.value)
    Object.keys(parsedStock).forEach(loc => {
      if (!next[loc]) next[loc] = { items: {} }
      ITEM_ORDER.forEach(it => {
        const stkBx = parsedStock[loc][it] || 0
        const curDaily = (next[loc].items[it] ? next[loc].items[it].daily_bx : Math.max(5, Math.round(stkBx * 0.08))) || 0
        next[loc].items[it] = { stock_bx: stkBx, daily_bx: curDaily }
      })
    })
    currentData.value = next
    showToast('새 엑셀 재고 현황이 성공적으로 반영되었습니다.')
  } catch (err) {
    showToast('엑셀 처리 중 오류 발생: ' + err.message)
  }
}

function resetDemo() {
  currentData.value = cloneData(INITIAL_STOCK)
  itemOverrides.value = {}
  showToast('초기 재고 및 지역 데이터로 복원되었습니다.')
}

/* ── 토스트 ─────────────────────────────────────────────── */
function showToast(msg) {
  toastMsg.value = msg
  toastVisible.value = true
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastVisible.value = false }, 2600)
}

/* ── 차트 ───────────────────────────────────────────────── */
const sevenDayLinePlugin = {
  id: 'sevenDayLinePlugin',
  afterDraw(chart) {
    if (chart.canvas.id !== 'dcDaysCompareChart') return
    const ctx = chart.ctx
    const yAxis = chart.scales.y
    const xAxis = chart.scales.x
    const yPos = yAxis.getPixelForValue(7)
    if (yPos < yAxis.top || yPos > yAxis.bottom) return

    ctx.save()
    ctx.beginPath()
    ctx.setLineDash([6, 4])
    ctx.strokeStyle = '#e11d48'
    ctx.lineWidth = 2.5
    ctx.moveTo(xAxis.left, yPos)
    ctx.lineTo(xAxis.right, yPos)
    ctx.stroke()

    const text = '⚠️ 7일 기준선 (소진 임계점)'
    ctx.font = 'bold 11px sans-serif'
    const tw = ctx.measureText(text).width
    ctx.fillStyle = '#ffe4e6'
    ctx.fillRect(xAxis.right - tw - 16, yPos - 18, tw + 12, 16)
    ctx.strokeStyle = '#fda4af'
    ctx.lineWidth = 1
    ctx.strokeRect(xAxis.right - tw - 16, yPos - 18, tw + 12, 16)
    ctx.fillStyle = '#be123c'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, xAxis.right - tw - 10, yPos - 10)
    ctx.restore()
  }
}
Chart.register(sevenDayLinePlugin)

function renderCharts() {
  const p = plan.value

  /* 1) 상차 품목 파렛트 구성 */
  const c1 = document.getElementById('dcMixChart')
  if (c1) {
    mixChart.value?.destroy()
    mixChart.value = new Chart(c1.getContext('2d'), {
      type: 'bar',
      data: {
        labels: ITEM_ORDER,
        datasets: [{
          label: '상차 파렛트 수 (PLT)',
          data: ITEM_ORDER.map(it => p.items[it].alloc_plt),
          backgroundColor: ['#1e3a8a', '#0284c7', '#ea580c', '#38bdf8'],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: ctx => ` ${ctx.raw} PLT (${(ctx.raw * SPEC[ctx.label]).toLocaleString()} BX)` } }
        },
        scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } }
      }
    })
  }

  /* 2) 현재고 + 일일 소진량 (덮어쓰기) */
  const c2 = document.getElementById('dcStockChart')
  if (c2) {
    stockChart.value?.destroy()
    const isPlt = stockChartUnit.value === 'PLT'
    const remain = ITEM_ORDER.map(it => {
      const stk = isPlt ? p.items[it].stock_plt : p.items[it].stock_bx
      const dly = isPlt ? p.items[it].daily_plt : p.items[it].daily_bx
      return Number(Math.max(0, stk - dly).toFixed(2))
    })
    const outflow = ITEM_ORDER.map(it => {
      const stk = isPlt ? p.items[it].stock_plt : p.items[it].stock_bx
      const dly = isPlt ? p.items[it].daily_plt : p.items[it].daily_bx
      return Number(Math.min(stk, dly).toFixed(2))
    })

    stockChart.value = new Chart(c2.getContext('2d'), {
      type: 'bar',
      data: {
        labels: ITEM_ORDER,
        datasets: [
          { label: isPlt ? '잔여 재고 (1일 소진 후 PLT)' : '잔여 재고 (1일 소진 후 BX)', data: remain, backgroundColor: '#3b82f6', borderRadius: { bottomLeft: 5, bottomRight: 5 }, stack: 's' },
          { label: isPlt ? '일일 소진량 (PLT/일)' : '일일 소진량 (BX/일)', data: outflow, backgroundColor: '#f97316', borderRadius: { topLeft: 5, topRight: 5 }, stack: 's' }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'top' },
          tooltip: {
            callbacks: {
              title: items => `${items[0].label} (총 현재고: ${p.items[items[0].label].stock_plt.toFixed(2)} PLT / ${fmtNum(p.items[items[0].label].stock_bx)} BX)`,
              label: ctx => {
                const r = p.items[ctx.label]
                return ctx.datasetIndex === 0
                  ? ` 1일 소진 후 잔여: ${Math.max(0, r.stock_plt - r.daily_plt).toFixed(2)} PLT (${fmtNum(Math.max(0, r.stock_bx - r.daily_bx))} BX)`
                  : ` 일일 소진량: -${r.daily_plt.toFixed(2)} PLT/일 (-${r.daily_bx.toFixed(1)} BX/일)`
              }
            }
          }
        },
        scales: {
          x: { stacked: true },
          y: { stacked: true, beginAtZero: true, title: { display: true, text: isPlt ? '파렛트 수량 (PLT)' : '박스 수량 (BX)' } }
        }
      }
    })
  }

  /* 3) 입고 전/후 소진 가능 기간 */
  const c3 = document.getElementById('dcDaysCompareChart')
  if (c3) {
    daysChart.value?.destroy()
    daysChart.value = new Chart(c3.getContext('2d'), {
      type: 'bar',
      data: {
        labels: ITEM_ORDER,
        datasets: [
          { label: '1차 입고 전 잔여일', data: ITEM_ORDER.map(it => Math.min(30, p.items[it].days_left)), backgroundColor: '#94a3b8', borderRadius: 4 },
          { label: '1차 입고 후 지속일', data: ITEM_ORDER.map(it => Math.min(45, p.items[it].post_days)), backgroundColor: '#10b981', borderRadius: 4 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top' } },
        scales: { y: { beginAtZero: true, max: 35, title: { display: true, text: '소진 가능 일수 (일)' } } }
      }
    })
  }
}

/* plan(선택 지역 배차 결과) 또는 차트 단위가 바뀔 때만 차트 재렌더 */
watch([plan, stockChartUnit], () => nextTick(renderCharts))

/* 화면 전환(v-show)으로 다시 표시될 때 차트 재렌더 (숨김 중 캔버스 크기 0 방지) */
watch(() => props.active, v => {
  if (v) nextTick(renderCharts)
})

/* 헤더(부모)의 실시간 엑셀 업로드에서 호출 */
defineExpose({ onExcelUpload })

onMounted(() => {
  /* centers에만 있는 신규 창고도 빈 재고로 등록 */
  const next = cloneData(currentData.value)
  let changed = false
  for (const c of props.centers) {
    if (!next[c.warehouseCode]) { next[c.warehouseCode] = { items: {} }; changed = true }
    if (next[c.warehouseCode].items && Object.keys(next[c.warehouseCode].items).length === 0) {
      for (const it of ITEM_ORDER) next[c.warehouseCode].items[it] = { stock_bx: 0, daily_bx: 0 }
      changed = true
    }
  }
  if (changed) currentData.value = next
  nextTick(renderCharts)
})

onBeforeUnmount(() => {
  mixChart.value?.destroy()
  stockChart.value?.destroy()
  daysChart.value?.destroy()
  clearTimeout(toastTimer)
})
</script>

<template>
  <section class="dc-section">
    <div class="dc-section-head">
      <h2 class="dc-section-title">🚛 배차 계산기</h2>
      <div class="dc-head-actions">
        <button type="button" class="dc-btn-ghost" @click="resetDemo">↺ 기본 데이터 복원</button>
      </div>
    </div>

    <!-- 파렛트 규격 배너 -->
    <div class="dc-banner">
      <div class="dc-banner-copy">
        <span class="dc-banner-chip">운송비 절감 원칙: 각 지역 배송 시 화물차 1대(12~18 파렛트 만차) 단위 직송</span>
        <h3>1 파렛트(PLT) 표준 적재 규격</h3>
        <p>선택한 화물차 크기에 맞춰 지역별 소진 속도와 결품 위험을 동시에 계산합니다.</p>
      </div>
      <div class="dc-spec-grid">
        <div v-for="s in [['180g 30매', 120], ['180g 50매', 84], ['180g 100매', 42], ['100g 60매', 112]]" :key="s[0]" class="dc-spec-card">
          <div class="dc-spec-name">{{ s[0] }}</div>
          <div class="dc-spec-val">{{ s[1] }} <span>BX/PLT</span></div>
        </div>
      </div>
    </div>

    <!-- 컨트롤 바 -->
    <div class="dc-card dc-controls">
      <div class="dc-control-group">
        <span class="dc-control-label">🚛 화물차 규격 (자동 배분 기준)</span>
        <div class="dc-seg">
          <button
            v-for="t in TRUCK_SIZES" :key="t.v" type="button"
            class="dc-seg-btn" :class="{ active: selectedTruckPlt === t.v }"
            @click="setTruckPlt(t.v)"
          >{{ t.label }} <span>{{ t.sub }}</span></button>
        </div>
        <span class="dc-control-hint">품목별 추천 PLT를 직접 고치면 그 품목은 자동 배분값 대신 지정값이 적용됩니다.</span>
      </div>
      <div class="dc-control-group">
        <span class="dc-control-label">⚙ 배분 계산 방식</span>
        <div class="dc-seg">
          <button type="button" class="dc-seg-btn" :class="{ active: selectedStrategy === 'balanced' }" @click="setStrategy('balanced')">소진율 연동 균형 배분</button>
          <button type="button" class="dc-seg-btn" :class="{ active: selectedStrategy === 'deficit' }" @click="setStrategy('deficit')">부족 품목 최우선 방어형</button>
        </div>
        <span class="dc-strategy-badge" :class="strategyBadge.cls">{{ strategyBadge.text }}</span>
      </div>
    </div>

    <!-- 우선순위 표 -->
    <div class="dc-card">
      <div class="dc-card-head">
        <div>
          <span class="dc-eyebrow">Priority Ranking</span>
          <h3 class="dc-card-title">전체 {{ priorityList.length }}개 지역별 배송 시급도 순위 및 1차 배차 추천</h3>
          <p class="dc-card-sub">품목별 최단 잔여일수 기준 자동 정렬 · 지역을 선택하면 아래 상세 표에서 <strong>품목별 추천 파렛트 수를 직접 조절</strong>할 수 있고, 입고 박스수·입고후 잔여일이 즉시 다시 계산됩니다. <strong>[배차상차 적용]</strong>을 누르면 위 입고 테이블에 해당 창고코드 파렛트 수가 채워집니다.</p>
        </div>
      </div>
      <div class="dc-table-scroll">
        <table class="dc-table">
          <thead>
            <tr>
              <th class="c-rank">순위</th>
              <th>지역명</th>
              <th>로케이션 코드</th>
              <th class="c-num">현재고 (파렛트 수)</th>
              <th class="c-num">최단 소진 품목</th>
              <th class="c-num">잔여 소진일</th>
              <th class="c-cen">1차 배차 추천 (PLT / BX)</th>
              <th class="c-cen">시급도 상태</th>
              <th class="c-act">선택 / 적용</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(p, i) in priorityList" :key="p.locCode"
              class="dc-row" :class="{ selected: p.locCode === selectedLoc }"
              @click="selectRegion(p.locCode)"
            >
              <td class="c-rank">{{ i + 1 }}</td>
              <td class="c-region">{{ p.region }}</td>
              <td class="c-mono">{{ p.locCode }}</td>
              <td class="c-num c-mono">{{ fmtNum(p.totalCurBx) }} BX <span class="c-dim">({{ p.totalCurPlt.toFixed(2) }} PLT)</span></td>
              <td class="c-num c-danger">{{ p.lowestItem }}</td>
              <td class="c-num c-danger c-strong">{{ p.lowestDays > 90 ? '99+' : p.lowestDays.toFixed(1) }}일</td>
              <td class="c-cen c-rec">
                <strong>{{ p.totalPlt }} PLT</strong> ({{ fmtNum(p.totalBx) }} BX)
                <div v-if="hasRegionItemOverrides(p.locCode)" class="dc-manual-chip">품목 수동 조절됨</div>
              </td>
              <td class="c-cen"><span class="dc-tag" :class="urgencyTag(p.minPreDays).cls">{{ urgencyTag(p.minPreDays).text }}</span></td>
              <td class="c-act" @click.stop>
                <button type="button" class="dc-btn-sm dc-btn-outline" @click="selectRegion(p.locCode)">{{ p.locCode === selectedLoc ? '선택됨' : '선택' }}</button>
                <button type="button" class="dc-btn-sm dc-btn-apply" @click="applyDispatch(p.locCode)">배차상차 적용</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 선택 지역 재고 차트 -->
    <div class="dc-card">
      <div class="dc-card-head">
        <div>
          <h3 class="dc-card-title">1. <span class="dc-em">{{ '[' + regionName(selectedLoc) + '] ' + selectedLoc }}</span> 품목별 현재고 및 일일 소진량 현황</h3>
          <p class="dc-card-sub">막대 높이가 <strong>현재고</strong>, 맨 위 주황색은 <strong>일일 소진량</strong>입니다.</p>
        </div>
        <div class="dc-seg dc-seg-sm">
          <button type="button" class="dc-seg-btn" :class="{ active: stockChartUnit === 'PLT' }" @click="setStockUnit('PLT')">PLT</button>
          <button type="button" class="dc-seg-btn" :class="{ active: stockChartUnit === 'BX' }" @click="setStockUnit('BX')">BX</button>
        </div>
      </div>
      <div class="dc-summary-bar">
        <div class="dc-summary-item blue">
          <span>선택 지역 현재고 합계</span>
          <strong>{{ plan.totalCurPlt.toFixed(2) }} PLT ({{ fmtNum(plan.totalCurBx) }} BX)</strong>
        </div>
        <div class="dc-summary-item orange">
          <span>일일 소진량 합계</span>
          <strong>{{ plan.totalDailyPlt.toFixed(2) }} PLT/일 ({{ plan.totalDailyBx.toFixed(1) }} BX)</strong>
        </div>
      </div>
      <div class="dc-chart-box"><canvas id="dcStockChart"></canvas></div>
    </div>

    <!-- 선택 지역 상세 -->
    <div ref="detailCardEl" class="dc-card">
      <div class="dc-card-head">
        <div class="dc-detail-title">
          <span class="dc-detail-icon">📋</span>
          <div>
            <div class="dc-detail-name">
              {{ '[' + plan.region + '] ' + plan.locCode }}
              <span class="dc-tag dc-tag-lg" :class="urgencyBadge(plan.minPreDays).cls">{{ urgencyBadge(plan.minPreDays).text }}</span>
            </div>
            <p class="dc-card-sub">총 상차 {{ plan.totalPlt }} PLT (자동 배분 기준 {{ plan.targetPlt }} PLT) 상차 구성<template v-if="hasRegionItemOverrides(selectedLoc)"> · <strong>품목 수동 조절 적용 중</strong></template> | {{ plan.region }} 지역 출고 속도 연동</p>
          </div>
        </div>
        <div class="dc-detail-actions">
          <button
            v-if="hasRegionItemOverrides(selectedLoc)"
            type="button"
            class="dc-plt-reset"
            title="이 지역의 품목별 지정값을 모두 해제하고 자동 배분으로 복원"
            @click="clearRegionItemOverrides(selectedLoc)"
          >↺ 자동 배분으로 복원</button>
          <div class="dc-total-box">
            <span>총 상차 박스수</span>
            <strong>{{ fmtNum(plan.totalBx) }} <span>BX</span></strong>
          </div>
          <button type="button" class="dc-btn-apply dc-btn-apply-lg" @click="applyDispatch()">✔ 배차상차 적용</button>
          <button type="button" class="dc-btn-ghost" @click="printDispatch">🖨 인쇄</button>
        </div>
      </div>

      <div class="dc-detail-grid">
        <div class="dc-detail-main">
          <div class="dc-table-scroll">
            <table class="dc-table dc-table-detail">
              <thead>
                <tr>
                  <th>품목명</th>
                  <th class="c-num">현재고</th>
                  <th class="c-num">일일 소비량</th>
                  <th class="c-num">입고전 잔여일</th>
                  <th class="c-cen c-rec-head">추천 파렛트 (PLT 조절)</th>
                  <th class="c-num c-rec-head">입고 박스수 (BX)</th>
                  <th class="c-num c-post">입고후 잔여일</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="it in ITEM_ORDER" :key="it">
                  <td class="c-strong">{{ it }}</td>
                  <td class="c-num c-mono">{{ fmtNum(plan.items[it].stock_bx) }} BX <span class="c-dim">({{ plan.items[it].stock_plt.toFixed(2) }} PLT)</span></td>
                  <td class="c-num c-mono">{{ plan.items[it].daily_bx.toFixed(1) }}</td>
                  <td class="c-num">
                    <span v-if="plan.items[it].days_left <= 4" class="dc-mini dc-mini-danger">{{ plan.items[it].days_left.toFixed(1) }}일</span>
                    <span v-else-if="plan.items[it].days_left <= 7" class="dc-mini dc-mini-warn">{{ plan.items[it].days_left.toFixed(1) }}일</span>
                    <span v-else class="c-dim">{{ fmtDays(plan.items[it].days_left) }}일</span>
                  </td>
                  <td class="c-cen c-rec-cell">
                    <span class="dc-stepper" :class="{ overridden: hasItemOverride(selectedLoc, it) }">
                      <button
                        type="button"
                        class="dc-step-btn"
                        title="1 파렛트 감소"
                        @click="bumpItem(it, -1)"
                      >−</button>
                      <input
                        type="number" min="0" step="1" inputmode="numeric"
                        class="dc-plt-input"
                        :value="effectiveItemPlt(selectedLoc, it)"
                        :title="'추천 파렛트 수량 (자동 배분: ' + basePlan.items[it].alloc_plt + 'PLT) — 직접 입력하거나 ± 버튼으로 조절'"
                        @focus="$event.target.select()"
                        @input="setItemOverride(selectedLoc, it, $event.target.value)"
                      />
                      <button
                        type="button"
                        class="dc-step-btn"
                        title="1 파렛트 증가"
                        @click="bumpItem(it, 1)"
                      >＋</button>
                      <button
                        v-if="hasItemOverride(selectedLoc, it)"
                        type="button"
                        class="dc-plt-clear"
                        title="이 품목 자동값으로 복원"
                        @click="clearItemOverride(selectedLoc, it)"
                      >↺</button>
                    </span>
                  </td>
                  <td class="c-num c-rec-cell">{{ fmtNum(plan.items[it].alloc_bx) }} BX</td>
                  <td class="c-num c-post">{{ fmtDays(plan.items[it].post_days) }}일</td>
                </tr>
              </tbody>
              <tfoot>
                <tr>
                  <td class="c-strong">차량 합계</td>
                  <td class="c-num c-mono">{{ fmtNum(plan.totalCurBx) }} BX ({{ plan.totalCurPlt.toFixed(2) }} PLT)</td>
                  <td class="c-num c-mono">{{ plan.totalDailyBx.toFixed(1) }} BX/일</td>
                  <td class="c-num c-dim">-</td>
                  <td class="c-cen c-rec-cell">{{ plan.totalPlt }} PLT <span v-if="hasRegionItemOverrides(selectedLoc)" class="c-dim">(자동 {{ plan.targetPlt }})</span></td>
                  <td class="c-num c-rec-cell">{{ fmtNum(plan.totalBx) }} BX</td>
                  <td class="c-num c-post">약 {{ fmtDays(plan.minPostDays) }}일</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p class="dc-footnote">* 1 PLT 적재 기준: 30매(120BX) · 50매(84BX) · 100매(42BX) · 60매(112BX)</p>
        </div>

        <aside class="dc-kpi">
          <h4 class="dc-kpi-title">🛡 배송 후 재고 안정화 효과</h4>
          <div class="dc-kpi-item">
            <span class="dc-kpi-label">최단 소진 품목 지속일수 개선</span>
            <div class="dc-kpi-line">
              <b class="dc-danger">{{ fmtDays(plan.minPreDays) }}일</b> → <b class="dc-ok">{{ fmtDays(plan.minPostDays) }}일</b>
            </div>
          </div>
          <div class="dc-kpi-item">
            <span class="dc-kpi-label">지역 총 보관 파렛트 수량 변화</span>
            <div class="dc-kpi-line">
              <b>{{ plan.totalCurPlt.toFixed(1) }} PLT</b> → <b class="dc-blue">{{ (plan.totalCurPlt + plan.totalPlt).toFixed(1) }} PLT</b>
            </div>
          </div>
          <div class="dc-kpi-item">
            <span class="dc-kpi-label">지역 일일 출고 소비 속도</span>
            <div class="dc-kpi-line">{{ plan.totalDailyPlt.toFixed(2) }} <span class="dc-unit">PLT/일</span> <span class="c-dim">(약 {{ plan.totalDailyBx.toFixed(0) }} BX)</span></div>
          </div>
          <div class="dc-advice" :class="selectedStrategy === 'deficit' ? 'rose' : 'blue'">
            <template v-if="selectedStrategy === 'deficit'">
              <strong>부족품 집중 방어 적용 중:</strong> {{ plan.region }} 지역의 결품 임박 품목에 파렛트를 대량 몰아주어 결품을 즉각 차단했습니다.
            </template>
            <template v-else>
              <strong>소진율 연동 균형 배분 적용 중:</strong> {{ plan.region }} 지역의 일일 출고 소비 비중에 맞춰 4개 품목이 고르게 소진되도록 배차했습니다.
            </template>
          </div>
        </aside>
      </div>
    </div>

    <!-- 두 개의 그래프 -->
    <div class="dc-chart-grid">
      <div class="dc-card">
        <div class="dc-card-head">
          <div>
            <h3 class="dc-card-title">2. <span class="dc-em">{{ '[' + plan.region + '] ' + plan.locCode }}</span> 1차 배송 차량 상차 품목 파렛트 구성</h3>
            <p class="dc-card-sub">지역마다 품목별 소진 속도와 결품 위험이 달라 상차 파렛트 구성이 자동 계산됩니다.</p>
          </div>
          <span class="dc-chip">{{ plan.totalPlt }} PLT 상차 ({{ selectedStrategy === 'balanced' ? '균형모드' : '방어모드' }})</span>
        </div>
        <div class="dc-chart-box"><canvas id="dcMixChart"></canvas></div>
      </div>

      <div class="dc-card">
        <div class="dc-card-head">
          <div>
            <h3 class="dc-card-title">3. 배송 완료 시 품목별 소진 가능 기간 변화</h3>
            <p class="dc-card-sub"><span class="dc-dash"></span> 빨간 점선(7일) 밑의 품목은 조기 결품 대상입니다.</p>
          </div>
          <span class="dc-chip dc-chip-danger">● 7일선 = 소진 임계점</span>
        </div>
        <div class="dc-chart-box"><canvas id="dcDaysCompareChart"></canvas></div>
      </div>
    </div>

    <!-- 지시서 모달 -->
    <div v-if="showDispatchModal" class="dc-overlay" @click.self="closeDispatchModal">
      <div class="dc-modal">
        <div class="dc-modal-head">
          <h3>📄 배차 상차 지시서 전표</h3>
          <button type="button" class="dc-modal-x" @click="closeDispatchModal">×</button>
        </div>
        <div class="dc-modal-body">
          <div class="dc-modal-meta">
            <div><span>배송 목적지</span><strong>{{ '[' + plan.region + '] ' + plan.locCode }}</strong></div>
            <div class="right"><span>차량 규격 / 모드</span><strong>{{ plan.totalPlt }} PLT 상차 ({{ modeName }})</strong></div>
          </div>
          <textarea id="dcModalText" readonly rows="9" :value="dispatchText"></textarea>
          <p class="dc-modal-hint">브라우저 인쇄/자동복사가 제한될 경우 아래 [내용 복사] 또는 텍스트 선택 후 Ctrl+C 를 사용해 주세요.</p>
        </div>
        <div class="dc-modal-foot">
          <button type="button" class="dc-btn-ghost" @click="downloadText">전표 파일 저장 (.txt)</button>
          <button type="button" class="dc-btn-ok" @click="downloadHtml">인쇄용 전표 저장 (.html)</button>
          <button type="button" class="dc-btn-primary" @click="copyDispatch">내용 복사</button>
          <button type="button" class="dc-btn-dark" @click="tryPrint">인쇄 실행</button>
        </div>
      </div>
    </div>

    <!-- 토스트 -->
    <div class="dc-toast" :class="{ show: toastVisible }">✔ <span>{{ toastMsg }}</span></div>
  </section>
</template>

<style scoped>
/* ── 레이아웃 ── */
.dc-section { display: flex; flex-direction: column; gap: 16px; padding: 4px 0 40px; }
.dc-section-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.dc-section-title { font-size: 18px; font-weight: 800; color: #0f172a; margin: 0; }
.dc-head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.dc-file-label {
  display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px;
  border-radius: 9px; font-size: 12px; font-weight: 700; cursor: pointer;
  background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; transition: .15s;
}
.dc-file-label:hover { background: #d1fae5; }
.dc-file-label input { display: none; }

.dc-card {
  background: #fff; border: 1px solid #e2e8f0; border-radius: 16px;
  padding: 18px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
}
.dc-card-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; border-bottom: 1px solid #f1f5f9; padding-bottom: 12px; margin-bottom: 14px; }
.dc-card-title { font-size: 15px; font-weight: 800; color: #0f172a; margin: 0; }
.dc-card-sub { font-size: 12px; color: #64748b; margin: 4px 0 0; line-height: 1.55; }
.dc-eyebrow { display: inline-block; background: #4f46e5; color: #fff; font-size: 10px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; padding: 3px 8px; border-radius: 5px; margin-bottom: 6px; }
.dc-em { color: #4f46e5; font-weight: 800; }
.dc-chip { font-size: 12px; font-weight: 700; background: #dbeafe; color: #1e40af; padding: 5px 10px; border-radius: 8px; white-space: nowrap; }
.dc-chip-danger { background: #fef2f2; color: #be123c; border: 1px solid #fecdd3; }

/* ── 배너 ── */
.dc-banner {
  background: linear-gradient(90deg, #0f172a, #312e81, #1e3a8a);
  color: #fff; border-radius: 16px; padding: 20px;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px;
}
.dc-banner-chip { display: inline-block; background: rgba(59,130,246,.3); color: #bfdbfe; border: 1px solid rgba(96,165,250,.4); font-size: 11px; font-weight: 600; padding: 3px 10px; border-radius: 999px; margin-bottom: 8px; }
.dc-banner h3 { font-size: 17px; font-weight: 800; margin: 0; }
.dc-banner p { font-size: 12px; color: #cbd5e1; margin: 4px 0 0; }
.dc-spec-grid { display: grid; grid-template-columns: repeat(4, minmax(96px, 1fr)); gap: 10px; }
.dc-spec-card { background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.12); backdrop-filter: blur(6px); border-radius: 12px; padding: 9px 12px; }
.dc-spec-name { font-size: 12px; color: #bfdbfe; font-weight: 600; }
.dc-spec-val { font-size: 17px; font-weight: 800; margin-top: 2px; }
.dc-spec-val span { font-size: 11px; font-weight: 400; color: #cbd5e1; }

/* ── 컨트롤 ── */
.dc-controls { display: flex; flex-wrap: wrap; gap: 20px; align-items: center; }
.dc-control-group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dc-control-label { font-size: 12px; font-weight: 700; color: #334155; }
.dc-seg { display: inline-flex; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 10px; padding: 3px; gap: 3px; flex-wrap: wrap; }
.dc-seg-btn {
  border: none; background: transparent; padding: 7px 12px; border-radius: 7px;
  font-size: 12px; font-weight: 700; color: #475569; cursor: pointer; transition: .15s;
}
.dc-seg-btn span { font-size: 10px; font-weight: 400; color: #94a3b8; }
.dc-seg-btn:hover { color: #0f172a; }
.dc-seg-btn.active { background: #4f46e5; color: #fff; box-shadow: 0 1px 3px rgba(79,70,229,.4); }
.dc-seg-btn.active span { color: #e0e7ff; }
.dc-seg-sm .dc-seg-btn { padding: 5px 10px; }
.dc-strategy-badge { font-size: 11px; font-weight: 700; padding: 5px 10px; border-radius: 7px; border: 1px solid; }
.dc-badge-blue { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
.dc-badge-rose { background: #fff1f2; color: #be123c; border-color: #fecdd3; }
.dc-control-hint { font-size: 11px; color: #94a3b8; }

/* ── 지역별 추천 PLT 입력 ── */
.dc-stepper { display: inline-flex; align-items: center; gap: 2px; }
.dc-step-btn {
  width: 24px;
  height: 26px;
  padding: 0;
  border: 1px solid #cbd5e1;
  border-radius: 7px;
  background: #fff;
  color: #334155;
  font-size: 14px;
  font-weight: 900;
  line-height: 1;
  cursor: pointer;
}
.dc-step-btn:hover { background: #eef2ff; border-color: #a5b4fc; color: #1d4ed8; }
.dc-step-btn:active { transform: scale(.95); }
.dc-plt-input {
  width: 44px;
  height: 26px;
  box-sizing: border-box;
  padding: 2px;
  border: 1px solid #cbd5e1;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 800;
  color: #1e3a8a;
  text-align: center;
  background: #fff;
  -moz-appearance: textfield;
  appearance: textfield;
}
.dc-plt-input:focus { outline: none; border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,.15); }
.dc-plt-input::-webkit-outer-spin-button,
.dc-plt-input::-webkit-inner-spin-button { margin: 0; -webkit-appearance: none; }
.dc-stepper.overridden .dc-plt-input { border-color: #059669; background: #ecfdf5; }
.dc-plt-clear {
  border: none;
  background: none;
  color: #047857;
  font-size: 13px;
  font-weight: 900;
  line-height: 1;
  padding: 0 2px;
  cursor: pointer;
}
.dc-plt-clear:hover { color: #065f46; }
.dc-manual-chip {
  display: inline-block;
  margin-top: 3px;
  font-size: 10px;
  font-weight: 800;
  color: #047857;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  border-radius: 999px;
  padding: 1px 6px;
  white-space: nowrap;
}
.dc-plt-reset {
  border: 1px solid #a7f3d0;
  background: #fff;
  color: #047857;
  font-size: 11px;
  font-weight: 700;
  padding: 4px 8px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
}
.dc-plt-reset:hover { background: #d1fae5; }

/* ── 테이블 ── */
.dc-table-scroll { overflow-x: auto; border: 1px solid #e2e8f0; border-radius: 12px; }
.dc-table { width: 100%; border-collapse: collapse; font-size: 12px; text-align: left; }
.dc-table thead { background: #f1f5f9; color: #475569; }
.dc-table th { padding: 11px 10px; font-weight: 800; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
.dc-table td { padding: 10px; border-bottom: 1px solid #f1f5f9; color: #334155; }
.dc-table tbody tr:last-child td { border-bottom: none; }
.dc-table .c-rank { text-align: center; width: 46px; font-weight: 800; color: #94a3b8; }
.dc-table .c-num { text-align: right; white-space: nowrap; }
.dc-table .c-cen { text-align: center; white-space: nowrap; }
.dc-table .c-mono { font-family: 'SFMono-Regular', Consolas, monospace; }
.dc-table .c-strong { font-weight: 800; color: #0f172a; }
.dc-table .c-region { font-weight: 900; color: #0f172a; font-size: 14px; }
.dc-table .c-danger { color: #be123c; font-weight: 700; }
.dc-table .c-dim { color: #94a3b8; font-weight: 500; font-size: 11px; }
.dc-table .c-rec { color: #1e3a8a; background: rgba(219,234,254,.4); font-weight: 700; }
.dc-table .c-rec-head { text-align: center; color: #1d4ed8; background: rgba(239,246,255,.7); }
.dc-table .c-rec-cell { text-align: center; color: #1e3a8a; background: rgba(239,246,255,.5); font-weight: 800; }
.dc-table .c-post { color: #047857; font-weight: 700; }
.dc-table .c-act { width: 190px; white-space: nowrap; }

.dc-row { cursor: pointer; transition: background .12s; }
.dc-row:hover { background: #f8fafc; }
.dc-row.selected { background: #eef2ff; font-weight: 700; box-shadow: inset 3px 0 0 #4f46e5; }

.dc-tag { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; white-space: nowrap; }
.dc-tag-critical { background: #e11d48; color: #fff; font-weight: 900; }
.dc-tag-warn { background: #f59e0b; color: #fff; }
.dc-tag-normal { background: #e2e8f0; color: #334155; }
.dc-tag-lg { font-size: 11px; padding: 4px 10px; }
.dc-badge-critical { background: #ffe4e6; color: #be123c; border-color: #fecdd3; }
.dc-badge-warn { background: #fef3c7; color: #b45309; border-color: #fde68a; }
.dc-badge-ok { background: #d1fae5; color: #047857; border-color: #a7f3d0; }
.pulse { animation: dcPulse 1.6s ease-in-out infinite; }
@keyframes dcPulse { 0%,100% { opacity: 1 } 50% { opacity: .55 } }

.dc-mini { padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 900; }
.dc-mini-danger { background: #ffe4e6; color: #be123c; }
.dc-mini-warn { background: #fef3c7; color: #b45309; }

/* ── 버튼 ── */
.dc-btn-sm { padding: 5px 10px; border-radius: 8px; font-size: 11px; font-weight: 800; cursor: pointer; transition: .15s; margin-right: 5px; }
.dc-btn-outline { background: #fff; border: 1px solid #cbd5e1; color: #334155; }
.dc-btn-outline:hover { background: #f1f5f9; }
.dc-btn-apply { background: #059669; border: 1px solid #059669; color: #fff; box-shadow: 0 1px 2px rgba(5,150,105,.3); }
.dc-btn-apply:hover { background: #047857; }
.dc-btn-apply-lg { padding: 9px 16px; border-radius: 12px; font-size: 13px; }
.dc-btn-ghost { background: #f1f5f9; border: 1px solid #e2e8f0; color: #334155; padding: 7px 12px; border-radius: 10px; font-size: 12px; font-weight: 700; cursor: pointer; transition: .15s; }
.dc-btn-ghost:hover { background: #e2e8f0; }
.dc-btn-primary { background: #2563eb; border: 1px solid #2563eb; color: #fff; padding: 8px 14px; border-radius: 10px; font-size: 12px; font-weight: 700; cursor: pointer; }
.dc-btn-dark { background: #1e293b; border: 1px solid #1e293b; color: #fff; padding: 8px 14px; border-radius: 10px; font-size: 12px; font-weight: 700; cursor: pointer; }
.dc-btn-ok { background: #059669; border: 1px solid #059669; color: #fff; padding: 8px 14px; border-radius: 10px; font-size: 12px; font-weight: 700; cursor: pointer; }

/* ── 차트/요약 ── */
.dc-summary-bar { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; margin-bottom: 14px; }
.dc-summary-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 11px 15px; border-radius: 12px; font-size: 12px; border: 1px solid; }
.dc-summary-item span { font-weight: 700; }
.dc-summary-item strong { font-family: 'SFMono-Regular', Consolas, monospace; font-size: 13px; }
.dc-summary-item.blue { background: #eff6ff; border-color: #bfdbfe; color: #1e3a8a; }
.dc-summary-item.orange { background: #fff7ed; border-color: #fed7aa; color: #9a3412; }
.dc-chart-box { position: relative; height: 270px; }
.dc-chart-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.dc-dash { display: inline-block; width: 14px; height: 2px; background: #e11d48; vertical-align: middle; margin-right: 4px; }

/* ── 상세 ── */
.dc-detail-title { display: flex; align-items: flex-start; gap: 11px; }
.dc-detail-icon { width: 36px; height: 36px; border-radius: 11px; background: #dbeafe; color: #1d4ed8; display: flex; align-items: center; justify-content: center; font-size: 15px; flex-shrink: 0; }
.dc-detail-name { font-size: 19px; font-weight: 900; color: #1d4ed8; display: flex; align-items: center; flex-wrap: wrap; gap: 9px; }
.dc-detail-actions { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
.dc-total-box { text-align: right; margin-right: 4px; }
.dc-total-box span { display: block; font-size: 11px; color: #64748b; font-weight: 600; }
.dc-total-box strong { font-size: 19px; font-weight: 900; color: #0f172a; }
.dc-total-box strong span { display: inline; font-size: 12px; font-weight: 400; color: #64748b; }
.dc-detail-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 18px; }
.dc-footnote { font-size: 11px; color: #94a3b8; margin: 8px 0 0; }

.dc-kpi { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 15px; display: flex; flex-direction: column; gap: 11px; }
.dc-kpi-title { font-size: 12px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: .05em; margin: 0; }
.dc-kpi-item { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 11px 12px; }
.dc-kpi-label { font-size: 11px; color: #64748b; font-weight: 600; }
.dc-kpi-line { font-size: 14px; font-weight: 800; color: #0f172a; margin-top: 4px; display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.dc-unit { font-size: 12px; font-weight: 500; color: #64748b; }
.dc-danger { color: #e11d48; } .dc-ok { color: #059669; } .dc-blue { color: #2563eb; }
.dc-advice { font-size: 12px; line-height: 1.6; padding: 11px 12px; border-radius: 10px; border: 1px solid; margin-top: auto; }
.dc-advice.rose { background: #fff1f2; border-color: #fecdd3; color: #881337; }
.dc-advice.blue { background: #eff6ff; border-color: #bfdbfe; color: #1e3a8a; }

/* ── 모달/토스트 ── */
.dc-overlay { position: fixed; inset: 0; background: rgba(15,23,42,.6); backdrop-filter: blur(4px); z-index: 80; display: flex; align-items: center; justify-content: center; padding: 16px; }
.dc-modal { background: #fff; border-radius: 16px; width: min(560px, 100%); overflow: hidden; box-shadow: 0 25px 50px -12px rgba(0,0,0,.35); }
.dc-modal-head { display: flex; align-items: center; justify-content: space-between; padding: 15px 18px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
.dc-modal-head h3 { margin: 0; font-size: 15px; font-weight: 800; color: #0f172a; }
.dc-modal-x { border: none; background: none; font-size: 22px; line-height: 1; color: #94a3b8; cursor: pointer; padding: 0 4px; }
.dc-modal-x:hover { color: #334155; }
.dc-modal-body { padding: 18px; display: flex; flex-direction: column; gap: 12px; }
.dc-modal-meta { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 11px; }
.dc-modal-meta span { display: block; font-size: 11px; color: #64748b; font-weight: 600; }
.dc-modal-meta strong { font-size: 16px; color: #1d4ed8; font-weight: 900; }
.dc-modal-meta .right { text-align: right; }
.dc-modal-meta .right strong { font-size: 13px; color: #0f172a; }
.dc-modal-body textarea { width: 100%; box-sizing: border-box; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px; font-family: 'SFMono-Regular', Consolas, monospace; font-size: 12px; color: #1e293b; resize: vertical; }
.dc-modal-body textarea:focus { outline: none; border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,.15); }
.dc-modal-hint { margin: 0; font-size: 11px; color: #64748b; background: #fffbeb; border: 1px solid #fde68a; border-radius: 9px; padding: 9px 11px; line-height: 1.5; }
.dc-modal-foot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; padding: 13px 18px; background: #f8fafc; border-top: 1px solid #e2e8f0; }

.dc-toast {
  position: fixed; right: 20px; bottom: 20px; z-index: 90;
  background: #0f172a; color: #fff; padding: 12px 16px; border-radius: 12px;
  font-size: 12px; font-weight: 700; box-shadow: 0 10px 25px rgba(0,0,0,.3);
  transform: translateY(140%); opacity: 0; transition: all .3s; max-width: min(420px, 86vw);
}
.dc-toast.show { transform: translateY(0); opacity: 1; }

/* ── 반응형 ── */
@media (max-width: 960px) {
  .dc-chart-grid, .dc-detail-grid { grid-template-columns: 1fr; }
}
@media (max-width: 768px) {
  .dc-card { padding: 14px; }
  .dc-spec-grid { grid-template-columns: repeat(2, 1fr); width: 100%; }
  .dc-banner { flex-direction: column; align-items: stretch; }
  .dc-summary-bar { grid-template-columns: 1fr; }
  .dc-section-head { flex-direction: column; align-items: stretch; }
  .dc-head-actions { justify-content: flex-start; }
}
</style>

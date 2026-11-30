<template>
  <SideMenu v-model="showLeftMenu" active="eflex_import.html" />

  <div class="main-layout" :class="{ 'dimmed': showLeftMenu }">
    <header class="top-bar">
      <div class="left-actions">
        <button class="menu-btn hamburger-btn" @click="showLeftMenu = !showLeftMenu">
          <span class="icon">☰</span>
        </button>
        <h1 class="title">📥 이플렉스 입고</h1>

        <!-- 화면 탭: 입고 테이블 / 배차 계산 -->
        <nav class="view-tabs" role="tablist" aria-label="화면 선택">
          <button
            type="button"
            class="view-tab"
            :class="{ active: view === 'import' }"
            role="tab"
            :aria-selected="view === 'import'"
            @click="view = 'import'"
          >📥 입고 테이블</button>
          <button
            type="button"
            class="view-tab"
            :class="{ active: view === 'dispatch' }"
            role="tab"
            :aria-selected="view === 'dispatch'"
            @click="view = 'dispatch'"
          >🚛 배차 계산</button>
        </nav>
      </div>
      <div class="right-actions">
        <button
          v-if="view === 'import'"
          class="add-btn-top export-btn"
          @click="exportExcel"
        >⬇ eFlex 입고용 엑셀 추출</button>
        <label
          v-else
          class="menu-btn upload-btn-top"
          title="실시간 재고 엑셀 업로드 (배차 계산용)"
        >
          📤 실시간 엑셀 업로드
          <input type="file" accept=".xlsx, .xls" hidden @change="onHeaderExcelUpload" />
        </label>
        <button v-if="view === 'import'" class="menu-btn" @click="openSummary">📊 입고내역</button>
        <button v-if="view === 'import'" class="menu-btn" @click="openHistory">🗂 다운로드 기록</button>
        <button v-if="view === 'import'" class="menu-btn settings-btn" @click="showSettings = true">
          <span class="icon">⚙</span> 설정
        </button>
      </div>
    </header>

    <div v-show="view === 'import'" class="content-area">
      <div class="list-view">
        <div class="table-container">
          <div class="table-wrapper">
            <table class="import-table">
              <thead>
                <tr>
                  <th class="col-center">센터명</th>
                  <th class="col-warehouse">창고코드</th>
                  <th class="col-date">입고날짜</th>
                  <th class="col-round">차량번호</th>
                  <th v-for="col in columns" :key="col.key" class="col-qty">{{ col.label }}</th>
                  <th class="col-sum">차량별 합계</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in displayRows" :key="row.id" :style="{ '--row-bg': centerColor(row.center) }">
                  <td class="col-center strong">
                    <button
                      type="button"
                      class="row-eye"
                      :title="'이 행 숨기기: ' + row.center + ' ' + row.round + '차'"
                      @click="hideRow(row)"
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    </button>{{ row.center }}
                  </td>
                  <td class="col-warehouse mono">{{ row.warehouseCode }}</td>
                  <td class="col-date">
                    <input
                      type="date"
                      class="date-input"
                      :value="importDate"
                      title="입고날짜 (모든 행 공통)"
                      @input="importDate = $event.target.value"
                    />
                  </td>
                  <td class="col-round">
                    <button
                      v-if="row.round !== 1 && isLastOfGroup(row)"
                      class="round-minus-btn"
                      title="이 차량 행 삭제"
                      @click="removeRow(row)"
                    >−</button>
                    <span class="round-value">{{ row.round }}</span>
                    <button
                      v-if="isLastOfGroup(row)"
                      class="round-add-btn"
                      title="같은 센터에 차량 추가"
                      @click="addRow(row)"
                    >＋</button>
                  </td>
                  <td v-for="col in columns" :key="col.key" class="col-qty">
                    <input
                      type="number"
                      min="0"
                      step="1"
                      class="qty-input"
                      v-model="row.qty[col.key]"
                      placeholder="0"
                    />
                  </td>
                  <td class="col-sum sum-value">{{ rowSum(row) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div v-if="hiddenIds.length > 0" class="hidden-rows-bar">
          <span class="hidden-label">숨김 행 {{ hiddenIds.length }}건:</span>
          <button
            v-for="r in hiddenRowsList"
            :key="r.id"
            type="button"
            class="hidden-chip"
            :title="'이 행 다시 표시: ' + r.center + ' ' + r.round + '차'"
            @click="showRow(r)"
          >
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
            {{ r.center }} {{ r.round }}차
          </button>
          <button type="button" class="link-btn" @click="showAllRows">전체 표시</button>
        </div>
      </div>
    </div>

    <!-- 배차 계산기 화면 -->
    <div v-show="view === 'dispatch'" class="content-area dispatch-area">
      <EflexDispatch ref="dispatchRef" :centers="centers" :active="view === 'dispatch'" @apply="applyDispatch" />
    </div>
  </div>

  <!-- 입고내역 모달: 센터별 총 입고 수량 -->
  <div v-if="showSummary" class="modal-overlay" @click.self="showSummary = false">
    <div class="modal-box settings-modal">
      <div class="modal-header-row">
        <h2 class="modal-title">📊 센터별 총 입고 내역</h2>
        <button class="modal-close-btn" @click="showSummary = false">&times;</button>
      </div>

      <p class="modal-hint">다운로드 기록(D1)에 저장된 데이터 기준이며, 수량 단위는 파렛트 / 총 수량은 박스입니다.</p>

      <div v-if="historyLoading" class="empty-note">불러오는 중...</div>
      <div v-else-if="history.length === 0" class="empty-note">아직 저장된 입고 내역이 없습니다.</div>
      <template v-else>
        <div class="summary-tabs" role="tablist">
          <button
            class="summary-tab"
            :class="{ active: summaryTab === 'all' || !activeTabEntry }"
            type="button"
            @click="summaryTab = 'all'"
          >
            📊 합산 <span class="tab-count">{{ history.length }}회</span>
          </button>
          <button
            v-for="h in history"
            :key="h.id"
            class="summary-tab"
            :class="{ active: summaryTab === String(h.id) }"
            :title="h.filename"
            type="button"
            @click="summaryTab = String(h.id)"
          >
            {{ h.filename }} <span class="tab-count">{{ (h.records || []).length }}행</span>
          </button>
        </div>

        <p v-if="summaryTab !== 'all' && activeTabEntry" class="tab-meta">
          {{ activeTabEntry.filename }} · {{ formatDate(activeTabEntry.createdAt) }} · {{ (activeTabEntry.records || []).length }}행
        </p>

        <div v-if="viewSummary.list.length === 0" class="empty-note">저장된 입고 내역이 없습니다.</div>
        <div v-else class="settings-table-wrap summary-wrap">
          <table class="settings-table summary-table">
            <thead>
              <tr>
                <th>센터명</th>
                <th class="col-warehouse">창고코드</th>
                <th v-for="col in columns" :key="col.key" class="num">{{ col.label }}</th>
                <th class="num">총 파렛트</th>
                <th class="num">총 수량(박스)</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="e in viewSummary.list" :key="e.center">
                <td class="strong">{{ e.center }}</td>
                <td class="col-warehouse mono">{{ e.warehouseCode }}</td>
                <td v-for="col in columns" :key="col.key" class="num">{{ e.byCode[col.key] || 0 }}</td>
                <td class="num highlight">{{ e.totalPallets }}</td>
                <td class="num highlight">{{ e.totalQuantity }}</td>
              </tr>
              <tr class="total-row">
                <td colspan="2">합계</td>
                <td v-for="col in columns" :key="col.key" class="num">{{ viewSummary.byCode[col.key] || 0 }}</td>
                <td class="num">{{ viewSummary.totals.pallets }}</td>
                <td class="num">{{ viewSummary.totals.quantity }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
  </div>

  <!-- 다운로드 기록 모달 -->
  <div v-if="showHistory" class="modal-overlay" @click.self="showHistory = false">
    <div class="modal-box settings-modal">
      <div class="modal-header-row">
        <h2 class="modal-title">🗂 엑셀 다운로드 기록</h2>
        <div class="header-actions">
          <button class="danger-btn" :disabled="history.length === 0" @click="deleteAllHistory">전체 삭제</button>
          <button class="modal-close-btn" @click="showHistory = false">&times;</button>
        </div>
      </div>

      <div v-if="historyLoading" class="empty-note">불러오는 중...</div>
      <div v-else-if="history.length === 0" class="empty-note">저장된 다운로드 기록이 없습니다.</div>
      <div v-else class="settings-table-wrap history-wrap">
        <table class="settings-table">
          <thead>
            <tr>
              <th>파일명</th>
              <th>다운로드 시각</th>
              <th class="num">행 수</th>
              <th class="num">총 파렛트</th>
              <th class="num">총 수량(박스)</th>
              <th>작업</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="h in history" :key="h.id">
              <td class="strong">{{ h.filename }}</td>
              <td class="text-muted">{{ formatDate(h.createdAt) }}</td>
              <td class="num">{{ h.rowCount }}</td>
              <td class="num">{{ h.totalPallets }}</td>
              <td class="num">{{ h.totalQuantity }}</td>
              <td class="actions">
                <button class="hist-btn" @click="openPreview(h)">내용보기</button>
                <button class="hist-btn primary" @click="reDownload(h)">다운로드</button>
                <button class="hist-btn danger" @click="deleteRecord(h)">삭제</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <!-- 기록 내용 미리보기 모달 -->
  <div v-if="previewHistory" class="modal-overlay" @click.self="previewHistory = null">
    <div class="modal-box settings-modal preview-modal">
      <div class="modal-header-row">
        <h2 class="modal-title">👁 {{ previewHistory.filename }}</h2>
        <div class="header-actions">
          <span class="text-muted">{{ formatDate(previewHistory.createdAt) }}</span>
          <button class="modal-close-btn" @click="previewHistory = null">&times;</button>
        </div>
      </div>

      <div v-if="!(previewHistory.records || []).length" class="empty-note">저장된 내용이 없습니다.</div>
      <div v-else class="settings-table-wrap preview-wrap">
        <table class="settings-table preview-table">
          <thead>
              <tr>
                <th class="num">순번</th>
                <th>센터</th>
                <th class="col-warehouse">창고코드</th>
                <th>차량번호</th>
                <th>품목코드</th>
                <th>품목명</th>
                <th class="num">파렛트수</th>
                <th class="num">수량(박스)</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, i) in previewHistory.records" :key="i">
                <td class="num text-muted">{{ i + 1 }}</td>
                <td>{{ r.center }}</td>
                <td class="col-warehouse mono">{{ r.warehouseCode }}</td>
              <td class="mono">{{ r.round }}</td>
              <td class="mono">{{ r.code }}</td>
              <td>{{ r.itemName }}</td>
              <td class="num strong">{{ r.pallets }}</td>
              <td class="num strong">{{ r.quantity.toLocaleString() }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td colspan="6" class="strong">합계</td>
              <td class="num strong">{{ previewTotals.pallets.toLocaleString() }}</td>
              <td class="num strong">{{ previewTotals.quantity.toLocaleString() }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  </div>

  <!-- 설정 모달 -->
  <div v-if="showSettings" class="modal-overlay" @click.self="showSettings = false">
    <div class="modal-box settings-modal">
      <div class="modal-header-row">
        <h2 class="modal-title">⚙ 설정</h2>
        <button class="modal-close-btn" @click="showSettings = false">&times;</button>
      </div>

      <div class="modal-section">
        <span class="modal-label">
          센터 순서 / 필터 — ⠿ 드래그로 순서 변경(모바일은 손잡이를 잡고 드래그), 항목 클릭으로 제외/해제 (빨간색 = 제외)
          <button v-if="excluded.length > 0" type="button" class="link-btn" @click="clearExcluded">전체 해제</button>
          <button type="button" class="link-btn" @click="resetCenterOrder">기본 순서로</button>
        </span>
        <div class="order-list">
          <div
            v-for="(c, i) in orderedCenters"
            :key="c.warehouseCode"
            class="order-item"
            :class="{ dimmed: isExcluded(c.center), 'is-dragging': dragIdx === i, 'drag-over': dragIdx !== null && dragOverIdx === i && dragIdx !== i }"
            :data-index="i"
            draggable="true"
            @click="onItemClick(c)"
            @dragstart="onItemDragStart(i)"
            @dragover.prevent="onItemDragOver(i)"
            @drop="onItemDrop(i)"
            @dragend="onItemDragEnd"
          >
            <span
              class="drag-handle"
              @touchstart="onItemTouchStart(i, $event)"
              @touchmove="onItemTouchMove($event)"
              @touchend="onItemTouchEnd($event)"
              @touchcancel="onItemDragEnd"
            >⠿</span>
            <span class="order-index">{{ i + 1 }}</span>
            <span class="order-dot" :style="{ background: centerColor(c.center) }"></span>
            <span class="order-name">{{ c.center }}</span>
            <span class="chip-code">{{ c.warehouseCode }}</span>
            <span class="filter-state" :class="{ excluded: isExcluded(c.center) }">
              {{ isExcluded(c.center) ? '제외' : '포함' }}
            </span>
          </div>
        </div>
        <p class="filter-note">
          제외됨: {{ excluded.length === 0 ? '없음' : excluded.join(', ') }}
        </p>
      </div>

      <div class="modal-section">
        <span class="modal-label">품목 ({{ items.length }}건)</span>
        <div class="settings-table-wrap">
          <table class="settings-table">
            <thead>
              <tr>
                <th>품목코드</th>
                <th>품목명</th>
                <th class="num">파렛트당박스</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in items" :key="item.code">
                <td class="mono">{{ item.code }}</td>
                <td>{{ item.name }}</td>
                <td class="num">{{ item.boxesPerPallet }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="modal-section">
        <span class="modal-label">센터 ({{ centers.length }}건)</span>
        <div class="settings-table-wrap">
          <table class="settings-table">
            <thead>
              <tr>
                <th>센터명</th>
                <th>창고코드(채널)</th>
                <th>담당자</th>
                <th>주소</th>
                <th>연락처</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="c in centers" :key="c.warehouseCode">
                <td class="strong">{{ c.center }}</td>
                <td class="mono">{{ c.warehouseCode }}</td>
                <td>{{ c.manager }}</td>
                <td class="address">{{ c.address }}</td>
                <td class="mono">{{ c.phone }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>

  <!-- 화면 전환/적용 토스트 -->
  <div class="app-toast" :class="{ show: toastVisible }">✔ {{ toastMsg }}</div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import SideMenu from './components/SideMenu.vue'
import EflexDispatch from './components/EflexDispatch.vue'
import settings from './data/eflex_import_settings.json'

const API = '/api/eflex_import_history'

const showLeftMenu = ref(false)
const showSettings = ref(false)
const showSummary = ref(false)
const showHistory = ref(false)

/* 화면 전환: 입고 테이블 ↔ 배차 계산기 (헤더 탭) */
const view = ref('import')

/* 배차 계산기 컴포넌트 참조 (헤더의 실시간 엑셀 업로드 연결) */
const dispatchRef = ref(null)

function onHeaderExcelUpload(e) {
  dispatchRef.value?.onExcelUpload(e)
}

/* 인쇄 시 배차 계산 화면만 출력되도록 body 클래스 관리 */
watch(view, v => {
  document.body.classList.toggle('dispatch-view', v === 'dispatch')
}, { immediate: true })

const items = settings.items
const centers = settings.centers

const columns = [
  { key: 'son18050', label: '180-50매 (파렛트수)' },
  { key: 'son18030', label: '180-30매 (파렛트수)' },
  { key: 'son180100', label: '180-100매 (파렛트수)' },
  { key: 'son10060', label: '100-60매 (파렛트수)' }
]

let nextId = 1
const rows = ref(centers.map(c => createRow(c.center, c.warehouseCode, 1)))

function createRow(center, warehouseCode, round) {
  return { id: nextId++, center, warehouseCode, round, qty: {} }
}

function addRow(row) {
  const group = rows.value.filter(r => r.center === row.center && r.warehouseCode === row.warehouseCode)
  const nextRound = Math.max(...group.map(r => r.round)) + 1
  const last = group[group.length - 1]
  const idx = rows.value.indexOf(last >= 0 ? last : row)
  rows.value.splice(idx + 1, 0, createRow(row.center, row.warehouseCode, nextRound))
}

/* 같은 센터 그룹의 마지막 행에만 + 버튼 표시 */
function isLastOfGroup(row) {
  const list = displayRows.value
  const idx = list.indexOf(row)
  if (idx < 0) return false
  for (let i = idx + 1; i < list.length; i++) {
    const r = list[i]
    if (r.center === row.center && r.warehouseCode === row.warehouseCode) return false
  }
  return true
}

/* 차량번호가 1이 아닌 행 삭제 후 남은 행을 1부터 다시 번호 부여 */
function removeRow(row) {
  const i = rows.value.indexOf(row)
  if (i >= 0) rows.value.splice(i, 1)
  let n = 0
  for (const r of rows.value) {
    if (r.center === row.center && r.warehouseCode === row.warehouseCode) {
      n += 1
      r.round = n
    }
  }
}

function rowSum(row) {
  return columns.reduce((sum, col) => sum + (parseInt(row.qty[col.key], 10) || 0), 0)
}

/* 배차상차 적용: 해당 창고코드 그룹의 가장 마지막(차량번호 최대) 행에 배차 결과 덮어쓰기 */
function applyDispatch({ locCode, alloc, region }) {
  let group = rows.value.filter(r => r.warehouseCode === locCode)
  if (group.length === 0) {
    const created = createRow(region || locCode, locCode, 1)
    rows.value.push(created)
    group = [created]
  }
  const target = group[group.length - 1]
  let total = 0
  columns.forEach(col => {
    const v = alloc[col.key]
    if (v !== undefined && v !== null) {
      target.qty[col.key] = v
      total += (parseInt(v, 10) || 0)
    }
  })
  /* 적용 결과를 바로 확인할 수 있도록 입고 테이블 화면으로 전환 */
  view.value = 'import'
  showToast(`[${region || locCode}] ${locCode} 배차 ${total}PLT 적용 완료 — 입고 테이블 반영`)
}

/* 화면 전환 토스트 */
const toastMsg = ref('')
const toastVisible = ref(false)
let toastTimer = null

function showToast(msg) {
  toastMsg.value = msg
  toastVisible.value = true
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastVisible.value = false }, 2800)
}

/* 센터 필터/순서 (D1에 저장): 제외 센터는 메인 표/엑셀 추출에서 제외 */
const SETTINGS_API = '/api/eflex_import_settings'
const SETTINGS_KEY = 'main_settings'
const excluded = ref([])
const centerOrder = ref([])

function isExcluded(center) {
  return excluded.value.includes(center)
}

/* 설정 순서 기준 정렬 (순서에 없는 센터는 원래 순서대로 뒤에) */
const orderedCenters = computed(() => {
  const order = centerOrder.value
  const rank = c => {
    const i = order.indexOf(c.center)
    return i >= 0 ? i : order.length + centers.findIndex(x => x.center === c.center)
  }
  return [...centers].sort((a, b) => rank(a) - rank(b))
})

/* 행 숨김/표시 (눈 아이콘, 세션 유지) */
const hiddenIds = ref([])
const hiddenRowsList = computed(() => rows.value.filter(r => hiddenIds.value.includes(r.id)))

function hideRow(row) {
  if (!hiddenIds.value.includes(row.id)) hiddenIds.value.push(row.id)
}
function showRow(row) {
  const i = hiddenIds.value.indexOf(row.id)
  if (i >= 0) hiddenIds.value.splice(i, 1)
}
function showAllRows() {
  hiddenIds.value = []
}

/* 입고날짜: 한 곳에서 입력하면 모든 행에 동일 적용 */
const importDate = ref('')

const displayRows = computed(() => {
  const out = []
  for (const c of orderedCenters.value) {
    if (excluded.value.includes(c.center)) continue
    for (const r of rows.value) {
      if (r.center === c.center && !hiddenIds.value.includes(r.id)) out.push(r)
    }
  }
  return out
})

async function loadSettings() {
  try {
    const res = await fetch(SETTINGS_API + '?key=' + encodeURIComponent(SETTINGS_KEY), { cache: 'no-store' })
    const out = await res.json()
    if (out.success && out.data && typeof out.data === 'object') {
      excluded.value = Array.isArray(out.data.excludedCenters) ? out.data.excludedCenters : []
      centerOrder.value = Array.isArray(out.data.centerOrder) ? out.data.centerOrder : []
    }
  } catch (e) {
    console.error('settings load failed:', e)
  }
}

async function saveSettings() {
  try {
    const res = await fetch(SETTINGS_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: SETTINGS_KEY,
        value: { excludedCenters: excluded.value, centerOrder: centerOrder.value }
      })
    })
    const out = await res.json()
    if (!out.success) {
      alert('설정 저장에 실패했습니다: ' + (out.message || ''))
    }
  } catch (e) {
    alert('설정 저장에 실패했습니다: ' + e.message)
  }
}

function toggleCenter(center) {
  excluded.value = isExcluded(center)
    ? excluded.value.filter(c => c !== center)
    : [...excluded.value, center]
  saveSettings()
}

function clearExcluded() {
  excluded.value = []
  saveSettings()
}

/* 순서 변경: 데스크톱 HTML5 드래그 + 모바일 터치 드래그 (손잡이) */
const dragIdx = ref(null)
const dragOverIdx = ref(null)
let touchMoved = false

function reorderTo(from, to) {
  if (from === to || from < 0 || to < 0 || from >= orderedCenters.value.length || to >= orderedCenters.value.length) return
  const list = orderedCenters.value.map(c => c.center)
  const item = list.splice(from, 1)[0]
  list.splice(to, 0, item)
  centerOrder.value = list
  saveSettings()
}

function onItemDragStart(i) {
  dragIdx.value = i
}
function onItemDragOver(i) {
  dragOverIdx.value = i
}
function onItemDrop(i) {
  if (dragIdx.value !== null) reorderTo(dragIdx.value, i)
  dragIdx.value = null
  dragOverIdx.value = null
}
function onItemDragEnd() {
  dragIdx.value = null
  dragOverIdx.value = null
}

function onItemTouchStart(i) {
  dragIdx.value = i
  touchMoved = false
}
function onItemTouchMove(e) {
  if (dragIdx.value !== null) {
    touchMoved = true
    if (e.cancelable) e.preventDefault()
  }
}
function onItemTouchEnd(e) {
  if (dragIdx.value === null) return
  const wasDragging = touchMoved
  if (touchMoved) {
    const t = e.changedTouches[0]
    const el = document.elementFromPoint(t.clientX, t.clientY)
    const itemEl = el && el.closest ? el.closest('.order-item') : null
    if (itemEl) {
      const target = parseInt(itemEl.getAttribute('data-index'), 10)
      if (!isNaN(target)) reorderTo(dragIdx.value, target)
    }
  }
  dragIdx.value = null
  /* 손잡이 터치 종료 직후 클릭이 필터 토글로 이어지지 않도록 차단 */
  touchMoved = true
  if (!wasDragging) {
    setTimeout(() => { touchMoved = false }, 300)
  }
}

function onItemClick(c) {
  if (touchMoved) return
  toggleCenter(c.center)
}

function resetCenterOrder() {
  centerOrder.value = []
  saveSettings()
}

/* 센터별 배경색 (설정 JSON 순서 기준, 추가 행도 동일 색상 유지) */
const palette = [
  '#FDECEC', '#FFF4E5', '#FFF9DB', '#E8F5E9',
  '#E0F7FA', '#E3F2FD', '#EDE7F6', '#FCE4EC',
  '#F1F8E9', '#FFF3E0', '#E8EAF6', '#E0F2F1',
  '#FBE9E7', '#F3E5F5', '#ECEFF1', '#FFFDE7',
  '#F0FFF0'
]
const centerColorMap = new Map(centers.map((c, i) => [c.center, palette[i % palette.length]]))
function centerColor(center) {
  return centerColorMap.get(center) || '#FFFFFF'
}

/* eFlex 입고용 엑셀 */
const EXCEL_HEADERS = [
  '* 입고유형 일반입고 - 11 화물입고 - 12 CD입고 - 13 밀크런입고- 14 택배입고 - 31 반품입고 - 91',
  '판매채널',
  'LOT속성7',
  '운송장(박스번호)',
  '고객LOT번호',
  '* 품목코드',
  '품목명',
  '* 입고예정수량',
  '유통기한',
  '생산일자',
  '비고',
  '검품단계 LEVEL1 - LEVEL1 LEVEL2 - LEVEL2 LEVEL3 - LEVEL3',
  '옵션'
]

function buildRecords() {
  const itemMap = new Map(items.map(i => [i.code, i]))
  const records = []
  for (const row of displayRows.value) {
    for (const col of columns) {
      const pallets = parseInt(row.qty[col.key], 10)
      if (!pallets || pallets <= 0) continue
      const item = itemMap.get(col.key)
      records.push({
        center: row.center,
        warehouseCode: row.warehouseCode,
        round: row.round,
        code: col.key,
        itemName: item ? item.name : '',
        pallets,
        quantity: pallets * (item ? item.boxesPerPallet : 0)
      })
    }
  }
  return records
}

function excelData(records) {
  const data = [EXCEL_HEADERS]
  for (const r of records) {
    data.push([
      11, r.warehouseCode, '', '', '',
      r.code, r.itemName, r.quantity,
      '', '', r.pallets + 'P', '', ''
    ])
  }
  return data
}

async function downloadXlsx(records, filename) {
  const mod = await import('xlsx-js-style')
  const XLSXStyle = mod.default || mod
  const data = excelData(records)

  const ws = XLSXStyle.utils.aoa_to_sheet(data)
  ws['!cols'] = [
    { wch: 64 }, { wch: 12 }, { wch: 10 }, { wch: 16 }, { wch: 14 },
    { wch: 12 }, { wch: 20 }, { wch: 12 }, { wch: 10 }, { wch: 10 },
    { wch: 8 }, { wch: 44 }, { wch: 8 }
  ]
  /* 헤더행 연한파랑, * 표기 열의 데이터 셀 연한빨강 */
  const requiredCols = EXCEL_HEADERS
    .map((h, i) => (h.startsWith('*') ? i : -1))
    .filter(i => i >= 0)

  /* 모든 셀 1px 검정 테두리 */
  const thinBorder = {
    top: { style: 'thin', color: { rgb: 'FF000000' } },
    bottom: { style: 'thin', color: { rgb: 'FF000000' } },
    left: { style: 'thin', color: { rgb: 'FF000000' } },
    right: { style: 'thin', color: { rgb: 'FF000000' } }
  }

  function cellStyle(r, c) {
    const s = { border: thinBorder }
    if (r === 0) {
      s.fill = { patternType: 'solid', fgColor: { rgb: 'FFDDEBF7' } }
      s.font = { bold: true, color: { rgb: 'FF1F2937' } }
    } else if (requiredCols.includes(c)) {
      s.fill = { patternType: 'solid', fgColor: { rgb: 'FFFFC7CE' } }
    }
    return s
  }

  for (let r = 0; r < data.length; r++) {
    for (let c = 0; c < EXCEL_HEADERS.length; c++) {
      const addr = XLSXStyle.utils.encode_cell({ r, c })
      if (!ws[addr]) ws[addr] = { t: 's', v: '' }
      ws[addr].s = cellStyle(r, c)
    }
  }

  const wb = XLSXStyle.utils.book_new()
  XLSXStyle.utils.book_append_sheet(wb, ws, '입고')
  XLSXStyle.writeFile(wb, filename)
}

function todayStamp() {
  const d = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`
}

/* 다운로드 + D1 기록 저장 */
async function exportExcel() {
  const records = buildRecords()
  if (records.length === 0) {
    alert('추출할 수량이 없습니다. 파렛트 수를 입력해 주세요.')
    return
  }

  const filename = `eflex_입고_${todayStamp()}.xlsx`
  try {
    await downloadXlsx(records, filename)
  } catch (e) {
    alert('엑셀 생성에 실패했습니다: ' + e.message)
    return
  }

  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, records })
    })
    const out = await res.json()
    if (!out.success) {
      alert('다운로드 기록 저장에 실패했습니다: ' + (out.message || ''))
      return
    }
    await fetchHistory()
  } catch (e) {
    alert('다운로드 기록 저장에 실패했습니다: ' + e.message)
  }
}

async function reDownload(h) {
  try {
    await downloadXlsx(h.records || [], h.filename)
  } catch (e) {
    alert('다운로드에 실패했습니다: ' + e.message)
  }
}

function formatDate(iso) {
  if (!iso) return '-'
  try {
    return new Date(iso).toLocaleString('ko-KR', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit'
    })
  } catch {
    return iso
  }
}

/* 기록 내용 미리보기 */
const previewHistory = ref(null)

function openPreview(h) {
  previewHistory.value = h
}

const previewTotals = computed(() => {
  const recs = previewHistory.value?.records || []
  return recs.reduce(
    (acc, r) => ({ pallets: acc.pallets + (r.pallets || 0), quantity: acc.quantity + (r.quantity || 0) }),
    { pallets: 0, quantity: 0 }
  )
})

/* 다운로드 기록 (D1) */
const history = ref([])
const historyLoading = ref(false)

async function fetchHistory() {
  historyLoading.value = true
  try {
    const res = await fetch(API, { cache: 'no-store' })
    const out = await res.json()
    history.value = out.success ? (out.data || []) : []
  } catch (e) {
    console.error('history load failed:', e)
    history.value = []
  } finally {
    historyLoading.value = false
  }
}

async function deleteRecord(h) {
  if (!confirm(`"${h.filename}" 기록과 저장 데이터를 삭제할까요?`)) return
  try {
    const res = await fetch(API + '?id=' + h.id, { method: 'DELETE' })
    const out = await res.json()
    if (!out.success) {
      alert('삭제에 실패했습니다: ' + (out.message || ''))
      return
    }
    await fetchHistory()
  } catch (e) {
    alert('삭제에 실패했습니다: ' + e.message)
  }
}

async function deleteAllHistory() {
  if (history.value.length === 0) return
  if (!confirm('전체 다운로드 기록과 저장 데이터를 삭제할까요?')) return
  try {
    const res = await fetch(API, { method: 'DELETE' })
    const out = await res.json()
    if (!out.success) {
      alert('삭제에 실패했습니다: ' + (out.message || ''))
      return
    }
    await fetchHistory()
  } catch (e) {
    alert('삭제에 실패했습니다: ' + e.message)
  }
}

function openHistory() {
  showHistory.value = true
  fetchHistory()
}

function openSummary() {
  showSummary.value = true
  fetchHistory()
}

/* 입고내역 탭: 'all' = 전체 합산, 그 외 = 추출본 id */
const summaryTab = ref('all')

const activeTabEntry = computed(() =>
  history.value.find(h => String(h.id) === summaryTab.value) || null
)

/* 센터별 총 입고 수량 (저장된 기록 기준) */
function buildSummaryEntries(histEntries) {
  const map = new Map()
  for (const h of histEntries) {
    for (const r of h.records || []) {
      let e = map.get(r.center)
      if (!e) {
        e = { center: r.center, warehouseCode: r.warehouseCode, totalPallets: 0, totalQuantity: 0, byCode: {} }
        map.set(r.center, e)
      }
      e.totalPallets += r.pallets || 0
      e.totalQuantity += r.quantity || 0
      e.byCode[r.code] = (e.byCode[r.code] || 0) + (r.pallets || 0)
    }
  }

  const list = orderedCenters.value.map(c => map.get(c.center)).filter(Boolean)
  const byCode = {}
  for (const col of columns) {
    byCode[col.key] = list.reduce((s, e) => s + (e.byCode[col.key] || 0), 0)
  }
  const totals = list.reduce(
    (acc, e) => ({ pallets: acc.pallets + e.totalPallets, quantity: acc.quantity + e.totalQuantity }),
    { pallets: 0, quantity: 0 }
  )
  return { list, byCode, totals }
}

const summary = computed(() => buildSummaryEntries(history.value))

/* 탭에 맞춘 표시 데이터: 합산 = 전체 기록, 개별 탭 = 해당 추출본만 */
const viewSummary = computed(() => {
  if (summaryTab.value === 'all' || !activeTabEntry.value) return summary.value
  return buildSummaryEntries([activeTabEntry.value])
})

onMounted(() => {
  fetchHistory()
  loadSettings()
})
</script>

<style scoped>
.settings-btn {
  font-weight: 700;
}

.import-table {
  width: 100%;
  max-width: 768px;
  margin: 0 auto;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 13px;
}
.import-table th,
.import-table td {
  border: 1px solid #D0D7DE;
  padding: 4px 6px;
}
.import-table th {
  position: sticky;
  top: 0;
  z-index: 10;
  background: #F2F3F5;
  color: var(--text-primary);
  font-weight: 600;
  font-size: 13px;
  text-align: center;
  white-space: nowrap;
}
.import-table td {
  color: var(--text-primary);
  background: var(--row-bg, var(--surface));
}
.import-table tbody tr:hover td { filter: brightness(0.97); }

.col-center { width: 80px; }
.col-warehouse { width: 96px; }
.col-date { width: 132px; }
.col-round { width: 84px; }
.col-qty { width: auto; }
.import-table th.col-qty { text-align: right; white-space: normal; line-height: 1.3; word-break: keep-all; }
.col-sum { width: 96px; }
.import-table th.col-sum { text-align: right; }

.strong { font-weight: 700; text-align: center; }
.mono { font-family: 'SFMono-Regular', Consolas, monospace; text-align: center; }

.col-round {
  position: relative;
  text-align: center;
  white-space: nowrap;
}
.round-value {
  display: block;
  width: 100%;
  text-align: center;
  font-weight: 600;
}

.qty-input {
  width: 100%;
  box-sizing: border-box;
  border: none;
  border-radius: 0;
  padding: 4px 2px;
  font-size: 13px;
  text-align: right;
  background: transparent;
  color: var(--text-primary);
  outline: none;
  -moz-appearance: textfield;
}
.qty-input:focus {
  box-shadow: inset 0 0 0 2px var(--primary);
  background: var(--primary-light);
}
.qty-input::-webkit-outer-spin-button,
.qty-input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.sum-value {
  font-weight: 700;
  color: var(--primary);
  text-align: right;
}

.date-input {
  width: 100%;
  box-sizing: border-box;
  border: none;
  border-radius: 0;
  padding: 4px 2px;
  font-size: 12px;
  text-align: center;
  background: transparent;
  color: var(--text-primary);
  outline: none;
}
.date-input:focus {
  box-shadow: inset 0 0 0 2px var(--primary);
  background: var(--primary-light);
}

.row-eye {
  border: none;
  background: none;
  padding: 2px 4px 2px 0;
  margin-right: 2px;
  cursor: pointer;
  color: var(--text-tertiary);
  line-height: 1;
  vertical-align: middle;
  transition: color 0.15s;
}
.row-eye:hover {
  color: var(--primary);
}
.hidden-rows-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 2px;
  font-size: 13px;
  color: var(--text-secondary);
}

/* 화면 탭 (입고 테이블 / 배차 계산) — 헤더 인라인 */
.view-tabs {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  background: var(--bg-main);
  border: 1px solid var(--border-color);
  border-radius: 10px;
}
.view-tab {
  border: none;
  background: none;
  padding: 7px 12px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 700;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
  white-space: nowrap;
}
.view-tab:hover { color: var(--text-primary); }
.view-tab.active {
  background: var(--surface);
  color: var(--primary);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12);
}
.hidden-label {
  font-weight: 600;
  color: var(--text-tertiary);
}
.hidden-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px dashed var(--border-color);
  background: var(--bg-main);
  border-radius: 12px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
  color: var(--text-tertiary);
  transition: all 0.15s;
}
.hidden-chip:hover {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-light);
}

.round-add-btn {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 1px solid #D0D7DE;
  border-radius: 4px;
  background: #F2F3F5;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1;
  padding: 0;
  margin: 0;
  opacity: 1;
  cursor: pointer;
  transition: all 0.15s;
}
.round-add-btn:hover {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
  transform: translateY(-50%);
}
.round-minus-btn {
  position: absolute;
  left: 4px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 1px solid #D0D7DE;
  border-radius: 4px;
  background: #F2F3F5;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1;
  padding: 0;
  margin: 0;
  opacity: 1;
  cursor: pointer;
  transition: all 0.15s;
}
.round-minus-btn:hover {
  background: #FF4D4F;
  border-color: #FF4D4F;
  color: #fff;
  transform: translateY(-50%);
}

.settings-modal {
  max-width: 960px;
  max-height: 88vh;
  overflow-y: auto;
}
.settings-modal :deep(.header-actions) {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* 배차 계산기 화면 */
.dispatch-area {
  overflow-y: auto;
  padding: 20px 24px 40px;
}
.dispatch-area :deep(.dc-section) {
  width: 100%;
  max-width: 1180px;
  margin: 0 auto;
}
.modal-hint {
  margin: -8px 0 16px;
  font-size: 13px;
  color: var(--text-tertiary);
}

.filter-note {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}
.link-btn {
  border: none;
  background: none;
  color: var(--primary);
  font-size: 13px;
  cursor: pointer;
  margin-left: 8px;
  text-decoration: underline;
  padding: 0;
}

.order-list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  overflow: hidden;
}
.order-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color);
  background: var(--surface);
  font-size: 14px;
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
  transition: background 0.15s, opacity 0.15s;
}
.order-item:active { cursor: grabbing; }
.order-item:hover { background: #F8FAFC; }
.order-item:last-child { border-bottom: none; }
.order-item.dimmed { background: #FFF1F0; }
.order-item.dimmed:hover { background: #FFECEB; }
.order-item.dimmed .order-name { color: #CF1322; }
.order-item.is-dragging { opacity: 0.4; }
.order-item.drag-over {
  background: var(--primary-light);
  box-shadow: inset 0 0 0 2px var(--primary);
}
.drag-handle {
  color: var(--text-tertiary);
  font-size: 15px;
  letter-spacing: -2px;
  padding: 4px 2px;
  touch-action: none;
  cursor: grab;
  flex-shrink: 0;
}
.order-index {
  width: 22px;
  text-align: right;
  font-weight: 700;
  color: var(--text-tertiary);
  font-size: 13px;
}
.order-dot {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  flex-shrink: 0;
}
.order-name {
  font-weight: 700;
  min-width: 52px;
}
.order-item .chip-code {
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 12px;
  color: var(--text-tertiary);
}
.filter-state {
  margin-left: auto;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 10px;
  background: #F2F3F5;
  color: var(--text-secondary);
  flex-shrink: 0;
}
.filter-state.excluded {
  background: #FF4D4F;
  color: #fff;
}
.empty-note {
  padding: 40px 0;
  text-align: center;
  color: var(--text-secondary);
  font-size: 14px;
}

.settings-table-wrap {
  overflow: auto;
  max-height: 40vh;
  border: 1px solid var(--border-color);
  border-radius: 12px;
}
.summary-wrap { max-height: 56vh; }

.summary-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}
.summary-tab {
  max-width: 230px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: 16px;
  background: var(--bg-main);
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}
.summary-tab:hover {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-light);
}
.summary-tab.active {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}
.summary-tab .tab-count {
  font-size: 11px;
  font-weight: 700;
  opacity: 0.75;
}
.tab-meta {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--text-tertiary);
}
.summary-table th { white-space: normal; line-height: 1.3; word-break: keep-all; }
.history-wrap { max-height: 60vh; }

.preview-modal { width: min(860px, 94vw); }
.preview-wrap { max-height: 70vh; }
.preview-table { font-size: 13px; }
.preview-table td { padding: 6px 8px; }
.preview-table .num { text-align: right; }
.preview-table tfoot td {
  background: #F2F3F5;
  font-weight: 700;
  border-top: 2px solid var(--border-color);
}
.preview-table tfoot td.num { text-align: right; }

.settings-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.settings-table th {
  position: sticky;
  top: 0;
  z-index: 5;
  background: var(--bg-main);
  color: var(--text-secondary);
  font-weight: 600;
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-color);
  white-space: nowrap;
}
.settings-table td {
  padding: 9px 12px;
  border-bottom: 1px solid var(--border-color);
  color: var(--text-primary);
}
.settings-table tbody tr:last-child td { border-bottom: none; }
.settings-table tbody tr:hover { background: #F8FAFC; }
.settings-table .num { text-align: right; }
.settings-table .mono { font-family: 'SFMono-Regular', Consolas, monospace; text-align: left; }
.settings-table .strong { font-weight: 700; text-align: left; }
.settings-table .address { min-width: 280px; color: var(--text-secondary); }
.settings-table .text-muted { color: var(--text-tertiary); }
.settings-table .highlight { font-weight: 700; color: var(--primary); text-align: right; }

.summary-table .total-row td {
  background: var(--primary-light);
  font-weight: 700;
  position: sticky;
  bottom: 0;
}

.settings-table .actions {
  white-space: nowrap;
  text-align: left;
}

.hist-btn {
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  margin-right: 6px;
  transition: all 0.15s;
}
.hist-btn.primary {
  background: var(--primary-light);
  border-color: var(--primary);
  color: var(--primary);
}
.hist-btn.primary:hover { background: var(--primary); color: #fff; }
.hist-btn.danger {
  background: #FFF1F0;
  border-color: #FFA39E;
  color: #CF1322;
}
.hist-btn.danger:hover { background: #FF4D4F; color: #fff; }

.danger-btn {
  border: 1px solid #FFA39E;
  background: #FFF1F0;
  color: #CF1322;
  border-radius: 8px;
  padding: 7px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}
.danger-btn:hover { background: #FF4D4F; color: #fff; }
.danger-btn:disabled { opacity: 0.5; cursor: not-allowed; }

@media (max-width: 1000px) {
  .top-bar .title { display: none; }
  .right-actions { gap: 8px; }
  .right-actions .menu-btn,
  .right-actions .add-btn-top,
  .right-actions .upload-btn-top { padding: 8px 10px; font-size: 13px; }
}

@media (max-width: 768px) {
  .col-warehouse { display: none; }
  .import-table { min-width: 600px; }
  .import-table .col-center,
  .import-table .col-sum { width: 80px; max-width: 80px; }
  .summary-table, .preview-table { min-width: 540px; }
  .summary-tab { max-width: 160px; }
  .top-bar .title { display: none; }
  .view-tabs { padding: 2px; }
  .view-tab { padding: 6px 9px; font-size: 12px; }
}
</style>

<style>
/* 적용/전환 토스트 */
.app-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 4000;
  background: #0f172a;
  color: #fff;
  padding: 12px 16px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 700;
  box-shadow: 0 10px 25px rgba(0, 0, 0, .3);
  transform: translateY(140%);
  opacity: 0;
  transition: all .3s;
  max-width: min(440px, 86vw);
  pointer-events: none;
}
.app-toast.show { transform: translateY(0); opacity: 1; }

/* 인쇄: 배차 계산 화면일 때만 배차 내용만 출력 */
@media print {
  body.dispatch-view * { visibility: hidden !important; }
  body.dispatch-view .dispatch-area,
  body.dispatch-view .dispatch-area * { visibility: visible !important; }
  body.dispatch-view .dispatch-area {
    position: fixed !important;
    left: 0 !important;
    top: 0 !important;
    width: 100% !important;
    height: auto !important;
    overflow: visible !important;
    padding: 12px !important;
    background: #fff !important;
  }
}
</style>

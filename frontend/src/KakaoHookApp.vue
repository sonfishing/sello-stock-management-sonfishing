<template>
  <SideMenu v-model="showLeftMenu" active="kakao_hook.html" floating-toggle />

  <div class="kanban-app">
    <div class="kanban-header">
      <h1>🚨 품절 접수</h1>
      <div class="header-actions">
        <div class="search-box">
          <input
            v-model="searchQuery"
            class="search-input"
            placeholder="상품코드, 내용, 방 검색..."
          />
          <button v-if="searchQuery" class="search-clear" @click="searchQuery = ''">×</button>
        </div>
        <span class="card-count">전체 {{ allCards.length }}개</span>
        <button class="refresh-btn" @click="toggleSettings">⚙️ 설정</button>
        <button class="refresh-btn" @click="loadCards" :disabled="loading">
          {{ loading ? '로딩...' : '새로고침' }}
        </button>
      </div>
    </div>

    <div v-if="showSettings" class="settings-panel">
      <p class="settings-desc">
        카카오톡 키워드 감지 시 이 조건에 맞으면 상품코드를 추출해 카드를 만듭니다.
        (설정은 봇이 최대 10분 내 반영, <b>..새로고침</b>으로 즉시 반영)
      </p>
      <label class="settings-row">
        <input type="checkbox" v-model="cfgEnabled" />
        <span>훅 사용</span>
      </label>
      <label class="settings-field">
        <span>감시할 방 이름 (쉼표 구분, 비우면 모든 방)</span>
        <input v-model="cfgRooms" placeholder="예: 손피싱직원단톡방, 손피싱 포장팀 cs" />
      </label>
      <label class="settings-field">
        <span>트리거 키워드 (쉼표 구분, 필수)</span>
        <input v-model="cfgKeywords" placeholder="예: 품절, 없음, 재고없음" />
      </label>
      <div class="settings-actions">
        <button class="save-btn" @click="saveConfig" :disabled="savingConfig">
          {{ savingConfig ? '저장 중...' : '설정 저장' }}
        </button>
      </div>
    </div>

    <div class="kanban-board">
      <div
        v-for="col in columns"
        :key="col.id"
        class="kanban-column"
        :class="{ 'drag-over': dragOverColumn === col.id }"
        @dragover.prevent="onDragOver(col.id)"
        @dragleave="onDragLeave"
        @drop="onDrop(col.id)"
      >
        <div class="column-header" :style="{ borderColor: col.color }">
          <span class="col-dot" :style="{ background: col.color }"></span>
          <span class="col-title">{{ col.title }}</span>
          <span class="col-count">{{ getColumnCards(col.id).length }}</span>
        </div>

        <div class="column-body">
          <div
            v-for="card in getColumnCards(col.id)"
            :key="card.id"
            class="kanban-card"
            :class="{ dragging: dragCardId === card.id }"
            draggable="true"
            @dragstart="onDragStart(card.id)"
            @dragend="onDragEnd"
          >
            <div class="card-main">
              <div class="card-content">
                <div class="card-title-row">
                  <span class="card-code">{{ card.code || '(코드 없음)' }}</span>
                  <span v-if="card.keyword" class="card-keyword">{{ card.keyword }}</span>
                </div>
                <div class="card-msg">{{ card.msg }}</div>
                <div class="card-meta">
                  {{ card.room }}<template v-if="card.sender"> · {{ card.sender }}</template>
                  <template v-if="card.time"> · {{ card.time }}</template>
                </div>
                <div v-if="card.memo" class="card-note">{{ card.memo }}</div>
                <div class="card-date">{{ formatDate(card.createdAt) }}</div>
              </div>
              <div class="card-actions">
                <button class="card-btn" @click.stop="toggleNote(card)" title="메모">📝</button>
                <button
                  v-if="getNextColumn(col.id)"
                  class="card-btn move-btn"
                  @click.stop="moveCard(card, getNextColumn(col.id))"
                  title="다음 단계로"
                >→</button>
                <button class="card-btn delete-btn" @click.stop="deleteCard(card.id)" title="삭제">×</button>
              </div>
            </div>
            <div v-if="showNoteCardId === card.id" class="note-area">
              <textarea
                v-model="card.memo"
                class="note-input"
                rows="2"
                placeholder="메모를 입력하세요..."
                @blur="saveNote(card)"
                @keydown.enter.exact.prevent="saveNote(card)"
              ></textarea>
            </div>
          </div>

          <div class="add-card-area">
            <input
              v-model="newCardTitles[col.id]"
              :placeholder="col.placeholder"
              class="add-card-input"
              @keydown.enter="addCard(col.id)"
            />
            <button
              v-if="newCardTitles[col.id]?.trim()"
              class="add-card-btn"
              @click="addCard(col.id)"
            >+</button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue'
import SideMenu from './components/SideMenu.vue'

const API = '/api/kakao_hook'
const CONFIG_API = '/api/kakao_hook?config=1'

const columns = [
  { id: 'pending', title: '대기', color: '#f59e0b', placeholder: '+ 상품코드 입력 후 Enter' },
  { id: 'doing', title: '진행 중', color: '#3b82f6', placeholder: '+ 진행 중인 코드' },
  { id: 'done', title: '완료', color: '#10b981', placeholder: '+ 완료된 코드' }
]

const allCards = ref([])
const loading = ref(false)
const showLeftMenu = ref(false)
const toast = ref('')
const searchQuery = ref('')
const newCardTitles = ref({ pending: '', doing: '', done: '' })

const dragCardId = ref(null)
const dragOverColumn = ref(null)
const showNoteCardId = ref(null)

const showSettings = ref(false)
const cfgEnabled = ref(true)
const cfgRooms = ref('')
const cfgKeywords = ref('')
const savingConfig = ref(false)

let autoTimer = null
let toastTimer = null

const sortedCards = computed(() => {
  let result = allCards.value
  const q = searchQuery.value.trim().toLowerCase()
  if (q) {
    result = result.filter(c =>
      (c.code || '').toLowerCase().includes(q) ||
      (c.msg || '').toLowerCase().includes(q) ||
      (c.room || '').toLowerCase().includes(q) ||
      (c.sender || '').toLowerCase().includes(q) ||
      (c.keyword || '').toLowerCase().includes(q) ||
      (c.memo || '').toLowerCase().includes(q)
    )
  }
  const order = { pending: 0, doing: 1, done: 2 }
  return result.slice().sort((a, b) => {
    if (a.status !== b.status) return (order[a.status] || 0) - (order[b.status] || 0)
    return (a.position || 0) - (b.position || 0)
  })
})

function getColumnCards(colId) {
  return sortedCards.value.filter(c => c.status === colId)
}

function getNextColumn(currentId) {
  const idx = columns.findIndex(c => c.id === currentId)
  return idx < columns.length - 1 ? columns[idx + 1].id : null
}

function formatDate(dateStr) {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  const month = d.getMonth() + 1
  const day = d.getDate()
  const hours = String(d.getHours()).padStart(2, '0')
  const minutes = String(d.getMinutes()).padStart(2, '0')
  return `${month}/${day} ${hours}:${minutes}`
}

function showToast(msg) {
  toast.value = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 2200)
}

async function loadCards() {
  loading.value = true
  try {
    const res = await fetch(API, { cache: 'no-store' })
    const data = await res.json()
    if (!data.success) throw new Error(data.message || '조회 실패')
    allCards.value = data.data || []
  } catch (e) {
    showToast('로딩 실패: ' + e.message)
  } finally {
    loading.value = false
  }
}

async function loadConfig() {
  try {
    const res = await fetch(CONFIG_API, { cache: 'no-store' })
    const data = await res.json()
    if (!data.success) return
    cfgEnabled.value = !!data.data.enabled
    cfgRooms.value = (data.data.rooms || []).join(', ')
    cfgKeywords.value = (data.data.keywords || []).join(', ')
  } catch (e) { /* 설정 조회 실패는 무시 */ }
}

async function saveConfig() {
  savingConfig.value = true
  try {
    const rooms = cfgRooms.value.split(',').map(s => s.trim()).filter(Boolean)
    const keywords = cfgKeywords.value.split(',').map(s => s.trim()).filter(Boolean)
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'config', enabled: cfgEnabled.value, rooms, keywords })
    })
    const data = await res.json()
    if (!data.success) throw new Error(data.message || '저장 실패')
    cfgRooms.value = (data.data.rooms || []).join(', ')
    cfgKeywords.value = (data.data.keywords || []).join(', ')
    showToast('설정 저장 완료 (봇은 최대 10분 내 반영)')
  } catch (e) {
    showToast('저장 실패: ' + e.message)
  } finally {
    savingConfig.value = false
  }
}

function toggleSettings() {
  showSettings.value = !showSettings.value
  if (showSettings.value) loadConfig()
}

async function addCard(status) {
  const title = (newCardTitles.value[status] || '').trim()
  if (!title) return
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', code: title, status })
    })
    const data = await res.json()
    if (!data.success) throw new Error(data.message || '추가 실패')
    newCardTitles.value[status] = ''
    await loadCards()
    showToast('추가되었습니다.')
  } catch (e) {
    showToast('추가 실패: ' + e.message)
  }
}

async function updateCard(card, patch) {
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update', id: card.id, ...patch })
    })
    const data = await res.json()
    if (!data.success) throw new Error(data.message || '수정 실패')
    return true
  } catch (e) {
    showToast('수정 실패: ' + e.message)
    return false
  }
}

async function moveCard(card, newStatus) {
  if (!newStatus) return
  const prev = card.status
  card.status = newStatus
  const ok = await updateCard(card, { status: newStatus })
  if (!ok) { card.status = prev; return }
  await loadCards()
}

async function deleteCard(id) {
  if (!confirm('이 카드를 삭제할까요?')) return
  try {
    const res = await fetch(API + '?id=' + encodeURIComponent(id), { method: 'DELETE' })
    const data = await res.json()
    if (!data.success) throw new Error(data.message || '삭제 실패')
    allCards.value = allCards.value.filter(c => c.id !== id)
    showToast('삭제되었습니다.')
  } catch (e) {
    showToast('삭제 실패: ' + e.message)
  }
}

function toggleNote(card) {
  if (showNoteCardId.value === card.id) {
    saveNote(card)
    showNoteCardId.value = null
  } else {
    showNoteCardId.value = card.id
  }
}

async function saveNote(card) {
  const ok = await updateCard(card, { memo: card.memo || '' })
  if (ok) showToast('메모가 저장되었습니다.')
  showNoteCardId.value = null
}

function onDragStart(cardId) { dragCardId.value = cardId }
function onDragOver(colId) { dragOverColumn.value = colId }
function onDragLeave() { dragOverColumn.value = null }
function onDrop(colId) {
  dragOverColumn.value = null
  if (!dragCardId.value) return
  const card = allCards.value.find(c => c.id === dragCardId.value)
  if (card && card.status !== colId) moveCard(card, colId)
  dragCardId.value = null
}
function onDragEnd() { dragCardId.value = null; dragOverColumn.value = null }

onMounted(() => {
  loadCards()
  loadConfig()
  autoTimer = setInterval(() => loadCards(), 15000)
})

onUnmounted(() => {
  clearInterval(autoTimer)
  clearTimeout(toastTimer)
})
</script>

<style scoped>
.kanban-app {
  padding: 20px;
  max-width: 1400px;
  margin: 0 auto;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}
.kanban-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
  flex-wrap: wrap;
  gap: 10px;
}
.kanban-header h1 { margin: 0; font-size: 1.5rem; }
.header-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.search-box {
  display: flex; align-items: center;
  background: #f3f4f6; border: 1px solid #d1d5db;
  border-radius: 8px; padding: 0 8px;
}
.search-box:focus-within { border-color: #3b82f6; background: white; }
.search-input {
  border: none; background: transparent; padding: 6px 8px;
  font-size: 13px; outline: none; width: 200px; color: #1f2937; font-family: inherit;
}
.search-clear { background: none; border: none; cursor: pointer; font-size: 16px; color: #9ca3af; }
.card-count { font-size: 12px; color: #6b7280; }
.refresh-btn {
  padding: 6px 14px; background: #3b82f6; color: white;
  border: none; border-radius: 6px; cursor: pointer; font-size: 14px;
}
.refresh-btn:disabled { opacity: 0.5; }

.settings-panel {
  background: #f8fafc; border: 1px solid #e5e7eb; border-radius: 12px;
  padding: 16px; margin-bottom: 20px;
}
.settings-desc { margin: 0 0 12px; font-size: 13px; color: #6b7280; line-height: 1.5; }
.settings-row { display: flex; align-items: center; gap: 8px; font-size: 14px; margin-bottom: 12px; }
.settings-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; font-size: 13px; color: #374151; }
.settings-field input {
  padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 8px;
  font-size: 14px; font-family: inherit; outline: none;
}
.settings-field input:focus { border-color: #3b82f6; }
.settings-actions { display: flex; justify-content: flex-end; }
.save-btn {
  padding: 8px 16px; background: #10b981; color: white; border: none;
  border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600;
}
.save-btn:disabled { opacity: 0.5; }

.kanban-board {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
  align-items: start;
}
.kanban-column { background: #f9fafb; border-radius: 12px; min-height: 300px; }
.kanban-column.drag-over { background: #e0e7ff; }
.column-header {
  display: flex; align-items: center; gap: 8px;
  padding: 14px 16px; border-bottom: 3px solid;
  font-weight: 600; font-size: 14px;
}
.col-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.col-title { flex: 1; }
.col-count {
  background: #e5e7eb; color: #6b7280; font-size: 12px;
  padding: 2px 8px; border-radius: 10px; font-weight: 500;
}
.column-body { padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.kanban-card {
  background: white; border: 1px solid #e5e7eb; border-radius: 8px;
  padding: 10px 12px; cursor: grab; display: flex; flex-direction: column; gap: 6px;
}
.kanban-card:hover { box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
.kanban-card.dragging { opacity: 0.4; }
.card-main { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.card-content { flex: 1; min-width: 0; }
.card-title-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.card-code { font-size: 15px; font-weight: 700; color: #111827; }
.card-keyword {
  font-size: 11px; font-weight: 600; color: #b45309;
  background: #fef3c7; border-radius: 999px; padding: 2px 8px;
}
.card-msg {
  font-size: 13px; color: #374151; line-height: 1.45; margin-top: 4px;
  white-space: pre-wrap; word-break: break-word;
  max-height: 120px; overflow: hidden;
}
.card-meta { font-size: 11px; color: #6b7280; margin-top: 6px; }
.card-note {
  font-size: 12px; color: #3b82f6; line-height: 1.4; margin-top: 4px;
  background: #eff6ff; padding: 4px 8px; border-radius: 4px;
}
.card-date { font-size: 11px; color: #9ca3af; margin-top: 4px; }
.card-actions { display: flex; gap: 2px; opacity: 0; transition: opacity 0.15s; }
.kanban-card:hover .card-actions { opacity: 1; }
.card-btn {
  background: none; border: none; cursor: pointer; font-size: 15px;
  padding: 2px 5px; border-radius: 4px; color: #9ca3af; line-height: 1;
}
.card-btn:hover { background: #f3f4f6; color: #374151; }
.delete-btn:hover { background: #fee2e2; color: #dc2626; }
.note-area { margin-top: 6px; padding-top: 6px; border-top: 1px solid #e5e7eb; }
.note-input {
  width: 100%; border: 1px solid #e5e7eb; border-radius: 6px;
  padding: 6px 8px; font-size: 12px; font-family: inherit;
  resize: vertical; min-height: 34px; outline: none; color: #6b7280; background: #f9fafb;
}
.note-input:focus { border-color: #3b82f6; background: white; }
.add-card-area { display: flex; gap: 4px; padding: 4px; }
.add-card-input {
  flex: 1; border: 1px dashed #d1d5db; border-radius: 6px;
  padding: 8px 10px; font-size: 13px; outline: none; background: transparent;
}
.add-card-input:focus { border-color: #3b82f6; border-style: solid; }
.add-card-btn {
  width: 32px; height: 32px; background: #3b82f6; color: white;
  border: none; border-radius: 6px; cursor: pointer; font-size: 18px;
  display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 2px;
}
.toast {
  position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
  background: #1f2937; color: white; padding: 10px 20px;
  border-radius: 8px; font-size: 14px; z-index: 9999;
}
@media (max-width: 768px) {
  .kanban-board { grid-template-columns: 1fr; }
  .search-input { width: 130px; }
}
</style>

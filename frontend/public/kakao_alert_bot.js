// ======================================================================
//  카카오톡 키워드 감지 → 서버 전송 봇 (메신저봇R API2 방식)
//  이 파일: https://item.sonfishing.co.kr/kakao_alert_bot.js
//  버전: v5.7 (2026-12-01, 키워드 훅 — 방/키워드 조건 시 /api/kakao_hook 호출로 상품코드 자동 접수, 설정은 '품절 접수' 페이지) — ..방이름 / ..설정 답변에 버전이 표시됨
//
//  서버 설정: https://item.sonfishing.co.kr/kakao_alert 페이지의 "⚙️ 설정"
//             (방이름 + 검색키워드 쌍을 여러 개 등록 가능, 최대 10분 내 반영)
//             방 이름이 발신자 이름으로 오는 경우 규칙의 "채널ID"에
//             ..방이름 답변의 채널ID를 붙여넣으면 ID로 정확히 매칭됨
//  채팅방 명령어:
//    ..설정     → 현재 적용 중인 규칙 확인
//    ..방이름   → 봇이 받은 방 이름과 규칙 일치 여부 확인 (알림이 안 올 때)
//    ..방목록   → 봇이 아는 방 목록과 이 방의 실제 이름 확인 (방 이름이 발신자로 나올 때)
//    ..새로고침 → 서버 설정을 즉시 다시 받아 적용 (10분 주기와 무관)
//    ..핑       → 봇 → 서버 전송 연결 테스트
//  서버 설정이 없으면 아래 로컬 기본값을 사용합니다.
//  (주: 레거시 API 체크는 해제하고 사용 — API2 전용 스크립트)
// ======================================================================

var bot = BotManager.getCurrentBot();

/* ===== 스크립트 버전 (..방이름 / ..설정 답변에 표시) ===== */
var VERSION = "v5.7 (2026-12-01, 키워드 훅)";

/* ============ 로컬 기본값 (서버 설정이 없을 때 사용) ============ */
var TARGET_ROOM  = "우리방이름";                  // 감시할 채팅방 이름 (정확히 일치)
var KEYWORDS     = ["공지", "긴급", "모집"];      // 검색할 단어
var API_URL      = "https://item.sonfishing.co.kr/api/kakao_alert";  // 메시지 전송
var CONFIG_URL   = "https://item.sonfishing.co.kr/api/kakao_config"; // 설정 조회
var HOOK_URL     = "https://item.sonfishing.co.kr/api/kakao_hook";   // 키워드 훅 (상품코드 추출 → 품절 접수)
var CONFIG_TTL   = 10 * 60 * 1000;                // 설정 자동 재조회 간격 (10분)
var NOTIFY       = false;                         // 감지 시 방에 알림 여부
/* ================================================================ */

var cfg = { rules: [], fetchedAt: 0, debugLog: false, loadedOnce: false, lastError: "", nextRetryAt: 0, hook: { enabled: false, rooms: [], keywords: [] } };
// rules: [{ room: "방이름", channelId: "채널ID", keywords: ["키워드", ...] }, ...]
// debugLog: true면 감시 규칙에 없는 방의 메시지도 서버로 전송 (진단용)
// loadedOnce: 서버 설정을 한 번이라도 성공적으로 받았는지
// lastError: 마지막 설정 조회 실패 원인 (..설정 답변에 표시)
// nextRetryAt: 조회 실패 시 다음 재시도 시각 (실패 직후 10분 대기 대신 60초 후 재시도)

/* ===== 알림 직접 감시 (카카오톡 채널/플러스친구 등 MESSAGE로 안 오는 알림 대응) ===== */
var notiLog = [];                 // 최근 com.kakao.talk 알림 (진단용, ..알림 명령어로 확인)
var NOTI_LOG_MAX = 5;
var lastMsgRoomAt = {};           // 방별 마지막 MESSAGE 이벤트 시각 (알림 중복 전송 방지)
var lastMsgChannelAt = {};        // 채널ID별 마지막 MESSAGE 이벤트 시각 (알림 중복 전송 방지)
var lastMsgTextAt = {};           // 본문별 마지막 MESSAGE 이벤트 시각 (그룹방 알림 중복 방지)

function safeLog(msg) {
  try { Log.d("kakao_alert", msg); } catch (e) {}
}

/* ===== 엔진 호환 (Rhino 0.7.39a 이하 / GraalJS 0.7.41a 이상) ===== */
// Java 클래스 얻기: GraalJS는 Java.type, Rhino는 Packages
function JC(name) {
  try { if (typeof Java !== "undefined" && Java.type) return Java.type(name); } catch (e) {}
  try {
    var parts = name.split("."), p = Packages;
    for (var i = 0; i < parts.length; i++) p = p[parts[i]];
    return p;
  } catch (e2) { return null; }
}

// 백그라운드 실행: 가능하면 Java Thread, 아니면 setTimeout
var _ThreadClass = null, _threadChecked = false;
function runAsync(fn) {
  if (!_threadChecked) {
    _threadChecked = true;
    try { _ThreadClass = JC("java.lang.Thread"); } catch (e) { _ThreadClass = null; }
  }
  if (_ThreadClass) {
    try { new _ThreadClass(fn).start(); return; } catch (e2) {}
  }
  try { setTimeout(fn, 0); return; } catch (e3) {}
  try { fn(); } catch (e4) { safeLog("비동기 실행 실패: " + e4); }
}

// 날짜 포맷: Java SimpleDateFormat, 실패 시 JS로 폴백
function fmtDate(ms) {
  try {
    var SDF = JC("java.text.SimpleDateFormat");
    if (SDF) return new SDF("yyyy-MM-dd HH:mm:ss").format(new (JC("java.util.Date"))(ms));
  } catch (e) {}
  var d = new Date(ms);
  var p = function (n) { return (n < 10 ? "0" : "") + n; };
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " "
    + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}

function now() {
  return fmtDate(Date.now());
}

function fmtTime(ms) {
  return fmtDate(ms);
}

/* ===== 순수 Java HTTP (Jsoup 의존 없음 — 버전 업데이트에 안전) ===== */
function httpGet(url) {
  var URLc = JC("java.net.URL");
  if (!URLc) return httpGetViaApp(url);
  try {
    var conn = new URLc(url).openConnection();
    conn.setConnectTimeout(10000);
    conn.setReadTimeout(10000);
    conn.setRequestMethod("GET");
    var br = new (JC("java.io.BufferedReader"))(new (JC("java.io.InputStreamReader"))(conn.getInputStream(), "UTF-8"));
    var line, out = [];
    while ((line = br.readLine()) != null) out.push(line);
    br.close();
    conn.disconnect();
    return out.join("\n");
  } catch (e) {
    safeLog("java GET 실패 → Http 폴백: " + e);
    return httpGetViaApp(url);   // GET은 중복 호출해도 안전하므로 폴백
  }
}

// 앱 제공 Http API 폴백 (GraalJS에서 Java 접근이 막힌 경우)
function httpGetViaApp(url) {
  if (typeof Http !== "undefined") {
    try {
      if (Http.fetchSync) {
        var res = Http.fetchSync({ url: url, method: "GET", timeout: 10000 });
        return String((res && (res.body !== undefined ? res.body : (res.text !== undefined ? res.text : res))) || "");
      }
      if (Http.requestSync) {
        return String(Http.requestSync(url).text());
      }
    } catch (e) { throw new Error("Http 조회 실패: " + e); }
  }
  throw new Error("HTTP GET 불가 (java/Http 모두 사용 불가)");
}

function httpPost(url, jsonBody) {
  var URLc = JC("java.net.URL");
  if (!URLc) return httpPostViaApp(url, jsonBody);
  var conn = new URLc(url).openConnection();
  conn.setConnectTimeout(10000);
  conn.setReadTimeout(10000);
  conn.setRequestMethod("POST");
  conn.setDoOutput(true);
  conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
  var os = conn.getOutputStream();
  os.write(new (JC("java.lang.String"))(jsonBody).getBytes("UTF-8"));
  os.close();
  conn.getResponseCode(); // 전송 완료 확인
  conn.disconnect();
}

// 앱 제공 Http API 폴백 (GraalJS에서 Java 접근이 막힌 경우)
function httpPostViaApp(url, jsonBody) {
  if (typeof Http !== "undefined") {
    try {
      if (Http.fetchSync) {
        Http.fetchSync({
          url: url, method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: jsonBody, timeout: 10000
        });
        return;
      }
      if (Http.requestSync) {
        Http.requestSync({
          url: url, method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: jsonBody, timeout: 10000
        });
        return;
      }
    } catch (e) { throw new Error("Http 전송 실패: " + e); }
  }
  throw new Error("HTTP POST 불가 (java/Http 모두 사용 불가)");
}
/* ================================================================ */

function fetchConfig() {
  try {
    var body = httpGet(CONFIG_URL);
    var data = JSON.parse(body);
    if (data && data.success && data.data) {
      var d = data.data;
      var rules = [];
      if (d.rules instanceof Array) {
        for (var i = 0; i < d.rules.length; i++) {
          var r = d.rules[i] || {};
          var kws = [];
          var rk = (r.keywords instanceof Array ? r.keywords : []);
          for (var j = 0; j < rk.length; j++) {
            var k = String(rk[j]).trim();
            if (k.length > 0) kws.push(k);
          }
          rules.push({
            room: String(r.room || "").trim(),
            channelId: String(r.channelId || "").trim(),  // 채널ID 규칙은 이름 대신 ID로 매칭
            keywords: kws
          });
        }
      } else if (typeof d.room === "string" || d.keywords instanceof Array) {
        // 이전 단일 설정 형식 대비
        var old = [];
        var ok = (d.keywords instanceof Array ? d.keywords : []);
        for (var m = 0; m < ok.length; m++) {
          var s = String(ok[m]).trim();
          if (s.length > 0) old.push(s);
        }
        rules.push({ room: String(d.room || "").trim(), keywords: old });
      }
      var hk = d.hook || {};
      cfg = {
        rules: rules,
        fetchedAt: Date.now(),
        debugLog: !!(d && d.debugLog),
        loadedOnce: true,
        lastError: "",
        nextRetryAt: 0,
        hook: {
          enabled: hk.enabled !== false,
          rooms: (hk.rooms instanceof Array ? hk.rooms : []),
          keywords: (hk.keywords instanceof Array ? hk.keywords : [])
        }
      };
      safeLog("서버 설정 로드 - 규칙 " + rules.length + "개");
      return;
    }
    cfg.fetchedAt = Date.now();
    cfg.lastError = "서버 응답에 success/data 없음";
    cfg.nextRetryAt = Date.now() + 60 * 1000;
  } catch (e) {
    safeLog("설정 조회 실패: " + e);
    cfg.fetchedAt = Date.now();
    cfg.lastError = String(e);
    cfg.nextRetryAt = Date.now() + 60 * 1000; // 60초 후 자동 재시도
  }
}

function ensureConfig() {
  if (cfg.loadedOnce && Date.now() - cfg.fetchedAt <= CONFIG_TTL) return;
  if (!cfg.loadedOnce && Date.now() < cfg.nextRetryAt) return; // 실패 직후 과도한 재시도 방지
  cfg.fetchedAt = Date.now(); // 완료 전 중복 조회 방지
  runAsync(function () { fetchConfig(); });
}

// 서버 설정을 아직 못 받았으면 백그라운드로 받은 뒤 콜백 실행, 받았으면 즉시 실행
// (메인 스레드를 HTTP로막지 않기 — ..새로고침/..핑과 동일한 스레드 패턴)
function withConfig(cb) {
  if (cfg.loadedOnce) { cb(); return; }
  runAsync(function () {
    fetchConfig();
    cb();
  });
}

// 이 방에 맞는 규칙 찾기 → { room: 웹 표시용 방이름, keywords: [...] } 또는 null
// 매칭 규칙:
//   - 규칙에 channelId(채널ID) 있음 → 봇이 받은 channelId와 일치할 때만 (방 이름 문자열이 틀려도OK)
//   - channelId 없음 → 규칙의 방 이름과 봇이 받은 방 이름이 일치할 때
function matchRule(name, channelId) {
  var id = (channelId === undefined || channelId === null) ? "" : String(channelId);
  if (!cfg.rules.length) {              // 서버 설정 없음 → 로컬 기본값
    return name === TARGET_ROOM ? { room: TARGET_ROOM, keywords: KEYWORDS } : null;
  }

  // 1차: 채널ID 규칙 우선 — ID로 잡히면 방 이름 문자열 오류와 무관하게 확정이므로
  //       같은 방에 걸리는 이름 규칙은 무시 (이름이 발신자 이름으로 오는 문제 우회)
  if (id !== "") {
    var idHit = false, idLabel = "", idKws = [];
    for (var a = 0; a < cfg.rules.length; a++) {
      var ra = cfg.rules[a];
      if (ra.channelId && ra.channelId === id) {
        idHit = true;
        if (!idLabel && ra.room) idLabel = ra.room;
        idKws = idKws.concat(ra.keywords);
      }
    }
    if (idHit) {
      if (!idLabel) idLabel = name;
      return { room: idLabel, keywords: idKws.length ? idKws : KEYWORDS };
    }
  }

  // 2차: 채널ID로 안 잡힌 방은 규칙의 방 이름과 봇이 받은 방 이름 일치로 매칭
  var hit = [], label = "", matched = false;
  for (var i = 0; i < cfg.rules.length; i++) {
    var r = cfg.rules[i];
    if (r.channelId) continue;         // 채널ID 규칙은 ID가 맞아야만 적용
    var roomOk = (r.room === name) || (r.room === "" && name === TARGET_ROOM);
    if (roomOk) {
      matched = true;
      if (!label && r.room) label = r.room;
      hit = hit.concat(r.keywords);
    }
  }
  if (!matched) return null;            // 규칙에 없는 방은 감시 안함
  if (!label) label = name;             // 표시용 방이름이 규칙에 없으면 받은 이름 사용
  return { room: label, keywords: hit.length ? hit : KEYWORDS }; // 키워드 비면 로컬 기본값
}

function matchKeywords(text, kws) {     // 주어진 키워드 중 메시지에 포함된 것 전체 반환
  var hit = [];
  for (var i = 0; i < kws.length; i++)
    if (text.indexOf(kws[i]) !== -1) hit.push(kws[i]);
  return hit;
}

/* ===== 키워드 훅 (품절 접수) ===== */
// 방/키워드 조건이 맞으면 매칭된 키워드 배열 반환, 아니면 null
function hookKeywordsFor(room, text) {
  var h = cfg.hook;
  if (!h || !h.enabled) return null;
  var rooms = h.rooms || [], kws = h.keywords || [];
  if (rooms.length) {
    var roomOk = false;
    for (var i = 0; i < rooms.length; i++) {
      if (String(rooms[i]) === String(room)) { roomOk = true; break; }
    }
    if (!roomOk) return null;
  }
  if (!kws.length) return null;          // 키워드가 없으면 훅 안 함
  var hits = matchKeywords(String(text), kws);
  return hits.length ? hits : null;
}

// 훅 전송 (상품코드 추출은 서버에서 수행)
function sendHook(room, sender, text, timeStr, channelId) {
  var hits = hookKeywordsFor(room, text);
  if (!hits) return;
  var payload = {
    room: String(room),
    sender: String(sender),
    msg: String(text),
    time: String(timeStr || now()),
    keyword: hits.join(", "),
    channelId: String(channelId || "")
  };
  runAsync(function () {
    try { httpPost(HOOK_URL, JSON.stringify(payload)); }
    catch (e) { safeLog("훅 전송 실패: " + e); }
  });
}

/* ===== 실제 방 이름 변환 (채널ID → BotManager.getRooms()의 방 이름) ===== */
// 알림 파싱이 방 이름 대신 발신자 이름을 주는 경우가 있어, 봇이 아는 방 목록에서
// 채널ID로 실제 방 이름을 찾아 표시용으로 사용합니다. 못 찾으면 기존 값으로 유지.
var roomNameMap = null;               // { 채널ID: 실제방이름 }
var roomNameMapAt = 0;
var ROOM_MAP_TTL = 10 * 60 * 1000;    // 10분마다 재조회

function buildRoomNameMap() {
  try {
    var rooms = BotManager.getRooms();   // 메시지 전송 가능한 방의 Room[] (없으면 빈 배열)
    var map = {};
    var count = 0;
    for (var i = 0; i < rooms.length; i++) {
      var r = rooms[i];
      var id = "", nm = "";
      try { id = (r !== null && r.id !== undefined && r.id !== null) ? String(r.id) : ""; } catch (e1) {}
      try { nm = (r !== null && r.name !== undefined && r.name !== null) ? String(r.name) : ""; } catch (e2) {}
      if (!nm) { try { nm = String(r); } catch (e3) {} }   // Room이 문자열이면 그 자체가 이름
      if (id && nm && nm !== "undefined") { map[id] = nm; count++; }
    }
    roomNameMap = map;
    roomNameMapAt = Date.now();
    safeLog("방 이름 맵 갱신: 전체 " + rooms.length + "개 중 ID 매칭 " + count + "개");
  } catch (e) {
    safeLog("getRooms 실패: " + e);
    roomNameMap = roomNameMap || {};
    roomNameMapAt = Date.now();
  }
}

function resolveRoomName(channelId) {  // 채널ID → 실제 방 이름 (없으면 "")
  var id = (channelId === undefined || channelId === null) ? "" : String(channelId);
  if (!id) return "";
  if (!roomNameMap || Date.now() - roomNameMapAt > ROOM_MAP_TTL) buildRoomNameMap();
  return roomNameMap[id] || "";
}

// 진단용: msg 객체의 후보 필드를 안전하게 읽어 "이름=값" 형태로 반환
function probeMsgFields(msg) {
  var names = ["channelId", "chatId", "roomId", "msgId", "logId", "packageName", "isDebugRoom", "isGroupChat", "room"];
  var out = [];
  for (var i = 0; i < names.length; i++) {
    var k = names[i], v;
    try { v = msg[k]; } catch (e) { v = "(오류)"; }
    out.push(k + "=" + (v === undefined ? "(없음)" : (v === null ? "null" : String(v))));
  }
  return out.join(", ");
}

// 진단용: msg 객체에서 실제로 열거되는 속성 이름 목록 (파서가 무엇을 주는지 확인)
function listMsgKeys(msg) {
  var keys = [];
  try {
    for (var k in msg) { keys.push(k); if (keys.length >= 30) break; }
  } catch (e) { return "(열거 오류: " + e + ")"; }
  return keys.length ? keys.join(",") : "(열거 가능한 속성 없음)";
}

function postToServer(payload) {        // 실패해도 앱이 죽지 않도록 try/catch
  try {
    httpPost(API_URL, JSON.stringify(payload));
    safeLog("서버 전송 완료");
  } catch (e) {
    safeLog("서버 전송 실패: " + e);
  }
}

function describeConfig() {
  var lines = ["[현재 설정] 스크립트: " + VERSION];
  if (cfg.rules.length) {
    for (var i = 0; i < cfg.rules.length; i++) {
      var r = cfg.rules[i];
      lines.push((i + 1) + ") 방: " + (r.room || (TARGET_ROOM + " (기본값)"))
        + (r.channelId ? " | 채널ID: " + r.channelId : "")
        + " | 키워드: "
        + (r.keywords.length ? r.keywords.join(", ") : (KEYWORDS.join(", ") + " (기본값)")));
    }
    lines.push("(서버 규칙 " + cfg.rules.length + "개 적용 중)");
  } else {
    lines.push("서버 규칙 없음 → 스크립트 기본값");
    lines.push("1) 방: " + TARGET_ROOM + " | 키워드: " + KEYWORDS.join(", "));
  }
  lines.push("미등록 방 로그: " + (cfg.debugLog ? "ON (미감시로그로 웹 전송 중)" : "OFF"));
  var hkc = cfg.hook || {};
  lines.push("키워드 훅: " + (hkc.enabled
    ? "ON (방: " + ((hkc.rooms && hkc.rooms.length) ? hkc.rooms.join(", ") : "모든 방")
      + " / 키워드: " + ((hkc.keywords && hkc.keywords.length) ? hkc.keywords.join(", ") : "(없음 → 동작 안 함)") + ")"
    : "OFF"));
  lines.push("마지막 설정 조회: " + (cfg.fetchedAt ? fmtTime(cfg.fetchedAt) : "미조회")
    + (cfg.loadedOnce ? " (성공)" : " (서버 설정 미수신)"));
  if (cfg.lastError) lines.push("조회 오류: " + cfg.lastError);
  lines.push("(..새로고침 으로 즉시 재조회 가능)");
  return lines.join("\n");
}

function onMessage(msg) {
  var content = msg.content;
  if (!content) return;                                  // 이미지 등 빈 내용 제외
  lastMsgRoomAt[String(msg.room)] = Date.now();          // 알림 브리지 중복 방지용 기록
  if (msg.channelId !== undefined && msg.channelId !== null && String(msg.channelId) !== "") {
    lastMsgChannelAt[String(msg.channelId)] = Date.now();
  }
  lastMsgTextAt[String(content).substring(0, 30)] = Date.now();

  // 채팅방 관리 명령어 (모든 방에서 동작)
  if (content === "..알림") {
    var nout = ["[최근 카카오톡 알림 " + notiLog.length + "건]"];
    for (var ni = notiLog.length - 1; ni >= 0; ni--) {
      var nn = notiLog[ni];
      nout.push("#" + (notiLog.length - ni) + " " + fmtTime(nn.at)
        + " chan=[" + nn.chan + "] tag=[" + nn.tag + "] tagCid=[" + nn.tagCid + "] flags=" + nn.flags);
      nout.push("  title=[" + cut(nn.title, 60) + "] hidden=[" + cut(nn.hidden, 60) + "] sub=[" + cut(nn.sub, 60) + "]");
      nout.push("  text=[" + cut(nn.text, 120) + "]");
      nout.push("  big=[" + cut(nn.big, 120) + "]");
      nout.push("  info=[" + cut(nn.info, 60) + "] summary=[" + cut(nn.summary, 60) + "]");
      nout.push("  template=[" + cut(nn.template, 60) + "] style=[" + cut(nn.style, 60) + "]");
      nout.push("  keys=" + cut(nn.keys, 200));
    }
    if (!notiLog.length) nout.push("(기록 없음 — 알림이 오면 자동 기록됩니다)");
    msg.reply(nout.join("\n"));
    return;
  }
  if (content === "..새로고침") {
    runAsync(function () {
      try {
        fetchConfig();                                   // 즉시 재조회
        msg.reply("[새로고침 완료] 규칙 " + cfg.rules.length + "개 적용"
          + (cfg.rules.length ? "" : " (없음 → 스크립트 기본값)"));
      } catch (e) {
        safeLog("새로고침 실패: " + e);
        msg.reply("[새로고침 실패] " + e);
      }
    });
    return;
  }
  if (content === "..설정") {
    withConfig(function () { msg.reply(describeConfig()); });  // 서버 설정 미수신이면 받은 뒤 답장
    return;
  }

  // 미등록 방 로그 상태 확인 (켜고 끄는 건 웹 설정창에서)
  if (content === "..미감시로그") {
    withConfig(function () {                        // 서버 설정 미수신이면 받은 뒤 답장
      msg.reply("[미감시로그] " + (cfg.debugLog ? "ON" : "OFF")
        + (cfg.debugLog
          ? "\n규칙에 없는 방의 메시지도 웹 kakao_alert에 '미감시로그' 키워드로 표시 중"
          : "\n켜기: 웹 kakao_alert → ⚙️ 설정 → 체크 → 저장 → ..새로고침"));
    });
    return;
  }

  // 방 이름 확인: 이 방에서 입력하면 봇이 받은 방 이름/채널ID와 규칙 일치 여부를 알려줌
  if (content === "..방이름") {
    withConfig(function () {                        // 서버 규칙 미수신이면 받은 뒤 답장
      var cid = "";
      try { cid = String(msg.channelId); } catch (e) { cid = "(확인불가)"; }
      var m = matchRule(msg.room, msg.channelId);
      var realName = resolveRoomName(msg.channelId);
      var lines2 = ["[방 이름 확인] 스크립트: " + VERSION,
        "봇이 받은 방 이름(원본): [" + msg.room + "]",
        "실제 방 이름(getRooms): [" + (realName || "확인 못함") + "]",
        "채널ID: [" + cid + "] (타입: " + (typeof msg.channelId) + ")",
        "보낸 사람: [" + msg.author.name + "]",
        "대화 유형: " + (msg.isGroupChat ? "단체방" : "1:1 대화")
          + " (isGroupChat 원시값: " + String(msg.isGroupChat) + ")",
        "msg 원시필드: " + probeMsgFields(msg),
        "msg 속성목록: " + listMsgKeys(msg),
        "설정 조회: " + (cfg.loadedOnce ? "성공 (" + cfg.rules.length + "개 규칙)" : "실패/미수신")
          + (cfg.lastError ? " — " + cfg.lastError : "")];
      if (cfg.rules.length) {
        lines2.push("감시 규칙 표시이름: " + (m ? "[" + m.room + "] → O 감시 중" : "X → 감시 안함"));
        for (var n = 0; n < cfg.rules.length; n++) {
          var rr = cfg.rules[n];
          lines2.push("규칙 " + (n + 1) + ": [" + rr.room + "]"
            + (rr.channelId ? " (채널ID: " + rr.channelId + ")" : ""));
        }
        lines2.push("(채널ID 규칙은 설정창의 채널ID 칸에 위ID를 붙여넣어 등록)");
      } else {
        lines2.push("서버 규칙 없음 → 스크립트 기본값 방: [" + TARGET_ROOM + "]");
      }
      msg.reply(lines2.join("\n"));
    });
    return;
  }

  // 방 목록 진단: 봇이 아는 방(Room) 객체 구조와 실제 방 이름 목록을 알려줌
  // → Room 객체에 id/name 속성이 있는지, 채널ID로 실제 방 이름을 찾을 수 있는지 확인용
  if (content === "..방목록") {
    try {
      var rooms = BotManager.getRooms();
      var out = ["[방 목록] 총 " + rooms.length + "개 (메시지 전송 가능한 방)"];
      var lim = Math.min(rooms.length, 10);
      for (var ri = 0; ri < lim; ri++) {
        var rm = rooms[ri];
        var rId = "", rName = "", rRaw = "";
        try { rId = (rm && rm.id !== undefined && rm.id !== null) ? String(rm.id) : "(id 없음)"; } catch (eA) { rId = "(오류)"; }
        try { rName = (rm && rm.name !== undefined && rm.name !== null) ? String(rm.name) : "(name 없음)"; } catch (eB) { rName = "(오류)"; }
        try { rRaw = String(rm); } catch (eC2) { rRaw = "(toString 오류)"; }
        if (rName === "(name 없음)" && rRaw && rRaw !== "[object Object]") rName = rRaw + " (원본)";
        out.push((ri + 1) + ") name=[" + rName + "] id=[" + rId + "]");
      }
      if (rooms.length > lim) out.push("... 외 " + (rooms.length - lim) + "개");
      var curId = "";
      try { curId = String(msg.channelId); } catch (eC) {}
      out.push("이 방 채널ID: [" + curId + "] → 실제 이름: [" + (resolveRoomName(curId) || "못 찾음") + "]");
      out.push("(id와 채널ID가 같으면 방 이름 변환이 정상 동작)");
      msg.reply(out.join("\n"));
    } catch (e) {
      msg.reply("[방목록 오류] " + e);
    }
    return;
  }
  if (content === "..핑") {
    var pingPayload = {
      room: String(msg.room),
      sender: String(msg.author.name),
      msg: "[핑] 봇 → 서버 연결 테스트 (" + now() + ")",
      time: now(),
      keyword: "테스트"
    };
    runAsync(function () {
      try {
        httpPost(API_URL, JSON.stringify(pingPayload));
        msg.reply("[핑] 전송 완료 → 웹 kakao_alert 페이지에서 확인");
      } catch (e) {
        safeLog("핑 실패: " + e);
        msg.reply("[핑] 서버 전송 실패: " + e);
      }
    });
    return;
  }

  ensureConfig();                                    // TTL 지났으면 백그라운드 재조회

  // 키워드 훅 (규칙 매칭과 무관하게 방/키워드 조건이 맞으면 품절 접수로 전송)
  sendHook(String(msg.room), String(msg.author.name), String(content), now(), String(msg.channelId || ""));

  var rule = matchRule(msg.room, msg.channelId);     // 이 방에 맞는 규칙 (없으면 null)
  if (!rule) {
    // 진단용: 미등록 방 메시지도 서버로 전송 (웹 설정창의 "미등록 방 메시지 로그")
    if (cfg.debugLog) {
      var dbgPayload = {
        room: resolveRoomName(msg.channelId) || String(msg.room),  // 실제 방 이름 우선 (못 찾으면 원본)
        sender: String(msg.author.name),
        msg: String(content),
        time: now(),
        keyword: "미감시로그",
        channelId: String(msg.channelId || "")
      };
      runAsync(function () { postToServer(dbgPayload); });
    }
    return;                                          // 감시하지 않는 방이면 무시
  }

  var hits = matchKeywords(content, rule.keywords);
  if (hits.length === 0) return;                     // 키워드가 하나도 없으면 무시

  var payload = {
    room: resolveRoomName(msg.channelId) || String(rule.room),  // 실제 방 이름 우선 (못 찾으면 규칙의 표시이름)
    sender: String(msg.author.name),
    msg: String(content),
    time: now(),
    keyword: hits.join(", "),                         // 여러 키워드도 한 항목으로 합쳐 저장
    channelId: String(msg.channelId || "")            // 방 고유 ID (진단·규칙 등록용)
  };

  // 네트워크 전송은 별도 스레드 (메인 스레드 블록 방지)
  runAsync(function () { postToServer(payload); });

  if (NOTIFY) {
    try { msg.reply("[저장됨] 키워드 '" + payload.keyword + "' 감지"); } catch (e) {}
  }
}
/* ===== 알림 직접 감시 ===== */
// 카카오톡 채널(플러스친구)·일부 알림은 MESSAGE 이벤트로 오지 않으므로,
// 원시 알림(Event.NOTIFICATION_POSTED)에서 제목/본문을 읽어 같은 규칙으로 전송합니다.
function cut(s, n) {
  s = String(s === undefined ? "" : s);
  return s.length > n ? s.substring(0, n) + "…" : s;
}

function later(fn, ms) {
  try { setTimeout(fn, ms); return; } catch (e) {}
  try { runAsync(fn); return; } catch (e2) {}
  fn();
}

function readNoti(sbn) {
  var info = {
    pkg: "", title: "", text: "", sub: "", big: "", tag: "", chan: "", flags: 0, keys: "",
    hidden: "", info: "", summary: "", template: "", style: "", tagCid: "", at: Date.now()
  };
  try { info.pkg = String(sbn.getPackageName()); } catch (e) { return info; }
  var n = null;
  try { n = sbn.getNotification(); } catch (e2) {}
  if (!n) return info;
  try { info.tag = String(sbn.getTag()); } catch (e3) {}
  try { info.flags = (n.flags === undefined || n.flags === null) ? 0 : n.flags; } catch (e4) { info.flags = 0; }
  try { info.chan = String(n.getChannelId ? n.getChannelId() : (n.channelId || "")); } catch (e5) {}
  var ex = null;
  try { ex = n.getExtras ? n.getExtras() : n.extras; } catch (e6) {}
  if (!ex) return info;
  try { info.title = String(ex.get("android.title") || ""); } catch (e7) {}
  try { info.text = String(ex.get("android.text") || ""); } catch (e8) {}
  try { info.sub = String(ex.get("android.subText") || ""); } catch (e9) {}
  try { info.big = String(ex.get("android.bigText") || ""); } catch (e10) {}
  try { info.hidden = String(ex.get("android.hiddenConversationTitle") || ""); } catch (e12) {}
  try { info.info = String(ex.get("android.infoText") || ""); } catch (e13) {}
  try { info.summary = String(ex.get("android.summaryText") || ""); } catch (e14) {}
  try { info.template = String(ex.get("android.template") || ""); } catch (e15) {}
  try { info.style = String(ex.get("notificationStyle") || ""); } catch (e16) {}
  // tag 예: "298277528_324826441237988" → 마지막 숫자가 채널ID
  try {
    var parts = String(info.tag).split("_");
    var tail = parts[parts.length - 1];
    if (tail && /^[0-9]+$/.test(tail)) info.tagCid = tail;
  } catch (e17) {}
  try {
    var ks = ex.keySet().toArray(), arr = [];
    for (var i = 0; i < ks.length; i++) arr.push(String(ks[i]));
    info.keys = arr.join(",");
  } catch (e11) {}
  return info;
}

function onNotification(sbn) {
  var info = readNoti(sbn);
  if (info.pkg !== "com.kakao.talk") return;

  notiLog.push(info);                         // 진단용 기록 (..알림)
  if (notiLog.length > NOTI_LOG_MAX) notiLog.shift();

  if ((info.flags & 512) !== 0) return;       // 그룹 요약 알림 제외
  var body = info.big || info.text;
  if (!body) return;                          // 본문 없는 알림 제외
  if (body.indexOf("..") === 0) return;       // 봇 명령어(..알림 등)는 제외
  // 그룹방은 title이 발신자 이름이므로 hiddenConversationTitle(방 이름)을 우선 사용
  var room = info.hidden || info.sub || info.title;
  if (!room) return;

  // MESSAGE 이벤트와 중복 방지: 2초 뒤에 같은 방/채널ID MESSAGE가 있었는지 확인
  later(function () {
    var dupRoom = lastMsgRoomAt[room] || 0;
    var dupCid = info.tagCid ? (lastMsgChannelAt[info.tagCid] || 0) : 0;
    // 그룹방 알림은 title이 발신자 이름이고 tag에 ID가 없는 경우가 있어 본문 앞부분으로도 중복 판별
    var dupText = Math.max(
      lastMsgTextAt[String(body).substring(0, 30)] || 0,
      lastMsgTextAt[String(info.text || "").substring(0, 30)] || 0
    );
    var dup = Math.max(dupRoom, dupCid, dupText);
    if (dup && Math.abs(dup - info.at) < 5000) return;   // 정상 파싱된 메시지 → 중복 전송 안 함

    // 키워드 훅 (채널 알림도 품절 접수로 전송)
    sendHook(room, info.sub || room, body, fmtDate(info.at), info.tagCid || "");

    var rule = matchRule(room, info.tagCid || "");       // tag의 채널ID로도 매칭 가능
    if (!rule) {
      if (cfg.debugLog) {
        postToServer({
          room: room, sender: info.sub || room, msg: body,
          time: fmtDate(info.at), keyword: "미감시로그(알림)", channelId: info.tagCid || ""
        });
      }
      return;
    }
    var hits = matchKeywords(body, rule.keywords);
    if (!hits.length) return;
    postToServer({
      room: rule.room, sender: info.sub || room, msg: body,
      time: fmtDate(info.at), keyword: hits.join(", "), channelId: info.tagCid || ""
    });
  }, 2000);
}

try {
  if (Event.NOTIFICATION_POSTED) bot.addListener(Event.NOTIFICATION_POSTED, onNotification);
} catch (eN) { safeLog("알림 리스너 등록 실패: " + eN); }

bot.addListener(Event.MESSAGE, onMessage);

// 시작 시 서버 설정을 즉시 받아 둔다 (재시작 직후 첫 메시지부터 규칙 적용, "서버 규칙 없음" 방지)
ensureConfig();

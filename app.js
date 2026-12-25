"use strict";
const $ = (s, el = document) => el.querySelector(s);
const KST = 32400, DAY = 86400;
const KINDS = ["growth", "work", "life", "waste"];
const KO = { growth: "성장", work: "근무", life: "생활", waste: "낭비" };
const SIGN = { growth: 1, work: 1, life: 0, waste: -1 };
const COLORS = { red: "빨강", orange: "주황", yellow: "노랑", lime: "연두", green: "초록", teal: "청록", sky: "하늘", blue: "파랑", purple: "보라", pink: "분홍", brown: "갈색", gray: "회색" };
let weekFrom = 1;                // 한 주의 시작: 0 일요일, 1 월요일 (설정에서 바꿈)
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
const ENOUGH = 5;               // 이만큼 쌓이기 전에는 습관을 말하지 않습니다
const wide = matchMedia("(min-width: 900px)");

let S = null, skew = 0;         // 서버 상태, 서버와 이 기기의 시계 차이
let tab = "now", day = null, span = "week", since = null;   // span, since: 금액 탭의 기간과 시작일
let calSpan = "month", calAt = null;                         // 캘린더 탭의 기간과 시작일
let rows = [], todayRows = [], seen = "", note = "", more = false, busy = false;

// ---------- 시각과 표시 ----------
const now = () => Math.floor(Date.now() / 1000) + skew;
const dayStart = t => Math.floor((t + KST) / DAY) * DAY - KST;
const local = t => new Date((t + KST) * 1000);
/** t가 든 달에서 by달 뒤의 1일 0시 */
const monthStart = (t, by = 0) => { const d = local(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + by, 1) / 1000 - KST; };
/** t가 든 하루, 한 주(설정한 요일부터), 한 달, 한 해의 시작. by로 앞뒤 기간을 구합니다 */
const spanStart = (kind, t, by = 0) => kind === "year" ? Date.UTC(local(t).getUTCFullYear() + by, 0, 1) / 1000 - KST
  : kind === "month" ? monthStart(t, by) : kind === "day" ? dayStart(t) + by * DAY
  : dayStart(t) - daysIn(t) * DAY + by * 7 * DAY;
/** 한 주의 시작에서 며칠째인지(0부터) */
const daysIn = t => (local(t).getUTCDay() - weekFrom + 7) % 7;
const weekday = t => WEEKDAY[local(t).getUTCDay()];
const hm = t => local(t).toISOString().slice(11, 16);
const md = t => { const d = local(t); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
const input = t => local(t).toISOString().slice(0, 16);
const fromInput = v => Date.parse(v + ":00Z") / 1000 - KST;
const dur = s => { const m = Math.floor(s / 60), h = Math.floor(m / 60); return !h ? `${m}분` : m % 60 ? `${h}시간 ${m % 60}분` : `${h}시간`; };
const clock = s => { s = Math.max(0, s); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
const value = (e, sec) => SIGN[e.kind] * Math.floor((sec * e.hourly_won + 1800) / 3600);
const won = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toLocaleString("ko-KR") + "원";
const krw = v => v.toLocaleString("ko-KR") + "원";
/** 근무는 번 돈이라 부호 없이, 성장과 낭비는 +와 −로 적습니다 */
const money = (kind, v) => kind === "work" ? krw(v) : won(v);
const tone = v => v > 0 ? "pos" : v < 0 ? "neg" : "";
/** 받침에 맞춰 은/는을 붙입니다 */
const topic = s => s + ((s.charCodeAt(s.length - 1) - 44032) % 28 > 0 ? "은" : "는");
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const action = id => S.actions.find(a => a.id === id);
/** 행동에 고른 색, 없으면 성격 색 */
const usable = a => !a.archived_at && !a.deleted_at;
const paint = (id, kind) => { const a = action(id); return a.color ? `c-${a.color}` : kind ?? a.kind; };
const end = e => e.ended_at ?? Math.max(now(), e.started_at + 1);

/** 기록을 [from, to) 안쪽만 잘라 돌려줍니다. 자정을 넘긴 수면이 날짜별로 나뉩니다. */
const clip = (list, from, to) => list.map(e => ({ ...e, s: Math.max(e.started_at, from), e: Math.min(end(e), to) })).filter(e => e.e > e.s);

// ---------- 서버와 주고받기 ----------
// 화면과 서버의 주소가 다르면(GitHub Pages) 여기에 서버 주소가 들어 있고, 쿠키 대신 로그인 표를 보냅니다
const API = $('meta[name="nowlog-api"]').content;
const pass = () => API && keep.get("token", "") ? { Authorization: "Bearer " + keep.get("token", "") } : {};
let offline = false;
function setOffline(v) {
  if (offline === v) return;
  offline = v; $("#offline").hidden = !v || !base;
  if (S && !sheet.open && !$("#app").hidden) render();
}

async function call(method, path, body) {
  let r;
  try {
    // 오래 매달리지 않게 끊습니다. 저장 요청은 조금 더 기다립니다
    const wait = method === "GET" || path === "/api/sync" ? 7000 : 20000;
    r = await fetch(API + path, { method, headers: { ...pass(), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(wait) });
  } catch {
    setOffline(true);
    throw Object.assign(new Error("연결이 끊겨서 저장하지 못했어요. 연결된 뒤에 다시 해 주세요."), { offline: true });
  }
  setOffline(false);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "/api/login" && path !== "/api/setup") { showLogin(data.setup); throw new Error("로그인이 필요해요."); }
  if (!r.ok) throw new Error(data.error || "문제가 생겼어요. 다시 해 주세요.");
  return data;
}
const send = (method, path, body = {}) => call(method, path, body);

// ---------- 누른 순서 보관 ----------
// 행동 버튼은 먼저 이 기기에 적고 화면을 바꾼 다음 서버로 보냅니다. 끊겨도 누른 시각이 남습니다.
const keep = {
  get(k, none) { try { return JSON.parse(localStorage.getItem("nowlog." + k)) ?? none; } catch { return none; } },
  set(k, v) { try { localStorage.setItem("nowlog." + k, JSON.stringify(v)); return true; } catch { return false; } },
};
const queue = () => keep.get("queue", []), failed = () => keep.get("failed", []);
const waiting = () => queue().filter(o => !o.sent).length;

function press(type, action_id) {
  const at = now(), r = S.running;
  if (type === "switch" && r?.action_id === action_id) return;
  if (!keep.set("queue", [...queue(), { id: crypto.randomUUID(), type, action_id, at }])) return toast("이 기기에 저장 공간이 없어서 누른 내용을 남기지 못했어요.");
  note = r && at - r.started_at < 60 ? `${action(r.action_id).name} 기록은 1분이 안 돼서 남기지 않았어요.` : "";
  overlay(); render();
  load(true).catch(e => toast(e.message));
}

let flushing = null;
const flush = () => flushing ??= (async () => {
  try {
    for (let batch; (batch = queue().filter(o => !o.sent).slice(0, 300)).length;) {
      const { results } = await call("POST", "/api/sync", { ops: batch });
      const bad = new Map(results.filter(r => !r.ok).map(r => [r.id, r.error]));
      // 거부된 기록은 버리지 않고, 사용자가 직접 넣거나 지울 때까지 보여줍니다
      const lost = batch.flatMap((o, i) => bad.has(o.id) && o.type === "switch" ? [{ id: o.id, action_id: o.action_id, at: o.at, until: batch[i + 1]?.at ?? null, error: bad.get(o.id) }] : []);
      if (lost.length) keep.set("failed", [...failed(), ...lost]);
      const done = new Set(batch.map(o => o.id));
      keep.set("queue", queue().flatMap(o => !done.has(o.id) ? [o] : bad.has(o.id) ? [] : [{ ...o, sent: true }]));
    }
  } finally { flushing = null; }
})();

let base = null;   // 서버에서 마지막으로 받은 상태. 화면은 여기에 아직 반영 안 된 누름을 얹은 것입니다
function overlay() {
  S = structuredClone(base.S); rows = base.rows; todayRows = base.today;
  const edit = f => { rows = f(rows); todayRows = f(todayRows); };
  for (const o of queue()) {
    const r = S.running; let at = o.at;
    if (o.type === "switch" && r?.action_id === o.action_id) continue;
    if (r) {
      if (at - r.started_at < 60) { at = Math.min(at, r.started_at); edit(l => l.filter(e => e.id !== r.id)); }
      else { const done = { ...r, ended_at: at }; edit(l => l.map(e => e.id === r.id ? done : e)); S.last = done; }
      S.running = null;
    }
    const a = o.type === "switch" && action(o.action_id);
    if (!a) continue;
    S.running = { id: "local-" + o.id, action_id: a.id, kind: a.kind, hourly_won: a.hourly_won ?? S.hourly_won, started_at: at, ended_at: null, rating: null, memo: "" };
    S.first_started_at ??= at;
    edit(l => [...l, S.running]);
  }
}
const isLocal = id => id.startsWith("local-");

function range() {
  if (view() === "cal") return [calAt, spanStart(calSpan, calAt, 1)];
  if (view() === "money") return [since, spanStart(span, since, 1)];
  return [day, day + DAY];
}
const view = () => tab === "now" ? "day" : tab;

function setDates(weekStart) {
  if (weekFrom !== weekStart) { weekFrom = weekStart; since = null; if (calSpan === "week") calAt = null; }
  const today = dayStart(now());
  if (day === null || day > today) day = today;
  if (calAt === null) calAt = spanStart(calSpan, now());
  if (since === null) since = spanStart(span, now());
}

/** 끊겼을 때: 마지막으로 받은 내용으로 그립니다. 받아 둔 것이 없으면 false */
function useSaved() {
  if (!base) {
    const c = keep.get("base", null);
    if (!c) return false;
    skew = c.skew; base = { S: c.S, today: c.today, rows: c.today, range: null }; $("#offline").hidden = !offline;
  }
  setDates(base.S.week_start);
  const [from, to] = range(), today = dayStart(now());
  if (from === today && to === today + DAY) { base.rows = base.today; base.range = [from, to]; }
  overlay();
  $("#login").hidden = true; $("#app").hidden = false; seen = "";
  render();
  return true;
}
/** 지금 보려는 기간의 기록을 가지고 있는지 */
const covered = () => { const [a, b] = range(); return base.range?.[0] === a && base.range[1] === b; };

let turn = 0;
async function load(force) {
  const mine = ++turn;
  try {
    if (waiting()) await flush();
    const sent = new Set(queue().filter(o => o.sent).map(o => o.id));
    const s = await call("GET", "/api/state");
    if (s.moved_to) return location.replace(s.moved_to);
    skew = s.now - Math.floor(Date.now() / 1000);
    setDates(s.week_start);
    const [from, to] = range(), today = dayStart(now()), get = async (a, b) => (await call("GET", `/api/entries?from=${a}&to=${b}`)).entries;
    // 한 해는 기록을 다 받으면 무거워서, 서버가 달마다 모은 값만 받습니다
    const yearly = (view() === "cal" ? calSpan : view() === "money" ? span : "") === "year";
    const months = yearly ? (await call("GET", `/api/sums?cuts=${Array.from({ length: 13 }, (_, i) => monthStart(from, i))}`)).parts : null;
    const entries = yearly ? await get(today, today + DAY) : await get(from, to);
    const todays = yearly || (from <= today && today < to) ? entries : await get(today, today + DAY);
    if (mine !== turn) return;             // 그사이 더 새로운 요청이 시작됨
    base = { S: s, rows: entries, today: todays, months, range: [from, to] };
    if (sent.size) keep.set("queue", queue().filter(o => !sent.has(o.id)));
    const key = JSON.stringify([{ ...s, now: 0 }, entries, months, todays, queue(), failed(), tab, day, calSpan, calAt, span, since, today]);
    overlay();
    $("#login").hidden = true; $("#app").hidden = false;
    if (force || key !== seen) { seen = key; keep.set("base", { S: s, today: clip(todays, today, today + DAY).map(({ s, e, ...x }) => x), skew }); render(); }
  } catch (e) {
    if (e.offline && mine === turn && useSaved()) return;
    if (!e.offline || !base) throw e;
  }
}

/** 탭이나 기간을 옮길 때. 끊긴 걸 알면 기다리지 않고 바로 그립니다 */
async function show() {
  if (base && (offline || !navigator.onLine)) { useSaved(); load(true).catch(() => {}); }
  else await run(() => {});
}

/** 누른 일을 저장하고 화면을 새로 그립니다. 겹쳐 눌러도 한 번만 보냅니다. */
async function run(fn) {
  if (busy) return;
  busy = true;
  try { const r = await fn(); await load(true); return r ?? true; }
  catch (e) { toast(e.message); return false; }
  finally { busy = false; }
}

let toastTimer;
function toast(m, label, fn) {
  const t = $("#toast"); t.textContent = m; t.classList.add("show"); t.classList.toggle("ask-undo", !!label);
  const hide = () => t.classList.remove("show", "ask-undo");
  if (label) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    b.onclick = () => { hide(); fn(); }; t.append(b);
  }
  clearTimeout(toastTimer); toastTimer = setTimeout(hide, label ? 10000 : 3200);
}

// ---------- 화면 ----------
function band(list, from, live) {
  const pct = s => (s / DAY * 100).toFixed(3) + "%";
  return `<div class="band" aria-hidden="true">${clip(list, from, from + DAY).map(e => `<i class="${paint(e.action_id, e.kind)}" style="left:${pct(e.s - from)};width:${pct(e.e - e.s)}"></i>`).join("")}${live ? `<b style="left:${pct(now() - from)}"></b>` : ""}</div>
  <div class="hours num" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>`;
}
const stars = n => [1, 2, 3, 4, 5].map(i => `<button type="button" data-star="${i}" class="${i <= n ? "on" : ""}" aria-label="별점 ${i}점" aria-pressed="${i === n}">★</button>`).join("");

function amount(r) {
  if (!S.show_won) return "";
  if (!SIGN[r.kind] || !r.hourly_won) return " · 시간만 세는 중";
  return ` · ${money(r.kind, value(r, now() - r.started_at))} ${{ growth: "쌓였어요", waste: "흘려보냈어요", work: "환산" }[r.kind]}`;
}
const tooLong = r => now() - r.started_at > (r.kind === "growth" || r.kind === "waste" ? 4 : 13) * 3600;

function renderNow() {
  const r = S.running, today = dayStart(now());
  const shown = S.actions.filter(usable);
  const pinned = shown.filter(a => a.pinned_order !== null), rest = shown.filter(a => a.pinned_order === null);
  const last = !offline && S.last && !isLocal(S.last.id) && now() - S.last.ended_at < 3 * 3600
    && !S.last.rating && !S.last.memo && keep.get("skip", "") !== S.last.id ? S.last : null;   // 별점이나 메모를 남겼거나 ×로 닫았으면 묻지 않음
  const card = r && tooLong(r) && !offline && !isLocal(r.id)
    ? `<p>아직 ${esc(action(r.action_id).name)} 중인가요?</p><p class="sub">끄는 걸 잊었다면 끝난 시각을 넣어 주세요.</p><button class="link" data-edit="${r.id}">끝난 시각 넣기</button>`
    : note ? `<p>${esc(note)}</p>`
    : offline ? `<p>${waiting() ? `저장 대기 ${waiting()}건` : "연결을 기다리고 있어요"}</p><p class="sub">누른 시각은 이 기기에 남아 있어요. 연결되면 자동으로 저장해요.</p>`
    : last ? `<div class="row"><p>${esc(action(last.action_id).name)} ${dur(last.ended_at - last.started_at)}, 어땠나요?</p><button class="mv shut" data-skip="${last.id}" aria-label="닫기">×</button></div><div class="stars" data-rate="${last.id}">${stars(last.rating)}</div><button class="link" data-edit="${last.id}">메모 남기기</button>`
    : S.first_started_at ? "" : `<p>아래에서 지금 하는 일을 눌러 주세요.</p><p class="sub">누르는 순간부터 시간이 남아요.</p>`;
  const cell = a => `<button class="act" data-act="${a.id}" aria-pressed="${r?.action_id === a.id}"><span class="dot ${paint(a.id)}"></span>${esc(a.name)}</button>`;
  $("#now").innerHTML = `<h2 class="date">${md(today)} <span class="sub">${weekday(today)}요일</span></h2>
    ${band(todayRows, today, true)}
    <p class="what">${r ? esc(action(r.action_id).name) : "기록하지 않는 중"}</p>
    <p class="clock" id="clock">${r ? clock(now() - r.started_at) : "0:00:00"}</p>
    <p class="sub num" id="amount">${r ? `${hm(r.started_at)}부터${amount(r)}` : "놓친 시간은 일과에서 채울 수 있어요"}</p>
    ${r ? `<button class="solid" data-stop>멈추기</button>` : ""}
    ${failed().map(f => `<div class="ask missed"><p>${esc(action(f.action_id)?.name ?? "없어진 행동")} ${md(f.at)} ${hm(f.at)}${f.until ? `~${hm(f.until)}` : "부터"}</p><p class="sub">${esc(f.error)} 저장하지 못했어요.</p><div class="row"><button class="link" data-fix="${f.id}">시간 고쳐서 넣기</button><button class="link" data-drop="${f.id}">버리기</button></div></div>`).join("")}
    ${card && `<div class="ask">${card}</div>`}
    <div class="row pick"><h3>행동</h3><button class="mv plus" data-new aria-label="행동 추가">＋</button></div>
    <div class="grid">${pinned.map(cell).join("")}${more ? rest.map(cell).join("") : ""}</div>
    ${rest.length ? `<button class="link" data-more>${more ? "접기" : `더 보기 ${rest.length}개`}</button>` : ""}`;
}

function sums(list) {
  const t = { growth: 0, work: 0, life: 0, waste: 0, won: 0, up: 0, down: 0, earned: 0 };
  for (const e of list) { const sec = e.sec ?? e.e - e.s, v = e.won ?? value(e, sec); t[e.kind] += sec; if (e.kind === "work") { t.earned += v; continue; } t.won += v; v > 0 ? t.up += v : t.down += v; }
  return t;
}

const HOUR = 64;                // 일과표에서 한 시간의 높이(px)
const MIN_BOX = 26;             // 짧은 기록도 읽고 누를 수 있는 가장 낮은 높이(px)
let yOf = t => 0;               // 시각 → 일과표에서의 세로 위치

/** 짧은 기록은 칸을 키우고 그만큼 시간 눈금도 함께 늘립니다. 그래서 칸끼리 겹치지 않습니다 */
function stretch(list) {
  const px = sec => sec / 3600 * HOUR, marks = [[day, 0]];
  const add = (t, h) => { const [t0, y0] = marks.at(-1); if (t > t0) marks.push([t, y0 + h]); };
  for (const e of list) { add(e.s, px(e.s - marks.at(-1)[0])); add(e.e, Math.max(px(e.e - e.s), MIN_BOX)); }
  add(day + DAY, px(day + DAY - marks.at(-1)[0]));
  return t => { const i = Math.max(1, marks.findIndex(m => m[0] >= t)), [a, ya] = marks[i - 1], [b, yb] = marks[i]; return ya + (yb - ya) * (t - a) / (b - a); };
}

function renderDay() {
  const today = dayStart(now()), isToday = day === today, stop = isToday ? now() : day + DAY;
  const list = clip(rows, day, day + DAY), t = sums(list), first = S.first_started_at ?? stop;
  yOf = stretch(list);
  const until = t => t === day + DAY ? "24:00" : hm(t), high = (a, b) => yOf(b) - yOf(a);
  const box = (a, b) => `style="top:${yOf(a).toFixed(1)}px;height:${Math.max(3, high(a, b) - 1).toFixed(1)}px"`;
  const gap = (a, b) => b - a < 60 ? "" : `<button class="gap" data-slot="${a}-${b}" ${box(a, b)} aria-label="${hm(a)}부터 ${until(b)}까지 빈 시간 채우기">${a >= first && high(a, b) >= 15 ? `<span>＋ 빈 시간 ${dur(b - a)}</span>` : ""}</button>`;
  let at = day, html = "";
  for (const e of list) {
    const h = high(e.s, e.e), v = S.show_won ? value(e, e.e - e.s) : 0, name = esc(action(e.action_id).name);
    const time = `${hm(e.s)}~${e.ended_at === null ? "지금" : until(e.e)}`, bits = [time, dur(e.e - e.s)];
    if (e.rating) bits.push(`★ ${e.rating}`);
    if (e.started_at < day) bits.push("전날부터");
    if (e.ended_at > day + DAY) bits.push("다음 날까지");
    const cost = `<span class="${e.kind === "work" ? "" : tone(v)}">${v ? money(e.kind, v) : ""}</span>`;
    const body = h >= 40 ? `<span class="lbl"><span class="top"><strong>${name}</strong>${cost}</span><span class="sub">${bits.join(" · ")}</span>${e.memo && h >= 62 ? `<span class="sub memo">${esc(e.memo)}</span>` : ""}</span>`
      : `<span class="top"><span><strong>${name}</strong> <span class="sub">${hm(e.s)} · ${dur(e.e - e.s)}</span></span>${cost}</span>`;
    html += gap(at, e.s) + `<button class="ev num ${h < 40 ? "short" : ""} ${paint(e.action_id, e.kind)}" data-edit="${e.id}" ${box(e.s, e.e)} aria-label="${name}, ${bits.join(", ")}">${body}</button>`;
    at = e.e;
  }
  html += gap(at, stop);
  const hours = Array.from({ length: 24 }, (_, h) => yOf(day + h * 3600).toFixed(1));
  $("#page").innerHTML = `<div class="day-head"><div class="row"><h2>${md(day)} <span class="sub">${weekday(day)}요일</span></h2>
      <div class="dates">${isToday ? "" : `<button class="link today" data-goto="${today}">오늘로</button>`}<button data-day="-1" aria-label="전날">‹</button><button data-day="1" aria-label="다음 날" ${isToday ? "disabled" : ""}>›</button><button data-gap="${isToday ? now() - 3600 : day + 9 * 3600}-${isToday ? now() : day + 10 * 3600}" aria-label="기록 직접 추가">＋</button></div></div>
      <div class="row num"><span class="sub">${list.length ? `성장 ${dur(t.growth)} · 낭비 ${dur(t.waste)}` : "빈 곳을 누르면 그 시간을 채울 수 있어요"}</span><span class="${tone(t.won)}">${S.show_won && t.won ? won(t.won) : ""}</span></div></div>
    <div class="tl" style="height:${yOf(day + DAY).toFixed(1)}px">
      ${hours.map((y, h) => `<span class="h num" style="top:${y}px" aria-hidden="true">${h}시</span>`).join("")}
      <div class="lane">${hours.map(y => `<i class="hour" style="top:${y}px"></i>`).join("")}${html}${isToday ? `<b class="line" style="top:${yOf(now()).toFixed(1)}px"></b>` : ""}</div></div>`;
}

/** 일과표를 볼 만한 시각으로 옮깁니다: 오늘은 지금 근처, 지난날은 첫 기록 */
function toTime() {
  const el = $(".tl"); if (!el || (tab === "now" && !wide.matches)) return;
  const today = dayStart(now()), first = clip(rows, day, day + DAY)[0];
  const t = day === today ? now() - 3 * 3600 : first ? first.s : day + 8 * 3600;
  const head = $(".day-head"), top = head.offsetHeight + (parseFloat(getComputedStyle(head).top) || 0);
  scrollTo(0, Math.max(0, el.getBoundingClientRect().top + scrollY + yOf(Math.max(day, t)) - top - 8));
}

/** 빈 곳을 누르면: 짧은 틈은 통째로, 긴 틈은 누른 자리의 한 시간만 */
function fillSlot(b, ev) {
  const [a, z] = b.dataset.slot.split("-").map(Number);
  let s = a, e = z;
  if (z - a > 5400) {
    const at = ev.detail ? a + (ev.clientY - b.getBoundingClientRect().top) / HOUR * 3600 : z - 1;
    const h = day + Math.floor((at - day) / 3600) * 3600;
    s = Math.max(a, h); e = Math.min(z, h + 3600);
    if (e - s < 60) { s = a; e = z; }
  }
  editEntry(null, s, e);
}

function habit() {
  const count = {}, m = `${local(calAt).getUTCMonth() + 1}월`;
  for (const e of rows) if (e.kind === "waste" && e.started_at >= calAt) (count[e.action_id] ??= []).push(e);
  const [id, list] = Object.entries(count).sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  if (!id) return "";
  const name = esc(topic(action(id).name));
  if (list.length < ENOUGH) return `<div class="ask block"><p>${name} ${m}에 ${list.length}번 기록됐어요.</p><p class="sub">${ENOUGH}번부터 자주 하는 시간대를 보여드려요.</p></div>`;
  const slot = {};
  for (const e of list) { const h = Math.floor(local(e.started_at).getUTCHours() / 3) * 3; slot[h] = (slot[h] || 0) + 1; }
  const [h, n] = Object.entries(slot).sort((a, b) => b[1] - a[1])[0];
  return `<div class="ask block"><p>${name} ${h}시~${+h + 3}시에 가장 자주 시작했어요.</p><p class="sub">${m} ${list.length}번 중 ${n}번이에요.</p></div>`;
}

const SPANS = { day: "하루", week: "한 주", month: "한 달", year: "한 해" };
const spanTabs = (key, kinds, on) => `<div class="tabs" role="group" aria-label="기간">${kinds.map(k => `<button data-${key}="${k}" aria-pressed="${k === on}">${SPANS[k]}</button>`).join("")}</div>`;
const calTabs = () => spanTabs("cal", Object.keys(SPANS), calSpan), moneyTabs = () => spanTabs("span", Object.keys(SPANS), span);
const spanTitle = (kind, at) => {
  const y = local(at).getUTCFullYear();
  return kind === "year" ? `${y}년` : kind === "month" ? `${y}년 ${local(at).getUTCMonth() + 1}월`
    : kind === "day" ? `${md(at)} <span class="sub">${weekday(at)}요일</span>` : `${md(at)}~${md(spanStart("week", at, 1) - DAY)}`;
};

// 달력 칸은 좁아서 매일 하는 수면·식사보다 성장과 낭비를 먼저 보여줍니다
const RANK = { growth: 0, waste: 1, work: 2, life: 3 };
const byRank = (a, b) => RANK[a.kind] - RANK[b.kind] || b.sec - a.sec;
/** 행동별로 시간을 모읍니다. 기록 목록과, 서버가 이미 모아 준 한 해 값(sec)을 모두 받습니다 */
const byAction = list => {
  const m = new Map();
  for (const e of list) {
    const x = m.get(e.action_id) ?? { id: e.action_id, kind: e.kind, sec: 0, memos: [] };
    x.sec += e.sec ?? e.e - e.s; if (e.memo) x.memos.push(e); m.set(e.action_id, x);
  }
  return [...m.values()].filter(x => x.sec >= 60);
};

/** 비중 순으로 줄 세우고, 색이 같은 행동끼리는 진하기를 달리해 구분합니다 */
function shares(list) {
  const items = byAction(list).sort((a, b) => b.sec - a.sec), all = items.reduce((n, x) => n + x.sec, 0), used = {};
  return items.map(x => {
    const color = paint(x.id, x.kind), nth = used[color] = (used[color] ?? -1) + 1;
    return { ...x, color, nth: Math.min(nth, 2), part: x.sec / all * 100 };
  });
}
const pct = n => n < 1 ? "&lt;1%" : Math.round(n) + "%";

function donut(items) {
  const R = 78, gap = items.length > 1 ? .7 : 0, total = items.reduce((n, x) => n + x.sec, 0);
  let at = 0, arcs = "", labels = "";
  for (const x of items) {
    const mid = (at + x.part / 2) / 100 * 2 * Math.PI;
    arcs += `<circle class="${x.color} n${x.nth}" cx="100" cy="100" r="${R}" pathLength="100" stroke-dasharray="${Math.max(.4, x.part - gap).toFixed(2)} 100" stroke-dashoffset="${(-at).toFixed(2)}"/>`;
    if (x.part >= 7) labels += `<text class="${x.color} n${x.nth}" x="${(100 + R * Math.sin(mid)).toFixed(1)}" y="${(100 - R * Math.cos(mid)).toFixed(1)}">${Math.round(x.part)}%</text>`;
    at += x.part;
  }
  return `<div class="donut"><svg viewBox="0 0 200 200" aria-hidden="true"><g transform="rotate(-90 100 100)">${arcs}</g>${labels}</svg><p><span class="sub">기록한 시간</span><b class="num">${dur(total)}</b></p></div>`;
}

/** 활동마다 시간과 비중. memo: 메모를 함께 보일지, bar: 막대를 그릴지 */
function activities(items, { memo, bar }) {
  const notes = x => !memo ? "" : x.memos.map(e => `<span class="sub memo">${calSpan === "week" ? `${weekday(e.s)} · ` : ""}${esc(e.memo)}</span>`).join("");
  return `<ul class="shares num">${items.map(x => `<li><span class="dot ${x.color} n${bar ? 0 : x.nth}"></span><div><div class="row"><strong>${esc(action(x.id).name)}</strong><span>${dur(x.sec)}<em>${pct(x.part)}</em></span></div>${bar ? `<i class="bar"><i class="${x.color}" style="width:${x.part.toFixed(1)}%"></i></i>` : ""}${notes(x)}</div></li>`).join("")}</ul>`;
}

const kindTable = t => `<table class="kinds num"><tbody>${KINDS.map(k => { const v = { growth: t.up, waste: t.down, work: t.earned, life: 0 }[k]; return `<tr><td><span class="dot ${k}"></span></td><td>${KO[k]}</td><td>${dur(t[k])}</td><td class="${k === "work" ? "" : tone(v)}">${S.show_won && v ? money(k, v) : ""}</td></tr>`; }).join("")}</tbody></table>`;

function monthGrid(next) {
  const today = dayStart(now()), room = wide.matches ? 5 : 4;
  let cells = "<span></span>".repeat(daysIn(calAt));
  for (let d = calAt; d < next; d += DAY) {
    const items = byAction(clip(rows, d, d + DAY)).sort(byRank);
    const shown = items.length > room ? items.slice(0, room - 1) : items;
    const chip = x => `<span class="chip ${paint(x.id, x.kind)}"><span>${esc(action(x.id).name)}</span><em>${clock(x.sec).slice(0, -3)}</em></span>`;
    cells += `<button class="cell" data-goto="${d}" ${d > today ? "disabled" : ""} ${d === today ? 'aria-current="date"' : ""} aria-label="${dayLabel(d, items)}"><span class="n num">${local(d).getUTCDate()}</span>${shown.map(chip).join("")}${items.length > room ? `<span class="rest num">+${items.length - shown.length}</span>` : ""}</button>`;
  }
  return `<div class="cal-days" aria-hidden="true">${WEEKDAY.map((_, i) => `<span>${WEEKDAY[(i + weekFrom) % 7]}</span>`).join("")}</div><div class="cal">${cells}</div>`;
}
const dayLabel = (d, items) => `${md(d)} ${weekday(d)}요일${items.map(x => `, ${esc(action(x.id).name)} ${dur(x.sec)}`).join("")}`;

/** 한 주 시간표: 세로는 0~24시, 가로는 요일. 날을 누르면 그날 일과로 갑니다 */
function weekGrid(next) {
  const today = dayStart(now()), H = wide.matches ? 28 : 21, y = (t, d) => ((t - d) / 3600 * H).toFixed(1);
  let cols = "";
  for (let d = calAt; d < next; d += DAY) {
    const list = clip(rows, d, d + DAY);
    const box = e => { const h = (e.e - e.s) / 3600 * H; return `<span class="${paint(e.action_id, e.kind)}" style="top:${y(e.s, d)}px;height:${Math.max(2, h - 1).toFixed(1)}px">${h >= 15 ? esc(action(e.action_id).name) : ""}</span>`; };
    cols += `<button data-goto="${d}" ${d > today ? "disabled" : ""} ${d === today ? 'aria-current="date"' : ""} aria-label="${dayLabel(d, byAction(list))}"><span class="n num">${weekday(d)}<b>${local(d).getUTCDate()}</b></span><span class="col">${list.map(box).join("")}${d === today ? `<i style="top:${y(now(), d)}px"></i>` : ""}</span></button>`;
  }
  return `<div class="week" style="--h:${H}px"><div class="axis num" aria-hidden="true">${[0, 6, 12, 18, 24].map(h => `<span style="top:${h * H}px">${h}</span>`).join("")}</div>${cols}</div>`;
}

/** 열두 달: 달마다 기록한 시간을 활동 색으로 쌓은 막대. 누르면 그 달로 갑니다 */
function yearBars() {
  const months = base.months.map((items, i) => ({ at: monthStart(calAt, i), items: byAction(items).sort(byRank) }));
  const sec = m => m.items.reduce((n, x) => n + x.sec, 0), top = Math.max(1, ...months.map(sec));
  return `<div class="year num">${months.map((m, i) => `<button data-calmonth="${m.at}" ${m.at > now() ? "disabled" : ""} aria-label="${i + 1}월, ${sec(m) ? dur(sec(m)) : "기록 없음"}"><span>${i + 1}월</span><span class="stack">${m.items.map(x => `<i class="${paint(x.id, x.kind)}" style="width:${(x.sec / top * 100).toFixed(2)}%"></i>`).join("")}</span><span class="sub">${sec(m) ? `${Math.max(1, Math.round(sec(m) / 3600))}시간` : ""}</span></button>`).join("")}</div>`;
}

function renderCal() {
  const next = spanStart(calSpan, calAt, 1), yearly = calSpan === "year", daily = calSpan === "day";
  const list = yearly ? base.months.flat() : clip(rows, calAt, next), t = sums(list), items = shares(list);
  const to = Math.min(next, now()), from = Math.max(calAt, S.first_started_at ?? to), total = Math.max(1, to - from), rec = KINDS.reduce((a, k) => a + t[k], 0);
  const passed = `<p class="sub num">${from > calAt ? "기록을 시작한 뒤 " : "지나간 "}${dur(total)} 중 ${dur(rec)}을 기록했어요</p>`;
  $("#page").innerHTML = `${calTabs()}
    <div class="row"><h2>${spanTitle(calSpan, calAt)}</h2><div class="dates"><button data-calby="-1" aria-label="이전 기간">‹</button><button data-calby="1" aria-label="다음 기간" ${next > now() ? "disabled" : ""}>›</button></div></div>
    ${{ day: () => items.length ? donut(items) : "", week: () => weekGrid(next), month: () => monthGrid(next), year: yearBars }[calSpan]()}
    ${!items.length ? `<p class="empty">이 기간에는 기록이 없어요.</p>` : daily ? `${activities(items, { memo: true })}${passed}
    <button class="link" data-goto="${calAt}">일과표로 보기</button>` : `
    <div class="block"><h3>활동 요약</h3>${activities(items, { bar: true, memo: calSpan === "week" })}</div>
    <p class="rate">${Math.min(100, Math.round(rec / total * 100))}%</p>${passed}`}
    ${items.length ? kindTable(t) : ""}
    ${calSpan === "month" && items.length ? habit() : ""}`;
}

/** 행동·성격별로 시간과 금액을 모읍니다. 기록마다 금액이 달랐으면 rate는 null */
function byPrice(list) {
  const m = new Map();
  for (const e of list) {
    if (!SIGN[e.kind]) continue;
    const k = e.action_id + e.kind, x = m.get(k) ?? { id: e.action_id, kind: e.kind, sec: 0, won: 0, rate: e.hourly_won };
    const sec = e.sec ?? e.e - e.s; x.sec += sec; x.won += e.won ?? value(e, sec); if (x.rate !== e.hourly_won) x.rate = null;
    m.set(k, x);
  }
  return [...m.values()].sort((a, b) => Math.abs(b.won) - Math.abs(a.won) || b.sec - a.sec);
}

/** 하루(한 해는 한 달)에 막대 하나: 위는 성장, 아래는 낭비. 누르면 그 기간의 금액을 봅니다 */
function moneyChart(from, to) {
  const yearly = span === "year", days = yearly ? base.months.map((l, i) => ({ d: monthStart(from, i), ...sums(l) })) : [];
  if (!yearly) for (let d = from; d < to; d += DAY) days.push({ d, ...sums(clip(rows, d, d + DAY)) });
  const up = Math.max(...days.map(x => x.up)), down = Math.max(...days.map(x => -x.down)), all = up + down;
  if (!all) return "";
  const best = days.reduce((a, b) => b.won > a.won ? b : a), today = yearly ? monthStart(now()) : dayStart(now()), pct = v => (v / all * 100).toFixed(2) + "%";
  return `<div class="bars ${days.length > 7 ? "many" : ""}" style="--n:${days.length};--zero:${pct(up)}">${days.map(x => `<button data-moneygo="${yearly ? "month" : "day"}:${x.d}" ${x.d > today ? "disabled" : ""} aria-label="${yearly ? spanTitle("month", x.d) : `${md(x.d)} ${weekday(x.d)}요일`}, 성장 ${won(x.up)}, 낭비 ${won(x.down)}"><i class="growth" style="height:${pct(x.up)}"></i><i class="waste" style="height:${pct(-x.down)}"></i></button>`).join("")}</div>
    <div class="bar-days num" style="--n:${days.length}" aria-hidden="true">${days.map((x, i) => `<span class="${x.d === today ? "now-day" : ""}">${yearly ? `${i + 1}월` : days.length > 7 ? (i % 7 ? "" : local(x.d).getUTCDate()) : weekday(x.d)}</span>`).join("")}</div>
    ${best.won > 0 ? `<p class="sub num">가장 많이 쌓은 ${yearly ? `달은 ${local(best.d).getUTCMonth() + 1}월` : `날은 ${md(best.d)}`}, ${won(best.won)}이에요.</p>` : ""}`;
}

function renderMoney() {
  const next = spanStart(span, since, 1), list = span === "year" ? base.months.flat() : clip(rows, since, next), t = sums(list), items = byPrice(list);
  const counted = items.filter(x => x.kind !== "work" && x.won), share = t.up - t.down ? t.up / (t.up - t.down) * 100 : 0;
  const line = x => {
    const a = action(x.id), why = !x.won && x.rate === 0 ? `${dur(x.sec)} · 계산 안 함` : x.rate === null ? `${dur(x.sec)} · 시간당 금액이 다른 기록이 섞여 있어요` : `${dur(x.sec)} × ${krw(x.rate)}`;
    const inner = `<span class="dot ${paint(x.id, x.kind)}"></span><span><strong>${esc(a.name)}</strong><span class="sub num">${why}</span></span><span class="num ${x.kind === "work" ? "" : tone(x.won)}">${x.won ? money(x.kind, x.won) : "0원"}</span>`;
    return `<li>${a.deleted_at ? `<div class="price">${inner}</div>` : `<button class="price" data-price="${a.id}" aria-label="${esc(a.name)} ${why}, ${money(x.kind, x.won)}. 시간당 금액 바꾸기">${inner}</button>`}</li>`;
  };
  const worth = items.filter(x => x.kind !== "work"), work = items.filter(x => x.kind === "work");
  $("#page").innerHTML = `${moneyTabs()}
    <div class="row"><h2>${spanTitle(span, since)}</h2><div class="dates"><button data-money="-1" aria-label="이전 기간">‹</button><button data-money="1" aria-label="다음 기간" ${next > now() ? "disabled" : ""}>›</button></div></div>
    ${!items.length ? `<p class="empty">이 기간에는 금액으로 셀 기록이 없어요.<br>성장, 낭비, 근무 기록이 쌓이면 여기에 보여요.</p>` : `
    <p class="sub net-label">쌓은 가치 (성장에서 낭비를 뺀 값)</p>
    <p class="net num ${tone(t.won)}">${won(t.won)}</p>
    ${counted.length ? `<div class="split" aria-hidden="true"><i class="growth" style="width:${share.toFixed(1)}%"></i><i class="waste" style="width:${(100 - share).toFixed(1)}%"></i></div>
    <div class="row num two-sides"><span><span class="sub">성장 ${dur(t.growth)}</span><b class="pos">${won(t.up)}</b></span><span><span class="sub">낭비 ${dur(t.waste)}</span><b class="${tone(t.down)}">${won(t.down)}</b></span></div>` : `<p class="sub">성장과 낭비 기록이 없어요.</p>`}
    ${span === "day" ? "" : moneyChart(since, next)}
    ${work.length ? `<div class="earned"><div class="row"><h3>근무 시간 환산</h3><b class="num">${krw(t.earned)}</b></div><p class="sub">실제 급여가 아니라 시급으로 계산한 값이에요. 쌓은 가치에는 더하지 않아요.</p><ul class="prices">${work.map(line).join("")}</ul></div>` : ""}
    ${worth.length ? `<div class="block"><h3>쌓은 가치의 계산</h3><ul class="prices">${worth.map(line).join("")}</ul></div>` : ""}
    <p class="sub">행동을 누르면 시간당 금액을 바꿀 수 있어요.</p>`}
    <button class="link" data-wage>기본 시급 ${krw(S.hourly_won)}</button>`;
}

function renderSet() {
  const list = S.actions.filter(a => !a.deleted_at), pinned = list.filter(a => a.pinned_order !== null);
  const row = a => {
    const i = pinned.indexOf(a), name = esc(a.name);
    const remove = `<button class="mv" data-remove="${a.id}" aria-label="${name} 삭제">×</button>`;
    if (a.archived_at) return `<li class="off"><span class="dot"></span><span class="name"><s>${name}</s></span><button class="wake" data-wake="${a.id}" aria-label="${name} 활성화">활성화</button>${remove}</li>`;
    const move = i < 0 ? "<span></span><span></span>" : `<button class="mv" data-move="${a.id}:-1" aria-label="${name} 위로" ${i ? "" : "disabled"}>↑</button><button class="mv" data-move="${a.id}:1" aria-label="${name} 아래로" ${i < pinned.length - 1 ? "" : "disabled"}>↓</button>`;
    return `<li><span class="dot ${paint(a.id)}"></span><button class="name" data-action="${a.id}">${name} <span class="sub">${KO[a.kind]}${a.kind === "life" || a.hourly_won === null ? "" : a.hourly_won ? ` · ${krw(a.hourly_won)}` : " · 계산 안 함"}${i < 0 ? " · 더 보기에만" : ""}</span></button>${move}${remove}</li>`;
  };
  $("#page").innerHTML = `<h2>설정</h2>
    <div class="set"><div class="row"><div><h3>기본 시급</h3><p class="num" style="font-size:24px;font-weight:700">${S.hourly_won.toLocaleString("ko-KR")}원</p></div><button class="link" data-wage>바꾸기</button></div><p class="sub">금액을 따로 정하지 않은 행동에 쓰여요.</p>
      <label class="check"><input type="checkbox" data-show ${S.show_won ? "checked" : ""}>기록, 일과, 캘린더에도 금액 보이기</label></div>
    <div class="set"><fieldset><legend>한 주의 시작</legend><div class="chips">${[[1, "월요일"], [0, "일요일"]].map(([v, n]) => `<label><input type="radio" name="week" data-week value="${v}" ${v === S.week_start ? "checked" : ""}><span>${n}</span></label>`).join("")}</div></fieldset></div>
    <div class="set"><div class="row"><h3>행동</h3><button class="mv plus" data-new aria-label="행동 추가">＋</button></div>
      <p class="sub">이름을 누르면 고치거나 비활성화할 수 있어요.</p>
      <ul class="actions">${list.map(row).join("")}</ul></div>
    <div class="set"><h3>내 기록 꺼내기</h3><p><button class="link" data-save="/api/export.csv">엑셀용 파일(CSV)</button> &nbsp; <button class="link" data-save="/api/backup.json">백업 파일</button></p>
      <p class="sub">하루에 한 번, 처음 기록할 때 자동 복사본도 만들어요.</p></div>
    <div class="set"><div class="row"><h3>백업에서 되돌리기</h3><button class="link" data-restore>파일 고르기</button></div><p class="sub">지금 기록을 백업 파일 내용으로 바꿔요.</p></div>
    ${S.login ? `<button class="link" data-logout>로그아웃</button>` : ""}
    <p class="sub" style="margin-top:14px">지금기록 ${S.app_version}</p>`;
}

function render() {
  const app = $("#app"); app.dataset.tab = tab;
  const v = view();
  for (const b of $("#nav").children) b.toggleAttribute("aria-current", b.dataset.tab === (wide.matches ? v : tab));
  renderNow();
  if (v !== "set" && !covered()) { $("#page").innerHTML = `${v === "cal" ? calTabs() : v === "money" ? moneyTabs() : ""}<p class="empty">연결되면 이 기간의 기록을 볼 수 있어요.</p>`; return; }
  ({ day: renderDay, cal: renderCal, money: renderMoney, set: renderSet })[v]();
}

// ---------- 입력창 ----------
const sheet = $("#sheet");
let back = null;                // 입력창 안에서 연 창이면, 닫을 때 돌아갈 곳
const leave = () => back ? back() : sheet.close();
/** goBack(결과)이 있으면 저장하거나 닫을 때 창을 끄지 않고 그쪽으로 돌아갑니다 */
function open(html, onSave, goBack = null) {
  back = goBack;
  sheet.innerHTML = `<form method="dialog">${html}<p class="error" role="alert"></p><button class="solid" value="save">저장</button></form>`;
  sheet.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const btn = sheet.querySelector(".solid"), err = sheet.querySelector(".error");
    btn.disabled = true; err.textContent = "";
    try { const r = await onSave(new FormData(ev.target)); if (!goBack) sheet.close(); await load(true); goBack?.(r); }
    catch (e) { err.textContent = e.message; err.scrollIntoView({ block: "nearest" }); }
    finally { btn.disabled = false; }
  });
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
const head = t => `<div class="row"><h2>${t}</h2><button type="button" class="link" data-close>닫기</button></div>`;
const kindChips = k => `<fieldset><legend>성격</legend><div class="chips">${KINDS.map(x => `<label><input type="radio" name="kind" value="${x}" required ${x === k ? "checked" : ""}><span><i class="dot ${x}"></i>${KO[x]}</span></label>`).join("")}</div></fieldset>`;
const colorPick = c => `<fieldset><legend>색</legend><div class="swatches"><label class="auto"><input type="radio" name="color" value="" ${c ? "" : "checked"}><span>자동</span></label>${Object.entries(COLORS).map(([k, n]) => `<label title="${n}"><input type="radio" name="color" value="${k}" aria-label="${n}" ${k === c ? "checked" : ""}><span class="c-${k}"></span></label>`).join("")}</div></fieldset><p class="sub">자동은 성격 색을 따라가요.</p>`;
/** 시간당 금액 고르기. 생활은 시간만 세므로 숨깁니다 */
const pricePick = a => {
  const p = a?.hourly_won ?? null, mode = p === null ? "base" : p ? "own" : "none";
  const opt = (v, n) => `<label><input type="radio" name="price" value="${v}" ${v === mode ? "checked" : ""}><span>${n}</span></label>`;
  return `<fieldset class="price-pick"><legend>시간당 금액</legend><div class="chips">${opt("base", `기본 ${krw(S.hourly_won)}`)}${opt("own", "직접 정하기")}${opt("none", "계산 안 함")}</div>
    <input class="own" name="own" type="number" inputmode="numeric" min="0" max="10000000" step="1" placeholder="예: 25000" aria-label="시간당 금액(원)" value="${p || ""}">${a ? pastPick : ""}</fieldset>`;
};
const pastPick = `<label class="check"><input type="checkbox" name="past">지난 기록도 이 금액으로 다시 계산</label>`;
function readPrice(f) {
  const mode = f.get("price"), own = Number(f.get("own"));
  if (mode === "own" && !(own > 0)) throw new Error("시간당 금액을 적어 주세요.");
  return { hourly_won: mode === "base" ? null : mode === "none" ? 0 : own, ...(f.has("past") ? { apply_past: true } : {}) };
}
function editPrice(a) {
  open(`${head(`${esc(a.name)}의 금액`)}${pricePick(a)}<p class="sub">체크하지 않으면 다음에 시작하는 기록부터 적용돼요.</p>`,
    async f => send("PATCH", `/api/actions/${a.id}`, readPrice(f)));
}
/** 두 번 눌러야 실행되는 버튼 */
function twice(btn, ask, fn) {
  if (btn.dataset.sure) return fn();
  btn.dataset.sure = 1; const old = btn.textContent; btn.textContent = ask;
  setTimeout(() => { if (btn.isConnected) { delete btn.dataset.sure; btn.textContent = old; } }, 4000);
}

function editEntry(e, from, to, draft, done) {
  const s0 = e ? e.started_at : from, e0 = e ? e.ended_at : to;
  const live = e && e.ended_at === null, list = S.actions.filter(a => usable(a) || a.id === e?.action_id);
  const v = draft ?? { action: e?.action_id, s: input(s0), e: e0 === null ? "" : input(e0), m: e?.memo ?? "", star: e?.rating ?? null };
  let star = v.star;
  open(`${head(e ? "기록 고치기" : "시간 채우기")}
    <fieldset><legend>무엇을 했나요?</legend><div class="chips">${list.map(a => `<label><input type="radio" name="action" value="${a.id}" required ${a.id === v.action ? "checked" : ""}><span><i class="dot ${paint(a.id)}"></i>${esc(a.name)}</span></label>`).join("")}<button type="button" class="add" data-add>＋ 추가</button></div></fieldset>
    <div class="two"><div><label for="f-s">시작</label><input id="f-s" name="s" type="datetime-local" required value="${v.s}"></div>
    <div><label for="f-e">끝${live ? " (비우면 계속 진행)" : ""}</label><input id="f-e" name="e" type="datetime-local" ${live ? "" : "required"} value="${v.e}"></div></div>
    <label>별점</label><div class="stars" data-pick>${stars(star)}</div>
    <label for="f-m">메모</label><textarea id="f-m" name="m" maxlength="2000">${esc(v.m)}</textarea>
    ${e ? `<button type="button" class="link danger" data-del>이 기록 지우기</button>` : ""}`,
  async f => {
    // 분 단위 입력칸이라, 건드리지 않은 시각은 원래 초까지 그대로 둡니다
    const s = f.get("s") === input(s0) ? s0 : fromInput(f.get("s"));
    const t = f.get("e") ? (e0 !== null && f.get("e") === input(e0) ? e0 : fromInput(f.get("e"))) : null;
    const body = { action_id: f.get("action"), rating: star, memo: f.get("m") };
    if (!e) { const r = await send("POST", "/api/entries", { ...body, started_at: s, ended_at: t }); done?.(); return r; }
    if (s !== s0) body.started_at = s;
    if (t !== e0 && t !== null) body.ended_at = t;
    return send("PATCH", `/api/entries/${e.id}`, body);
  });
  sheet.querySelector("[data-add]").addEventListener("click", () => {
    // 적던 내용을 들고 갔다가, 새 행동을 고른 채로 돌아옵니다
    const f = new FormData(sheet.querySelector("form")), kept = { action: f.get("action"), s: f.get("s"), e: f.get("e"), m: f.get("m"), star };
    editAction(null, r => editEntry(e, from, to, { ...kept, action: r?.id ?? kept.action }, done));
  });
  sheet.querySelector("[data-pick]").addEventListener("click", ev => {
    const n = +ev.target.dataset.star; if (!n) return;
    star = star === n ? null : n; ev.currentTarget.innerHTML = stars(star);
  });
  sheet.querySelector("[data-del]")?.addEventListener("click", ev => twice(ev.currentTarget, "한 번 더 누르면 지워져요", async () => { sheet.close();
    if (await run(() => send("DELETE", `/api/entries/${e.id}`))) toast("기록을 지웠어요.", "되돌리기", () => run(() => send("POST", `/api/entries/${e.id}/undelete`)));
  }));
}

function editAction(a, goBack) {
  open(`${head(a ? "행동 고치기" : "행동 추가")}
    <label for="a-n">이름</label><input id="a-n" name="name" maxlength="20" required value="${esc(a?.name ?? "")}">${kindChips(a?.kind)}
    <p class="sub" style="margin-top:8px">성장은 쌓은 가치, 낭비는 흘려보낸 가치로 세요. 근무는 따로 환산하고, 생활은 시간만 세요.</p>${pricePick(a)}${colorPick(a?.color)}
    ${a ? `<p class="sub" style="margin-top:8px">성격을 바꿔도 지난 기록은 그대로예요.</p><label class="check"><input type="checkbox" name="pinned" ${a.pinned_order !== null ? "checked" : ""}>첫 화면에 보이기</label>
    <button type="button" class="link" data-hide>비활성화</button>` : ""}`,
  async f => {
    const price = f.get("kind") === "life" ? {} : readPrice(f);
    return a ? send("PATCH", `/api/actions/${a.id}`, { ...price, name: f.get("name"), kind: f.get("kind"), color: f.get("color") || null, pinned: f.has("pinned") }) : send("POST", "/api/actions", { ...price, name: f.get("name"), kind: f.get("kind"), color: f.get("color") || null });
  }, goBack);
  sheet.querySelector("[data-hide]")?.addEventListener("click", async () => { sheet.close(); await run(() => send("PATCH", `/api/actions/${a.id}`, { archived: true })); });
}

function removeAction(a) {
  open(`${head(`${esc(a.name)} 삭제`)}<p style="margin-top:14px">행동 목록에서 없애요. 지난 기록과 금액은 그대로 남아요.</p>`,
    () => send("DELETE", `/api/actions/${a.id}`));
  sheet.querySelector(".solid").textContent = "삭제";
}

function editWage() {
  open(`${head("기본 시급")}<label for="w">1시간의 가치(원)</label><input id="w" name="w" type="number" inputmode="numeric" min="0" max="10000000" step="1" required value="${S.hourly_won}">
    <p class="sub" style="margin-top:8px">월 소득 ÷ 월 노동시간으로 정하면 쉬워요. 예: 300만 원 ÷ 160시간 = 18,750원</p>${pastPick}<p class="sub">금액을 따로 정한 행동은 바뀌지 않아요.</p>`,
  f => send("PATCH", "/api/settings", { hourly_won: Number(f.get("w")), ...(f.has("past") ? { apply_past: true } : {}) }));
}

/** 서버 주소가 다르면 링크로는 로그인 표를 보낼 수 없어서, 받아서 파일로 넘깁니다. 폰에서는 공유 창이 열립니다 */
async function saveFile(path) {
  try {
    const r = await fetch(API + path, { headers: pass(), signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error("파일을 받지 못했어요. 다시 해 주세요.");
    const csv = path.endsWith("csv"), file = new File([await r.arrayBuffer()], `nowlog-${local(now()).toISOString().slice(0, 10).replaceAll("-", "")}.${csv ? "csv" : "json"}`, { type: csv ? "text/csv" : "application/json" });
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: file.name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e) { if (e.name !== "AbortError") toast(e.name === "TypeError" ? "연결된 뒤에 다시 해 주세요." : e.message); }
}

function restore() {
  const pick = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
  pick.onchange = async () => {
    let data; try { data = JSON.parse(await pick.files[0].text()); } catch { return toast("백업 파일을 읽을 수 없어요."); }
    if (data?.app !== "nowlog" || !Array.isArray(data.entries)) return toast("지금기록에서 받은 백업 파일이 아니에요.");
    open(`${head("백업에서 되돌리기")}<p style="margin-top:14px">지금 기록을 모두 치우고, 파일에 있는 기록 ${data.entries.length}건으로 바꿔요.</p><p class="sub">바꾸기 직전의 기록은 서버에 복사본으로 남겨요.</p>`,
      () => send("POST", "/api/restore", data));
    sheet.querySelector(".solid").textContent = "되돌리기";
  };
  pick.click();
}

// ---------- 누르기 ----------
/** 보던 기간을 품은 채 넓히거나, 오늘(또는 그 기간의 첫날)로 좁힙니다 */
const resize = (from, at, to) => { const t = now(); return spanStart(to, at <= t && t < spanStart(from, at, 1) ? t : at); };
document.addEventListener("click", async ev => {
  const b = ev.target.closest("button"); if (!b) return;
  const d = b.dataset;
  if ("close" in d) leave();
  else if (d.tab) { tab = d.tab; if (tab === "day") day = dayStart(now()); if (tab === "cal") calAt = spanStart(calSpan, now()); if (tab === "money") since = spanStart(span, now()); scrollTo(0, 0); await show(); if (tab === "day") toTime(); }
  else if (d.act) press("switch", d.act);
  else if ("stop" in d) press("stop");
  else if (d.drop) twice(b, "한 번 더 누르면 버려요", () => { keep.set("failed", failed().filter(f => f.id !== d.drop)); renderNow(); });
  else if (d.fix) {
    const f = failed().find(f => f.id === d.fix), z = f.until ?? now();
    editEntry(null, f.at, z, { action: f.action_id, s: input(f.at), e: input(z), m: "", star: null }, () => keep.set("failed", failed().filter(x => x.id !== f.id)));
  }
  else if (d.star && b.closest("[data-rate]")) {
    const id = b.closest("[data-rate]").dataset.rate;
    if (await run(() => send("PATCH", `/api/entries/${id}`, { rating: +d.star }))) toast("별점을 남겼어요.", "메모 남기기", () => { const e = [S.last, ...todayRows].find(e => e?.id === id); if (e) editEntry(e); });
  }
  else if (d.skip) { keep.set("skip", d.skip); renderNow(); }
  else if ("more" in d) { more = !more; renderNow(); }
  else if (d.day) { day += d.day * DAY; await show(); toTime(); }
  else if (d.goto) { tab = "day"; day = +d.goto; await show(); toTime(); }
  else if (d.slot) fillSlot(b, ev);
  else if (d.cal) { [calSpan, calAt] = [d.cal, resize(calSpan, calAt, d.cal)]; await show(); }
  else if (d.calby) { calAt = spanStart(calSpan, calAt, +d.calby); await show(); }
  else if (d.calmonth) { calSpan = "month"; calAt = +d.calmonth; scrollTo(0, 0); await show(); }
  else if (d.span) { [span, since] = [d.span, resize(span, since, d.span)]; await show(); }
  else if (d.money) { since = spanStart(span, since, +d.money); await show(); }
  else if (d.moneygo) { const [k, at] = d.moneygo.split(":"); span = k; since = +at; scrollTo(0, 0); await show(); }
  else if (d.price) editPrice(action(d.price));
  else if (d.edit && isLocal(d.edit)) toast("서버에 저장된 뒤에 고칠 수 있어요.");
  else if (d.edit) { const e = [S.running, S.last, ...rows, ...todayRows].find(e => e?.id === d.edit); if (e) editEntry(e); }
  else if (d.gap) { const [a, z] = d.gap.split("-").map(Number); editEntry(null, a, z); }
  else if ("wage" in d) editWage();
  else if ("new" in d) editAction(null);
  else if (d.action) editAction(action(d.action));
  else if (d.remove) removeAction(action(d.remove));
  else if (d.wake) await run(() => send("PATCH", `/api/actions/${d.wake}`, { archived: false }));
  else if (d.move) {
    const [id, by] = d.move.split(":"), ids = S.actions.filter(a => !a.deleted_at && a.pinned_order !== null).map(a => a.id), i = ids.indexOf(id);
    [ids[i], ids[i + +by]] = [ids[i + +by], ids[i]];
    await run(() => send("POST", "/api/actions/order", { ids }));
  }
  else if (d.save) saveFile(d.save);
  else if ("retry" in d) start();
  else if ("restore" in d) restore();
  else if ("logout" in d) {
    if (waiting() || failed().length) return toast("아직 저장하지 못한 기록이 있어요. 기록 탭에서 먼저 확인해 주세요.");
    try { await send("POST", "/api/logout"); } catch (e) { return toast(e.message); }
    ["base", "queue", "failed", "skip", "token"].forEach(k => localStorage.removeItem("nowlog." + k)); base = null; showLogin();
  }
});
document.addEventListener("change", ev => {
  if ("week" in ev.target.dataset) run(() => send("PATCH", "/api/settings", { week_start: +ev.target.value }));
  if ("show" in ev.target.dataset) run(() => send("PATCH", "/api/settings", { show_won: ev.target.checked }));
});
sheet.addEventListener("click", ev => { if (ev.target === sheet) leave(); });
sheet.addEventListener("cancel", ev => { if (back) { ev.preventDefault(); back(); } });

let setup = false;
function showLogin(first = false) {
  setup = first;
  $("#setup-note").hidden = $("#again").hidden = !first; $("#pw2").required = first;
  $("#pw-label").textContent = first ? "새 비밀번호" : "비밀번호";
  $("#pw").autocomplete = first ? "new-password" : "current-password";
  $("#login button").textContent = first ? "정하고 시작하기" : "로그인"; 
  sheet.open && sheet.close(); $("#app").hidden = true; $("#login").hidden = false; seen = ""; }
$("#login").addEventListener("submit", async ev => {
  ev.preventDefault(); $("#login-error").textContent = "";
  if (setup && $("#pw").value !== $("#pw2").value) return $("#login-error").textContent = "두 비밀번호가 서로 달라요.";
  try { const r = await call("POST", setup ? "/api/setup" : "/api/login", { password: $("#pw").value });
    if (API && !keep.set("token", r.token)) throw new Error("이 브라우저가 저장을 막고 있어요. 비공개 창이 아닌지 확인해 주세요."); $("#pw").value = $("#pw2").value = ""; await load(true); }
  catch (e) { $("#login-error").textContent = e.message; }
});

// ---------- 계속 갱신 ----------
setInterval(() => {
  if (!S?.running || $("#app").hidden) return;
  const r = S.running, c = $("#clock"), a = $("#amount");
  if (c) c.textContent = clock(now() - r.started_at);
  if (a) a.textContent = `${hm(r.started_at)}부터${amount(r)}`;
}, 1000);
// 다른 기기에서 바꾼 내용을 가져옵니다
const refresh = () => { if (!document.hidden && !busy && !sheet.open && $("#login").hidden) load().catch(() => {}); };
setInterval(refresh, 15000);
// 1분마다 띠와 목록의 길이도 맞춥니다
setInterval(() => { if (S && !document.hidden && !busy && !sheet.open && !$("#app").hidden) { note = ""; render(); } }, 60000);
document.addEventListener("visibilitychange", refresh);
addEventListener("focus", refresh);
addEventListener("online", refresh);
wide.addEventListener("change", () => S && render());
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
/** 첫 화면을 엽니다. 서버에 닿지 못하면 빈 화면 대신 이유와 '다시 시도'를 보여줍니다 */
async function start() {
  $("#gate-help").hidden = true; $("#gate-text").textContent = "여는 중이에요.";
  try { await load(true); if (wide.matches && S) toTime(); }
  catch (e) { $("#gate-text").textContent = e.offline ? "연결하지 못했어요." : e.message; $("#gate-help").hidden = false; }
}
start();

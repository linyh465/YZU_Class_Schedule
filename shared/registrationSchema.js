// shared/registrationSchema.js
// FEATURE-001：選課時程與規則的資料格式驗證（伺服器發布前、網站讀取時都用同一套規則）。
// 外部公告擷取或管理員編輯的內容一律視為不可信任的資料：只接受固定欄位、限制長度、移除控制字元，
// 連結只允許元智大學官方網域的 https 網址；內容只會以純文字顯示，不會被當成指令或 HTML 執行。

export const TERM_RE = /^\d{3}-[1-3]$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const EVENT_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SOURCE_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,19}$/;
export const OFFICIAL_SUFFIXES = Object.freeze(['yzu.edu.tw']);

export const REGISTRATION_LIMITS = Object.freeze({ events: 60, rules: 40, sources: 20, holidays: 40, requirements: 10 });

const fail = (message) => Object.assign(new Error(message), { code: 'registration/invalid' });

// 控制字元（保留換行與 tab）、零寬字元與雙向文字控制字元（避免 Trojan Source 式的顯示欺騙）。
// 用碼位建立，原始碼裡不出現這些不可見字元。
const UNSAFE_RANGES = [[0x00, 0x08], [0x0b, 0x0c], [0x0e, 0x1f], [0x7f, 0x7f], [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069]];
const hex = (code) => `\\u${code.toString(16).padStart(4, '0')}`;
const UNSAFE_CHARS = new RegExp(`[${UNSAFE_RANGES.map(([from, to]) => `${hex(from)}-${hex(to)}`).join('')}]`, 'g');

/** 移除控制字元（保留換行與 tab）、去頭尾空白、限制長度。 */
export function cleanText(value, max) {
  const text = String(value ?? '').replace(UNSAFE_CHARS, '').trim();
  return text.length > max ? text.slice(0, max) : text;
}

/** 官方網域（含子網域）的 https 網址；其他一律拒絕。 */
export function isOfficialUrl(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  return OFFICIAL_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function validDate(value) {
  if (!DATE_RE.test(String(value || ''))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateField(value, label, required = false) {
  if (value == null || value === '') {
    if (required) throw fail(`${label}必須填寫（YYYY-MM-DD）。`);
    return undefined;
  }
  if (!validDate(value)) throw fail(`${label}格式錯誤（YYYY-MM-DD）：${String(value).slice(0, 20)}`);
  return value;
}

function timeField(value, label) {
  if (value == null || value === '') return undefined;
  if (!TIME_RE.test(String(value))) throw fail(`${label}格式錯誤（HH:MM）：${String(value).slice(0, 10)}`);
  return value;
}

const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== ''));

/**
 * 驗證並整理一份選課時程與規則。回傳乾淨的物件；不合法時丟出 registration/invalid（訊息可直接給管理員看）。
 * 格式與 shared/registrationInfo.js 的 REGISTRATION_115_2 相同。
 */
export function normalizeRegistration(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('資料格式錯誤。');
  const term = String(input.term || '');
  if (!TERM_RE.test(term)) throw fail('學期格式錯誤（例如 115-2）。');

  const rawSources = input.sources && typeof input.sources === 'object' && !Array.isArray(input.sources) ? input.sources : {};
  const sourceEntries = Object.entries(rawSources);
  if (sourceEntries.length > REGISTRATION_LIMITS.sources) throw fail(`公告來源最多 ${REGISTRATION_LIMITS.sources} 個。`);
  const sources = {};
  for (const [key, source] of sourceEntries) {
    if (!SOURCE_KEY_RE.test(key)) throw fail(`來源代碼格式錯誤：${key.slice(0, 20)}`);
    const title = cleanText(source?.title, 80);
    const url = String(source?.url || '').trim();
    if (!title) throw fail(`來源 ${key} 缺少名稱。`);
    if (!isOfficialUrl(url)) throw fail(`來源 ${key} 的網址必須是元智大學官方網域的 https 網址。`);
    sources[key] = { title, url: url.slice(0, 500) };
  }
  const sourceKey = (value, label) => {
    const key = String(value || '');
    if (!key) return undefined;
    if (!sources[key]) throw fail(`${label}的來源「${key.slice(0, 20)}」不存在。`);
    return key;
  };

  const rawEvents = Array.isArray(input.events) ? input.events : [];
  if (rawEvents.length > REGISTRATION_LIMITS.events) throw fail(`時程最多 ${REGISTRATION_LIMITS.events} 項。`);
  const seen = new Set();
  const events = rawEvents.map((event, index) => {
    const label = `第 ${index + 1} 項時程`;
    const id = String(event?.id || '');
    if (!EVENT_ID_RE.test(id)) throw fail(`${label}的代碼格式錯誤（小寫英數與 -）。`);
    if (seen.has(id)) throw fail(`時程代碼重複：${id}`);
    seen.add(id);
    const title = cleanText(event.title, 60);
    if (!title) throw fail(`${label}缺少名稱。`);
    const startDate = dateField(event.startDate, `${label}的開始日期`, true);
    const endDate = dateField(event.endDate, `${label}的結束日期`);
    if (endDate && endDate < startDate) throw fail(`${label}的結束日期早於開始日期。`);
    return compact({
      id, title, startDate, endDate,
      startTime: timeField(event.startTime, `${label}的開始時間`),
      endTime: timeField(event.endTime, `${label}的結束時間`),
      audience: cleanText(event.audience, 400),
      source: sourceKey(event.source, label),
    });
  });

  const rawRules = Array.isArray(input.rules) ? input.rules : [];
  if (rawRules.length > REGISTRATION_LIMITS.rules) throw fail(`規則最多 ${REGISTRATION_LIMITS.rules} 條。`);
  const rules = rawRules.map((rule, index) => {
    const title = cleanText(rule?.title, 60);
    const text = cleanText(rule?.text, 1000);
    if (!title || !text) throw fail(`第 ${index + 1} 條規則缺少標題或內容。`);
    return compact({ title, text, source: sourceKey(rule.source, `第 ${index + 1} 條規則`) });
  });

  const rawHolidays = Array.isArray(input.holidays) ? input.holidays : [];
  if (rawHolidays.length > REGISTRATION_LIMITS.holidays) throw fail(`停課日最多 ${REGISTRATION_LIMITS.holidays} 天。`);
  const holidays = [...new Set(rawHolidays.map((day) => dateField(day, '停課日', true)))].sort();

  let priority;
  if (input.priority && typeof input.priority === 'object') {
    const requirements = (Array.isArray(input.priority.requirements) ? input.priority.requirements : []).slice(0, REGISTRATION_LIMITS.requirements)
      .map((item) => cleanText(item, 120)).filter(Boolean);
    priority = compact({
      requirements: requirements.length ? requirements : undefined,
      queryPath: cleanText(input.priority.queryPath, 200),
      deadline: dateField(input.priority.deadline, '優選資格疑義截止日'),
      contact: cleanText(input.priority.contact, 200),
    });
    if (!Object.keys(priority).length) priority = undefined;
  }

  let credits;
  if (input.credits && typeof input.credits === 'object') {
    const min = Number(input.credits.min);
    const max = Number(input.credits.max);
    const valid = (value) => Number.isInteger(value) && value >= 0 && value <= 40;
    if ((input.credits.min != null && input.credits.min !== '' && !valid(min)) || (input.credits.max != null && input.credits.max !== '' && !valid(max))) throw fail('學分上下限必須是 0–40 的整數。');
    if (valid(min) && valid(max) && min > max) throw fail('學分下限不可大於上限。');
    credits = compact({ min: valid(min) ? min : undefined, max: valid(max) ? max : undefined, note: cleanText(input.credits.note, 300) });
    if (!Object.keys(credits).length) credits = undefined;
  }

  return compact({
    term,
    checkedAt: dateField(input.checkedAt, '最後確認日期'),
    sources,
    priority,
    credits,
    holidays,
    events,
    rules,
  });
}

/**
 * 新舊版本的差異（給管理員審核）：時程依代碼比對、規則依標題比對、其他欄位整體比對。
 * 回傳 { events: { added, removed, changed: [{ id, fields }] }, rules: { added, removed, changed }, other: [欄位] , empty }。
 */
export function diffRegistration(before, after) {
  const a = before || {};
  const b = after || {};
  const byId = (list, key) => new Map((list || []).map((item) => [item[key], item]));
  const compare = (oldList, newList, key) => {
    const oldMap = byId(oldList, key);
    const newMap = byId(newList, key);
    const added = [...newMap.keys()].filter((id) => !oldMap.has(id));
    const removed = [...oldMap.keys()].filter((id) => !newMap.has(id));
    const changed = [...newMap.keys()].filter((id) => oldMap.has(id)).map((id) => {
      const oldItem = oldMap.get(id);
      const newItem = newMap.get(id);
      const fields = [...new Set([...Object.keys(oldItem), ...Object.keys(newItem)])].filter((field) => JSON.stringify(oldItem[field] ?? null) !== JSON.stringify(newItem[field] ?? null));
      return fields.length ? { id, fields, before: oldItem, after: newItem } : null;
    }).filter(Boolean);
    return { added, removed, changed };
  };
  const events = compare(a.events, b.events, 'id');
  const rules = compare(a.rules, b.rules, 'title');
  const other = ['sources', 'priority', 'credits', 'holidays', 'checkedAt'].filter((field) => JSON.stringify(a[field] ?? null) !== JSON.stringify(b[field] ?? null));
  const empty = !events.added.length && !events.removed.length && !events.changed.length && !rules.added.length && !rules.removed.length && !rules.changed.length && !other.length;
  return { events, rules, other, empty };
}

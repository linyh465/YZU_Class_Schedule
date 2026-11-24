// scripts/syllabusParser.js
// 解析學校課綱頁（portalfun cosSelect/Cos_Plan.aspx）。純函式，方便測試。
// 頁面結構（2026-11 實際觀察）：
//   #Cos_info           開課系所年級、學期、課號、班別、學分、課名、教師
//   #Office_hour table  每位授課教師一張表：Instructor、Office Number、Phone Number、Email、Office Hour（未設定時只有一句說明）
//   table#Table1（不在 #Office_hour 裡）  一、課程目標 二、先修課目 三、課程大綱 四、教學方式 五、講義位址，各有「中」「英」兩列
//   #Table8             指定用書館藏：NO、指定類別、語言別、資料類別、書刊名、館藏連結
//   #Table5             每週進度；#Table6、#Table7 固定與自訂成績計算
// 成績分佈（歷年分數）不在公開課綱頁上，所以沒有這項。
import * as cheerio from 'cheerio';

// 每段文字最多 800 字（課綱檔案會被課程詳細與 PDF 載入，避免太大）。
const MAX_TEXT = 800;
const clean = (value) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[ \t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
const clip = (value, max = MAX_TEXT) => {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const htmlText = ($, element) => clean(String($(element).html() || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"));

const INFO_KEYS = [
  [/課程目標|objective/i, 'objective'],
  [/先修課目|pre-?requisite/i, 'prerequisite'],
  [/課程大綱|outline/i, 'outline'],
  [/教學方式|teaching/i, 'approach'],
  [/講義位址|handout/i, 'handout'],
];

/** 課綱文字（課程目標、先修、大綱、教學方式、講義）：{ objective: { zh, en }, ... }，沒有內容的項目省略。 */
export function parseSyllabusInfo($) {
  const info = {};
  let current = null;
  $('table#Table1').filter((_, table) => !$(table).closest('#Office_hour').length).find('tr').each((_, row) => {
    const cells = $(row).children('td, th');
    let offset = 0;
    const first = clean($(cells[0]).text());
    const key = INFO_KEYS.find(([pattern]) => pattern.test(first))?.[1];
    if (key && /^[一二三四五六七八九十]+、/.test(first)) { current = key; offset = 1; }
    if (!current) return;
    const lang = clean($(cells[offset]).text());
    if (lang !== '中' && lang !== '英') return;
    const text = clip(htmlText($, cells[offset + 1]));
    if (!text || /^(無|none|n\/?a|-)$/i.test(text) && current !== 'prerequisite') return;
    info[current] = { ...(info[current] || {}), [lang === '中' ? 'zh' : 'en']: text };
  });
  return info;
}

const labelValue = (text, label) => {
  const match = clean(text).match(new RegExp(`${label}\\s*[:：]\\s*([\\s\\S]*?)(?=(?:Office Number|Phone Number|Email|Office Hour|Instructor)\\s*[:：]|$)`, 'i'));
  return clean(match?.[1] || '');
};

/** 授課教師的聯絡方式與 Office hour：[{ name, office, phone, email, hours }]；未設定時回傳空陣列。 */
export function parseOfficeHours($) {
  const box = $('#Office_hour');
  if (!box.length || /未設定\s*Office Hour|did not set ?up/i.test(box.text())) return [];
  const contacts = [];
  box.find('table').each((_, table) => {
    const text = $(table).find('td').map((__, td) => htmlText($, td)).get().join('\n');
    const email = labelValue(text, 'Email').match(/[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+/)?.[0] || '';
    const contact = {
      name: clip(labelValue(text, 'Instructor'), 80),
      office: clip(labelValue(text, 'Office Number'), 80),
      phone: clip(labelValue(text, 'Phone Number'), 80),
      email: email.slice(0, 120),
      hours: clip(labelValue(text, 'Office Hour'), 300),
    };
    if (contact.name || contact.email || contact.hours || contact.office) contacts.push(contact);
  });
  return contacts.slice(0, 12);
}

/** 指定用書館藏：[{ type, lang, kind, title, link }]；館藏連結只保留圖書館網域。 */
export function parseBooks($) {
  const books = [];
  $('#Table8 tr').each((index, row) => {
    const cells = $(row).children('td');
    if (cells.length < 5 || /^NO$/i.test(clean($(cells[0]).text()))) return;
    const title = clip($(cells[4]).text(), 300);
    // 老師在書名欄填「無」或「None」時不算一本書。
    if (!title || /^(無|没有|沒有|none|n\/?a|-+)$/i.test(title)) return;
    const href = String($(cells[5]).find('a').attr('href') || '');
    let link = '';
    try {
      const url = new URL(href);
      if (/^https?:$/.test(url.protocol) && /(^|\.)yzu\.edu\.tw$/i.test(url.hostname)) link = url.toString().replace(/^http:/, 'https:');
    } catch { link = ''; }
    books.push({ type: clip($(cells[1]).text(), 40), lang: clip($(cells[2]).text(), 30), kind: clip($(cells[3]).text(), 30), title, link });
  });
  return books.slice(0, 30);
}

function gradingRows($, selector) {
  const rows = [];
  $(`${selector} tr`).each((_, el) => {
    if ($(el).hasClass('title_line')) return;
    const cols = $(el).find('td');
    if (cols.length >= 4) {
      const item = clean($(cols[1]).text());
      if (item) rows.push({ no: clean($(cols[0]).text()), item, midtermWeight: clean($(cols[2]).text()), finalWeight: clean($(cols[3]).text()) });
    }
  });
  return rows;
}

/** 整頁解析。 */
export function parseSyllabusHtml(html) {
  const $ = cheerio.load(String(html || ''));
  const cosInfoRow = $('#Cos_info table tr').eq(1);
  const deptClass = cosInfoRow.length ? clean(String(cosInfoRow.find('td').eq(0).html() || '').replace(/<br\s*\/?>/ig, ' ')) : '';
  const schedule = [];
  $('#Table5 tr').each((index, el) => {
    if (index === 0) return;
    const cols = $(el).find('td');
    if (cols.length >= 2) schedule.push({ week: clean($(cols[0]).text()), content: clean($(cols[1]).text()) });
  });
  return {
    deptClass,
    schedule,
    fixedGrading: gradingRows($, '#Table6'),
    customGrading: gradingRows($, '#Table7'),
    info: parseSyllabusInfo($),
    books: parseBooks($),
    contacts: parseOfficeHours($),
  };
}

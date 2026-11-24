// src/manual/manualGraph.js
// 使用說明書星圖的純邏輯：解析 [[連結]]、建立節點與連線、依開放設定篩選、搜尋。方便測試。

const LINK = /\[\[([a-z0-9-]+)(?:\|([^\]]+))?\]\]/g;

/** 筆記內文裡的連結：[{ id, label }]（label 沒寫時為 null）。 */
export function parseLinks(body) {
  return [...String(body || '').matchAll(LINK)].map((match) => ({ id: match[1], label: match[2] || null }));
}

/** 只留下 visible（Set，null 表示全部）裡的筆記。 */
export function visibleNotes(notes, visible = null) {
  return visible ? notes.filter((note) => visible.has(note.id)) : notes;
}

/**
 * 節點與連線：連線是兩篇筆記之間的雙向關係（任一篇連到另一篇就算），只連到看得到的筆記。
 * 回傳 { nodes: [{ id, title, group, degree }], edges: [[a, b]], neighbors: Map(id → Set) }。
 */
export function buildGraph(notes) {
  const ids = new Set(notes.map((note) => note.id));
  const pairs = new Set();
  const neighbors = new Map(notes.map((note) => [note.id, new Set()]));
  for (const note of notes) {
    for (const { id } of parseLinks(note.body)) {
      if (!ids.has(id) || id === note.id) continue;
      const key = [note.id, id].sort().join('|');
      if (pairs.has(key)) continue;
      pairs.add(key);
      neighbors.get(note.id).add(id);
      neighbors.get(id).add(note.id);
    }
  }
  const edges = [...pairs].map((key) => key.split('|'));
  const nodes = notes.map((note) => ({ id: note.id, title: note.title, group: note.group, degree: neighbors.get(note.id).size }));
  return { nodes, edges, neighbors };
}

/** 搜尋標題與內文（不分大小寫，忽略 [[ ]] 語法）；回傳符合的筆記代碼，標題符合的排前面。 */
export function searchNotes(notes, query) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return [];
  const plain = (text) => String(text || '').replace(LINK, (_, id, label) => label || id).toLowerCase();
  return notes
    .map((note) => ({ id: note.id, title: note.title.toLowerCase().includes(needle), body: plain(note.body).includes(needle) }))
    .filter((hit) => hit.title || hit.body)
    .sort((a, b) => Number(b.title) - Number(a.title))
    .map((hit) => hit.id);
}

/** 開放設定：{ enabled, notes: [代碼] } 整理成 Set；未開放時回傳空的 Set。 */
export function publishedSet(manual, allIds) {
  if (!manual?.enabled) return new Set();
  const valid = new Set(allIds);
  return new Set((Array.isArray(manual.notes) ? manual.notes : []).filter((id) => valid.has(id)));
}

/**
 * 內文切成區塊：段落、項目清單、步驟清單、提示。
 * 回傳 [{ type: 'p'|'ul'|'ol'|'quote', lines: [字串] }]。
 */
export function parseBlocks(body) {
  const blocks = [];
  for (const chunk of String(body || '').trim().split(/\n\s*\n/)) {
    const lines = chunk.split('\n').map((line) => line.trim()).filter(Boolean);
    let current = null;
    for (const line of lines) {
      const type = /^- /.test(line) ? 'ul' : /^\d+\. /.test(line) ? 'ol' : /^> /.test(line) ? 'quote' : 'p';
      const text = line.replace(/^(- |\d+\. |> )/, '');
      if (current && current.type === type && type !== 'p') current.lines.push(text);
      else if (current && current.type === 'p' && type === 'p') current.lines.push(text);
      else { current = { type, lines: [text] }; blocks.push(current); }
    }
  }
  return blocks;
}

/** 行內格式：**粗體**、`代碼`、[[連結]]。回傳 [{ type: 'text'|'bold'|'code'|'link', text, id? }]。 */
export function parseInline(text) {
  const parts = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\[\[([a-z0-9-]+)(?:\|([^\]]+))?\]\]/g;
  let last = 0;
  for (const match of String(text || '').matchAll(pattern)) {
    if (match.index > last) parts.push({ type: 'text', text: text.slice(last, match.index) });
    if (match[1]) parts.push({ type: 'bold', text: match[1] });
    else if (match[2]) parts.push({ type: 'code', text: match[2] });
    else parts.push({ type: 'link', id: match[3], text: match[4] || null });
    last = match.index + match[0].length;
  }
  if (last < String(text || '').length) parts.push({ type: 'text', text: text.slice(last) });
  return parts;
}

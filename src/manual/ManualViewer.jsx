// src/manual/ManualViewer.jsx
// 使用說明書的星圖檢視器（類似 Obsidian 的 Graph view）：力導向排版的星星（筆記）與連線，
// 拖曳星星、拖曳背景平移、滾輪或雙指縮放；滑過時高亮相鄰的筆記；點星星在右側（手機在下方）閱讀。
// 另有清單模式與搜尋。admin 模式多了「開放給使用者」的勾選。
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, List, Minus, Network, Plus, Scan, Search, X } from 'lucide-react';
import { MANUAL_GROUPS } from './manualContent.js';
import { buildGraph, parseBlocks, parseInline, searchNotes } from './manualGraph.js';
import './manual.css';

const GROUP = new Map(MANUAL_GROUPS.map((group) => [group.id, group]));
const colorOf = (groupId) => GROUP.get(groupId)?.color || '#999';

/** 筆記內文：連到看不到的筆記時顯示成一般文字。 */
function NoteBody({ body, available, titles, onOpen }) {
  const inline = (text, key) => parseInline(text).map((part, index) => {
    const id = `${key}-${index}`;
    if (part.type === 'bold') return <b key={id}>{part.text}</b>;
    if (part.type === 'code') return <code key={id}>{part.text}</code>;
    if (part.type === 'link') {
      const label = part.text || titles.get(part.id) || part.id;
      return available.has(part.id)
        ? <button key={id} type="button" className="manual-link" onClick={() => onOpen(part.id)}>{label}</button>
        : <span key={id}>{label}</span>;
    }
    return <React.Fragment key={id}>{part.text}</React.Fragment>;
  });
  return parseBlocks(body).map((block, index) => {
    if (block.type === 'ul') return <ul key={index}>{block.lines.map((line, i) => <li key={i}>{inline(line, `${index}-${i}`)}</li>)}</ul>;
    if (block.type === 'ol') return <ol key={index}>{block.lines.map((line, i) => <li key={i}>{inline(line, `${index}-${i}`)}</li>)}</ol>;
    if (block.type === 'quote') return <blockquote key={index}>{block.lines.map((line, i) => <p key={i}>{inline(line, `${index}-${i}`)}</p>)}</blockquote>;
    return <p key={index}>{block.lines.map((line, i) => <React.Fragment key={i}>{i > 0 && <br />}{inline(line, `${index}-${i}`)}</React.Fragment>)}</p>;
  });
}

/** 力導向排版＋畫布繪製。回傳 canvas 的 ref 與控制函式。 */
function useStarGraph({ nodes, edges, neighbors, selected, highlight, onSelect }) {
  const canvasRef = useRef(null);
  const sim = useRef({ points: new Map(), alpha: 1, view: { x: 0, y: 0, k: 1 }, hover: null, drag: null, frame: 0, size: { w: 0, h: 0 } });
  const latest = useRef({});
  latest.current = { nodes, edges, neighbors, selected, highlight, onSelect };

  // 新的節點放在所屬群組的方向上，已存在的保留位置。
  useEffect(() => {
    const state = sim.current;
    const groups = MANUAL_GROUPS.map((group) => group.id);
    const next = new Map();
    nodes.forEach((node, index) => {
      const old = state.points.get(node.id);
      if (old) { next.set(node.id, old); return; }
      const angle = (groups.indexOf(node.group) / groups.length) * Math.PI * 2;
      const radius = 160 + (index % 7) * 14;
      next.set(node.id, { x: Math.cos(angle) * radius + (Math.random() - 0.5) * 60, y: Math.sin(angle) * radius + (Math.random() - 0.5) * 60, vx: 0, vy: 0 });
    });
    state.points = next;
    state.alpha = 1;
  }, [nodes]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const state = sim.current;
    const { nodes: list, edges: links, neighbors: near, selected: picked, highlight: lit } = latest.current;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = state.size;
    const style = getComputedStyle(canvas);
    const ink = style.getPropertyValue('--ink').trim() || '#ddd';
    const muted = style.getPropertyValue('--muted').trim() || '#888';
    const accent = style.getPropertyValue('--accent').trim() || '#d4a64a';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const { x: ox, y: oy, k } = state.view;
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (w / 2 + ox), dpr * (h / 2 + oy));
    const focus = state.hover || picked;
    const focusSet = focus ? new Set([focus, ...(near.get(focus) || [])]) : null;
    const dimmed = (id) => (lit && !lit.has(id)) || (focusSet && !focusSet.has(id));
    // 連線
    for (const [a, b] of links) {
      const p = state.points.get(a);
      const q = state.points.get(b);
      if (!p || !q) continue;
      const strong = focus && (a === focus || b === focus);
      ctx.strokeStyle = strong ? accent : muted;
      ctx.globalAlpha = strong ? 0.85 : (dimmed(a) || dimmed(b)) ? 0.06 : 0.22;
      ctx.lineWidth = (strong ? 1.6 : 0.8) / Math.max(0.6, k);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    }
    // 星星
    for (const node of list) {
      const p = state.points.get(node.id);
      if (!p) continue;
      const r = 4 + Math.sqrt(node.degree) * 2.1;
      const off = dimmed(node.id);
      ctx.globalAlpha = off ? 0.18 : 1;
      ctx.shadowColor = colorOf(node.group);
      ctx.shadowBlur = off ? 0 : node.id === picked ? 22 : 10;
      ctx.fillStyle = colorOf(node.group);
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      if (node.id === picked) {
        ctx.strokeStyle = accent; ctx.lineWidth = 2 / k;
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2); ctx.stroke();
      }
      const showLabel = !off && (node.id === focus || focusSet?.has(node.id) || node.degree >= 7 || k >= 1.35 || (lit && lit.has(node.id)));
      if (showLabel) {
        ctx.globalAlpha = off ? 0.3 : 0.95;
        ctx.fillStyle = node.id === focus ? accent : ink;
        ctx.font = `${node.id === focus ? 600 : 500} ${12 / Math.max(0.75, Math.min(k, 1.6))}px system-ui, "Noto Sans TC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(node.title, p.x, p.y + r + 13 / Math.max(0.75, Math.min(k, 1.6)));
      }
    }
    ctx.globalAlpha = 1;
  }, []);

  // 物理模擬：互斥、連線彈簧、往中心的引力與同群組的聚集。
  const step = useCallback(() => {
    const state = sim.current;
    const { nodes: list, edges: links } = latest.current;
    const pts = list.map((node) => [node, state.points.get(node.id)]).filter(([, p]) => p);
    const alpha = state.alpha;
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i][1];
      for (let j = i + 1; j < pts.length; j += 1) {
        const q = pts[j][1];
        let dx = p.x - q.x; let dy = p.y - q.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const force = Math.min(8, 2600 / d2) * alpha;
        const d = Math.sqrt(d2);
        p.vx += (dx / d) * force; p.vy += (dy / d) * force;
        q.vx -= (dx / d) * force; q.vy -= (dy / d) * force;
      }
    }
    for (const [a, b] of links) {
      const p = state.points.get(a); const q = state.points.get(b);
      if (!p || !q) continue;
      const dx = q.x - p.x; const dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const force = (d - 70) * 0.012 * alpha;
      p.vx += (dx / d) * force; p.vy += (dy / d) * force;
      q.vx -= (dx / d) * force; q.vy -= (dy / d) * force;
    }
    const centers = new Map();
    for (const [node, p] of pts) {
      const c = centers.get(node.group) || { x: 0, y: 0, n: 0 };
      c.x += p.x; c.y += p.y; c.n += 1;
      centers.set(node.group, c);
    }
    for (const [node, p] of pts) {
      const c = centers.get(node.group);
      p.vx += ((c.x / c.n) - p.x) * 0.004 * alpha - p.x * 0.0035 * alpha;
      p.vy += ((c.y / c.n) - p.y) * 0.004 * alpha - p.y * 0.0035 * alpha;
      if (state.drag?.id === node.id) { p.vx = 0; p.vy = 0; continue; }
      p.vx *= 0.82; p.vy *= 0.82;
      p.x += p.vx; p.y += p.vy;
    }
    state.alpha = Math.max(0, alpha * 0.985 - 0.0005);
  }, []);

  useEffect(() => {
    const state = sim.current;
    const loop = () => {
      if (state.alpha > 0.002 || state.drag) step();
      draw();
      state.frame = requestAnimationFrame(loop);
    };
    state.frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(state.frame);
  }, [draw, step]);

  // 畫布大小跟著容器。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const resize = () => {
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      sim.current.size = { w: rect.width, h: rect.height };
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas.parentElement);
    return () => observer.disconnect();
  }, []);

  const toWorld = (event) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const { x, y, k } = sim.current.view;
    return { x: (event.clientX - rect.left - rect.width / 2 - x) / k, y: (event.clientY - rect.top - rect.height / 2 - y) / k };
  };
  const hit = (point) => {
    const state = sim.current;
    let best = null; let bestD = Infinity;
    for (const node of latest.current.nodes) {
      const p = state.points.get(node.id);
      if (!p) continue;
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      const r = 4 + Math.sqrt(node.degree) * 2.1 + 6 / state.view.k;
      if (d < r && d < bestD) { best = node.id; bestD = d; }
    }
    return best;
  };

  // 指標事件：拖曳星星、平移、雙指縮放、點選。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const state = sim.current;
    const pointers = new Map();
    let pinch = null;
    const down = (event) => {
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: state.view.k };
        state.drag = null;
        return;
      }
      const point = toWorld(event);
      const id = hit(point);
      state.drag = { id, start: { x: event.clientX, y: event.clientY }, view: { ...state.view }, moved: false };
      if (id) state.alpha = Math.max(state.alpha, 0.25);
    };
    const move = (event) => {
      if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        state.view.k = Math.min(3, Math.max(0.35, pinch.k * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)));
        return;
      }
      const drag = state.drag;
      if (!drag) {
        const id = hit(toWorld(event));
        if (id !== state.hover) { state.hover = id; canvas.style.cursor = id ? 'pointer' : 'grab'; }
        return;
      }
      const dx = event.clientX - drag.start.x; const dy = event.clientY - drag.start.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (drag.id) {
        const p = state.points.get(drag.id);
        const point = toWorld(event);
        if (p) { p.x = point.x; p.y = point.y; }
        state.alpha = Math.max(state.alpha, 0.12);
      } else {
        state.view.x = drag.view.x + dx;
        state.view.y = drag.view.y + dy;
      }
    };
    const up = (event) => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = null;
      const drag = state.drag;
      state.drag = null;
      if (drag && !drag.moved && drag.id) latest.current.onSelect(drag.id);
    };
    const wheel = (event) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const { view } = state;
      const factor = Math.exp(-event.deltaY * 0.0015);
      const k = Math.min(3, Math.max(0.35, view.k * factor));
      const mx = event.clientX - rect.left - rect.width / 2;
      const my = event.clientY - rect.top - rect.height / 2;
      view.x = mx - ((mx - view.x) * k) / view.k;
      view.y = my - ((my - view.y) * k) / view.k;
      view.k = k;
    };
    const leave = () => { state.hover = null; };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const zoom = (factor) => { const v = sim.current.view; v.k = Math.min(3, Math.max(0.35, v.k * factor)); };
  const fit = () => {
    const state = sim.current;
    const pts = [...state.points.values()];
    if (!pts.length) return;
    const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y);
    const width = Math.max(...xs) - Math.min(...xs) + 120;
    const height = Math.max(...ys) - Math.min(...ys) + 120;
    const k = Math.min(1.6, Math.max(0.35, Math.min(state.size.w / width, state.size.h / height)));
    state.view = { k, x: -((Math.max(...xs) + Math.min(...xs)) / 2) * k, y: -((Math.max(...ys) + Math.min(...ys)) / 2) * k };
  };
  /** 把某顆星移到畫面中央。 */
  const center = (id) => {
    const p = sim.current.points.get(id);
    if (!p) return;
    const v = sim.current.view;
    v.x = -p.x * v.k; v.y = -p.y * v.k;
  };
  return { canvasRef, zoom, fit, center };
}

/** 星圖畫布（切到星圖模式時才掛上，事件與尺寸監聽跟著建立）。 */
function StarGraph({ graph, count, selected, highlight, onSelect }) {
  const star = useStarGraph({ nodes: graph.nodes, edges: graph.edges, neighbors: graph.neighbors, selected, highlight, onSelect });
  useEffect(() => { if (selected) star.center(selected); }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="manual-graph">
      <canvas ref={star.canvasRef} role="img" aria-label={`使用說明書星圖，共 ${count} 篇筆記，點選星星閱讀`} />
      <div className="manual-zoom">
        <button type="button" aria-label="放大" onClick={() => star.zoom(1.25)}><Plus size={14} /></button>
        <button type="button" aria-label="縮小" onClick={() => star.zoom(0.8)}><Minus size={14} /></button>
        <button type="button" aria-label="全部顯示" onClick={star.fit}><Scan size={14} /></button>
      </div>
      <p className="manual-tip">拖曳星星或背景、滾輪縮放；滑過星星看關聯，點一下閱讀。</p>
    </div>
  );
}

/**
 * notes：要顯示的筆記；admin 模式時傳 published（Set）與 onTogglePublish(id)、onToggleGroup(groupId, on)。
 * startId：一開始打開的筆記。
 */
export default function ManualViewer({ notes, startId = 'home', admin = false, published = null, onTogglePublish = null, onToggleGroup = null }) {
  const graph = useMemo(() => buildGraph(notes), [notes]);
  const byId = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);
  const titles = useMemo(() => new Map(notes.map((note) => [note.id, note.title])), [notes]);
  const available = useMemo(() => new Set(notes.map((note) => note.id)), [notes]);
  const [selected, setSelected] = useState(() => (byId.has(startId) ? startId : notes[0]?.id || null));
  const [history, setHistory] = useState([]);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState(() => (window.matchMedia?.('(max-width: 640px)').matches ? 'list' : 'graph'));
  const [hiddenGroups, setHiddenGroups] = useState(() => new Set());
  const hits = useMemo(() => searchNotes(notes, query), [notes, query]);
  const highlight = useMemo(() => {
    if (query.trim()) return new Set(hits);
    if (hiddenGroups.size) return new Set(notes.filter((note) => !hiddenGroups.has(note.group)).map((note) => note.id));
    return null;
  }, [hiddenGroups, hits, notes, query]);
  const noteRef = useRef(null);
  const userOpened = useRef(false);
  const open = useCallback((id) => {
    if (!byId.has(id)) return;
    userOpened.current = true;
    setSelected((current) => { if (current && current !== id) setHistory((list) => [...list, current].slice(-30)); return id; });
  }, [byId]);
  // 窄螢幕上內容在星圖或清單下面：使用者點選後捲到內容。
  useEffect(() => {
    if (!userOpened.current || !window.matchMedia?.('(max-width: 860px)').matches) return;
    noteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [selected]);
  useEffect(() => { if (!byId.has(selected)) setSelected(notes[0]?.id || null); }, [byId, notes, selected]);
  const note = selected ? byId.get(selected) : null;
  const related = note ? [...(graph.neighbors.get(note.id) || [])].map((id) => byId.get(id)).filter(Boolean) : [];
  const groupsInUse = MANUAL_GROUPS.filter((group) => notes.some((item) => item.group === group.id));
  const publishedCount = published ? notes.filter((item) => published.has(item.id)).length : 0;

  return (
    <div className="manual">
      <div className="manual-bar">
        <div className="manual-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={query} placeholder="搜尋說明書…" aria-label="搜尋說明書"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && hits[0]) open(hits[0]); }} />
          {query && <button type="button" className="manual-icon" aria-label="清除搜尋" onClick={() => setQuery('')}><X size={14} /></button>}
        </div>
        <div className="manual-modes" role="group" aria-label="檢視方式">
          <button type="button" aria-pressed={mode === 'graph'} onClick={() => setMode('graph')}><Network size={14} />星圖</button>
          <button type="button" aria-pressed={mode === 'list'} onClick={() => setMode('list')}><List size={14} />清單</button>
        </div>
        {admin && <span className="manual-count">已開放 {publishedCount} / {notes.length} 篇</span>}
      </div>
      <div className="manual-legend" aria-label="分類">
        {groupsInUse.map((group) => {
          const off = hiddenGroups.has(group.id);
          return (
            <button key={group.id} type="button" className={`manual-chip ${off ? 'off' : ''}`} aria-pressed={!off}
              onClick={() => setHiddenGroups((set) => { const next = new Set(set); if (next.has(group.id)) next.delete(group.id); else next.add(group.id); return next; })}>
              <i style={{ background: group.color }} />{group.label}
            </button>
          );
        })}
      </div>
      {query.trim() && (
        <div className="manual-hits" role="status">
          {hits.length ? hits.slice(0, 12).map((id) => <button key={id} type="button" className="manual-hit" onClick={() => open(id)}>{titles.get(id)}</button>) : <span className="manual-muted">找不到符合的筆記。</span>}
        </div>
      )}
      <div className={`manual-body ${mode}`}>
        {mode === 'graph' ? (
          <StarGraph graph={graph} count={notes.length} selected={selected} highlight={highlight} onSelect={open} />
        ) : (
          <div className="manual-list">
            {groupsInUse.map((group) => {
              const items = notes.filter((item) => item.group === group.id);
              const allOn = published && items.every((item) => published.has(item.id));
              return (
                <section key={group.id}>
                  <div className="manual-list-head">
                    <i style={{ background: group.color }} /><b>{group.label}</b><span className="manual-muted">{items.length}</span>
                    {admin && onToggleGroup && (
                      <label className="manual-publish"><input type="checkbox" checked={Boolean(allOn)} onChange={(event) => onToggleGroup(group.id, event.target.checked)} />整組開放</label>
                    )}
                  </div>
                  <ul>
                    {items.map((item) => (
                      <li key={item.id}>
                        {admin && onTogglePublish && <input type="checkbox" aria-label={`開放「${item.title}」`} checked={published.has(item.id)} onChange={() => onTogglePublish(item.id)} />}
                        <button type="button" className={`manual-item ${item.id === selected ? 'on' : ''}`} onClick={() => open(item.id)}>{item.title}</button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
        <article ref={noteRef} className="manual-note" aria-live="polite">
          {!note ? <p className="manual-muted">選一顆星星開始閱讀。</p> : (
            <>
              <div className="manual-note-head">
                {history.length > 0 && (
                  <button type="button" className="manual-icon" aria-label="上一篇" onClick={() => {
                    const previous = history.at(-1);
                    setHistory((list) => list.slice(0, -1));
                    setSelected(previous);
                  }}><ArrowLeft size={15} /></button>
                )}
                <span className="manual-group" style={{ '--c': colorOf(note.group) }}>{GROUP.get(note.group)?.label}</span>
                {admin && onTogglePublish && (
                  <label className="manual-publish"><input type="checkbox" checked={published.has(note.id)} onChange={() => onTogglePublish(note.id)} />開放給使用者</label>
                )}
              </div>
              <h2>{note.title}</h2>
              <div className="manual-text"><NoteBody body={note.body} available={available} titles={titles} onOpen={open} /></div>
              {related.length > 0 && (
                <div className="manual-related">
                  <div className="manual-muted">相關筆記</div>
                  <div>{related.map((item) => <button key={item.id} type="button" className="manual-chip" onClick={() => open(item.id)}><i style={{ background: colorOf(item.group) }} />{item.title}</button>)}</div>
                </div>
              )}
            </>
          )}
        </article>
      </div>
    </div>
  );
}

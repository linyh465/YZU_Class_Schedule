// cloud/announceService.js
// FEATURE-001：選課公告來源管理、自動爬蟲、公告審核與版本管理（yzu-seats 服務的一部分）。
// 資料（只有伺服器以 Admin SDK 讀寫；registrationPublished 公開唯讀）：
//  - announceSources/{id}：公告來源與爬取排程、狀態
//  - announceItems/{urlId}：每一則公告（網址、內容雜湊、最後異動）
//  - announceSnapshots/{auto}：每次內容變動的純文字快照（歷史資料）
//  - announceRuns/{auto}：爬蟲執行日誌
//  - registrationTerms/{學期}：版本號計數與目前發布的版本
//  - registrationVersions/{學期}_{版本}：每個版本（pending 待審核、published 發布中、superseded 已被取代、rejected 已拒絕）
//  - registrationPublished/{學期}：目前發布的版本（網站讀取）
// 爬蟲或擷取的結果只會建立「待審核」版本，必須由管理員核准才會發布；發布前再驗證一次格式。
import { FetchBlockedError, createCrawler } from './announceFetch.js';
import {
  MAX_DETAILS_PER_RUN, MAX_SOURCES, SCHEDULE_MODES, SOURCE_CATEGORIES, SOURCE_TYPES, backoffMs, contentHash, extractRegistration, isSourceDue,
  missingScheduleNotice, nextCrawlMs, normalizeSource, parseAnnouncementHtml, pickDetailLinks, proposeRegistration, relevantLinks, urlId,
} from './announceLogic.js';
import { TERM_RE, diffRegistration, normalizeRegistration } from '../shared/registrationSchema.js';
import { builtinRegistration, setPublishedRegistration } from '../shared/registrationInfo.js';

const VERSION_STATUSES = ['pending', 'published', 'superseded', 'rejected'];
const RUN_REQUESTS = 2 + MAX_DETAILS_PER_RUN + 1;
const PUBLISHED_TTL_MS = 5 * 60_000;
/** 檢查「目前學期有沒有核准的時程」的間隔（同一個執行個體內）。 */
const MISSING_CHECK_MS = 60 * 60_000;

/**
 * @param {{ db, Timestamp, HttpError, audit, notifyAdmin, log, controlRef, loadControl, currentTerm }} deps
 */
export function createAnnounceService(deps) {
  const { db, Timestamp, HttpError, audit, notifyAdmin, log, controlRef, loadControl, currentTerm = '' } = deps;
  const sources = db.collection('announceSources');
  const items = db.collection('announceItems');
  const snapshots = db.collection('announceSnapshots');
  const runs = db.collection('announceRuns');
  const versions = db.collection('registrationVersions');
  const termRef = (term) => db.doc(`registrationTerms/${term}`);
  const publishedRef = (term) => db.doc(`registrationPublished/${term}`);
  const versionId = (term, version) => `${term}_${String(version).padStart(4, '0')}`;
  const iso = (value) => (value?.toDate ? value.toDate().toISOString() : value || null);
  const bad = (code, message, status = 400) => new HttpError(status, code, message);

  // ---------- 發布版本（網站與機器人時段判斷使用） ----------
  const publishedCache = new Map();
  async function loadPublished(term, { force = false } = {}) {
    if (!TERM_RE.test(String(term || ''))) return null;
    const cached = publishedCache.get(term);
    if (!force && cached && Date.now() - cached.at < PUBLISHED_TTL_MS) return cached.value;
    let value = null;
    try {
      const snap = await publishedRef(term).get();
      if (snap.exists) {
        const doc = snap.data();
        value = { version: doc.version, data: normalizeRegistration(doc.data), publishedAt: iso(doc.publishedAt), publishedBy: doc.publishedBy || '' };
      }
    } catch (error) {
      log('WARNING', 'Published registration read failed', { term, code: error?.code ?? null });
      return cached?.value ?? null;
    }
    publishedCache.set(term, { at: Date.now(), value });
    setPublishedRegistration(term, value?.data || null, { version: value?.version, publishedAt: value?.publishedAt });
    return value;
  }

  async function currentRegistration(term) {
    const published = await loadPublished(term);
    if (published) return { version: published.version, data: published.data };
    const builtin = builtinRegistration(term);
    return builtin ? { version: 0, data: normalizeRegistration(builtin) } : null;
  }

  // ---------- 版本 ----------
  async function createVersion(term, data, meta) {
    const clean = normalizeRegistration({ ...data, term });
    return db.runTransaction(async (tx) => {
      const counter = (await tx.get(termRef(term))).data() || {};
      const version = (Number(counter.lastVersion) || 0) + 1;
      tx.set(termRef(term), { lastVersion: version, updatedAt: Timestamp.now() }, { merge: true });
      tx.set(versions.doc(versionId(term, version)), {
        term, version, status: 'pending', data: clean, basedOn: Number(meta.basedOn) || 0, origin: meta.origin || 'admin',
        sourceId: meta.sourceId || null, itemId: meta.itemId || null, extracted: meta.extracted || null, changed: meta.changed || [],
        note: String(meta.note || '').slice(0, 500), createdAt: Timestamp.now(), createdBy: meta.by || 'crawler',
      });
      return version;
    });
  }

  async function publishVersion(term, version, user, { rollbackOf = null } = {}) {
    const ref = versions.doc(versionId(term, version));
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw bad('announce/not-found', '找不到這個版本。', 404);
      const doc = snap.data();
      if (doc.status !== 'pending') throw bad('announce/bad-state', '只有待審核的版本可以核准發布。', 409);
      const data = normalizeRegistration(doc.data);
      const counter = (await tx.get(termRef(term))).data() || {};
      const previous = Number(counter.publishedVersion) || 0;
      if (previous && previous !== version) tx.set(versions.doc(versionId(term, previous)), { status: 'superseded', supersededAt: Timestamp.now() }, { merge: true });
      tx.set(ref, { status: 'published', data, reviewedBy: user.email, reviewedAt: Timestamp.now(), ...(rollbackOf ? { rollbackOf } : {}) }, { merge: true });
      tx.set(publishedRef(term), { term, version, data, publishedAt: Timestamp.now(), publishedBy: user.email });
      tx.set(termRef(term), { publishedVersion: version, updatedAt: Timestamp.now() }, { merge: true });
      return { previous, data };
    });
    publishedCache.delete(term);
    setPublishedRegistration(term, result.data, { version, publishedAt: new Date().toISOString() });
    await audit({ kind: 'admin-change', system: 'yzu', uid: user.uid, email: user.email, target: 'registration', action: rollbackOf ? 'rollback' : 'publish', trigger: 'user', detail: `${term} v${version}${result.previous ? `（取代 v${result.previous}）` : ''}${rollbackOf ? `，回復自 v${rollbackOf}` : ''}` });
    return version;
  }

  // ---------- 爬蟲 ----------
  async function recordItem(sourceId, source, item, now, result) {
    const ref = items.doc(urlId(item.url));
    const previous = (await ref.get()).data();
    const at = Timestamp.fromDate(now);
    if (previous && previous.hash === item.hash) {
      await ref.set({ lastSeenAt: at }, { merge: true });
      return;
    }
    // 重複公告：不同網址但內容完全一樣，只記錄指向既有的公告。
    if (!previous && item.hash) {
      const duplicate = (await items.where('hash', '==', item.hash).limit(1).get()).docs[0];
      if (duplicate) {
        await ref.set({ sourceId, url: item.url, title: item.title, kind: item.kind, hash: item.hash, duplicateOf: duplicate.id, firstSeenAt: at, lastSeenAt: at });
        result.duplicates += 1;
        return;
      }
    }
    const term = source.year && source.semester ? `${source.year}-${source.semester}` : null;
    await ref.set({
      sourceId, url: item.url, title: item.title, kind: item.kind, hash: item.hash, size: item.size || 0, term,
      publishedAt: item.publishedAt || null, firstSeenAt: previous?.firstSeenAt || at, lastSeenAt: at, changedAt: at,
      versions: (Number(previous?.versions) || 0) + 1, duplicateOf: null,
    }, { merge: true });
    await snapshots.add({ itemId: ref.id, sourceId, url: item.url, title: item.title, hash: item.hash, kind: item.kind, text: String(item.text || '').slice(0, 20_000), change: previous ? 'changed' : 'new', fetchedAt: at });
    if (previous) result.changedItems += 1; else result.newItems += 1;
    if (!item.text || item.kind === 'list') return;
    // 結構化擷取 → 與目前發布的版本比對 → 有差異才建立待審核版本。
    const extracted = extractRegistration(item.text, { year: source.year, semester: source.semester });
    const extractedTerm = extracted.term?.year && extracted.term?.semester ? `${extracted.term.year}-${extracted.term.semester}` : term;
    if (!extractedTerm || !TERM_RE.test(extractedTerm) || (!extracted.dates.length && !extracted.credits)) return;
    const current = await currentRegistration(extractedTerm);
    let proposal;
    try {
      proposal = proposeRegistration(current?.data || null, extracted, { term: extractedTerm, sourceUrl: item.url, sourceTitle: item.title });
    } catch (error) {
      result.warnings.push(`擷取結果格式不符，未建立版本：${String(error.message).slice(0, 80)}`);
      return;
    }
    if (diffRegistration(current?.data, proposal.data).empty) return;
    const version = await createVersion(extractedTerm, proposal.data, {
      origin: 'crawler', sourceId, itemId: ref.id, basedOn: current?.version || 0, changed: proposal.changed, by: 'crawler',
      extracted: { term: extracted.term, credits: extracted.credits, dates: extracted.dates.map(({ line, ...rest }) => ({ ...rest, line: String(line || '').slice(0, 200) })) },
      note: `由「${source.name}」的公告「${String(item.title || '').slice(0, 60)}」擷取`,
    });
    result.drafts += 1;
    await notifyAdmin(`［選課公告］${extractedTerm} 有新的待審核版本 v${version}（${source.name}）。請到 /admin「選課公告」審核。`, 'info').catch(() => {});
  }

  async function crawlSource(id, source, { trigger = 'schedule', now = new Date(), deadline = Infinity, fetchImpl } = {}) {
    const started = Date.now();
    const crawler = createCrawler({ maxRequests: RUN_REQUESTS, deadline, ...(fetchImpl ? { fetchImpl } : {}) });
    const result = { ok: false, newItems: 0, changedItems: 0, duplicates: 0, drafts: 0, requests: 0, warnings: [], error: null };
    try {
      const page = await crawler.fetch(source.url);
      const found = [];
      if (page.kind === 'pdf') {
        // PDF 不解析內容（避免解析惡意檔案）：記錄雜湊與大小做異動偵測，請管理員開啟原檔檢視。
        found.push({ url: page.url, title: source.name, kind: 'pdf', hash: contentHash(page.body.toString('base64')), size: page.body.length, text: '' });
      } else {
        const parsed = parseAnnouncementHtml(page.text, page.url);
        if (source.type === 'list') {
          const links = relevantLinks(parsed.links);
          found.push({ url: page.url, title: parsed.title || source.name, kind: 'list', hash: contentHash(links.map((link) => `${link.url} ${link.title}`).join('\n')), text: links.map((link) => `${link.title}　${link.url}`).join('\n') });
          // 新的詳細頁優先，剩下的名額輪流重新檢查舊的詳細頁（偵測同一網址的內容更正）；只看前 50 個相關連結。
          const known = new Map();
          for (const link of links.slice(0, 50)) {
            const snap = await items.doc(urlId(link.url)).get();
            if (snap.exists) known.set(link.url, snap.data().lastSeenAt?.toMillis?.() || 0);
          }
          for (const link of pickDetailLinks(links.slice(0, 50), known, now.getTime())) {
            try {
              const detail = await crawler.fetch(link.url);
              if (detail.kind === 'pdf') found.push({ url: detail.url, title: link.title, kind: 'pdf', hash: contentHash(detail.body.toString('base64')), size: detail.body.length, text: '' });
              else {
                const info = parseAnnouncementHtml(detail.text, detail.url);
                found.push({ url: detail.url, title: info.title || link.title, kind: 'html', hash: contentHash(info.text), text: info.text, publishedAt: info.publishedAt });
              }
            } catch (error) {
              result.warnings.push(`${link.title.slice(0, 40)}：${String(error.message || error.code).slice(0, 80)}`);
              if (error?.code === 'fetch/limit' || error?.code === 'fetch/deadline') break;
            }
          }
        } else {
          found.push({ url: page.url, title: parsed.title || source.name, kind: 'html', hash: contentHash(parsed.text), text: parsed.text, publishedAt: parsed.publishedAt });
        }
      }
      for (const item of found) await recordItem(id, source, item, now, result);
      result.ok = true;
    } catch (error) {
      result.error = { code: error instanceof FetchBlockedError ? error.code : error?.code || 'fetch/error', message: String(error?.message || '未知錯誤').slice(0, 200) };
    }
    result.requests = crawler.used;
    const failCount = result.ok ? 0 : (Number(source.failCount) || 0) + 1;
    const scheduled = nextCrawlMs(source.schedule, now.getTime(), now.getTime());
    // 失敗時依指數退避重試，但不晚於原本的下一次排程。
    const next = result.ok ? scheduled : Math.min(now.getTime() + backoffMs(failCount), scheduled || Infinity);
    const summary = result.ok
      ? `成功：新增 ${result.newItems}、異動 ${result.changedItems}、重複 ${result.duplicates}、待審核版本 ${result.drafts}${result.warnings.length ? `；${result.warnings.length} 則警告` : ''}`
      : `失敗：${result.error.message}`;
    await sources.doc(id).set({
      lastCrawlAt: Timestamp.fromDate(now), ...(result.ok ? { lastSuccessAt: Timestamp.fromDate(now) } : {}),
      lastResult: summary, error: result.ok ? null : result.error, failCount,
      nextCrawlMs: Number.isFinite(next) && next ? next : null,
    }, { merge: true });
    await runs.add({
      sourceId: id, sourceName: source.name, at: Timestamp.fromDate(now), trigger, ok: result.ok, durationMs: Date.now() - started, requests: result.requests,
      newItems: result.newItems, changedItems: result.changedItems, duplicates: result.duplicates, drafts: result.drafts, warnings: result.warnings.slice(0, 10), error: result.error,
    });
    if (!result.ok && failCount === 3) await notifyAdmin(`［選課公告］「${source.name}」連續 3 次爬取失敗：${result.error.message}`, 'warn').catch(() => {});
    return result;
  }

  // ---------- 新學期還沒有核准的時程：提醒管理員 ----------
  let missingCheckedAt = 0;
  /** 目前學期沒有核准的時程（也沒有內建資料）時通知管理員；同一學期每 3 天最多一次，核准後就不再提醒。 */
  async function remindMissingSchedule(term, now) {
    if (!TERM_RE.test(String(term || '')) || now.getTime() - missingCheckedAt < MISSING_CHECK_MS) return null;
    missingCheckedAt = now.getTime();
    if (builtinRegistration(term) || await loadPublished(term)) return null;
    const ref = termRef(term);
    const counter = (await ref.get()).data() || {};
    // 不加排序與複合條件（避免需要索引），一學期最多讀 300 個版本。
    const pendingCount = (await versions.where('term', '==', term).limit(300).get()).docs.filter((doc) => doc.data().status === 'pending').length;
    const text = missingScheduleNotice({
      term, hasBuiltin: false, hasPublished: false, pendingCount, nowMs: now.getTime(), lastRemindedMs: counter.missingRemindedAt?.toMillis?.() || 0,
    });
    if (!text) return null;
    await ref.set({ missingRemindedAt: Timestamp.fromDate(now) }, { merge: true });
    await notifyAdmin(text, 'warn').catch(() => {});
    return text;
  }

  /** 排程每輪：最多爬一個到期的來源（時間不夠就留到下一輪）。 */
  async function tick(now, deadline) {
    const control = await loadControl();
    await remindMissingSchedule(currentTerm, now)
      .catch((error) => log('WARNING', 'Missing schedule check failed', { code: error?.code ?? null }));
    if (control.announceSettings?.paused) return 0;
    const snap = await sources.where('autoMonitor', '==', true).limit(MAX_SOURCES).get();
    const due = snap.docs.filter((doc) => isSourceDue(doc.data(), now.getTime())).sort((a, b) => (a.data().nextCrawlMs || 0) - (b.data().nextCrawlMs || 0));
    if (!due.length || Date.now() + 20_000 > deadline) return 0;
    const doc = due[0];
    // 先佔住，避免多個執行個體同時爬同一個來源。
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      if (!isSourceDue(fresh.data(), Date.now())) return false;
      tx.set(doc.ref, { nextCrawlMs: Date.now() + 10 * 60_000 }, { merge: true });
      return true;
    });
    if (!claimed) return 0;
    await crawlSource(doc.id, doc.data(), { trigger: 'schedule', now, deadline });
    return 1;
  }

  // ---------- 管理員 API ----------
  function sourceView(doc) {
    const data = doc.data();
    return {
      id: doc.id, name: data.name, url: data.url, year: data.year || '', semester: data.semester || '', category: data.category, type: data.type,
      enabled: Boolean(data.enabled), autoMonitor: Boolean(data.autoMonitor), archived: Boolean(data.archived), schedule: data.schedule, notes: data.notes || '',
      lastCrawlAt: iso(data.lastCrawlAt), lastSuccessAt: iso(data.lastSuccessAt), lastResult: data.lastResult || '', error: data.error || null,
      failCount: Number(data.failCount) || 0, nextCrawlAt: data.nextCrawlMs && data.enabled && data.autoMonitor && !data.archived ? new Date(data.nextCrawlMs).toISOString() : null,
      createdAt: iso(data.createdAt), updatedAt: iso(data.updatedAt),
    };
  }

  function versionView(doc, published) {
    const data = doc.data();
    return {
      id: doc.id, term: data.term, version: data.version, status: data.status, origin: data.origin, basedOn: data.basedOn || 0, note: data.note || '',
      sourceId: data.sourceId || null, itemId: data.itemId || null, extracted: data.extracted || null, changed: data.changed || [],
      createdAt: iso(data.createdAt), createdBy: data.createdBy || '', reviewedAt: iso(data.reviewedAt), reviewedBy: data.reviewedBy || '',
      rejectReason: data.rejectReason || '', rollbackOf: data.rollbackOf || null, data: data.data,
      diff: diffRegistration(published?.data || null, data.data),
    };
  }

  async function dashboard(term) {
    const control = await loadControl();
    const [sourceSnap, itemSnap, runSnap, versionSnap, pendingSnap] = await Promise.all([
      sources.limit(MAX_SOURCES).get(),
      items.orderBy('changedAt', 'desc').limit(20).get(),
      runs.orderBy('at', 'desc').limit(30).get(),
      // 不加排序（避免需要複合索引），一學期最多讀 300 個版本後在記憶體排序。
      versions.where('term', '==', term).limit(300).get(),
      versions.where('status', '==', 'pending').limit(30).get(),
    ]);
    const published = await loadPublished(term, { force: true });
    const current = published || (builtinRegistration(term) ? { version: 0, data: normalizeRegistration(builtinRegistration(term)) } : null);
    const sourceList = sourceSnap.docs.map(sourceView).sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, 'zh-Hant'));
    const runList = runSnap.docs.map((doc) => ({ id: doc.id, ...doc.data(), at: iso(doc.data().at) }));
    const byStatus = (list) => list.sort((a, b) => b.version - a.version);
    return {
      term,
      settings: { paused: Boolean(control.announceSettings?.paused) },
      choices: { categories: SOURCE_CATEGORIES, types: SOURCE_TYPES, modes: SCHEDULE_MODES },
      counts: {
        sources: sourceList.filter((item) => !item.archived).length,
        enabled: sourceList.filter((item) => !item.archived && item.enabled).length,
        monitored: sourceList.filter((item) => !item.archived && item.enabled && item.autoMonitor).length,
        pending: pendingSnap.size,
        failing: sourceList.filter((item) => !item.archived && item.failCount > 0).length,
      },
      lastRunAt: runList[0]?.at || null,
      nextRunAt: sourceList.map((item) => item.nextCrawlAt).filter(Boolean).sort()[0] || null,
      sources: sourceList,
      items: itemSnap.docs.map((doc) => ({ id: doc.id, ...doc.data(), changedAt: iso(doc.data().changedAt), firstSeenAt: iso(doc.data().firstSeenAt), lastSeenAt: iso(doc.data().lastSeenAt) })),
      runs: runList,
      published: current ? { version: current.version, data: current.data, publishedAt: published?.publishedAt || null, publishedBy: published?.publishedBy || '', builtin: !published } : null,
      // 這學期沒有核准的時程也沒有內建資料（管理頁顯示提醒）。
      missingSchedule: !current,
      versions: byStatus(versionSnap.docs.map((doc) => versionView(doc, current))),
      pending: byStatus(pendingSnap.docs.map((doc) => versionView(doc, current))).filter((item) => item.term !== term),
    };
  }

  async function action(user, body, term) {
    const kind = String(body?.action || '');
    const now = new Date();
    const at = Timestamp.fromDate(now);
    const id = String(body?.id || '');
    const validId = /^[A-Za-z0-9_-]{1,40}$/.test(id);
    const sourceDoc = async () => {
      if (!validId) throw bad('announce/bad-request', '來源代碼錯誤。');
      const snap = await sources.doc(id).get();
      if (!snap.exists) throw bad('announce/not-found', '找不到這個公告來源。', 404);
      return snap;
    };
    const auditChange = (target, detail) => audit({ kind: 'admin-change', system: 'yzu', uid: user.uid, email: user.email, target, action: kind, trigger: 'user', detail: String(detail).slice(0, 300) });
    const targetTerm = String(body?.term || term);
    if (!TERM_RE.test(targetTerm)) throw bad('announce/bad-request', '學期格式錯誤。');

    if (kind === 'settings') {
      await controlRef().set({ announceSettings: { paused: body?.paused === true, updatedAt: at, updatedBy: user.email } }, { merge: true });
      await auditChange('announce', body?.paused ? '暫停全部自動爬取' : '恢復自動爬取');
    } else if (kind === 'source-save') {
      let source;
      try { source = normalizeSource(body?.source); } catch (error) { throw bad(error.code || 'announce/invalid', error.message); }
      if (validId) {
        const previous = (await sourceDoc()).data();
        const reschedule = JSON.stringify(previous.schedule) !== JSON.stringify(source.schedule) || previous.autoMonitor !== source.autoMonitor || previous.enabled !== source.enabled;
        await sources.doc(id).set({ ...source, updatedAt: at, updatedBy: user.email, ...(reschedule ? { nextCrawlMs: nextCrawlMs(source.schedule, now.getTime()), failCount: 0 } : {}) }, { merge: true });
        await auditChange('announce-source', `${source.name} ${source.url}`);
      } else {
        const count = (await sources.where('archived', '==', false).limit(MAX_SOURCES).get()).size;
        if (count >= MAX_SOURCES) throw bad('announce/limit', `公告來源最多 ${MAX_SOURCES} 個，請先封存不用的來源。`, 409);
        await sources.add({ ...source, archived: false, failCount: 0, nextCrawlMs: nextCrawlMs(source.schedule, now.getTime()), createdAt: at, createdBy: user.email, updatedAt: at, updatedBy: user.email });
        await auditChange('announce-source', `新增 ${source.name} ${source.url}`);
      }
    } else if (kind === 'source-toggle') {
      const data = (await sourceDoc()).data();
      const enabled = body?.enabled === true;
      await sources.doc(id).set({ enabled, updatedAt: at, updatedBy: user.email, nextCrawlMs: enabled ? nextCrawlMs(data.schedule, now.getTime()) : null, failCount: 0 }, { merge: true });
      await auditChange('announce-source', `${data.name} ${enabled ? '啟用' : '停用'}`);
    } else if (kind === 'source-archive') {
      const data = (await sourceDoc()).data();
      const archived = body?.archived !== false;
      await sources.doc(id).set({ archived, enabled: archived ? false : data.enabled, nextCrawlMs: null, updatedAt: at, updatedBy: user.email }, { merge: true });
      await auditChange('announce-source', `${data.name} ${archived ? '封存' : '取消封存'}`);
    } else if (kind === 'source-delete') {
      const data = (await sourceDoc()).data();
      if (!data.archived) throw bad('announce/bad-state', '請先封存，再刪除公告來源（已擷取的公告與版本會保留）。', 409);
      await sources.doc(id).delete();
      await auditChange('announce-source', `刪除 ${data.name}`);
    } else if (kind === 'source-run') {
      const snap = await sourceDoc();
      const data = snap.data();
      if (data.archived) throw bad('announce/bad-state', '已封存的來源不能執行。', 409);
      if (data.lastCrawlAt && now.getTime() - data.lastCrawlAt.toMillis() < 60_000) throw bad('announce/too-soon', '一分鐘內只能手動執行一次。', 429);
      const result = await crawlSource(id, data, { trigger: 'admin', now, deadline: Date.now() + 50_000 });
      await auditChange('announce-source', `手動爬取 ${data.name}：${result.ok ? '成功' : result.error?.message}`);
    } else if (kind === 'version-create') {
      const current = await currentRegistration(targetTerm);
      const base = current?.data || { term: targetTerm, sources: {}, events: [], rules: [], holidays: [] };
      await createVersion(targetTerm, base, { origin: 'admin', basedOn: current?.version || 0, by: user.email, note: String(body?.note || '管理員手動建立').slice(0, 200) });
      await auditChange('registration', `${targetTerm} 建立待審核版本`);
    } else if (kind === 'version-save' || kind === 'version-approve' || kind === 'version-reject') {
      const version = Number(body?.version);
      if (!Number.isInteger(version) || version < 1) throw bad('announce/bad-request', '版本號錯誤。');
      const ref = versions.doc(versionId(targetTerm, version));
      if (kind === 'version-save') {
        let data;
        try { data = normalizeRegistration({ ...body?.data, term: targetTerm }); } catch (error) { throw bad(error.code || 'registration/invalid', error.message); }
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) throw bad('announce/not-found', '找不到這個版本。', 404);
          if (snap.data().status !== 'pending') throw bad('announce/bad-state', '只有待審核的版本可以編輯。', 409);
          tx.set(ref, { data, editedBy: user.email, editedAt: at }, { merge: true });
        });
        await auditChange('registration', `${targetTerm} v${version} 編輯`);
      } else if (kind === 'version-approve') {
        if (body?.confirm !== true) throw bad('announce/bad-request', '請確認要發布這個版本。');
        await publishVersion(targetTerm, version, user);
      } else {
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) throw bad('announce/not-found', '找不到這個版本。', 404);
          if (snap.data().status !== 'pending') throw bad('announce/bad-state', '只有待審核的版本可以拒絕。', 409);
          tx.set(ref, { status: 'rejected', rejectReason: String(body?.reason || '').slice(0, 300), reviewedBy: user.email, reviewedAt: at }, { merge: true });
        });
        await auditChange('registration', `${targetTerm} v${version} 拒絕`);
      }
    } else if (kind === 'version-rollback') {
      // 回復至舊版本：複製舊版本內容成為新版本並立即發布（保留完整歷史，不改動舊版本）。
      const version = Number(body?.version);
      if (body?.confirm !== true) throw bad('announce/bad-request', '請確認要回復到這個版本。');
      const snap = await versions.doc(versionId(targetTerm, version)).get();
      if (!snap.exists || !['published', 'superseded'].includes(snap.data().status)) throw bad('announce/bad-state', '只能回復到曾經發布過的版本。', 409);
      const current = await currentRegistration(targetTerm);
      const created = await createVersion(targetTerm, snap.data().data, { origin: 'rollback', basedOn: current?.version || 0, by: user.email, note: `回復至 v${version}` });
      await publishVersion(targetTerm, created, user, { rollbackOf: version });
    } else if (kind === 'item-snapshots') {
      const itemId = String(body?.itemId || '');
      if (!/^[a-f0-9]{32}$/.test(itemId)) throw bad('announce/bad-request', '公告代碼錯誤。');
      const snap = await snapshots.where('itemId', '==', itemId).limit(20).get();
      return {
        snapshots: snap.docs.map((doc) => ({ id: doc.id, ...doc.data(), fetchedAt: iso(doc.data().fetchedAt) })).sort((a, b) => String(b.fetchedAt).localeCompare(String(a.fetchedAt))),
      };
    } else {
      throw bad('announce/bad-request', '不支援的操作。');
    }
    return dashboard(targetTerm);
  }

  return { tick, dashboard, action, loadPublished, crawlSource, remindMissingSchedule, VERSION_STATUSES };
}

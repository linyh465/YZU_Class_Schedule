import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CATALOG_DEFAULTS, effectiveMode, isBusy, nextCatalogJob, nextCatalogRuns, normalizeCatalogSettings, summarizeExecution, validateCatalogSettings,
} from '../cloud/catalogSchedule.js';
import { normalizeBotConfig } from '../cloud/botLogic.js';
import { autoGroups, groupId, limitProblem, portalChangesFromBot, rowsFromBot } from '../src/new001/assistant.js';
import { freshRooms, roomSchedule } from '../src/new001/model.js';
import { splitInbox, toInboxItem } from '../src/new001/inbox.js';
import { allowedNotifyKinds } from '../shared/notifyKinds.js';
import { FEATURES, resolvePermissions } from '../shared/permissionRules.js';

const H = 3_600_000;
const D = 24 * H;

describe('課程資料排程（管理員設定）', () => {
  const settings = normalizeCatalogSettings({});
  const now = Date.parse('2026-11-24T08:00:00Z');

  it('預設值與不合法的值', () => {
    assert.deepEqual(settings, { ...CATALOG_DEFAULTS });
    assert.equal(normalizeCatalogSettings({ openHours: 1, closedHours: 5, syllabusDays: 99, override: 'x' }).openHours, CATALOG_DEFAULTS.openHours);
  });

  it('選課期間用較短的間隔；從未觸發過時以目前發布的資料時間為準', () => {
    const state = { publishedAt: new Date(now - 7 * H).toISOString() };
    assert.equal(nextCatalogJob(settings, state, { now, windowOpen: true }), 'courses');
    assert.equal(nextCatalogJob(settings, state, { now, windowOpen: false }), null);
    assert.equal(nextCatalogJob(settings, { publishedAt: new Date(now - 8 * D).toISOString() }, { now, windowOpen: false }), 'courses');
  });

  it('執行中不觸發另一個工作；失敗後等一段時間', () => {
    const state = { publishedAt: new Date(now - 30 * D).toISOString(), syllabi: { triggeredAt: new Date(now - 10 * 60_000).toISOString() } };
    assert.equal(isBusy(state, 'syllabi', now), true);
    assert.equal(nextCatalogJob(settings, state, { now, windowOpen: true }), null);
    const done = { ...state, syllabi: { ...state.syllabi, running: false, checkedAt: new Date(now).toISOString() } };
    assert.equal(nextCatalogJob(settings, done, { now, windowOpen: true }), 'courses');
    assert.equal(nextCatalogJob(settings, { ...done, blockedUntil: new Date(now + 60_000).toISOString() }, { now, windowOpen: true }), null);
  });

  it('暫停時只處理管理員按的「立即抓取」', () => {
    const paused = { ...settings, paused: true };
    assert.equal(nextCatalogJob(paused, { publishedAt: 0 }, { now, windowOpen: true }), null);
    assert.equal(nextCatalogJob(paused, { syllabi: { requested: true } }, { now, windowOpen: true }), 'syllabi');
    assert.deepEqual(nextCatalogRuns(paused, {}, { now }), { courses: null, syllabi: null });
  });

  it('課綱：選課期間依天數重抓，非選課期間預設不抓', () => {
    // 全校課程抓完時補抓新課的課綱只會更新 syllabusFetchedAt，不影響全部重抓的排程。
    const state = { publishedAt: new Date(now - H).toISOString(), syllabusFetchedAt: new Date(now - H).toISOString(), syllabusFullRefreshAt: new Date(now - 4 * D).toISOString() };
    assert.equal(nextCatalogJob(settings, state, { now, windowOpen: true }), 'syllabi');
    assert.equal(nextCatalogJob(settings, state, { now, windowOpen: false }), null);
    assert.equal(nextCatalogJob({ ...settings, syllabusInClosed: true }, state, { now, windowOpen: false }), 'syllabi');
  });

  it('強制模式（不限截止或到期自動恢復）', () => {
    assert.equal(effectiveMode({ ...settings, override: 'open', overrideUntil: null }, false, now), 'open');
    assert.equal(effectiveMode({ ...settings, override: 'open', overrideUntil: now - 1 }, false, now), 'closed');
    assert.equal(effectiveMode({ ...settings, override: 'closed', overrideUntil: now + H }, true, now), 'closed');
  });

  it('驗證管理員送來的設定', () => {
    const body = { settings: { paused: false, openHours: 3, closedHours: 72, syllabusDays: 7, syllabusInClosed: false, override: 'open', overrideUntil: null } };
    assert.equal(validateCatalogSettings(body, new Date(now)).overrideUntil, null);
    assert.throws(() => validateCatalogSettings({ settings: { ...body.settings, openHours: 1 } }), /間隔/);
    assert.throws(() => validateCatalogSettings({ settings: { ...body.settings, overrideUntil: '2020-01-01T00:00:00Z' } }, new Date(now)), /晚於/);
  });

  it('Cloud Run 執行紀錄摘要', () => {
    assert.equal(summarizeExecution({ name: 'a/b/exec-1', runningCount: 1 }).state, 'running');
    assert.equal(summarizeExecution({ completionTime: 'x', failedCount: 1 }).state, 'failed');
    assert.equal(summarizeExecution({ completionTime: 'x', succeededCount: 1 }).state, 'succeeded');
    assert.equal(summarizeExecution(null), null);
  });
});

describe('選課助手：依衝堂自動分組', () => {
  const catalog = new Map([
    ['EEA305_A', { times: [{ schd_time: '103' }, { schd_time: '104' }] }],
    ['EEA305_B', { times: [{ schd_time: '209' }, { schd_time: '210' }] }],
    ['MT112_A', { times: [{ schd_time: '104' }, { schd_time: '105' }] }],
    ['EL235_D', { times: [{ schd_time: '506' }] }],
    ['PL334_F', { times: [{ schd_time: '105' }] }],
  ]);
  const lookup = (key) => catalog.get(key);
  const row = (key) => ({ key, deptNo: '311', name: key });

  it('衝堂與同一門課不同班在同一組，依清單順序；不衝堂的各自一組', () => {
    const groups = autoGroups([row('EEA305_A'), row('EL235_D'), row('EEA305_B'), row('MT112_A')], lookup);
    assert.deepEqual(groups.map((group) => group.courses.map((course) => course.key)), [['EEA305_A', 'EEA305_B', 'MT112_A'], ['EL235_D']]);
    assert.equal(new Set(groups.map((group) => group.id)).size, groups.length);
  });

  it('串連的衝堂會標記 chained', () => {
    const [group] = autoGroups([row('EEA305_A'), row('MT112_A'), row('PL334_F')], lookup);
    assert.equal(group.courses.length, 3);
    assert.equal(group.chained, true);
    assert.equal(autoGroups([row('EEA305_A'), row('MT112_A')], lookup)[0].chained, false);
  });

  it('組的代碼不受順序影響；伺服器接受自動分組的結果', () => {
    assert.equal(groupId(['B_A', 'A_A']), groupId(['A_A', 'B_A']));
    const groups = autoGroups(Array.from({ length: 12 }, (_, index) => row(`C${index}_A`)), () => null);
    const config = normalizeBotConfig({ term: '115-2', intervalMin: 5, groups: groups.map(({ id, courses }) => ({ id, courses })) });
    assert.equal(config.groups.length, 12);
    assert.equal(limitProblem(groups, (key, n) => `${key}:${n}`), '');
    assert.match(limitProblem(autoGroups(Array.from({ length: 31 }, (_, index) => row(`D${index}_A`)), () => null), (key) => key), /TooManyCourses/);
  });

  it('機器人設定轉回清單；選上的課（含換班退掉的課）更新 Portal 課表', () => {
    const bot = {
      groups: [{ id: 'g1', courses: [{ key: 'EEA305_B', deptNo: '311', name: 'x', dropKey: 'EEA305_A', dropDeptNo: '311' }] }, { id: 'g2', courses: [{ key: 'EL235_D', deptNo: '901', name: 'y' }] }],
      status: { EEA305_B: { state: 'selected', at: '2026-11-24T01:00:00Z' }, EL235_D: { state: 'failed', at: '2026-11-24T01:00:00Z' } },
    };
    assert.deepEqual(rowsFromBot(bot).map((item) => item.key), ['EEA305_B', 'EL235_D']);
    assert.deepEqual(portalChangesFromBot(bot, ''), { add: ['EEA305_B'], drop: ['EEA305_A'], latest: '2026-11-24T01:00:00.000Z' });
    assert.deepEqual(portalChangesFromBot(bot, '2026-11-24T01:00:00.000Z').add, []);
  });

  it('依時間順序套用：先選上 B、之後用 C 換掉 B，只留下 C', () => {
    const bot = {
      groups: [
        { id: 'g1', courses: [{ key: 'EEA305_B', deptNo: '311', name: 'b' }] },
        { id: 'g2', courses: [{ key: 'EEA305_C', deptNo: '311', name: 'c', dropKey: 'EEA305_B', dropDeptNo: '311' }] },
      ],
      status: { EEA305_C: { state: 'selected', at: '2026-11-24T03:00:00Z' }, EEA305_B: { state: 'selected', at: '2026-11-24T01:00:00Z' } },
    };
    assert.deepEqual(portalChangesFromBot(bot, ''), { add: ['EEA305_C'], drop: ['EEA305_B'], latest: '2026-11-24T03:00:00.000Z' });
    // 換班之後又選回 B（較晚）：B 留著。
    const back = { ...bot, groups: [...bot.groups, { id: 'g3', courses: [{ key: 'EEA305_B2', deptNo: '311', name: 'x' }] }],
      status: { ...bot.status, EEA305_B: { state: 'selected', at: '2026-11-24T05:00:00Z' } } };
    assert.deepEqual(portalChangesFromBot(back, '').add.sort(), ['EEA305_B', 'EEA305_C']);
  });
});

describe('課程地點', () => {
  it('依節次合併同一教室', () => {
    const course = { times: [{ schd_time: '203', room_id: 'R7205' }, { schd_time: '204', room_id: 'R7205' }, { schd_time: '303', room_id: 'R1302' }] };
    assert.deepEqual(roomSchedule(course), [{ day: 2, start: 3, end: 4, room: 'R7205' }, { day: 3, start: 3, end: 3, room: 'R1302' }]);
  });

  it('課表上的舊資料改用課程目錄的最新教室；目錄還沒排定時保留原本的', () => {
    const saved = { roomsMap: { 203: '地點未定', 204: 'R1' } };
    const source = { times: [{ schd_time: '203', room_id: 'R7205' }, { schd_time: '204', room_id: '地點未定' }] };
    assert.deepEqual(freshRooms(saved, source), { 203: 'R7205', 204: 'R1' });
  });
});

describe('站內通知與 Email 權限', () => {
  it('分成鈴鐺與通知記錄，並計算未讀', () => {
    const items = [
      toInboxItem('a', { title: 'A', read: false, deleted: false }),
      toInboxItem('b', { title: 'B', read: true, deleted: false }),
      toInboxItem('c', { title: 'C', read: true, deleted: true, deletedAt: new Date('2026-11-01') }),
    ];
    const { active, history, unread } = splitInbox(items);
    assert.deepEqual(active.map((item) => item.id), ['a', 'b']);
    assert.deepEqual(history.map((item) => item.id), ['c']);
    assert.equal(unread, 1);
    assert.equal(toInboxItem('x', { level: 'evil' }).level, 'info');
  });

  it('Email 通知是新的權限，預設關閉', () => {
    assert.ok(FEATURES.some((feature) => feature.key === 'email' && feature.fallback === false));
    assert.equal(resolvePermissions({}, {}).email, false);
    assert.equal(resolvePermissions({ email: true }, {}).email, true);
    assert.ok(allowedNotifyKinds({ courseBot: true }, false).includes('botSelected'));
  });
});

describe('使用說明書星圖', async () => {
  const { MANUAL_GROUPS, MANUAL_NOTES } = await import('../src/manual/manualContent.js');
  const { buildGraph, parseBlocks, parseInline, parseLinks, publishedSet, searchNotes } = await import('../src/manual/manualGraph.js');

  it('每篇筆記的代碼不重複、分類存在、連結都指到存在的筆記', () => {
    const ids = new Set(MANUAL_NOTES.map((note) => note.id));
    assert.equal(ids.size, MANUAL_NOTES.length);
    const groups = new Set(MANUAL_GROUPS.map((group) => group.id));
    for (const note of MANUAL_NOTES) {
      assert.ok(groups.has(note.group), note.id);
      for (const link of parseLinks(note.body)) assert.ok(ids.has(link.id), `${note.id} → ${link.id}`);
    }
    assert.ok(MANUAL_NOTES.length >= 50);
  });

  it('星圖沒有孤立的星星；只連到開放的筆記', () => {
    const { nodes, edges } = buildGraph(MANUAL_NOTES);
    assert.ok(nodes.every((node) => node.degree > 0), nodes.filter((node) => !node.degree).map((node) => node.id).join());
    const subset = buildGraph(MANUAL_NOTES.filter((note) => ['home', 'quickstart'].includes(note.id)));
    assert.deepEqual(subset.edges, [['home', 'quickstart']]);
    assert.ok(edges.length > nodes.length);
  });

  it('內文格式、搜尋與開放設定', () => {
    assert.deepEqual(parseBlocks('a\nb\n\n- x\n- y\n\n1. one\n> tip').map((block) => block.type), ['p', 'ul', 'ol', 'quote']);
    assert.deepEqual(parseInline('看 [[faq|常見問題]] 與 **重點** `/`').map((part) => part.type), ['text', 'link', 'text', 'bold', 'text', 'code']);
    assert.equal(searchNotes(MANUAL_NOTES, '換班')[0], 'assistant-swap');
    assert.deepEqual([...publishedSet({ enabled: true, notes: ['home', 'nope'] }, ['home'])], ['home']);
    assert.equal(publishedSet({ enabled: false, notes: ['home'] }, ['home']).size, 0);
  });
});

describe('登入同步：本機與雲端課表', async () => {
  const { loginSyncPlan, mergeLocalIntoCloud, workspaceFingerprint, workspaceSummary } = await import('../src/lib/loginSync.js');
  const sheet = (id, name, ids, extra = {}) => ({ id, name, courses: ids.map((courseId) => ({ id: courseId })), ...extra });
  const state = (sheets) => ({ workspaces: { '115-2': { activeSheetId: sheets[0]?.id, sheets } } });
  const empty = state([sheet('s1', '主要課表', [])]);
  const local = state([sheet('s1', '主要課表', ['EEA305_A'])]);
  const cloud = state([sheet('s1', '主要課表', ['MT110_A']), sheet('sheet-portal', 'Portal', ['MT110_A'], { source: 'portal' })]);

  it('四種情況', () => {
    assert.equal(loginSyncPlan(empty, empty), 'none');
    assert.equal(loginSyncPlan(empty, local), 'upload');
    assert.equal(loginSyncPlan(cloud, empty), 'cloud');
    assert.equal(loginSyncPlan(cloud, local), 'ask');
  });

  it('處理過、本機沒有再改動就不再詢問；本機改了會再問', () => {
    const handled = workspaceFingerprint(local);
    assert.equal(loginSyncPlan(cloud, local, handled), 'cloud');
    assert.equal(loginSyncPlan(cloud, state([sheet('s1', '主要課表', ['EEA305_A', 'EL235_D'])]), handled), 'ask');
  });

  it('經過正式的驗證流程（不保留 source）也認得 Portal 課表', async () => {
    const { validateWorkspaceState } = await import('../src/lib/workspaceBackup.js');
    const entry = (id) => ({ id, baseId: id.split('_')[0], classCode: id.split('_')[1], name: id, teacher: 't', credits: 3, type: '選修', deptName: '', deptNo: '311', term: '115-2', times: [101], roomsMap: {}, colorClass: '' });
    const full = (sheets) => validateWorkspaceState({ schemaVersion: 1, workspaces: { '115-2': { activeSheetId: sheets[0].id, sheets: sheets.map((item) => ({ ...item, courses: item.courses.map((course) => entry(course.id)) })) } } });
    const cloudState = full([sheet('s1', '主要課表', ['MT110_A']), sheet('sheet-portal', 'Portal', ['MT110_A'], { source: 'portal' })]);
    const localState = full([sheet('s2', '方案', ['EEA305_A']), sheet('sheet-portal', 'Portal', ['OLD_A'], { source: 'portal' })]);
    assert.equal(cloudState.workspaces['115-2'].sheets[1].source, undefined);
    const merged = mergeLocalIntoCloud(cloudState, localState).workspaces['115-2'].sheets;
    assert.deepEqual(merged.map((item) => item.id), ['s1', 'sheet-portal', 's2']);
    assert.deepEqual(workspaceSummary(localState), { sheets: 1, courses: 1 });
  });

  it('本機合併成新的工作表，不重複併入 Portal 課表；計數不含 Portal 課表', () => {
    const localWithPortal = state([sheet('s1', '主要課表', ['EEA305_A']), sheet('sheet-portal', 'Portal', ['X_A'], { source: 'portal' })]);
    const merged = mergeLocalIntoCloud(cloud, localWithPortal).workspaces['115-2'].sheets;
    assert.equal(merged.filter((item) => item.source === 'portal').length, 1);
    assert.equal(merged.length, 3);
    assert.deepEqual(workspaceSummary(cloud), { sheets: 1, courses: 1 });
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_SITE_CONFIG, announcementId, announcementVisible, linkifyAnnouncement, liveAnnouncements, maintenanceActive, normalizeSiteConfig, siteFlag,
} from '../shared/siteConfig.js';
import { SCHOOL_PROPOSALS, applyProposals, estimateGcp, estimateSchoolLoad } from '../shared/loadEstimate.js';
import { isEmergencyStopped, normalizeEmergency } from '../cloud/pollerControl.js';
import { filterCourses } from '../src/new001/model.js';

describe('全站設定 siteConfig', () => {
  it('缺的欄位用預設值，功能預設全部開啟', () => {
    const config = normalizeSiteConfig(null);
    assert.deepEqual(config.announcements, []);
    assert.equal(config.maintenance.enabled, false);
    assert.ok(Object.values(config.flags).every(Boolean));
    assert.deepEqual(Object.keys(config.flags), Object.keys(DEFAULT_SITE_CONFIG.flags));
  });

  it('只有明確設成 false 的功能會關閉', () => {
    const config = normalizeSiteConfig({ flags: { courseBot: false, export: 'no', unknown: false } });
    assert.equal(siteFlag(config, 'courseBot'), false);
    assert.equal(siteFlag(config, 'export'), true);
    assert.equal('unknown' in config.flags, false);
  });

  it('公告排程（F9）與維護依時間自動上下架；舊版單一公告會轉成清單', () => {
    const now = Date.parse('2026-11-23T10:00:00Z');
    const legacy = normalizeSiteConfig({ announcement: { active: true, text: ' 選課開始 ', level: 'loud', until: new Date(now + 1000) } });
    assert.equal(legacy.announcements[0].text, '選課開始');
    assert.equal(legacy.announcements[0].level, 'info');
    assert.equal(announcementVisible(legacy, now), true);
    assert.equal(announcementVisible(legacy, now + 2000), false);
    const config = normalizeSiteConfig({
      announcements: [
        { id: 'a', active: true, text: '已開始', start: new Date(now - 1000) },
        { id: 'b', active: true, text: '還沒開始', start: new Date(now + 60_000) },
        { id: 'c', active: true, level: 'warn', text: '重要', end: new Date(now + 60_000) },
        { id: 'd', active: false, text: '關閉' },
      ],
      maintenance: { enabled: true, until: new Date(now - 1000) },
    });
    assert.deepEqual(liveAnnouncements(config, now).map((item) => item.id), ['c', 'a']);
    assert.equal(maintenanceActive(config, now), false);
    assert.equal(maintenanceActive(normalizeSiteConfig({ maintenance: { enabled: true } }), now), true);
  });

  it('公告內容改了識別碼就不同', () => {
    assert.notEqual(announcementId({ id: 'x', text: 'A' }), announcementId({ id: 'x', text: 'B' }));
    assert.equal(announcementId({ id: 'x', text: 'A' }), announcementId({ id: 'x', text: 'A' }));
  });

  it('公告只把元智與本站的 https 連結變成連結（R6）', () => {
    const parts = linkifyAnnouncement('看 https://www.yzu.edu.tw/a 與 https://evil.example/x 和 http://yzu.edu.tw');
    assert.deepEqual(parts.filter((part) => part.href).map((part) => part.href), ['https://www.yzu.edu.tw/a']);
    assert.equal(parts.map((part) => part.text).join(''), '看 https://www.yzu.edu.tw/a 與 https://evil.example/x 和 http://yzu.edu.tw');
  });
});

describe('緊急停止', () => {
  it('驗證操作', () => {
    assert.deepEqual(normalizeEmergency({ stop: true, reason: '  學校  系統異常 ' }), { stop: true, reason: '學校 系統異常' });
    assert.throws(() => normalizeEmergency({ stop: 'yes' }), { code: 'admin/bad-request' });
    assert.equal(isEmergencyStopped({ emergency: { stopped: true } }), true);
    assert.equal(isEmergencyStopped({}), false);
  });
});

describe('壓力估算', () => {
  const base = { totalDepts: 60, syncIntervalMin: 5, sessions: 4, watchExtraDepts: 1, bots: [{ intervalMin: 5, courses: 3 }] };

  it('依設定估算每小時請求數', () => {
    const load = estimateSchoolLoad(base);
    assert.equal(load.parts.find((part) => part.key === 'sync').perHour, 12 * 20 * 3);
    assert.equal(load.parts.find((part) => part.key === 'keepAlive').perHour, 12);
    assert.ok(load.isdna1 > 0);
    assert.equal(load.total, load.portalfun + load.isdna1);
    assert.equal(estimateSchoolLoad({ ...base, syncPaused: true }).parts.find((part) => part.key === 'sync').perHour, 0);
  });

  it('套用方案只會降低或維持', () => {
    const load = estimateSchoolLoad(base);
    const after = applyProposals(load, SCHOOL_PROPOSALS.map((proposal) => proposal.id));
    assert.ok(after.total < load.total);
    for (const part of after.parts) assert.ok(part.perHour <= load.parts.find((item) => item.key === part.key).perHour);
    assert.deepEqual(applyProposals(load, []), load);
  });

  it('GCP 用量為正數', () => {
    const gcp = estimateGcp({ tickSeconds: 10, users: 100 });
    assert.equal(gcp.ticks, 12 * 24 * 30);
    assert.ok(gcp.cpuFreeShare > 0 && gcp.readsFreeShare > 0);
  });
});

describe('找課：年級篩選', () => {
  const courses = [
    { cos_id: 'A1', cos_class: 'A', cos_cname: '一', dept_no: '300', degree: '1', times: [] },
    { cos_id: 'B2', cos_class: 'A', cos_cname: '二', dept_no: '300', degree: '2', times: [] },
  ];
  it('只留下該年級的課', () => {
    assert.deepEqual(filterCourses(courses, { grade: '2' }).map((course) => course.cos_id), ['B2']);
    assert.equal(filterCourses(courses, { grade: 'ALL' }).length, 2);
  });
});

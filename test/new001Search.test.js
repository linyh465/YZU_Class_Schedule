import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_SLOTS, filterCourses, matchesQuery, matchesSlots, searchTokens, slotSummary } from '../src/new001/model.js';
import { parseInvitePayload } from '../src/new001/invites.js';
import { ADMIN_ONLY_FEATURES, FEATURES, isSuperAdmin, resolvePermissions, withAdminOnlyFeatures } from '../shared/permissionRules.js';

const course = (overrides = {}) => ({
  cos_id: 'CS352',
  cos_class: 'A',
  cos_cname: '計算機網路',
  cos_name: 'Computer Networks',
  teacher_name: '王小明(HSIAO-MING,WANG)',
  cos_type_name: '系必修',
  dept_no: '304',
  dept_name_s: '304 資工系',
  times: [{ schd_time: '203', room_id: 'R1' }, { schd_time: '204', room_id: 'R1' }],
  credit: '3',
  ...overrides,
});

describe('找課關鍵詞', () => {
  it('拆成多個關鍵詞，全形與大小寫一致化', () => {
    assert.deepEqual(searchTokens('  ＣＳ３５２  網路,王 '), ['cs352', '網路', '王']);
  });

  it('課名、課號（含班別）、教師中英文都找得到', () => {
    const c = course();
    for (const q of ['計算機', 'networks', 'CS352', 'cs352a', 'CS352 A', '王小明', 'wang', 'hsiao-ming', '資工']) {
      assert.equal(matchesQuery(c, q), true, q);
    }
  });

  it('每個關鍵詞都要對上', () => {
    assert.equal(matchesQuery(course(), '網路 王'), true);
    assert.equal(matchesQuery(course(), '網路 李'), false);
  });
});

describe('時間篩選', () => {
  it('within：每一節都要在所選時段', () => {
    assert.equal(matchesSlots(course(), [203, 204, 205]), true);
    assert.equal(matchesSlots(course(), [203]), false);
  });

  it('any：任一節在所選時段即可', () => {
    assert.equal(matchesSlots(course(), [203], 'any'), true);
    assert.equal(matchesSlots(course(), [101], 'any'), false);
  });

  it('沒有選時段時不篩選；沒有上課時間的課在篩選時排除', () => {
    assert.equal(matchesSlots(course({ times: [] }), []), true);
    assert.equal(matchesSlots(course({ times: [] }), [101]), false);
  });

  it('時段代碼涵蓋 101 到 613', () => {
    assert.equal(ALL_SLOTS.length, 78);
    assert.equal(ALL_SLOTS[0], 101);
    assert.equal(ALL_SLOTS.at(-1), 613);
  });

  it('摘要：整天寫星期，其餘寫節數', () => {
    const monday = ALL_SLOTS.filter((code) => Math.floor(code / 100) === 1);
    assert.equal(slotSummary(monday), '週一');
    assert.equal(slotSummary([...monday, 301, 302]), '週一、2 節');
    assert.equal(slotSummary(ALL_SLOTS), '全部時段');
    assert.equal(slotSummary([301], 'en'), '1 period');
  });

  it('filterCourses 結合系所、時間與關鍵詞', () => {
    const list = [course(), course({ cos_id: 'EE101', cos_cname: '電路學', dept_no: '311', times: [{ schd_time: '501' }] })];
    assert.equal(filterCourses(list, { query: '電路' }).length, 1);
    assert.equal(filterCourses(list, { slots: [501] }).length, 1);
    assert.equal(filterCourses(list, { dept: '304', slots: [203, 204] }).length, 1);
    assert.equal(filterCourses(list, { slots: [101] }).length, 0);
  });
});

describe('分享內容解析', () => {
  it('只留下課表需要的欄位', () => {
    const parsed = parseInvitePayload(JSON.stringify({ courses: [{ id: 'CS352_A', name: 'x', secret: 'drop me' }] }));
    assert.deepEqual(parsed, [{ id: 'CS352_A', name: 'x' }]);
  });

  it('格式不對時回傳 null', () => {
    assert.equal(parseInvitePayload('not json'), null);
    assert.equal(parseInvitePayload(JSON.stringify({ courses: [{ name: 'no id' }] })), null);
    assert.equal(parseInvitePayload(JSON.stringify({})), null);
  });
});

describe('選課機器人權限', () => {
  it('最高管理員一律開啟；其他帳號依管理員分配', () => {
    assert.equal(ADMIN_ONLY_FEATURES.length, 0);
    assert.ok(FEATURES.some(({ key }) => key === 'courseBot'));
    // S5：管理員看 ID token 的 admin claim，而且 email 必須已驗證。
    const admin = withAdminOnlyFeatures({ schedule: true }, isSuperAdmin({ admin: true, email_verified: true }));
    const granted = withAdminOnlyFeatures({ schedule: true, courseBot: true }, isSuperAdmin({ email_verified: true }));
    const other = withAdminOnlyFeatures({ schedule: true }, isSuperAdmin({ email_verified: true }));
    const unverified = withAdminOnlyFeatures({}, isSuperAdmin({ admin: true, email_verified: false }));
    assert.equal(isSuperAdmin({ admin: 'true', email_verified: true }), false);
    assert.equal(admin.courseBot, true);
    assert.equal(admin.schedule, true);
    assert.equal(granted.courseBot, true);
    assert.equal(other.courseBot, false);
    assert.equal(unverified.courseBot, false);
  });

  it('追蹤上限可設到 20 門', () => {
    const own = { seatQuery: true, seatWatch: { enabled: true, minIntervalMin: 10, maxWatches: 20 } };
    assert.equal(resolvePermissions(null, own).seatWatch.maxWatches, 20);
    assert.equal(resolvePermissions(null, { ...own, seatWatch: { ...own.seatWatch, maxWatches: 21 } }).seatWatch.maxWatches, 3);
  });
});

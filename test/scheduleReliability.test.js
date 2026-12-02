import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarEvents, pushToGoogleCalendar } from '../src/new001/googleCalendar.js';
import { parsePortalCourses, semesterStart, buildIcs } from '../src/new001/model.js';
import { onlyInSheet, sheetImpact, sheetMetrics } from '../src/new001/sheetComparison.js';
import { catalogWriteAllowed } from '../cloud/catalogSchedule.js';

const term = { academicYear: '115', semester: '2' };
const first = { cos_id: 'EG201', cos_class: 'A', credit: 2, times: [101, 104] };
const other = { cos_id: 'CS401', cos_class: 'A', credit: 3, times: [201] };
const info = { events: [{ id: 'classes-start', startDate: '2027-02-22' }] };

test('explicit missing class never imports the only available section', () => {
  for (const input of ['EG201 B', 'EG201_B', 'EG201B', 'EG201（B）']) {
    assert.deepEqual(parsePortalCourses(input, [first]), { found: [], ambiguous: ['EG201 B'] });
  }
  assert.deepEqual(parsePortalCourses('EG201 AI程式', [first]).found, [first]);
});

test('calendar exports anchor to the first teaching week even after it has passed', () => {
  const start = semesterStart(info, '2027-05-10');
  assert.match(buildIcs([first], term, start), /DTSTART;TZID=Asia.Taipei:20270222/);
  assert.match(calendarEvents([first], term, start)[0].start.dateTime, /^2027-02-22/);
  assert.equal(semesterStart(null), null);
  assert.equal(semesterStart(null, '2027-02-31'), null);
});

test('calendar failure retains legacy events, retry reuses partial writes, further exports are idle', async (t) => {
  const events = calendarEvents([first], term, semesterStart(info));
  const saved = new Map([['legacy', { id: 'legacy' }]]);
  const writes = [];
  let fail = true;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (!opts.method) return Response.json({ items: [...saved.values()] });
    writes.push(opts.method);
    if (opts.method === 'DELETE') {
      saved.delete(url.split('/').pop());
      return new Response(null, { status: 204 });
    }
    if (writes.length === 2 && fail) return Response.json({}, { status: 503 });
    const id = opts.method === 'PATCH' ? url.split('/').pop() : 'item' + writes.length;
    saved.set(id, { ...JSON.parse(opts.body), id, etag: 'v1' });
    return Response.json(saved.get(id));
  });
  await assert.rejects(pushToGoogleCalendar('test', events, '115-2'));
  assert.equal(saved.size, 2);
  assert.ok(saved.has('legacy'));
  fail = false;
  assert.deepEqual(await pushToGoogleCalendar('test', events, '115-2'), { added: 1, removed: 1 });
  assert.deepEqual(await pushToGoogleCalendar('test', events, '115-2'), { added: 0, removed: 0 });
  await pushToGoogleCalendar('test', [{ ...events[0], summary: 'Revised' }, events[1]], '115-2');
  assert.deepEqual(writes, ['POST', 'POST', 'POST', 'DELETE', 'PATCH']);
});

test('compare sections, gaps and updated timetable conflicts across worksheets', () => {
  assert.deepEqual(sheetMetrics([first, other]), { credits: 5, days: 2, longestGap: 2 });
  assert.deepEqual(onlyInSheet([first, other], [first]), [other]);
  const result = sheetImpact([{ name: 'A', courses: [first, other] }, { name: 'B', courses: [first] }],
    [first, { ...other, times: [101] }]);
  assert.deepEqual(result.get('EG201_A'), [{ name: 'A', clash: true }, { name: 'B', clash: false }]);
  assert.deepEqual(sheetImpact([{ name: 'A', courses: [first] }], []).get('EG201_A'), [{ name: 'A', clash: false }]);
});

test('stale scheduler, manual and refresh snapshots cannot overwrite a newer reservation', () => {
  const lease = { revision: 1, dispatchUntil: 1000 };
  assert.equal(catalogWriteAllowed({}, {}, 100), true);
  assert.equal(catalogWriteAllowed(lease, {}, 1100), false);
  assert.equal(catalogWriteAllowed(lease, lease, 999), false);
  assert.equal(catalogWriteAllowed(lease, lease, 1000), true);
});

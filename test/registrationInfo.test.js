import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRATION_115_2, formatRegistrationDate, getRegistrationInfo, registrationEventStatus } from '../src/lib/registrationInfo.js';

test('keeps 115-2 announcements out of historical semester workspaces', () => {
  assert.equal(getRegistrationInfo({ academicYear: '115', semester: '2' }), REGISTRATION_115_2);
  for (const term of [{ academicYear: '115', semester: '1' }, { academicYear: '114', semester: '2' }]) {
    assert.equal(getRegistrationInfo(term), null);
  }
});

test('separates registration phases, lotteries, and the final 16:00 confirmation deadline', () => {
  const byId = new Map(REGISTRATION_115_2.events.map((event) => [event.id, event]));
  assert.equal(byId.get('selection-1').startDate, '2026-11-19');
  assert.equal(byId.get('selection-1').endDate, '2026-11-25');
  assert.equal(byId.get('lottery-1').startDate, '2026-11-27');
  assert.equal(byId.get('lottery-2').endDate, '2026-12-10');
  assert.equal(byId.get('selection-2-senior').startDate, '2026-12-17');
  assert.equal(byId.get('selection-2-all').startDate, '2026-12-18');
  assert.equal(byId.get('selection-3-all').endDate, '2027-03-02');
  assert.equal(byId.get('confirmation').startTime, '16:00');
  assert.equal(byId.get('confirmation').startDate, '2027-03-16');
  assert.equal(formatRegistrationDate('2027-03-16'), '116/03/16');
  assert.equal(REGISTRATION_115_2.priority.deadline, '2026-11-05');
  for (const event of byId.values()) assert.ok(REGISTRATION_115_2.sources[event.source]?.url);
});

test('resolves phase boundaries in Taiwan time instead of the host timezone', () => {
  const phase = REGISTRATION_115_2.events.find((event) => event.id === 'selection-1');
  assert.equal(registrationEventStatus(phase, new Date('2026-11-19T03:59:59Z')), 'upcoming');
  assert.equal(registrationEventStatus(phase, new Date('2026-11-19T04:00:00Z')), 'active');
  assert.equal(registrationEventStatus(phase, new Date('2026-11-25T04:00:00Z')), 'ended');
  const announcement = REGISTRATION_115_2.events.find((event) => event.id === 'lottery-1-announcement');
  assert.equal(registrationEventStatus(announcement, new Date('2026-11-26T15:59:59Z')), 'active');
  assert.equal(registrationEventStatus(announcement, new Date('2026-11-26T16:00:00Z')), 'ended');
  assert.equal(announcement.startTime, undefined);
});

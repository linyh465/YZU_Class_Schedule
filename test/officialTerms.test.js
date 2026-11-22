import assert from 'node:assert/strict';
import test from 'node:test';
import { detectOfficialTermChange, parseOfficialTermOptions } from '../scripts/crawl_course_messages.js';

const page = (options) => `<html><body><select id="DDL_YM">${options}</select><select id="DDL_Dept"><option value="304">資工</option></select></body></html>`;
const values = (result) => result.terms.map((term) => term.value);

test('parses official DDL_YM options newest first', () => {
  const result = parseOfficialTermOptions(page(
    '<option value="115,2">115學年度第2學期</option><option value="115,1">115學年度第1學期</option><option value="114,2">114學年度第2學期</option>',
  ));
  assert.deepEqual(values(result), ['115,2', '115,1', '114,2']);
  assert.deepEqual(result.terms[0], { year: '115', semester: '2', value: '115,2', label: '115學年度第2學期' });
  assert.deepEqual([result.invalid, result.duplicates, result.blank], [[], [], 0]);
});

test('skips blank options and placeholders', () => {
  const result = parseOfficialTermOptions(page('<option value="">請選擇</option><option value="  ">　</option><option>無值</option><option value="115,2">115-2</option>'));
  assert.deepEqual(values(result), ['115,2']);
  assert.equal(result.blank, 2);
  // An option without a value attribute uses its text as the value (HTML rule), so it is reported, not accepted.
  assert.deepEqual(result.invalid, ['無值']);
});

test('keeps duplicates once and trims whitespace', () => {
  const result = parseOfficialTermOptions(page('<option value=" 115,2 ">a</option><option value="115,2">b</option><option value="115,1">c</option>'));
  assert.deepEqual(values(result), ['115,2', '115,1']);
  assert.deepEqual(result.duplicates, ['115,2']);
});

test('order changes on the official page do not change the result', () => {
  const a = parseOfficialTermOptions(page('<option value="114,1">x</option><option value="115,2">y</option><option value="114,2">z</option><option value="115,1">w</option>'));
  const b = parseOfficialTermOptions(page('<option value="115,1">w</option><option value="114,2">z</option><option value="115,2">y</option><option value="114,1">x</option>'));
  assert.deepEqual(values(a), ['115,2', '115,1', '114,2', '114,1']);
  assert.deepEqual(values(a), values(b));
});

test('reports malformed values instead of accepting them', () => {
  const result = parseOfficialTermOptions(page('<option value="115-2">a</option><option value="115,9">b</option><option value="abc,1">c</option><option value="1150,1">d</option><option value="115,2">ok</option>'));
  assert.deepEqual(values(result), ['115,2']);
  assert.deepEqual(result.invalid, ['115-2', '115,9', 'abc,1', '1150,1']);
});

test('missing select or empty page yields no terms', () => {
  for (const html of ['', '<html></html>', page(''), undefined]) {
    assert.deepEqual(parseOfficialTermOptions(html), { terms: [], invalid: [], duplicates: [], blank: 0 });
  }
});

test('detects a newer official term without changing the published one', () => {
  const { terms } = parseOfficialTermOptions(page('<option value="115,2">a</option><option value="116,1">b</option>'));
  const published = { academicYear: '115', semester: '2' };
  const result = detectOfficialTermChange({ officialTerms: terms, publishedTerm: published });
  assert.equal(result.hasNewerTerm, true);
  assert.equal(result.latest.value, '116,1');
  assert.equal(result.publishedListed, true);
  assert.deepEqual(published, { academicYear: '115', semester: '2' });
});

test('no change when the published term is already the latest', () => {
  const { terms } = parseOfficialTermOptions(page('<option value="115,1">a</option><option value="115,2">b</option>'));
  assert.deepEqual(detectOfficialTermChange({ officialTerms: terms, publishedTerm: { year: '115', semester: '2' } }), {
    latest: terms[0], publishedListed: true, hasNewerTerm: false,
  });
});

test('flags a published term that disappeared and handles an empty list', () => {
  const { terms } = parseOfficialTermOptions(page('<option value="115,1">a</option>'));
  const gone = detectOfficialTermChange({ officialTerms: terms, publishedTerm: { year: '115', semester: '2' } });
  assert.deepEqual([gone.publishedListed, gone.hasNewerTerm], [false, false]);
  assert.deepEqual(detectOfficialTermChange({ officialTerms: [], publishedTerm: { year: '115', semester: '2' } }), {
    latest: null, publishedListed: false, hasNewerTerm: false,
  });
});

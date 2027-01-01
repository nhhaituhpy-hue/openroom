import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = name => readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
const [en, vi] = source('i18n').split('\n};')[0].split('  vi: {');
const purposeSpecific = /\b(?:class(?:es|room)?|business email|business domain|teachers?|students?|lessons?|school|biology|grade 10|final exam)\b|doanh nghiệp|lớp|học|giáo viên|khối 10|thi cuối kỳ|tuyển sinh/iu;

for (const [locale, messages, host, lesson] of [['en', en, 'Host', 'Lesson'], ['vi', vi, 'Chủ phòng', 'Bài học']]) {
  test(`${locale}: ordinary rooms do not imply a classroom; lesson summaries remain available`, () => {
    assert.ok(messages.includes(`'tab.host': '${host}'`));
    assert.ok(messages.includes(`'role.host': '${host}'`));
    assert.ok(messages.includes(`'ai.lesson': '${lesson}'`));
    for (const line of messages.split('\n')) {
      if (!line.includes("'ai.lesson':") && !line.includes("'ai.kindExample':") && !line.includes("'join.headline':")) assert.doesNotMatch(line, purposeSpecific);
    }
  });
}

test('room, calendar, API key and library examples work for any group', () => {
  for (const name of ['admin-room-strings', 'agenda-view', 'schedule-form-copy', 'api-keys-view', 'recording-library-copy', 'mail-messages']) {
    for (const line of source(name).split('\n')) {
      for (const [, text] of line.matchAll(/'([^'\n]+)'/g)) {
        assert.doesNotMatch(text, purposeSpecific, `${name}: ${text}`);
      }
    }
  }
});

test('the guest tab signals joining a room, not a student role', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const guest = page.split('id="tab-guest"')[1].split('</button>')[0];
  assert.match(guest, /data-icon="log-in"/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayPart, screenFor, clockText, wordStarts } from '../src/scripts/guest.ts';

test('приветствие зависит от часа гостя, границы — 5, 11, 17 и 23', () => {
  const at = (h) => dayPart(h);
  assert.deepEqual([4.99, 5, 10.99, 11, 16.99, 17, 22.99, 23, 0, 3].map(at),
    ['night', 'morning', 'morning', 'day', 'day', 'evening', 'evening', 'night', 'night', 'night']);
});

test('«начать с моего часа» ведёт на ближайший по смыслу экран', () => {
  assert.deepEqual([5, 8, 10.5, 12, 15, 17.5, 21, 23, 0, 2.9, 3.5, 4.9].map(screenFor),
    ['morning', 'morning', 'cam', 'cam', 'shoot', 'send', 'send', 'night', 'night', 'night', 'roadsec', 'roadsec']);
});

test('время показывается двумя цифрами', () => {
  assert.equal(clockText(new Date(2026, 0, 5, 7, 4)), '07:04');
  assert.equal(clockText(new Date(2026, 0, 5, 0, 30)), '00:30');
});

test('слова фразы идут по порядку, начинаются с нуля и укладываются в звук', () => {
  const s = wordStarts('Кофе твой, темы мои. Три штуки уже в Telegram.', 4);
  assert.equal(s.length, 9);
  assert.equal(s[0], 0);
  s.forEach((v, i) => { if (i) assert.ok(v > s[i - 1]); });
  assert.ok(s[8] < 4);
});

test('после точки пауза длиннее, чем после обычного слова', () => {
  const s = wordStarts('темы. темы темы', 3);
  assert.ok(s[1] - s[0] > s[2] - s[1]);
});

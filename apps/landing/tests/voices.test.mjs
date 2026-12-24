import assert from 'node:assert/strict';
import { test } from 'node:test';
import { voices } from '../src/voice/index.ts';

const files = { '../voice/ru/cam.mp3': '/_astro/cam.1.mp3', '../voice/ru/night.mp3': '/_astro/night.2.mp3' };
const lines = { cam: 'Покажи тарелку.', night: 'Тише.', send: 'Готово.' };

test('звук есть только у фраз, записанных с нынешним текстом', () => {
  assert.deepEqual(voices(files, { cam: 'Покажи тарелку.', night: 'Старый текст.' }, lines, 'ru'), { cam: '/_astro/cam.1.mp3' });
});
test('пока ничего не записано — звука нет', () => assert.deepEqual(voices({}, undefined, lines, 'ru'), {}));
test('на кыргызской и казахской страницах русский голос не звучит', () => {
  assert.deepEqual(voices(files, lines, lines, 'ky'), {}); assert.deepEqual(voices(files, lines, lines, 'kk'), {});
});

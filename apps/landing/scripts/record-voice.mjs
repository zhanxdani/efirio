/** Записывает фразы Эфи голосом Jade (ElevenLabs) в src/voice/ru/<имя>.mp3. Тексты — в src/voice/lines.json.
 *
 *  Запуск на компьютере владельца, из папки apps/landing:
 *    node scripts/record-voice.mjs            — всё новое и изменённое
 *    node scripts/record-voice.mjs cam night  — перезаписать только эти фразы
 *
 *  Ключ берётся из ELEVENLABS_API_KEY, а если его нет — скрипт спросит и не покажет при вводе. Ключ никуда не сохраняется.
 *  Модели — из официального пакета @elevenlabs/elevenlabs-js 2.86.0: eleven_v4 — самая выразительная, eleven_multilingual_v2 — запасная. */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const JADE = 'g7LVvkPWALzPxOQbF6OE'; // тот же голос, что в приложении (миграция 0008)
const BASE = process.env.ELEVENLABS_BASE ?? 'https://api.elevenlabs.io';
const OUT = process.env.VOICE_OUT ?? fileURLToPath(new URL('../src/voice/ru', import.meta.url));
const lines = JSON.parse(await readFile(new URL('../src/voice/lines.json', import.meta.url), 'utf8'));

/** [модель, пометка перед текстом]: по порядку, пока одна не сработает. */
const MODELS = [['eleven_v4', ''], ['eleven_multilingual_v2', '']];
const WHISPER = [['eleven_v3', '[whispers] '], ...MODELS]; // ночью Эфи говорит шёпотом
const plan = (id) => (id === 'night' ? WHISPER : MODELS);

const ask = (q) => new Promise((done) => {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) { done(''); return; }
  stdout.write(q);
  let v = '';
  stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
  const on = (s) => {
    for (const c of s) {
      if (c === '\r' || c === '\n') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', on); stdout.write('\n'); done(v.trim()); return; }
      if (c === '\u0003') { stdin.setRawMode(false); stdout.write('\n'); process.exit(1); }
      if (c === '\u007f' || c === '\b') v = v.slice(0, -1); else if (c >= ' ') v += c;
    }
  };
  stdin.on('data', on);
});
const fail = (t) => { console.error(t); process.exit(1); };

const listFile = join(OUT, 'recorded.json'); // какой текст записан: поменялась фраза — запишем её заново
const recorded = await readFile(listFile, 'utf8').then(JSON.parse, () => ({}));
const names = process.argv.slice(2);
const bad = names.filter((n) => !(n in lines));
if (bad.length) fail(`Нет таких фраз: ${bad.join(', ')}. Есть: ${Object.keys(lines).join(', ')}`);
const todo = names.length ? names : Object.keys(lines).filter((id) => recorded[id] !== lines[id]);
if (!todo.length) { console.log('Все фразы уже записаны.'); process.exit(0); }

const key = process.env.ELEVENLABS_API_KEY || await ask('Вставь ключ ElevenLabs и нажми Enter (на экране его не видно): ');
if (!key) fail('Нужен ключ ElevenLabs.');
console.log(`Записываю фраз: ${todo.length}, знаков: ${todo.reduce((n, id) => n + lines[id].length, 0)}.`);

const record = async (id) => {
  for (const [model, tag] of plan(id)) {
    const res = await fetch(`${BASE}/v1/text-to-speech/${JADE}?output_format=mp3_44100_64`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      // multilingual_v2 язык определяет сама: language_code она не принимает
      body: JSON.stringify({ text: tag + lines[id], model_id: model, ...(model === 'eleven_multilingual_v2' ? {} : { language_code: 'ru' }) }),
    }).catch((e) => fail(`Нет связи с ElevenLabs: ${e.message}`));
    if (res.ok) return [model, Buffer.from(await res.arrayBuffer())];
    const why = await res.json().then((j) => j?.detail?.message ?? '', () => '');
    if (res.status === 401) fail(`ElevenLabs не принял ключ. ${why}`);
    if (res.status === 429 || res.status >= 500) fail(`ElevenLabs сейчас не отвечает (${res.status}). ${why} Запусти ещё раз чуть позже: записанное не пропадёт.`);
    console.log(`  ${id}: ${model} не подошла (${res.status}${why ? `, ${why}` : ''}), пробую следующую`);
  }
  return fail(`Не получилось записать «${id}».`);
};

for (const id of todo) {
  const [model, sound] = await record(id);
  if (sound.length < 1000) fail(`Пришёл пустой звук для «${id}», ничего не записал.`);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, `${id}.part`), sound);
  await rename(join(OUT, `${id}.part`), join(OUT, `${id}.mp3`));
  recorded[id] = lines[id];
  await writeFile(listFile, `${JSON.stringify(recorded, null, 2)}\n`);
  console.log(`✓ ${id}.mp3  ${Math.round(sound.length / 1024)} КБ  ${model}  «${lines[id]}»`);
}
console.log(`Готово. Послушай файлы в ${OUT}`);

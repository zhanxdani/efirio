import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/record-voice.mjs', import.meta.url));
const lines = JSON.parse(await readFile(new URL('../src/voice/lines.json', import.meta.url), 'utf8'));
const KEY = 'test-key-not-real';

/** Поддельный ElevenLabs: answer решает, что вернуть на запрос. */
const fake = async (answer) => {
  const calls = [];
  const srv = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const call = { url: req.url, key: req.headers['xi-api-key'], body: JSON.parse(raw) };
    calls.push(call);
    const [code, body] = answer(call);
    res.writeHead(code, { 'content-type': code === 200 ? 'audio/mpeg' : 'application/json' });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { calls, base: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
};
const run = (base, out, args = []) => new Promise((done) => {
  const p = spawn(process.execPath, [script, ...args], { env: { ...process.env, ELEVENLABS_API_KEY: KEY, ELEVENLABS_BASE: base, VOICE_OUT: out } });
  let text = ''; p.stdout.on('data', (d) => { text += d; }); p.stderr.on('data', (d) => { text += d; });
  p.on('close', (code) => done({ code, text }));
});
const dir = () => mkdtemp(join(tmpdir(), 'voice-'));
const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4000, 1)]);

test('записывает все фразы голосом Jade и не показывает ключ', async () => {
  const s = await fake(() => [200, mp3]), out = await dir();
  const r = await run(s.base, out); s.close();
  assert.equal(r.code, 0, r.text);
  assert.deepEqual((await readdir(out)).filter((f) => f.endsWith('.mp3')).sort(), Object.keys(lines).map((k) => `${k}.mp3`).sort());
  assert.ok(s.calls.every((c) => c.key === KEY && c.url.startsWith('/v1/text-to-speech/g7LVvkPWALzPxOQbF6OE?')));
  assert.ok(!r.text.includes(KEY));
});

test('второй запуск ничего не платит, а изменённую фразу назвать можно по имени', async () => {
  const s = await fake(() => [200, mp3]), out = await dir();
  await run(s.base, out); s.calls.length = 0;
  await run(s.base, out); assert.equal(s.calls.length, 0);
  await run(s.base, out, ['cam']); s.close();
  assert.deepEqual(s.calls.map((c) => c.body.text), [lines.cam]);
});

test('нет доступа к новой модели — берёт следующую, пометка шёпота ей не уходит', async () => {
  const s = await fake((c) => (c.body.model_id === 'eleven_multilingual_v2' ? [200, mp3] : [403, { detail: { message: 'model not allowed' } }])), out = await dir();
  const r = await run(s.base, out, ['night']); s.close();
  assert.equal(r.code, 0, r.text);
  const last = s.calls.at(-1).body;
  assert.equal(last.text, lines.night);
  assert.equal(last.language_code, undefined);
});

test('ключ не подошёл — останавливается сразу и ничего не пишет', async () => {
  const s = await fake(() => [401, { detail: { message: 'Invalid API key' } }]), out = await dir();
  const r = await run(s.base, out); s.close();
  assert.equal(r.code, 1);
  assert.equal(s.calls.length, 1);
  assert.deepEqual(await readdir(out), []);
});

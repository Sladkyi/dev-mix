import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { complete, preview } from '../runtime/privacy/service.mjs';
import { startMockProvider } from './mock-provider.mjs';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../runtime/privacy/cli.mjs', import.meta.url));
const maskPattern = /\[DV_[a-f0-9]+_[A-Z]+_\d+\]/;
const fixture = new URL('./fixtures/anonymization-multi-intent-request.txt', import.meta.url);

async function setup(t, classify = () => ({ local_only: false, spans: [] }), show = { details: { format: 'gguf' } }) {
  const provider = await startMockProvider();
  t.after(() => provider.close());
  const detectorRequests = [];
  const detector = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    detectorRequests.push({ path: req.url, body, authorization: req.headers.authorization });
    if (req.url === '/api/show') {
      res.end(JSON.stringify(show));
    } else {
      const result = await classify(body.messages[1].content);
      res.end(JSON.stringify({ done: true, done_reason: 'stop', message: { content: JSON.stringify(result) } }));
    }
  });
  await new Promise(resolve => detector.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => detector.close(resolve)));
  const config = {
    detector: { url: `http://127.0.0.1:${detector.address().port}`, model: 'qwen2.5:1.5b' },
    provider: { url: provider.baseURL, model: provider.model, keyEnv: 'DEVNEYA_TEST_PRIVACY_KEY' },
    sensitiveTerms: ['Проект "Полюс"'],
  };
  return { detectorRequests, config, provider, env: { DEVNEYA_TEST_PRIVACY_KEY: provider.apiKey } };
}

function reply(content) {
  return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] };
}

test('only masked text reaches the provider and an independent mapping reconstructs its JSON answer', async t => {
  const unknown = 'Полина Орлова';
  const raw = 'sk-secret-fixture-1234567';
  const phrase = 'Проект "Полюс"';
  const input = (await readFile(fixture, 'utf8')) +
    `\nВладелец: ${unknown}. Тема: ${phrase}. API key: ${raw}`;
  const { config, env, provider, detectorRequests } = await setup(t, block => ({
    local_only: false, spans: block.includes(unknown) ? [{ type: 'PERSON', value: unknown }] : [],
  }));
  let firstMarker;
  provider.setScenario(request => {
    const answerInput = request.body.messages[1].content;
    const first = answerInput.split('\n').find(line => line.includes('2026-10-10'));
    firstMarker = [...first.matchAll(new RegExp(maskPattern, 'g'))].map(match => match[0])[2];
    const person = /Владелец: (\[DV_[^\]]+\])/.exec(answerInput)[1];
    const project = /Тема: (\[DV_[^\]]+\])/.exec(answerInput)[1];
    return reply(JSON.stringify({ client: firstMarker, owner: person, [project]: [project], secret: '[REDACTED_SECRET]' }));
  });
  const restored = await complete(input, config, env);
  const sent = provider.requests[0].body.messages[1].content;
  for (const original of [unknown, raw, 'Арина Тестова', 'arina.testova@example.com', '+7 (000) 000-01-01',
    '+70000000102', 'INV-TEST-101', 'CRM-TEST-01', '12000', phrase]) {
    assert.ok(!sent.includes(original), `provider received ${original}`);
  }
  assert.ok(sent.split(firstMarker).length > 3); // Reused in the table and note.
  assert.ok(!sent.includes(env.DEVNEYA_TEST_PRIVACY_KEY));
  assert.equal(detectorRequests.filter(request => request.path === '/api/show').length, 1);
  const blocks = detectorRequests.filter(request => request.path === '/api/chat')
    .map(request => request.body.messages[1].content);
  assert.ok(blocks.some(block => block.includes(unknown) && !block.includes('2026-10-10')));
  for (const { body } of detectorRequests.filter(request => request.path === '/api/chat')) {
    const choices = body.format.properties.spans.items.properties.value.enum;
    assert.ok(choices.length && choices.every(value => body.messages[1].content.includes(value)));
  }
  assert.ok(detectorRequests.every(request => request.authorization === undefined));
  assert.ok(blocks.every(block => !block.includes(raw)));
  assert.deepEqual(JSON.parse(restored), {
    client: 'Арина Тестова', owner: unknown, [phrase]: [phrase], secret: '[REDACTED_SECRET]',
  });
  provider.setScenario(reply(firstMarker));
  assert.equal(await complete(input, config, env), firstMarker);
});

test('a detector can cover a larger passage around an existing mask without losing its original', async t => {
  const input = 'Ставка для фирмы по договору: 12 000 ₽ за квартал.';
  const { config, env, provider } = await setup(t, text => ({
    local_only: false, spans: [{ type: 'COMMERCIAL', value: text.slice(0, -1) }],
  }));
  provider.setScenario(request => reply(request.body.messages[1].content));
  assert.equal(await complete(input, config, env), input);
  assert.ok(!provider.requests[0].body.messages[1].content.includes('12 000'));
});

test('local policy, invalid model output and remote detector aliases fail before provider calls', async t => {
  await t.test('local-only terminology needs no model call', async sub => {
    const { provider, config, env, detectorRequests } = await setup(sub);
    config.localOnlyTerms = ['Закрытый план'];
    await assert.rejects(complete('Обсуди закрытый план внедрения.', config, env), /local-only term/);
    assert.equal(provider.requests.length, 0);
    assert.equal(detectorRequests.length, 0);
  });
  await t.test('an invented fragment triggers local retries and masks the entire ambiguous block', async sub => {
    const { provider, config, env } = await setup(sub, () => ({
      local_only: false, spans: [{ type: 'PERSON', value: 'выдуманный автор' }],
    }));
    provider.setScenario(request => reply(request.body.messages[1].content));
    assert.equal(await complete('Изучи заметку.', config, env), 'Изучи заметку.');
    assert.match(provider.requests[0].body.messages[1].content, maskPattern);
    assert.ok(!provider.requests[0].body.messages[1].content.includes('Изучи заметку.'));
  });
  await t.test('an invalid classification stops before cloud processing', async sub => {
    const { provider, config, env } = await setup(sub, () => ({ local_only: false, spans: null }));
    await assert.rejects(complete('Материал для локального анализа.', config, env), /invalid result/);
    assert.equal(provider.requests.length, 0);
  });
  await t.test('a remote detector receives no source text', async sub => {
    const { provider, config, env, detectorRequests } = await setup(sub, undefined, {
      details: { format: 'gguf' }, remote_host: 'https://example.com',
    });
    await assert.rejects(complete('Материал для локального анализа.', config, env), /local detector weights/);
    assert.deepEqual(detectorRequests.map(r => r.path), ['/api/show']);
    assert.equal(provider.requests.length, 0);
  });
  await t.test('a DNS name cannot be a detector endpoint', async sub => {
    const { provider, config, env } = await setup(sub);
    config.detector.url = 'https://example.com';
    await assert.rejects(complete('Материал для локального анализа.', config, env), /server on this machine/);
    assert.equal(provider.requests.length, 0);
  });
});

test('preview never contacts the answer provider and errors exclude response bodies', async t => {
  const { provider, config, env } = await setup(t);
  const text = 'Write to test@example.com.';
  assert.match(await preview(text, config), maskPattern);
  assert.equal(provider.requests.length, 0);
  provider.setScenario({ status: 302, headers: { Location: `${provider.baseURL}/chat/completions` }, body: { secret: 'private error text' } });
  await assert.rejects(complete(text, config, env), { message: 'Provider returned HTTP 302.' });
  assert.equal(provider.requests.length, 1);
});

test('privacy CLI uses an owned config and restores values on the normal entry point', async t => {
  const { config, env, provider } = await setup(t);
  const root = await mkdtemp(join(tmpdir(), 'devneya-privacy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = { env: { ...process.env, ...env, DEVNEYA_HOME: root } };
  const binary = process.env.DEVNEYA_TEST_PRIVACY_BINARY;
  const run = args => exec(binary || process.execPath, [...(binary ? ['privacy'] : [cli]), ...args], options);
  await run(['--init']);
  const configPath = join(root, 'privacy.json');
  const created = await readFile(configPath, 'utf8');
  await assert.rejects(run(['--init']), error => /already exists/.test(error.stderr));
  assert.equal(await readFile(configPath, 'utf8'), created);

  const path = join(root, 'пример.txt');
  await writeFile(path, 'Ответь адресом support-fixture@example.com.');
  await writeFile(configPath, JSON.stringify(config));
  const { stdout: outgoing } = await run(['--preview', '--file', path]);
  assert.match(outgoing, maskPattern);
  assert.ok(!outgoing.includes('support-fixture@example.com'));
  assert.equal(provider.requests.length, 0);
  provider.setScenario(request => reply(request.body.messages[1].content.match(maskPattern)[0]));
  const { stdout, stderr } = await run(['--file', path]);
  assert.equal(stdout.trim(), 'support-fixture@example.com');
  assert.equal(stderr, '');
});

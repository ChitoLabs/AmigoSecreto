import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'gift-test-'));
  const dbPath = join(dir, 'test.sqlite');
  let app;
  let base;
  async function start() {
    app = createApp(dbPath);
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${app.server.address().port}`;
  }
  await start();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true }); });
  async function api(path, status, { code, body, method = body === undefined ? 'GET' : 'POST' } = {}) {
    const response = await fetch(base + '/api' + path, {
      method,
      headers: { ...(code && { Authorization: `Bearer ${code}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result).slice(0, 250));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return result;
  }
  const { code } = await api('/groups', 201, { body: { title: 'Navidad' } });
  const add = name => api('/members', 201, { code, body: { name } });
  return { api, code, add, restart: async () => { await app.close(); await start(); } };
}

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMXsAAAAASUVORK5CYII=';

test('coordinator can recover codes and set reciprocal and directional exclusions', async t => {
  const { api, code, add } = await fixture(t);
  const a = await add('Ana');
  const b = await add('Bruno');
  const c = await add('Carla');
  const d = await add('Dani');
  assert.equal(new Set([code, a.code, b.code, c.code, d.code]).size, 5);
  await api('/exclusions', 201, { code, body: { giver: a.id, recipient: b.id, reciprocal: true } });
  await api('/exclusions', 201, { code, body: { giver: b.id, recipient: c.id } });
  const team = await api('/me', 200, { code });
  assert.deepEqual(team.members, [a, b, c, d]);
  assert.deepEqual(team.exclusions, [
    { giver: a.id, recipient: b.id }, { giver: b.id, recipient: a.id }, { giver: b.id, recipient: c.id }
  ]);
  await api('/draw', 403, { code: a.code, body: {} });
  assert.deepEqual(await api('/me', 200, { code }), team);
  await api('/draw', 200, { code, body: {} });
  const recipients = await Promise.all(team.members.map(async ({ code }) => (await api('/me', 200, { code })).recipient.name));
  assert.equal(new Set(recipients).size, 4);
  team.members.forEach((m, i) => assert.notEqual(recipients[i], m.name));
  assert.notEqual(recipients[0], b.name);
  assert.notEqual(recipients[1], a.name);
  assert.notEqual(recipients[1], c.name);
  await api('/draw', 409, { code, body: {} });
  assert.deepEqual(await Promise.all(team.members.map(async ({ code }) => (await api('/me', 200, { code })).recipient.name)), recipients);
});

test('members use their code, manage gifts and see only their assigned list after the draw', async t => {
  const { api, code, add, restart } = await fixture(t);
  const a = await add('Ana');
  const b = await add('Bruno');
  assert.deepEqual(await api('/me', 401, { code: 'invalid' }), { error: 'Código inválido.' });
  const before = { role: 'member', title: 'Navidad', name: 'Ana', drawn: false, gifts: [], recipient: null };
  assert.deepEqual(await api('/me', 200, { code: a.code }), before);
  await api('/gifts', 400, { code: b.code, body: { name: 'Taza', link: 'javascript:alert(1)' } });
  assert.deepEqual((await api('/me', 200, { code: b.code })).gifts, []);
  const details = { name: 'Taza', link: 'https://example.com/taza', image: png };
  const gift = await api('/gifts', 201, { code: b.code, body: details });
  assert.deepEqual(gift, { id: gift.id, ...details });
  await api(`/gifts/${gift.id}`, 404, { code: a.code, method: 'DELETE' });
  assert.deepEqual(await api('/me', 200, { code: a.code }), before);
  await api('/draw', 200, { code, body: {} });
  await restart();
  const assigned = { ...before, drawn: true, recipient: { name: 'Bruno', gifts: [gift] } };
  assert.deepEqual(await api('/me', 200, { code: a.code }), assigned);
  assert.deepEqual((await api('/me', 200, { code })).members, [a, b]);
  await api(`/gifts/${gift.id}`, 200, { code: b.code, method: 'DELETE' });
  assert.deepEqual(await api('/me', 200, { code: a.code }), { ...assigned, recipient: { name: 'Bruno', gifts: [] } });
});

test('an impossible draw changes nothing and removing the conflict permits a draw', async t => {
  const { api, code, add } = await fixture(t);
  const a = await add('Ana');
  const b = await add('Bruno');
  await api('/exclusions', 201, { code, body: { giver: a.id, recipient: b.id } });
  const before = await api('/me', 200, { code });
  assert.deepEqual(await api('/draw', 409, { code, body: {} }), { error: 'No hay un sorteo posible con estas exclusiones.' });
  assert.deepEqual(await api('/me', 200, { code }), before);
  assert.equal((await api('/me', 200, { code: a.code })).recipient, null);
  await api('/exclusions', 200, { code, body: { giver: a.id, recipient: b.id }, method: 'DELETE' });
  await api('/draw', 200, { code, body: {} });
  assert.equal((await api('/me', 200, { code: a.code })).recipient.name, b.name);
});

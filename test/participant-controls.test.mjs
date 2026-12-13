import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'member-controls-'));
  const app = createApp(join(dir, 'test.sqlite'));
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await rm(dir, { recursive: true }); });
  const api = async (path, status, code, method = 'GET', body) => {
    const res = await fetch(`http://127.0.0.1:${app.server.address().port}/api${path}`, {
      method, headers: { ...(code && { Authorization: `Bearer ${code}` }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body)
    });
    const data = await res.json();
    assert.equal(res.status, status, JSON.stringify(data));
    return data;
  };
  const { code } = await api('/groups', 201, '', 'POST', { title: 'Navidad' });
  const add = name => api('/members', 201, code, 'POST', { name });
  return { code, api, a: await add('Ana'), b: await add('Bruno') };
}

test('organizer sees, customizes and regenerates short member codes without losing gift data', async t => {
  const { code, api, a, b } = await fixture(t);
  assert.match(code, /^[A-F0-9]{32}$/);
  assert.match(a.code, /^[A-Z0-9]{8}$/);
  assert.notEqual(a.code, b.code);
  const path = `/members/${a.id}`;
  const gift = await api('/gifts', 201, a.code, 'POST', { name: 'Taza', link: 'https://example.com/taza' });
  assert.deepEqual(await api(path, 200, code), { ...a, gifts: [gift] });
  assert.deepEqual(await api(path, 403, b.code), { error: 'Solo para el coordinador.' });
  const before = await api('/me', 200, code);
  assert.deepEqual(await api(`${path}/code`, 409, code, 'PATCH', { code: b.code.toLowerCase() }), { error: 'Ese código ya está en uso.' });
  assert.deepEqual(await api(`${path}/code`, 400, code, 'PATCH', { code: '123' }), { error: 'Ingresá un código de 8 letras o números.' });
  assert.deepEqual(await api('/me', 200, code), before);
  const updated = await api(`${path}/code`, 200, code, 'PATCH', { code: 'regalo24' });
  assert.deepEqual(updated, { code: 'REGALO24' });
  assert.deepEqual(await api('/me', 401, a.code), { error: 'Código inválido.' });
  assert.deepEqual((await api('/me', 200, 'regalo24')).gifts, [gift]);
  const generated = await api(`${path}/code`, 200, code, 'PATCH', { regenerate: true });
  assert.match(generated.code, /^[A-Z0-9]{8}$/);
  assert.notEqual(generated.code, updated.code);
  assert.deepEqual(await api(path, 200, code), { ...a, code: generated.code, gifts: [gift] });
});

test('editing exclusions after the draw warns about conflicts without changing assignments', async t => {
  const { code, api, a, b } = await fixture(t);
  await api('/draw', 200, code, 'POST', {});
  const before = await api('/me', 200, a.code);
  const body = { giver: a.id, recipient: b.id, reciprocal: true };
  assert.deepEqual(await api('/exclusions', 201, code, 'POST', body), { ok: true, conflictsWithDraw: true });
  assert.deepEqual(await api('/me', 200, a.code), before);
  assert.deepEqual(await api('/exclusions', 200, code, 'DELETE', body), { ok: true });
  assert.deepEqual((await api('/me', 200, code)).exclusions, [{ giver: b.id, recipient: a.id }]);
  assert.deepEqual(await api('/me', 200, a.code), before);
  const { code: changed } = await api(`/members/${a.id}/code`, 200, code, 'PATCH', { code: 'navidad8' });
  assert.deepEqual(await api('/me', 200, changed), before);
});

test('legitimate code changes do not exhaust the short-code access budget', async t => {
  const { code, api, a, b } = await fixture(t);
  for (let i = 0; i < 11; i++) {
    const replacement = `GIFT${String(i).padStart(4, '0')}`;
    assert.deepEqual(await api(`/members/${a.id}/code`, 200, code, 'PATCH', { code: replacement }), { code: replacement });
    assert.equal((await api('/me', 200, replacement)).name, a.name);
  }
  assert.equal((await api('/me', 200, b.code)).name, b.name);
});

test('repeated invalid code guesses throttle short codes without blocking coordinator access', async t => {
  const { code, api, a } = await fixture(t);
  for (let i = 0; i < 10; i++) await api('/me', 401, `Z${String(i).padStart(7, '0')}`);
  assert.deepEqual(await api('/me', 429, 'UNKNOWN8'), { error: 'Demasiados intentos. Probá de nuevo más tarde.' });
  const tooMany = { error: 'Demasiados intentos. Probá de nuevo más tarde.' };
  assert.deepEqual(await api('/me', 429, a.code), tooMany);
  assert.deepEqual(await api(`/members/${a.id}/code`, 429, code, 'PATCH', { code: 'ABCDEF23' }), tooMany);
  assert.equal((await api(`/members/${a.id}`, 200, code)).code, a.code);
  assert.equal((await api('/me', 200, code)).role, 'coordinator');
});

import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']]
]);
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const memberAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = member => member
  ? Array.from({ length: 8 }, () => memberAlphabet[randomInt(memberAlphabet.length)]).join('')
  : randomBytes(16).toString('hex').toUpperCase();
const shortCode = /^[A-Z0-9]{8}$/;
const longCode = /^[A-F0-9]{32}$/;
const maxBody = 580_000;

class InputError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new InputError(status, message); };

async function readBody(req) {
  if (req.headers['content-type'] !== 'application/json') fail(415, 'Se esperaba una solicitud JSON.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBody) fail(413, 'La solicitud es demasiado grande.');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString()); }
  catch { fail(400, 'Solicitud inválida.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'Solicitud inválida.');
  return value;
}

function text(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    fail(400, `Ingresá ${label} de hasta ${max} caracteres.`);
  return value.trim();
}

function giftDetails(body) {
  const name = text(body.name, 120, 'un nombre');
  const link = body.link ?? '';
  const image = body.image ?? '';
  if (link !== '') {
    let url;
    if (typeof link === 'string' && link.length <= 2048) {
      try { url = new URL(link); } catch { /* rejected below */ }
    }
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password)
      fail(400, 'El enlace debe empezar con https:// o http://.');
  }
  if (image !== '') {
    if (typeof image !== 'string' || image.length > 534_000)
      fail(400, 'Subí una imagen JPG, PNG o WebP de hasta 400 KB.');
    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
    if (!match) fail(400, 'Subí una imagen JPG, PNG o WebP de hasta 400 KB.');
    const bytes = Buffer.from(match[2], 'base64');
    const valid = match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : match[1] === 'jpeg' ? bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!valid || bytes.length > 400_000) fail(400, 'Subí una imagen JPG, PNG o WebP de hasta 400 KB.');
  }
  return { name, link, image };
}

function shuffle(values) {
  for (let index = values.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [values[index], values[other]] = [values[other], values[index]];
  }
  return values;
}

function matchMembers(ids, exclusions) {
  const barred = new Set(exclusions.map(({ giver, recipient }) => `${giver}:${recipient}`));
  const choices = new Map(ids.map(id => [id, shuffle(ids.filter(to => to !== id && !barred.has(`${id}:${to}`)))]));
  const assigned = new Map();
  function pair(giver, visited) {
    for (const recipient of choices.get(giver)) {
      if (visited.has(recipient)) continue;
      visited.add(recipient);
      if (!assigned.has(recipient) || pair(assigned.get(recipient), visited)) {
        assigned.set(recipient, giver);
        return true;
      }
    }
    return false;
  }
  for (const giver of shuffle([...ids])) if (!pair(giver, new Set())) return null;
  return assigned;
}

export function createApp(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS groups (id INTEGER PRIMARY KEY, title TEXT NOT NULL, drawn INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS members (
      id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES groups(id), name TEXT NOT NULL,
      recipient_id INTEGER REFERENCES members(id), UNIQUE(group_id, name COLLATE NOCASE)
    );
    CREATE TABLE IF NOT EXISTS codes (
      code TEXT PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES groups(id), member_id INTEGER UNIQUE REFERENCES members(id)
    );
    CREATE TABLE IF NOT EXISTS exclusions (
      giver INTEGER NOT NULL REFERENCES members(id), recipient INTEGER NOT NULL REFERENCES members(id), PRIMARY KEY (giver, recipient)
    );
    CREATE TABLE IF NOT EXISTS gifts (
      id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id), name TEXT NOT NULL, link TEXT NOT NULL, image TEXT NOT NULL
    );
  `);
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function unusedCode(member) {
    let code;
    do { code = newCode(member); } while (get('SELECT 1 FROM codes WHERE code = ?', code));
    return code;
  }
  function issue(groupId, memberId = null) {
    const code = unusedCode(memberId !== null);
    run('INSERT INTO codes VALUES (?, ?, ?)', code, groupId, memberId);
    return code;
  }
  const failedGuesses = new Map();
  function checkGuess(address) {
    const now = Date.now();
    const previous = failedGuesses.get(address);
    const current = previous?.until > now ? previous : null;
    if (current?.count >= 10) fail(429, 'Demasiados intentos. Probá de nuevo más tarde.');
    return () => {
      if (!failedGuesses.has(address) && failedGuesses.size >= 4096) {
        for (const [ip, attempt] of failedGuesses) if (attempt.until <= now) failedGuesses.delete(ip);
        if (failedGuesses.size >= 4096) fail(429, 'Demasiados intentos. Probá de nuevo más tarde.');
      }
      failedGuesses.set(address, { count: (current?.count ?? 0) + 1, until: current?.until ?? now + 900_000 });
    };
  }
  const gifts = id => all('SELECT id, name, link, image FROM gifts WHERE member_id = ? ORDER BY id', id);
  const members = group => all('SELECT m.id, m.name, c.code FROM members m JOIN codes c ON c.member_id = m.id WHERE m.group_id = ? ORDER BY m.id', group);
  const exclusions = group => all('SELECT e.giver, e.recipient FROM exclusions e JOIN members m ON m.id = e.giver WHERE m.group_id = ? ORDER BY e.giver, e.recipient', group);

  function route(method, path, auth, body, address) {
    if (method === 'POST' && path === '/api/groups') {
      const title = text(body.title, 80, 'un nombre para el intercambio');
      return [201, transaction(() => ({ code: issue(run('INSERT INTO groups(title) VALUES (?)', title).lastInsertRowid) }))];
    }
    const credential = /^Bearer ([A-Za-z0-9]+)$/.exec(auth ?? '')?.[1].toUpperCase() ?? '';
    const isShort = shortCode.test(credential);
    const recordFailure = isShort ? checkGuess(address) : null;
    const account = (isShort || longCode.test(credential)) && get(`SELECT c.group_id, c.member_id, g.title, g.drawn, m.name, m.recipient_id
      FROM codes c JOIN groups g ON c.group_id = g.id LEFT JOIN members m ON m.id = c.member_id WHERE c.code = ?`, credential);
    if (!account) {
      recordFailure?.();
      fail(401, 'Código inválido.');
    }
    const { title, group_id: group, member_id: member, name, recipient_id: recipient } = account;
    const drawn = Boolean(account.drawn);
    const coordinator = member === null;
    if (method === 'GET' && path === '/api/me') {
      return [200, coordinator
        ? { role: 'coordinator', title, drawn, members: members(group), exclusions: exclusions(group) }
        : { role: 'member', title, name, drawn, gifts: gifts(member), recipient: drawn && recipient
          ? { name: get('SELECT name FROM members WHERE id = ? AND group_id = ?', recipient, group).name, gifts: gifts(recipient) } : null }];
    }
    if (path === '/api/gifts' || path.startsWith('/api/gifts/')) {
      if (coordinator) fail(403, 'Solo para participantes.');
      if (method === 'POST' && path === '/api/gifts') {
        const { name: giftName, link, image } = giftDetails(body);
        if (gifts(member).length >= 20) fail(409, 'La lista puede tener hasta 20 regalos.');
        const { lastInsertRowid: id } = run('INSERT INTO gifts(member_id, name, link, image) VALUES (?, ?, ?, ?)', member, giftName, link, image);
        return [201, { id, name: giftName, link, image }];
      }
      const gift = /^\/api\/gifts\/(\d{1,15})$/.exec(path);
      if (method === 'DELETE' && gift) {
        if (!run('DELETE FROM gifts WHERE id = ? AND member_id = ?', Number(gift[1]), member).changes) fail(404, 'Regalo no encontrado.');
        return [200, { ok: true }];
      }
      fail(404, 'Ruta no encontrada.');
    }
    if (!coordinator) fail(403, 'Solo para el coordinador.');
    const memberRoute = /^\/api\/members\/(\d{1,15})(\/code)?$/.exec(path);
    if (memberRoute && ((method === 'GET' && !memberRoute[2]) || (method === 'PATCH' && memberRoute[2]))) {
      const selected = members(group).find(({ id }) => id === Number(memberRoute[1]));
      if (!selected) fail(404, 'Participante no encontrado.');
      if (method === 'GET') return [200, { ...selected, gifts: gifts(selected.id) }];
      const replacement = transaction(() => {
        const value = body.regenerate === true ? unusedCode(true)
          : typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
        if (!shortCode.test(value)) fail(400, 'Ingresá un código de 8 letras o números.');
        if (value === selected.code) return value;
        // Throttle code discovery without charging successful customizations.
        const recordCollision = body.regenerate === true ? null : checkGuess(address);
        if (get('SELECT 1 FROM codes WHERE code = ?', value)) {
          recordCollision?.();
          fail(409, 'Ese código ya está en uso.');
        }
        run('UPDATE codes SET code = ? WHERE group_id = ? AND member_id = ?', value, group, selected.id);
        return value;
      });
      return [200, { code: replacement }];
    }
    if (method === 'POST' && path === '/api/members') {
      if (drawn) fail(409, 'El sorteo ya se realizó.');
      const memberName = text(body.name, 60, 'un nombre');
      if (members(group).length >= 100) fail(409, 'El grupo puede tener hasta 100 participantes.');
      if (get('SELECT id FROM members WHERE group_id = ? AND name = ? COLLATE NOCASE', group, memberName)) fail(409, 'Ya existe un participante con ese nombre.');
      return [201, transaction(() => {
        const { lastInsertRowid: id } = run('INSERT INTO members(group_id, name) VALUES (?, ?)', group, memberName);
        return { id, name: memberName, code: issue(group, id) };
      })];
    }
    if (path === '/api/exclusions' && ['POST', 'DELETE'].includes(method)) {
      const { giver, recipient: to, reciprocal } = body;
      if (!Number.isSafeInteger(giver) || !Number.isSafeInteger(to) || giver === to ||
          get('SELECT COUNT(*) AS count FROM members WHERE group_id = ? AND id IN (?, ?)', group, giver, to).count !== 2)
        fail(400, 'Elegí dos participantes distintos del grupo.');
      transaction(() => {
        if (method === 'DELETE') run('DELETE FROM exclusions WHERE giver = ? AND recipient = ?', giver, to);
        else {
          run('INSERT OR IGNORE INTO exclusions VALUES (?, ?)', giver, to);
          if (reciprocal === true) run('INSERT OR IGNORE INTO exclusions VALUES (?, ?)', to, giver);
        }
      });
      const conflictsWithDraw = drawn && method === 'POST' && Boolean(get(`SELECT 1 FROM members
        WHERE (id = ? AND recipient_id = ?) OR (? = 1 AND id = ? AND recipient_id = ?)`, giver, to, reciprocal === true ? 1 : 0, to, giver));
      return [method === 'POST' ? 201 : 200, conflictsWithDraw ? { ok: true, conflictsWithDraw } : { ok: true }];
    }
    if (method === 'POST' && path === '/api/draw') {
      if (drawn) fail(409, 'El sorteo ya se realizó.');
      const ids = members(group).map(({ id }) => id);
      if (ids.length < 2) fail(409, 'Agregá al menos dos participantes.');
      const pairs = matchMembers(ids, exclusions(group));
      if (!pairs) fail(409, 'No hay un sorteo posible con estas exclusiones.');
      transaction(() => {
        for (const [to, giver] of pairs) run('UPDATE members SET recipient_id = ? WHERE id = ?', to, giver);
        run('UPDATE groups SET drawn = 1 WHERE id = ?', group);
      });
      return [200, { ok: true }];
    }
    fail(404, 'Ruta no encontrada.');
  }

  function respond(res, status, type, body) {
    res.writeHead(status, {
      'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Security-Policy': policy,
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'
    }).end(body);
  }
  const json = (res, status, body) => respond(res, status, 'application/json; charset=utf-8', JSON.stringify(body));
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (req, res) => {
    const path = req.url.split('?')[0];
    try {
      if (req.method === 'GET' && path === '/health') return json(res, 200, { ok: true });
      if (req.method === 'GET' && files.has(path)) {
        const [file, type] = files.get(path);
        return respond(res, 200, type, readFileSync(new URL(`./public/${file}`, import.meta.url)));
      }
      if (!path.startsWith('/api/')) return json(res, 404, { error: 'Ruta no encontrada.' });
      const expectsBody = ['POST', 'PATCH'].includes(req.method) || (req.method === 'DELETE' && req.headers['content-type']);
      const body = expectsBody ? await readBody(req) : {};
      const [status, result] = route(req.method, path, req.headers.authorization, body, req.socket.remoteAddress);
      json(res, status, result);
    } catch (error) {
      if (!(error instanceof InputError)) console.error('Request failed:', error.code ?? error.name);
      if (error.status === 413) { res.setHeader('Connection', 'close'); req.resume(); }
      json(res, error.status ?? 500, { error: error instanceof InputError ? error.message : 'No se pudo completar la operación.' });
    }
  });
  return { server, close: () => new Promise((resolveClose, reject) => server.close(error => {
    if (error) reject(error); else { db.close(); resolveClose(); }
  })) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const port = Number(process.env.PORT ?? 8081);
  const { server, close } = createApp(process.env.DB_PATH ?? './data/amigo.sqlite');
  server.listen(port, '0.0.0.0', () => console.log(`Amigo Secreto listening on port ${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => close().catch(() => { process.exitCode = 1; }));
}

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import ingest from '../api/ingest.js';
import codes from '../api/codes.js';
import mail from '../api/mail.js';

// In-memory fake of the Upstash REST API.
const db = new Map();
globalThis.fetch = async (_url, opts) => {
  const [cmd, ...args] = JSON.parse(opts.body);
  let result = null;
  if (cmd === 'SET') db.set(args[0], args[1]);
  else if (cmd === 'GET') result = db.get(args[0]) ?? null;
  else if (cmd === 'MGET') result = args.map((k) => db.get(k) ?? null);
  else if (cmd === 'DEL') db.delete(args[0]);
  else if (cmd === 'LPUSH') { const l = db.get(args[0]) || []; l.unshift(args[1]); db.set(args[0], l); }
  else if (cmd === 'LTRIM') { const l = db.get(args[0]) || []; db.set(args[0], l.slice(Number(args[1]), Number(args[2]) + 1)); }
  else if (cmd === 'LRANGE') { result = (db.get(args[0]) || []).slice(Number(args[1]), Number(args[2]) + 1); }
  else if (cmd === 'EXPIRE') {}
  else if (cmd === 'INCR') { result = Number(db.get(args[0]) || 0) + 1; db.set(args[0], String(result)); }
  return { ok: true, json: async () => ({ result }) };
};

process.env.UPSTASH_REDIS_REST_URL = 'https://fake';
process.env.UPSTASH_REDIS_REST_TOKEN = 't';
process.env.INGEST_KEY = 'secret-key';
process.env.FAMILY_PIN = '2468';
process.env.PARENT_PIN = '135799';

function mockRes() {
  const res = { statusCode: 0, headers: {}, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  return res;
}
const req = (o) => ({ method: 'GET', query: {}, headers: {}, ...o });

beforeEach(() => db.clear());

test('ingest rejects a bad key', async () => {
  const res = mockRes();
  await ingest(req({ method: 'POST', query: { key: 'nope' }, body: { text: 'Netflix code 1234' } }), res);
  assert.equal(res.statusCode, 401);
});

test('ingest then read with the PIN', async () => {
  let res = mockRes();
  await ingest(req({ method: 'POST', headers: { 'x-mooch-key': 'secret-key' }, body: { text: 'Netflix: Your sign-in code is 5183', source: 'text' } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);

  res = mockRes();
  await codes(req({ headers: { 'x-family-pin': '2468', 'x-forwarded-for': '1.1.1.1' } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.codes.netflix.code, '5183');
  assert.equal(res.body.codes.netflix.source, 'text');
});

test('wrong PIN is refused and locks out after 10 tries', async () => {
  for (let i = 0; i < 10; i++) {
    const res = mockRes();
    await codes(req({ headers: { 'x-family-pin': '0000', 'x-forwarded-for': '9.9.9.9' } }), res);
    assert.equal(res.statusCode, 401);
  }
  const res = mockRes();
  await codes(req({ headers: { 'x-family-pin': '2468', 'x-forwarded-for': '9.9.9.9' } }), res);
  assert.equal(res.statusCode, 429);
});

test('email with no code is accepted but not stored', async () => {
  const res = mockRes();
  await ingest(req({ method: 'POST', query: { key: 'secret-key' }, body: { Subject: 'New on Hulu', TextBody: 'Watch now' } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, false);
  assert.equal(db.get('code:hulu'), undefined);
});

test('parent mailbox keeps every message and needs the parent PIN', async () => {
  await ingest(req({ method: 'POST', query: { key: 'secret-key' }, body: { From: 'billing@hulu.com', Subject: 'Payment received', TextBody: 'Thanks' } }), mockRes());
  let res = mockRes();
  await mail(req({ headers: { 'x-parent-pin': '2468', 'x-forwarded-for': '2.2.2.2' } }), res);
  assert.equal(res.statusCode, 401);
  res = mockRes();
  await mail(req({ headers: { 'x-parent-pin': '135799', 'x-forwarded-for': '2.2.2.2' } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.items[0].subject, 'Payment received');
});

test('health reports setup without revealing secrets', async () => {
  const { default: health } = await import('../api/health.js');
  const res = mockRes();
  await health(req({}), res);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.redis, 'ok');
  assert.ok(!JSON.stringify(res.body).includes('secret-key'));
});

test('texts that are not from a streaming service are dropped and not stored', async () => {
  const res = mockRes();
  await ingest(req({ method: 'POST', query: { key: 'secret-key' }, body: { text: 'Your Chase code is 552901', source: 'text' } }), res);
  assert.equal(res.body.ok, false);
  assert.equal(db.size, 0);
});

test('streaming texts are kept, Apple Account and other texts are dropped', async () => {
  const keep = [
    ['Netflix: Your sign-in code is 5183', 'netflix'],
    ['Your Disney+ one-time passcode is 640218', 'disney'],
    ['Hulu verification code: 778812', 'hulu'],
    ['Max: Your code is 448120', 'hbomax'],
    ['HBO Max code 120934', 'hbomax'],
    ['Paramount+ verification code 338190', 'paramount'],
    ['Peacock: 392017 is your verification code', 'peacock'],
  ];
  for (const [text, service] of keep) {
    db.clear();
    const res = mockRes();
    await ingest(req({ method: 'POST', query: { key: 'secret-key' }, body: { text, source: 'text' } }), res);
    assert.equal(res.body.ok, true, text);
    assert.equal(res.body.service, service, text);
  }
  for (const text of ['Your Apple Account code is: 482913. Do not share it.', 'Your Chase code is 552901', 'Max 3 attempts. Your bank code 1234']) {
    db.clear();
    const res = mockRes();
    await ingest(req({ method: 'POST', query: { key: 'secret-key' }, body: { text, source: 'text' } }), res);
    assert.equal(res.body.ok, false, text);
    assert.equal(db.size, 0, text);
  }
});

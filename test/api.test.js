import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import ingest from '../api/ingest.js';
import codes from '../api/codes.js';
import mail from '../api/mail.js';
import families from '../api/families.js';

// In-memory fake of the Upstash REST API.
const db = new Map();
globalThis.fetch = async (_url, opts) => {
  const [cmd, ...args] = JSON.parse(opts.body);
  let result = null;
  if (cmd === 'SET') { if (!args.includes('NX') || !db.has(args[0])) { db.set(args[0], args[1]); result = 'OK'; } }
  else if (cmd === 'SADD') db.set(args[0], [...new Set([...(db.get(args[0]) || []), args[1]])]);
  else if (cmd === 'SREM') db.set(args[0], (db.get(args[0]) || []).filter((v) => v !== args[1]));
  else if (cmd === 'SMEMBERS') result = db.get(args[0]) || [];
  else if (cmd === 'GET') result = db.get(args[0]) ?? null;
  else if (cmd === 'MGET') result = args.map((k) => db.get(k) ?? null);
  else if (cmd === 'DEL') args.forEach((k) => db.delete(k));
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
  res.send = (b) => { res.body = b; return res; };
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

// --- Other families ---
const call = async (handler, o) => { const res = mockRes(); await handler(req(o), res); return res; };
const addFamily = (name) => call(families, { method: 'POST', headers: { 'x-parent-pin': '135799' }, body: { name } });
const email = (envelopeTo, raw) => call(ingest, { method: 'POST', headers: { 'x-mooch-key': 'secret-key' }, body: { raw, envelopeTo } });
const hulu = (code) => `From: Hulu <no-reply@hulumail.com>\r\nSubject: Your code\r\nContent-Type: text/plain\r\n\r\nYour verification code is ${code}`;
const kidCodes = async (pin) => (await call(codes, { headers: { 'x-family-pin': pin } })).body.codes;
const mailbox = async (pin) => (await call(mail, { headers: { 'x-parent-pin': pin } })).body;

test('each family sees only its own codes and mail', async () => {
  const smith = (await addFamily('The Smiths')).body.family;
  const jones = (await addFamily('Jones')).body.family;
  assert.equal(smith.address, 'thesmiths@moochtv.com');

  assert.equal((await email('TheSmiths@moochtv.com', hulu('111222'))).body.forward, false);
  assert.equal((await email('codes@moochtv.com', hulu('333444'))).body.forward, true);

  assert.equal((await kidCodes(smith.kidPass)).hulu.code, '111222');
  assert.equal((await kidCodes('2468')).hulu.code, '333444');
  assert.deepEqual(await kidCodes(jones.kidPass), {});

  assert.equal((await mailbox(smith.parentPin)).items.length, 1);
  assert.equal((await mailbox(jones.parentPin)).items.length, 0);
  assert.equal((await mailbox('135799')).items.length, 1);
});

test('a kid pass does not open the parent mailbox, and only the original Benefactor manages families', async () => {
  const { kidPass, parentPin } = (await addFamily('Smith')).body.family;
  assert.equal((await call(mail, { headers: { 'x-parent-pin': kidPass } })).statusCode, 401);
  assert.equal((await call(codes, { headers: { 'x-family-pin': parentPin } })).statusCode, 401);
  for (const pin of [parentPin, kidPass, '2468', '', undefined]) {
    assert.equal((await call(families, { headers: { 'x-parent-pin': pin } })).statusCode, 401);
  }
});

test('family names must be unique and not reserved', async () => {
  const first = (await addFamily('Smith')).body.family;
  for (const name of ['smith', 'codes', 'Netflix', 'Admin', '!', '']) assert.equal((await addFamily(name)).statusCode, 400, name);
  assert.deepEqual(await kidCodes(first.kidPass), {});
  assert.equal([...db.keys()].filter((k) => k.startsWith('pass:')).length, 2);
});

test('mail to an unknown address is refused and not stored', async () => {
  const res = await email('nobody@moochtv.com', hulu('111222'));
  assert.equal(res.body.reject, true);
  assert.equal(db.size, 0);
});

test('removing a family deletes its passes, codes and mail', async () => {
  const { id, kidPass } = (await addFamily('Smith')).body.family;
  await email('smith@moochtv.com', hulu('111222'));
  assert.equal((await call(families, { method: 'DELETE', query: { id }, headers: { 'x-parent-pin': '135799' } })).statusCode, 200);
  assert.equal((await call(codes, { headers: { 'x-family-pin': kidPass } })).statusCode, 401);
  assert.deepEqual([...db.keys()].filter((k) => !k.startsWith('pinfail')), ['families']);
});

test('Netflix Get Code button reaches the kids as a link', async () => {
  const raw = 'From: Netflix <info@account.netflix.com>\r\nSubject: Your temporary access code\r\nContent-Type: text/html\r\n\r\n' +
    '<a href="https://www.netflix.com/password?x=1">Change password</a><a href="https://www.netflix.com/account/travel/verify?nftoken=a&amp;b=2"><b>Get Code</b></a>';
  await email('codes@moochtv.com', raw);
  const { netflix } = await kidCodes('2468');
  assert.equal(netflix.link, 'https://www.netflix.com/account/travel/verify?nftoken=a&b=2');
  assert.equal(netflix.code, null);
  assert.equal((await mailbox('135799')).items[0].links.length, 2);
});

// --- Rented text numbers ---
const setPhone = (id, phone) => call(families, { method: 'PATCH', query: { id }, headers: { 'x-parent-pin': '135799' }, body: { phone } });
const sms = (To, Body, key = 'secret-key') => call(ingest, { method: 'POST', query: { key }, body: { MessageSid: 'SM1', From: '55555', To, Body } });

test('a text to a rented number reaches only the family that owns it', async () => {
  const { id, kidPass, parentPin } = (await addFamily('Smith')).body.family;
  assert.equal((await setPhone(id, '+1 (901) 555-0123')).body.phone, '9015550123');
  const res = await sms('+19015550123', 'Peacock: 392017 is your verification code');
  assert.equal(res.body, '<Response/>');
  assert.equal((await kidCodes(kidPass)).peacock.code, '392017');
  assert.deepEqual(await kidCodes('2468'), {});

  await sms('+19015550123', 'Your code is 551122');
  assert.equal((await kidCodes(kidPass)).other, undefined);
  assert.equal((await mailbox(parentPin)).items[0].code, '551122');

  await sms('+19015550123', 'Your Apple Account code is: 482913');
  await sms('+19015559999', 'Netflix code 4321');
  assert.equal((await sms('+19015550123', 'Netflix code 4321', 'nope')).statusCode, 401);
  assert.equal((await mailbox(parentPin)).items.length, 2);
  assert.equal((await mailbox('135799')).items.length, 0);
});

test('text numbers are validated, unique, replaceable and removed with the family', async () => {
  const { id, kidPass } = (await addFamily('Smith')).body.family;
  const texts = async (pin) => (await call(codes, { headers: { 'x-family-pin': pin } })).body.texts;
  assert.equal(await texts(kidPass), false);
  assert.equal(await texts('2468'), true);
  assert.equal((await setPhone(id, '555')).statusCode, 400);
  assert.equal((await setPhone('nobody', '9015550123')).statusCode, 400);
  await setPhone(id, '9015550123');
  assert.equal(await texts(kidPass), true);
  assert.equal((await setPhone('home', '9015550123')).statusCode, 400);
  await setPhone(id, '9015550124');
  assert.equal((await setPhone('home', '9015550123')).statusCode, 200);
  await call(families, { method: 'DELETE', query: { id }, headers: { 'x-parent-pin': '135799' } });
  assert.equal(db.has('phone:9015550124'), false);
  assert.equal(db.has('phoneof:smith'), false);
  assert.equal(db.get('phone:9015550123'), 'home');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIncoming } from '../lib/parse.js';

const qpHtml = [
  'Received: from mail.netflix.com',
  'From: "Netflix" <info@account.netflix.com>',
  'To: codes@moochtv.com',
  'Subject: =?UTF-8?Q?Your_temporary_access_code?=',
  'MIME-Version: 1.0',
  'Content-Type: multipart/alternative; boundary="b1"',
  '',
  '--b1',
  'Content-Type: text/html; charset="UTF-8"',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  '<p style=3D"color:#000">Enter this code on your TV:</p><td style=3D"font-size:=',
  '40px">7391</td><p>=C2=A9 2026 Netflix</p>',
  '--b1--',
  '',
].join('\r\n');

const b64Text = Buffer.from('Your Disney+ one-time passcode is 640 218. It expires in 15 minutes.').toString('base64');
const base64Plain = [
  'From: =?utf-8?B?RGlzbmV5Kw==?= <disneyplus@trx.mail2.disneyplus.com>',
  'Subject: Your one-time passcode',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary=outer',
  '',
  '--outer',
  'Content-Type: multipart/alternative; boundary=inner',
  '',
  '--inner',
  'Content-Type: text/plain; charset=utf-8',
  'Content-Transfer-Encoding: base64',
  '',
  b64Text,
  '--inner--',
  '--outer--',
].join('\n');

test('raw Netflix email with quoted-printable HTML (Cloudflare worker shape)', () => {
  const r = parseIncoming({ raw: qpHtml });
  assert.equal(r.service, 'netflix');
  assert.equal(r.code, '7391');
  assert.equal(r.subject, 'Your temporary access code');
});

test('raw Disney+ email with nested multipart and base64', () => {
  const r = parseIncoming(base64Plain);
  assert.equal(r.service, 'disney');
  assert.equal(r.code, '640218');
  assert.match(r.from, /^Disney\+/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIncoming, extractCode, extractCodeLink, extractLinks, detectService } from '../lib/parse.js';

test('Netflix household email (Postmark shape)', () => {
  const r = parseIncoming({
    From: 'Netflix <info@account.netflix.com>',
    Subject: 'Your temporary access code',
    TextBody: 'Hi JD,\nSomeone requested a temporary access code for a TV.\nEnter this code on your TV:\n4827\nThis code expires in 15 minutes.\n© 2026 Netflix, Inc. 121 Albright Way',
  });
  assert.equal(r.service, 'netflix');
  assert.equal(r.code, '4827');
});

test('Disney+ one-time passcode in HTML only', () => {
  const r = parseIncoming({
    From: 'Disney+ <disneyplus@trx.mail2.disneyplus.com>',
    Subject: 'Your one-time passcode for Disney+',
    HtmlBody: '<p>Use this one-time passcode to log in.</p><h1 style="x">583 019</h1><p>It expires in 15 minutes. Call 1-888-905-7888</p>',
  });
  assert.equal(r.service, 'disney');
  assert.equal(r.code, '583019');
});

test('Mailgun form shape for HBO Max', () => {
  const r = parseIncoming({ sender: 'no-reply@hbomax.com', subject: 'Verify it’s you', 'body-plain': 'Your verification code is 728461.' });
  assert.equal(r.service, 'hbomax');
  assert.equal(r.code, '728461');
});

test('iPhone Shortcut text for Peacock', () => {
  const r = parseIncoming({ text: 'Peacock: 392017 is your verification code. Do not share it.', source: 'text' });
  assert.equal(r.service, 'peacock');
  assert.equal(r.code, '392017');
});

test('Netflix SMS sign-in code', () => {
  assert.equal(extractCode('Netflix: Your sign-in code is 5183. Reply STOP to opt out.'), '5183');
});

test('ignores years, addresses and phone numbers', () => {
  assert.equal(extractCode('© 2026 Paramount. 1515 Broadway, New York, NY 10036. Call 800-555-1234'), null);
});

test('prefers the number next to the word code', () => {
  assert.equal(extractCode('Order 88123 shipped. Your code: 6620'), '6620');
});

test('no code returns null', () => {
  assert.equal(parseIncoming({ Subject: 'New on Hulu this week', TextBody: 'Watch the new season now.' }).code, null);
});

test('service detection', () => {
  assert.equal(detectService('noreply@paramountplus.com'), 'paramount');
  assert.equal(detectService('Hulu <hulu@hulumail.com>'), 'hulu');
  assert.equal(detectService('Max <no-reply@max.com>'), 'hbomax');
  assert.equal(detectService('random@example.com', 'hello'), 'other');
});

test('only Netflix access-code links are handed to kids', () => {
  const link = (label, url) => extractCodeLink([{ label, url }]);
  assert.ok(link('Get Code', 'https://www.netflix.com/some/new/path?t=1'));
  assert.ok(extractCodeLink([], 'Get your code: https://www.netflix.com/account/travel/verify?nftoken=x'));
  assert.equal(link('Get Code', 'https://netflix.com.evil.example/account/travel/verify'), null);
  assert.equal(link('Get Code', 'https://evilnetflix.com/account/travel/verify'), null);
  assert.equal(link('Get Code', 'http://www.netflix.com/account/travel/verify'), null);
  assert.equal(link('Reset password', 'https://www.netflix.com/password?t=1'), null);
  assert.equal(link('Yes, this was me', 'https://www.netflix.com/account/update-primary-location?t=1'), null);
});

test('email links keep only labelled https links', () => {
  const html = '<a href="javascript:alert(1)">Bad</a><a href="https://a.com/x"><img></a><a class="b" href=\'https://a.com/v?a=1&amp;b=2\'>Verify <b>email</b></a>';
  assert.deepEqual(extractLinks(html), [{ label: 'Verify email', url: 'https://a.com/v?a=1&b=2' }]);
});

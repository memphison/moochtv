// Receives codes: inbound email webhooks (Postmark, Mailgun, SendGrid), texts to a rented
// number (Twilio webhook) and the iPhone Shortcut.
// Protected by INGEST_KEY, passed as ?key=... or the x-mooch-key header.
import { parseIncoming, normalizeIncoming } from '../lib/parse.js';
import { saveCode, saveMail } from '../lib/store.js';
import { HOME, familyForAddress, familyForPhone } from '../lib/families.js';
import { safeEqual } from '../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'POST only' });
  }
  const key = req.query?.key || req.headers['x-mooch-key'];
  if (!process.env.INGEST_KEY || !safeEqual(key, process.env.INGEST_KEY)) {
    return res.status(401).json({ ok: false, error: 'bad key' });
  }

  const { service, code, link, subject } = parseIncoming(req.body);
  // Twilio posts texts to a family's rented number as a form with MessageSid, To and Body.
  if (req.body?.MessageSid) return rentedNumberText(req, res, { service, code });

  const source = req.body?.source === 'text' || req.query?.source === 'text' ? 'text' : 'email';
  const { from, text, links } = normalizeIncoming(req.body);

  // Texts come from Dad's own phone through one broad "contains code" automation, so
  // anything that isn't from a streaming service (bank codes, doctor reminders...) is
  // dropped without being stored anywhere. Apple texts are dropped too: those are Dad's
  // Apple Account sign-in codes, which unlock far more than Apple TV.
  if (source === 'text' && (service === 'other' || service === 'apple')) {
    return res.status(200).json({ ok: false, reason: 'not a streaming service text, ignored' });
  }

  // Email is filed by the address it was sent to. Mail for an address nobody owns is not
  // stored; "reject" tells the Email Worker to bounce it so the sender notices the typo.
  const family = await familyForAddress(req.body?.envelopeTo);
  if (!family) return res.status(200).json({ ok: false, reject: true, reason: 'no such address' });
  const forward = family === HOME; // only the original family's mail may be copied to FORWARD_TO

  await saveMail(family, { service, source, code, links, from: from.slice(0, 200), subject: String(subject || '').slice(0, 200), text: text.slice(0, 4000) });

  if (!code && !link) {
    // 200 so email providers don't keep retrying messages that simply have no code.
    return res.status(200).json({ ok: false, forward, service, reason: 'no code found' });
  }

  const record = await saveCode(family, service, code, { source, link, subject: String(subject || '').slice(0, 120) });
  return res.status(200).json({ ok: true, forward, service: record.service, expiresAt: record.expiresAt });
}

// Nobody's personal texts arrive at a rented number, so texts that don't name a service are
// kept for the Benefactor. Kids don't see those: phone numbers get recycled, and the code
// could be meant for a stranger. Apple Account codes are dropped, as everywhere else.
async function rentedNumberText(req, res, { service, code }) {
  const family = await familyForPhone(req.body.To);
  if (family && service !== 'apple') {
    const text = String(req.body.Body || '').slice(0, 4000);
    const from = String(req.body.From || '').slice(0, 200);
    await saveMail(family, { service, source: 'text', code, from, subject: text.slice(0, 80), text });
    if (code && service !== 'other') await saveCode(family, service, code, { source: 'text' });
  }
  // An empty TwiML reply tells Twilio not to text anything back.
  res.setHeader('Content-Type', 'text/xml');
  return res.status(200).send('<Response/>');
}

// Receives codes: inbound email webhooks (Postmark, Mailgun, SendGrid) and the iPhone Shortcut.
// Protected by INGEST_KEY, passed as ?key=... or the x-mooch-key header.
import { parseIncoming } from '../lib/parse.js';
import { saveCode, saveMail } from '../lib/store.js';
import { normalizeIncoming } from '../lib/parse.js';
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

  const { service, code, subject } = parseIncoming(req.body);
  const source = req.body?.source === 'text' || req.query?.source === 'text' ? 'text' : 'email';
  const { from, text } = normalizeIncoming(req.body);

  // Texts come from Dad's own phone through one broad "contains code" automation, so
  // anything that isn't from a streaming service (bank codes, doctor reminders...) is
  // dropped without being stored anywhere. Apple texts are dropped too: those are Dad's
  // Apple Account sign-in codes, which unlock far more than Apple TV.
  if (source === 'text' && (service === 'other' || service === 'apple')) {
    return res.status(200).json({ ok: false, reason: 'not a streaming service text, ignored' });
  }

  await saveMail({ service, source, code, from: from.slice(0, 200), subject: String(subject || '').slice(0, 200), text: text.slice(0, 4000) });

  if (!code) {
    // 200 so email providers don't keep retrying messages that simply have no code.
    return res.status(200).json({ ok: false, service, reason: 'no code found' });
  }

  const record = await saveCode(service, code, { source, subject: String(subject || '').slice(0, 120) });
  return res.status(200).json({ ok: true, service: record.service, expiresAt: record.expiresAt });
}

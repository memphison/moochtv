// Setup check: says which pieces are configured, never their values.
import { recentMail } from '../lib/store.js';

export default async function handler(req, res) {
  const out = {
    ingestKeySet: !!process.env.INGEST_KEY,
    familyPinSet: !!process.env.FAMILY_PIN,
    parentPinSet: !!process.env.PARENT_PIN,
    redis: 'not configured',
    messagesReceived: 0,
    lastMessageAt: null,
  };
  try {
    const mail = await recentMail('home');
    out.redis = 'ok';
    out.messagesReceived = mail.length;
    out.lastMessageAt = mail[0] ? new Date(mail[0].at).toISOString() : null;
  } catch (e) {
    out.redis = String(e.message || e);
  }
  out.ok = out.ingestKeySet && out.familyPinSet && out.redis === 'ok';
  res.status(200).json(out);
}

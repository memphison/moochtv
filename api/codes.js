// Returns the current (unexpired) code for each service. Needs the family PIN.
import { SERVICE_IDS } from '../lib/parse.js';
import { getCodes, clearCode, pinFailures, recordPinFailure } from '../lib/store.js';
import { HOME, familyForPass, getPhone } from '../lib/families.js';
import { clientIp } from '../lib/auth.js';

const MAX_PIN_FAILURES = 10;

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'GET, DELETE');
    return res.status(405).json({ error: 'GET or DELETE only' });
  }
  const ip = clientIp(req);
  if ((await pinFailures(ip)) >= MAX_PIN_FAILURES) {
    return res.status(429).json({ error: 'Too many wrong PINs. Try again in 15 minutes.' });
  }
  const family = await familyForPass('kid', req.headers['x-family-pin']);
  if (!family) {
    await recordPinFailure(ip);
    return res.status(401).json({ error: 'Wrong PIN' });
  }

  if (req.method === 'DELETE') {
    const service = String(req.query?.service || '');
    if (!SERVICE_IDS.includes(service)) return res.status(400).json({ error: 'unknown service' });
    await clearCode(family, service);
    return res.status(200).json({ ok: true });
  }

  const codes = await getCodes(family, SERVICE_IDS);
  return res.status(200).json({ now: Date.now(), codes, texts: family === HOME || !!(await getPhone(family)) });
}

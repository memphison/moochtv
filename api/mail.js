// Parent-only: the most recent emails and texts that reached MoochTV. Needs PARENT_PIN.
import { recentMail, pinFailures, recordPinFailure } from '../lib/store.js';
import { safeEqual, clientIp } from '../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'GET only' });
  }
  const ip = clientIp(req);
  if ((await pinFailures(ip)) >= 10) return res.status(429).json({ error: 'Too many wrong PINs. Try again in 15 minutes.' });
  if (!process.env.PARENT_PIN || !safeEqual(req.headers['x-parent-pin'], process.env.PARENT_PIN)) {
    await recordPinFailure(ip);
    return res.status(401).json({ error: 'Wrong parent PIN' });
  }
  return res.status(200).json({ items: await recentMail() });
}

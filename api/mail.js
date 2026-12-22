// Parent-only: the most recent emails and texts that reached this Benefactor's family.
import { recentMail, pinFailures, recordPinFailure } from '../lib/store.js';
import { HOME, addressFor, familyForPass, getFamily, getPhone } from '../lib/families.js';
import { clientIp } from '../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'GET only' });
  }
  const ip = clientIp(req);
  if ((await pinFailures(ip)) >= 10) return res.status(429).json({ error: 'Too many wrong PINs. Try again in 15 minutes.' });
  const id = await familyForPass('parent', req.headers['x-parent-pin']);
  if (!id) {
    await recordPinFailure(ip);
    return res.status(401).json({ error: 'Wrong parent PIN' });
  }
  const family = { id, isHome: id === HOME, address: addressFor(id), phone: await getPhone(id) };
  if (id !== HOME) {
    const f = await getFamily(id);
    family.name = f?.name;
    family.kidPass = f?.kidPass;
  }
  return res.status(200).json({ family, items: await recentMail(id) });
}

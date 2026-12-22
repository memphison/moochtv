// Add, list and remove other families, and set each family's rented text number. Only the original Benefactor (PARENT_PIN) can.
import { HOME, addressFor, createFamily, deleteFamily, familyForPass, getPhone, listFamilies, setPhone } from '../lib/families.js';
import { pinFailures, recordPinFailure } from '../lib/store.js';
import { clientIp } from '../lib/auth.js';

const present = async (f) => ({ id: f.id, name: f.name, address: addressFor(f.id), kidPass: f.kidPass, parentPin: f.parentPin, phone: await getPhone(f.id) });

export default async function handler(req, res) {
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ error: 'GET, POST, PATCH or DELETE only' });
  }
  const ip = clientIp(req);
  if ((await pinFailures(ip)) >= 10) return res.status(429).json({ error: 'Too many wrong PINs. Try again in 15 minutes.' });
  if ((await familyForPass('parent', req.headers['x-parent-pin'])) !== HOME) {
    await recordPinFailure(ip);
    return res.status(401).json({ error: 'Wrong parent PIN' });
  }

  if (req.method === 'POST') {
    const { family, error } = await createFamily(req.body?.name);
    return error ? res.status(400).json({ error }) : res.status(201).json({ family: await present(family) });
  }
  if (req.method === 'PATCH') {
    const { phone, error } = await setPhone(String(req.query?.id || ''), req.body?.phone);
    return error ? res.status(400).json({ error }) : res.status(200).json({ phone });
  }
  if (req.method === 'DELETE') {
    const removed = await deleteFamily(String(req.query?.id || ''));
    return removed ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'No such family' });
  }
  return res.status(200).json({
    home: { id: HOME, phone: await getPhone(HOME) },
    families: await Promise.all((await listFamilies()).map(present)),
  });
}

// Tiny Upstash Redis REST client (works with Vercel Marketplace Upstash env vars).

export const CODE_TTL_SECONDS = 15 * 60;

function creds() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error('Redis is not configured (set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN)');
  return { url, token };
}

async function redis(command) {
  const { url, token } = creds();
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`Redis error ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(`Redis error: ${data.error}`);
  return data.result;
}

export async function saveCode(service, code, meta = {}) {
  const at = Date.now();
  const record = { service, code, at, expiresAt: at + CODE_TTL_SECONDS * 1000, ...meta };
  await redis(['SET', `code:${service}`, JSON.stringify(record), 'EX', String(CODE_TTL_SECONDS)]);
  return record;
}

export async function getCodes(serviceIds) {
  const keys = serviceIds.map((s) => `code:${s}`);
  const values = await redis(['MGET', ...keys]);
  const out = {};
  serviceIds.forEach((s, i) => {
    if (values?.[i]) {
      try {
        out[s] = JSON.parse(values[i]);
      } catch {}
    }
  });
  return out;
}

export async function clearCode(service) {
  await redis(['DEL', `code:${service}`]);
}

// Counts failed PIN tries per IP; returns the count after this failure.
export async function recordPinFailure(ip) {
  const key = `pinfail:${ip}`;
  const n = await redis(['INCR', key]);
  if (n === 1) await redis(['EXPIRE', key, '900']);
  return n;
}

export async function pinFailures(ip) {
  const n = await redis(['GET', `pinfail:${ip}`]);
  return Number(n || 0);
}

// Keeps the most recent emails/texts (codes or not) so a parent can read things like
// password resets or billing notices that arrive at the MoochTV address.
const MAIL_KEY = 'mail:recent';
const MAIL_KEEP = 50;
const MAIL_TTL_SECONDS = 30 * 24 * 60 * 60;

export async function saveMail(item) {
  const record = { at: Date.now(), ...item };
  await redis(['LPUSH', MAIL_KEY, JSON.stringify(record)]);
  await redis(['LTRIM', MAIL_KEY, '0', String(MAIL_KEEP - 1)]);
  await redis(['EXPIRE', MAIL_KEY, String(MAIL_TTL_SECONDS)]);
  return record;
}

export async function recentMail() {
  const items = (await redis(['LRANGE', MAIL_KEY, '0', String(MAIL_KEEP - 1)])) || [];
  return items.map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean);
}

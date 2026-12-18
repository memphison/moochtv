// Minimal MIME decoder: enough to read From, Subject and the text of a raw email
// (as sent by the Cloudflare Email Worker). No dependencies.

function splitHeadBody(raw) {
  const m = raw.match(/\r?\n\r?\n/);
  if (!m) return { head: raw, body: '' };
  return { head: raw.slice(0, m.index), body: raw.slice(m.index + m[0].length) };
}

function parseHeaders(head) {
  const headers = {};
  const unfolded = head.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) {
      const k = line.slice(0, i).trim().toLowerCase();
      if (!(k in headers)) headers[k] = line.slice(i + 1).trim();
    }
  }
  return headers;
}

function bytesToString(bytes, charset) {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function decodeQP(str, charset) {
  const soft = str.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < soft.length; i++) {
    const c = soft[i];
    if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(soft.slice(i + 1, i + 3))) {
      bytes.push(parseInt(soft.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const enc = new TextEncoder().encode(c);
      bytes.push(...enc);
    }
  }
  return bytesToString(new Uint8Array(bytes), charset);
}

function decodeBase64(str, charset) {
  const clean = str.replace(/[^A-Za-z0-9+/=]/g, '');
  return bytesToString(Buffer.from(clean, 'base64'), charset);
}

// Decodes "=?utf-8?B?...?=" / "=?utf-8?Q?...?=" words in headers.
export function decodeHeaderWords(value) {
  if (!value) return '';
  return value
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs, enc, data) =>
      enc.toUpperCase() === 'B' ? decodeBase64(data, cs) : decodeQP(data.replace(/_/g, ' '), cs),
    );
}

function param(value, name) {
  const m = (value || '').match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, 'i'));
  return m ? (m[2] ?? m[1]) : '';
}

function decodePart(headers, body) {
  const cte = (headers['content-transfer-encoding'] || '').toLowerCase();
  const charset = param(headers['content-type'], 'charset');
  if (cte === 'base64') return decodeBase64(body, charset);
  if (cte === 'quoted-printable') return decodeQP(body, charset);
  return body;
}

// Walks the MIME tree and collects text/plain and text/html parts.
function collect(raw, out, depth = 0) {
  const { head, body } = splitHeadBody(raw);
  const headers = parseHeaders(head);
  const type = (headers['content-type'] || 'text/plain').toLowerCase();
  if (type.startsWith('multipart/') && depth < 6) {
    const boundary = param(headers['content-type'], 'boundary');
    if (!boundary) return headers;
    const parts = body.split(`--${boundary}`).slice(1);
    for (const p of parts) {
      if (p.startsWith('--')) break;
      collect(p.replace(/^\r?\n/, ''), out, depth + 1);
    }
  } else if (type.startsWith('text/html')) {
    out.html.push(decodePart(headers, body));
  } else if (type.startsWith('text/')) {
    out.text.push(decodePart(headers, body));
  }
  return headers;
}

export function parseRawEmail(raw) {
  const out = { text: [], html: [] };
  const headers = collect(String(raw), out);
  return {
    from: decodeHeaderWords(headers.from || ''),
    subject: decodeHeaderWords(headers.subject || ''),
    text: out.text.join('\n'),
    html: out.html.join('\n'),
  };
}

export function looksLikeRawEmail(s) {
  return typeof s === 'string' && /^(?:[\w-]+:.*\r?\n)+/m.test(s.slice(0, 2000)) && /\n(from|subject|mime-version|received):/i.test('\n' + s.slice(0, 20000));
}

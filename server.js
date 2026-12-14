// Private Romanian -> English translator.
// The browser hides personal data before anything is sent here; this server only
// ever sees masked text. It forwards that text to the Anthropic API and stores nothing.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.ANTHROPIC_API_KEY;
const PASSWORD = process.env.APP_PASSWORD || '';
const MODEL = process.env.MODEL || 'claude-opus-5-5';
const LIMIT_PER_HOUR = Number(process.env.LIMIT_PER_HOUR || 60);
const MAX_BODY = 300 * 1024;

if (!API_KEY) console.warn('ANTHROPIC_API_KEY is not set: translation requests will fail.');
if (!PASSWORD) console.warn('APP_PASSWORD is not set: anyone with the link can spend your API credit.');

const INDEX = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
const FONT = fs.readFileSync(path.join(__dirname, 'public', 'fonts', 'Inter-Regular.ttf'));

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data: blob:; worker-src blob:",
};

// --- simple per-IP rate limit (in memory, resets on restart)
const hits = new Map();
function allowed(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= LIMIT_PER_HOUR) { hits.set(ip, list); return false; }
  list.push(now); hits.set(ip, list);
  return true;
}
setInterval(() => { const now = Date.now(); for (const [ip, l] of hits) if (!l.some(t => now - t < 3600e3)) hits.delete(ip); }, 600e3).unref();

function passwordOk(given) {
  if (!PASSWORD) return true;
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('too_large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const PROMPT = o => `Translate the Romanian text in this JSON object into natural, accurate English.

Rules:
- Reply with only a JSON object with exactly the same keys; each value is the English translation of that key's text.
- Placeholders such as [[CNP_1]], [[TERM_2]] or [[IBAN_1]] stand for hidden personal data. Copy every placeholder exactly as written, brackets included, and put it where it belongs in the English sentence. Never translate, drop, merge or invent placeholders.
- Keep the tone and register (legal, formal or casual). Keep numbers and amounts as written; currency such as "lei" stays "lei".
- If a text is already English or has nothing to translate, return it unchanged.
- No notes or explanations.

Example input: {"1":"Domnul [[TERM_1]] locuiește în Cluj."}
Example output: {"1":"Mr. [[TERM_1]] lives in Cluj."}

Input:
${JSON.stringify(o)}`;

function parseJsonReply(text) {
  try { return JSON.parse(text); } catch {}
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch {} }
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch {} }
  return null;
}

async function translate(items) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 16000, messages: [{ role: 'user', content: PROMPT(items) }] }),
  });
  if (!r.ok) {
    const status = r.status === 429 ? 429 : 502;
    throw Object.assign(new Error('upstream_' + r.status), { status });
  }
  const data = await r.json();
  const text = (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  const out = parseJsonReply(text);
  if (!out || typeof out !== 'object') throw Object.assign(new Error('bad_reply'), { status: 502 });
  return out;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
    return res.end(INDEX);
  }
  if (req.method === 'GET' && url.pathname === '/fonts/Inter-Regular.ttf') {
    res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'public, max-age=604800', ...SECURITY_HEADERS });
    return res.end(FONT);
  }
  if (req.method === 'GET' && url.pathname === '/healthz') return send(res, 200, { ok: true });

  if (req.method === 'POST' && url.pathname === '/api/translate') {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (!passwordOk(req.headers['x-app-password'])) return send(res, 401, { error: 'wrong_password' });
    if (!allowed(ip)) return send(res, 429, { error: 'rate_limited' });
    if (!API_KEY) return send(res, 500, { error: 'not_configured' });
    try {
      const body = JSON.parse(await readBody(req));
      const items = body && body.items;
      if (!items || typeof items !== 'object' || Array.isArray(items) || !Object.keys(items).length || Object.keys(items).length > 100)
        return send(res, 400, { error: 'bad_request' });
      for (const v of Object.values(items)) if (typeof v !== 'string') return send(res, 400, { error: 'bad_request' });
      const result = await translate(items);
      return send(res, 200, { result });
    } catch (e) {
      // Log only the error type, never the text.
      console.error('translate failed:', e.message);
      return send(res, e.status || 500, { error: e.status === 413 ? 'too_large' : e.status === 429 ? 'rate_limited' : 'upstream_error' });
    }
  }

  send(res, 404, { error: 'not_found' });
});

server.listen(PORT, () => console.log(`Listening on ${PORT}, model ${MODEL}`));

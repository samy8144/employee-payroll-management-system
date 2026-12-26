import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { routes } from './routes.js';
import { HttpError } from './util.js';

const STATIC = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
const SESSION_MS = 8 * 60 * 60 * 1000;

const compiled = routes.map(([method, path, access, handler]) => ({
  method, access, handler,
  regex: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>\\d+)')}$`),
}));

async function readBody(req) {
  if (req.method === 'GET' || req.method === 'DELETE') return {};
  // Requiring JSON blocks cross-site form posts.
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Send JSON');
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new HttpError(413, 'Request too large');
  }
  try {
    const body = JSON.parse(raw || '{}');
    if (body && typeof body === 'object') return body;
  } catch {}
  throw new HttpError(400, 'Invalid JSON');
}

export function createApp(db) {
  const sessions = new Map(); // token -> { employeeId, expires }

  return createServer(async (req, res) => {
    const send = (status, data, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': `${type}; charset=utf-8`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
      });
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };

    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        return send(200, await readFile(new URL(`../public/${file}`, import.meta.url)), type);
      }

      let match;
      const route = compiled.find((r) => r.method === req.method && (match = r.regex.exec(url.pathname)));
      if (!route) throw new HttpError(404, 'Not found');

      const token = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1];
      let user = null;
      const session = sessions.get(token);
      if (session && session.expires > Date.now()) {
        user = await db.get(
          `SELECT e.employee_id, e.first_name, e.last_name, e.designation, u.role
             FROM user_account u JOIN employee e ON e.employee_id = u.employee_id
            WHERE u.employee_id = ? AND e.status = 'Active'`,
          [session.employeeId],
        );
      }
      if (route.access !== 'public' && !user) throw new HttpError(401, 'Please sign in');
      if (route.access === 'admin' && user.role !== 'admin') throw new HttpError(403, 'HR admin only');

      const cookie = (value, age) =>
        res.setHeader('Set-Cookie', `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}`);

      const data = await route.handler({
        db, user,
        query: url.searchParams,
        params: Object.fromEntries(Object.entries(match.groups ?? {}).map(([k, v]) => [k, Number(v)])),
        body: await readBody(req),
        startSession: (employeeId) => {
          const id = randomBytes(32).toString('hex');
          sessions.set(id, { employeeId, expires: Date.now() + SESSION_MS });
          cookie(id, SESSION_MS / 1000);
        },
        endSession: () => { sessions.delete(token); cookie('', 0); },
      });
      send(200, data);
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      if (/UNIQUE|Duplicate entry/i.test(e.message)) return send(409, { error: 'That record already exists' });
      if (/FOREIGN KEY|CHECK constraint|Check constraint/i.test(e.message)) return send(400, { error: 'Invalid or missing related record' });
      console.error(e);
      send(500, { error: 'Something went wrong on the server' });
    }
  });
}

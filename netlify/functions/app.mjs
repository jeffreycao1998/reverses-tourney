// The whole app as one Netlify Function: every page and form post comes through here (files in /public are
// served straight from Netlify's CDN). Each request runs the same handler as the local server (server.js),
// with the data loaded from and saved to Netlify Database (Postgres) by lib/pgstore.js.
import { Readable } from 'node:stream';
import { getDatabase } from '@netlify/database';
import server from '../../server.js';
import store from '../../lib/store.js';
import pgstore from '../../lib/pgstore.js';

// Dates ("is this tournament over?", sign-up times) follow the organizers' time zone, not the server's (UTC).
// Set TIME_ZONE in the site's environment variables to change it.
process.env.TZ = process.env.TIME_ZONE || 'America/Edmonton';

store.useExternal();
let pool = null;

// A Node-style request and response around the web Request, so server.js runs unchanged.
function nodeRequest(request, body, ip) {
  const url = new URL(request.url);
  const req = Readable.from(body.length ? [body] : []);
  req.method = request.method;
  req.url = url.pathname + url.search;
  req.headers = Object.fromEntries(request.headers);
  req.socket = { remoteAddress: ip || '' };
  return req;
}
function nodeResponse() {
  return {
    statusCode: 200, headers: {}, body: '', headersSent: false,
    writeHead(status, headers = {}) { this.statusCode = status; Object.assign(this.headers, headers); this.headersSent = true; },
    setHeader(k, v) { this.headers[k] = v; },
    end(body) { if (body != null) this.body = body; this.headersSent = true; }
  };
}

export default async (request, context) => {
  pool = pool || getDatabase().pool;
  const body = Buffer.from(await request.arrayBuffer());
  const writes = request.method !== 'GET' && request.method !== 'HEAD';
  let res;
  try {
    res = await pgstore.run(pool, writes, async () => {
      const out = nodeResponse(); // fresh each time: a GET may be run again (see lib/pgstore.js)
      await server.handle(nodeRequest(request, body, context && context.ip), out);
      return out;
    });
  } catch (err) {
    console.error(err);
    return new Response('Something went wrong. Please try again.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    // The site is served over HTTPS, so the login cookie is only ever sent over HTTPS.
    headers.set(k, k.toLowerCase() === 'set-cookie' && !/;\s*Secure/i.test(v) ? v + '; Secure' : String(v));
  }
  const empty = res.statusCode === 304 || res.statusCode === 204 || res.body === '' || res.body == null;
  return new Response(empty ? null : res.body, { status: res.statusCode, headers });
};

// Every path, except files that exist in the published folder (the CSS and scripts in /public).
export const config = { path: ['/', '/*'], preferStatic: true };

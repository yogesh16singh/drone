import {gzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {extname, resolve, sep} from 'node:path';
import {bearerToken, findCredential, issueCredential} from './access.js';
import {applyAction, createIncident, joinIncident, recordInvitation} from './ingest.js';
import {visibleEvents, visibleState} from './project.js';
import {clean, fail} from './validate.js';

const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css'};

function readStatic(publicDir, pathname) {
  let relative;
  try {
    relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch { return null; }
  if (!relative || relative.split('/').some(part => !part || part === '.' || part === '..')) return null;
  const file = resolve(publicDir, relative);
  const root = resolve(publicDir);
  if (file !== root && !file.startsWith(root + sep)) return null;
  const type = types[extname(file)];
  if (!type) return null;
  try { return {body: readFileSync(file), type}; }
  catch { return null; }
}

async function body(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 900_000) fail(413, 'Attachment is too large.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  fail(400, 'Invalid request.');
}

export async function handleRequest(request, response, {store, projector, simulator, publicDir}) {
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  response.setHeader('Cache-Control', 'no-store');
  const send = (value, status = 200) => {
    const json = JSON.stringify(value);
    const compress = json.length > 1024 && /(?:^|,|\s)gzip(?:,|\s|$)/.test(request.headers['accept-encoding'] || '');
    response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8',
      Vary: 'Accept-Encoding', ...(compress ? {'Content-Encoding': 'gzip'} : {})});
    response.end(compress ? gzipSync(json) : json);
  };
  try {
    const url = new URL(request.url, 'http://localhost');
    const method = request.method;
    if (method === 'GET') {
      const file = readStatic(publicDir, url.pathname);
      if (file) {
        response.writeHead(200, {'Content-Type': file.type + '; charset=utf-8'});
        return response.end(file.body);
      }
    }
    if (method === 'POST' && url.pathname === '/api/incidents') {
      const input = await body(request);
      return send(store.transaction(() => {
        const {incident, owner} = createIncident(store, simulator, input);
        return {id: incident.id, token: issueCredential(store, incident.id, owner.id, 'owner'), role: 'owner'};
      }), 201);
    }
    const path = /^\/api\/incidents\/([a-f0-9-]+)\/(join|state|action|invite|media)(?:\/([a-f0-9-]+))?$/.exec(url.pathname);
    if (!path) fail(404, 'Page not found.');
    const [, id, route, mediaId] = path;
    const input = method === 'POST' ? await body(request) : {};
    const incident = store.getIncident(id);
    if (!incident) fail(404, 'Incident not found.');
    const auth = findCredential(store, bearerToken(request.headers.authorization), id);
    if (!auth) fail(403, 'An incident access link is required.');
    if (incident.ended && auth.kind !== 'owner') fail(410, 'This incident has closed. Live access ended.');
    if (route === 'join' && method === 'POST' && auth.kind === 'invite') {
      return send(store.transaction(() => {
        const member = joinIncident(store, incident, input);
        return {id, role: 'participant', token: issueCredential(store, incident.id, member.id, 'participant')};
      }), 201);
    }
    if (auth.kind === 'invite') fail(403, 'Join the incident to continue.');
    const member = incident.people.find(item => item.id === auth.participant);
    if (member.status === 'left' && auth.kind !== 'owner') fail(410, 'You left this incident. Use an invitation to rejoin.');
    if (route === 'state' && method === 'GET') {
      const cursor = Number(url.searchParams.get('after') || 0);
      if (!Number.isSafeInteger(cursor) || cursor < 0) fail(400, 'Invalid event cursor.');
      auth.review = Boolean(incident.ended);
      const events = store.transaction(() => {
        if (!incident.ended && url.searchParams.get('heartbeat') !== '0') projector.noteViewer(incident, member);
        return store.eventsAfter(id, cursor);
      });
      const {snapshot, version} = visibleState(incident, auth);
      return send({serverTime: Date.now(), me: member.id, role: auth.kind, ended: incident.ended,
        version, snapshot: url.searchParams.get('version') === version ? undefined : snapshot,
        events: visibleEvents(events, auth),
        cursor: events.at(-1)?.seq ?? cursor, more: events.length === 120});
    }
    if (route === 'media' && method === 'GET') {
      const allowed = incident.mediaAccess[mediaId];
      if (allowed === undefined || (allowed && !allowed.includes(member.id) && !incident.ended)) fail(404, 'Image not found.');
      const image = store.getMedia(id, mediaId);
      if (!image) fail(404, 'Image not found.');
      response.writeHead(200, {'Content-Type': image.type});
      return response.end(image.data);
    }
    if (incident.ended) fail(409, 'The incident record is read-only.');
    if (route === 'invite' && method === 'POST' && auth.kind === 'owner') {
      return send(store.transaction(() => {
        const invite = issueCredential(store, incident.id, '', 'invite');
        recordInvitation(store, incident, member.id);
        return {invite};
      }), 201);
    }
    if (route === 'action' && method === 'POST') {
      const key = clean(input.key, 80);
      if (!key) fail(400, 'An action identifier is required.');
      store.transaction(() => {
        const result = store.claimAction(id, member.id, key);
        if (!result.changes) return;
        applyAction(store, incident, auth, input);
        store.saveIncident(incident);
      });
      return send({ok: true});
    }
    fail(404, 'Page not found.');
  } catch (error) {
    if (!error.status) console.error(error);
    if (!response.headersSent) send({error: error.status ? error.message : 'Unexpected server error.'}, error.status || 500);
    else response.end();
  }
}

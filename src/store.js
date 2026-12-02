import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';

/** Current incident state, append-only event log, credentials, media and idempotency keys. */
export function openStore(database) {
  if (database !== ':memory:') mkdirSync(dirname(database), {recursive: true, mode: 0o700});
  const db = new DatabaseSync(database);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS incidents (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY, incident TEXT NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS incident_events ON events(incident, seq);
    CREATE TABLE IF NOT EXISTS credentials (
      digest TEXT PRIMARY KEY, incident TEXT NOT NULL, participant TEXT NOT NULL, kind TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY, incident TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS actions (
      incident TEXT, actor TEXT, key TEXT, PRIMARY KEY(incident, actor, key)
    );
  `);
  const getIncidentStmt = db.prepare('SELECT data FROM incidents WHERE id = ?');
  const saveIncidentStmt = db.prepare('INSERT OR REPLACE INTO incidents VALUES (?, ?)');
  const insertEventStmt = db.prepare('INSERT INTO events(incident, data) VALUES (?, ?)');
  const eventsAfterStmt = db.prepare('SELECT seq, data FROM events WHERE incident = ? AND seq > ? ORDER BY seq LIMIT 120');
  const addCredentialStmt = db.prepare('INSERT INTO credentials VALUES (?, ?, ?, ?)');
  const getCredentialStmt = db.prepare('SELECT * FROM credentials WHERE digest = ? AND incident = ?');
  const insertMediaStmt = db.prepare('INSERT INTO media VALUES (?, ?, ?, ?)');
  const getMediaStmt = db.prepare('SELECT type, data FROM media WHERE incident = ? AND id = ?');
  const claimActionStmt = db.prepare('INSERT OR IGNORE INTO actions VALUES (?, ?, ?)');
  const openIncidentsStmt = db.prepare("SELECT data FROM incidents WHERE json_extract(data, '$.ended') IS NULL");
  const parse = row => row ? JSON.parse(row.data) : null;

  return {
    transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const result = fn(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    getIncident(id) { return parse(getIncidentStmt.get(id)); },
    saveIncident(incident) { saveIncidentStmt.run(incident.id, JSON.stringify(incident)); },
    insertEvent(incidentId, event) { insertEventStmt.run(incidentId, JSON.stringify(event)); },
    eventsAfter(incidentId, cursor) { return eventsAfterStmt.all(incidentId, cursor); },
    addCredential(digest, incident, participant, kind) { addCredentialStmt.run(digest, incident, participant, kind); },
    getCredential(digest, incident) { return getCredentialStmt.get(digest, incident); },
    insertMedia(id, incident, type, data) { insertMediaStmt.run(id, incident, type, data); },
    getMedia(incident, id) { return getMediaStmt.get(incident, id); },
    claimAction(incident, actor, key) { return claimActionStmt.run(incident, actor, key); },
    openIncidents() { return openIncidentsStmt.all().map(parse); },
    close() { db.close(); }
  };
}

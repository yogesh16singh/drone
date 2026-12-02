import {createHash, randomBytes} from 'node:crypto';

export const digest = value => createHash('sha256').update(value).digest('hex');

export function bearerToken(header) {
  return /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header || '')?.[1] || '';
}

/** Incident-scoped capability. Only the digest is stored. */
export function issueCredential(store, incidentId, participant, kind) {
  const token = randomBytes(32).toString('base64url');
  store.addCredential(digest(token), incidentId, participant, kind);
  return token;
}

export function findCredential(store, token, incidentId) {
  if (!token) return undefined;
  return store.getCredential(digest(token), incidentId);
}

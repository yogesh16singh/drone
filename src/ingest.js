import {randomUUID} from 'node:crypto';
import {appendEvent} from './events.js';
import {clean, fail, number, point} from './validate.js';

const person = (name, role) => ({
  id: randomUUID(), name, role, status: 'connected', seen: Date.now()
});

export function createIncident(store, simulator, input) {
  const name = clean(input.name), title = clean(input.title);
  if (!name || !title) fail(400, 'Enter your name and incident title.');
  const owner = person(name, 'Incident owner');
  const incident = {id: randomUUID(), title, site: clean(input.site) || 'Incident site',
    started: Date.now(), updated: Date.now(), ended: null, people: [owner],
    messages: [], features: [], mediaAccess: {}, drones: [], modes: {}, simulate: input.simulate !== false};
  const latitude = input.latitude, longitude = input.longitude;
  if (number(latitude, -85, 85) && number(longitude, -180, 180)) incident.origin = [latitude, longitude];
  incident.features.push({id: randomUUID(), actor: owner.id, title: incident.site,
    shape: 'point', points: [[0.5, 0.5]], style: 'incident', revision: 1, at: incident.started});
  appendEvent(store, incident, 'incident started', {actor: owner.id, title, site: incident.site, people: [owner],
    features: incident.features});
  if (incident.simulate) {
    incident.drones = simulator.sample(incident, Date.now());
    incident.droneLogged = Object.fromEntries(incident.drones.map(drone => [drone.id, Date.now()]));
    appendEvent(store, incident, 'drone observations', {drones: incident.drones});
  }
  store.saveIncident(incident);
  return {incident, owner};
}

export function joinIncident(store, incident, input) {
  const name = clean(input.name);
  if (!name) fail(400, 'Enter your display name.');
  const member = person(name, clean(input.role, 60) || 'Responder');
  incident.people.push(member);
  appendEvent(store, incident, 'participant joined', {actor: member.id, person: member});
  store.saveIncident(incident);
  return member;
}

export function recordInvitation(store, incident, actorId) {
  appendEvent(store, incident, 'invitation created', {actor: actorId});
  store.saveIncident(incident);
}

/** Validate a participant command, update live state, and append the corresponding event. */
export function applyAction(store, incident, auth, input) {
  const actor = auth.participant;
  const member = incident.people.find(item => item.id === actor);
  const owner = auth.kind === 'owner';
  switch (input.type) {
    case 'leave':
      if (member.status !== 'left') {
        member.status = 'left';
        appendEvent(store, incident, 'presence', {actor, status: 'left'});
      }
      return;
    case 'position': {
      if (!point(input.point)) fail(400, 'Choose a valid map position.');
      const same = member.position?.point.every((n, index) => Math.abs(n - input.point[index]) < 0.00008);
      member.position = {point: input.point, at: Date.now(),
        movedAt: same ? member.position.movedAt : Date.now()};
      if (!same || input.manual)
        appendEvent(store, incident, 'participant location', {actor, position: member.position});
      return;
    }
    case 'feature': {
      const shape = input.shape;
      const count = {point: 1, line: 2, area: 3}[shape];
      const title = clean(input.title);
      if (!title || !Number.isInteger(count) || !Array.isArray(input.points) ||
          input.points.length < count || input.points.length > (shape === 'point' ? 1 : 64) ||
          !input.points.every(point)) fail(400, 'Add a label and the required map points.');
      const existing = incident.features.find(item => item.id === input.id);
      if (input.id && !existing) fail(404, 'Annotation does not exist.');
      if (existing && !owner && existing.actor !== actor) fail(403, 'Only the author or owner can update it.');
      const feature = {id: existing?.id || randomUUID(), actor: existing?.actor || actor,
        title, shape, points: input.points, style: ['hazard','staging','search','incident'].includes(input.style) ? input.style : 'note',
        revision: (existing?.revision || 0) + 1, at: Date.now()};
      if (feature.style === 'incident' && !owner) fail(403, 'Only the owner can update the incident location.');
      if (existing) incident.features.splice(incident.features.indexOf(existing), 1, feature);
      else incident.features.push(feature);
      appendEvent(store, incident, 'map annotation', {actor, feature});
      return;
    }
    case 'message':
    case 'observation':
    case 'drone request': {
      const text = clean(input.text, 2000);
      if (!text) fail(400, 'Enter a message or observation.');
      const recipients = Array.isArray(input.recipients) ? [...new Set(input.recipients)] : [];
      if (input.type === 'drone request' && !recipients.length)
        fail(400, 'Select the pilot or incident owner.');
      if (input.type === 'drone request' && recipients.some(id => {
        const recipient = incident.people.find(item => item.id === id);
        return recipient && !/pilot|drone|incident owner/i.test(recipient.role);
      })) fail(400, 'Send a drone request to the incident owner or a pilot.');
      if (input.type === 'observation' && recipients.length)
        fail(400, 'Observations are shared with everyone.');
      if (recipients.some(id => id === actor || !incident.people.some(item => item.id === id && item.status !== 'left')))
        fail(400, 'One or more recipients are unavailable.');
      const audience = recipients.length ? recipients : incident.people.filter(item => item.id !== actor && item.status !== 'left').map(item => item.id);
      const feature = incident.features.find(item => item.id === input.feature);
      const drone = incident.drones.find(item => item.id === input.drone);
      const context = {feature, drone: drone?.id, point: point(input.point) ? input.point : undefined};
      let media;
      if (input.media) {
        const match = typeof input.media === 'string' && /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(input.media);
        if (!match || match[2].length > 800_000) fail(400, 'Choose a JPEG, PNG or WebP image under 600 KB.');
        const bytes = Buffer.from(match[2], 'base64');
        media = randomUUID();
        store.insertMedia(media, incident.id, match[1], bytes);
        incident.mediaAccess[media] = recipients.length ? [actor, ...recipients] : null;
      }
      const message = {id: randomUUID(), actor, text, recipients, audience, context, media,
        priority: input.priority === true, type: input.type, at: Date.now(), receipts: {}};
      incident.messages.push(message);
      appendEvent(store, incident, input.type, {actor, message, recipients, sender: actor});
      return;
    }
    case 'receipt': {
      const message = incident.messages.find(item => item.id === input.id && item.audience.includes(actor));
      if (!message) fail(404, 'Message not found.');
      const state = input.state === 'acknowledged' ? 'acknowledged' : 'received';
      if (message.receipts[actor] === 'acknowledged' || message.receipts[actor] === state) return;
      message.receipts[actor] = state;
      appendEvent(store, incident, 'message receipt', {actor, messageId: message.id, state,
        recipients: [message.actor], sender: actor});
      return;
    }
    case 'simulator':
      if (!owner) fail(403, 'Owner access required.');
      if (!incident.drones.some(drone => drone.id === input.id) ||
          !['normal','frozen','view frozen','disconnected','unavailable'].includes(input.mode))
        fail(400, 'Invalid simulator mode.');
      incident.modes[input.id] = input.mode;
      appendEvent(store, incident, 'simulator mode', {actor, droneId: input.id, mode: input.mode});
      return;
    case 'telemetry': {
      if (!owner) fail(403, 'Owner access required.');
      const drone = incident.drones.find(item => item.id === input.id);
      const field = clean(input.field, 40);
      const value = clean(input.value, 80);
      if (!drone || !/^[A-Za-z][A-Za-z0-9 ]*$/.test(field) || !value)
        fail(400, 'Enter a connected drone, a field name and a value.');
      incident.telemetryExtras ??= {};
      incident.telemetryExtras[drone.id] ??= {};
      incident.telemetryExtras[drone.id][field] = value;
      if (drone.telemetry) drone.telemetry = {...drone.telemetry, [field]: value};
      appendEvent(store, incident, 'simulator telemetry', {actor, droneId: drone.id, field, value});
      return;
    }
    case 'end':
      if (!owner) fail(403, 'Owner access required.');
      incident.ended = Date.now();
      appendEvent(store, incident, 'incident ended', {actor});
      return;
    default: fail(400, 'Unknown action.');
  }
}

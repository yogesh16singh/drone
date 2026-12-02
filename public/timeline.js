import {button, esc} from './format.js';

export function describe(event, nameOf) {
  const author = event.actor ? nameOf(event.actor) : 'Simulator';
  if (event.message) return author + ': ' + event.message.text;
  if (event.type === 'message receipt') return author + ' ' + event.state + ' an update';
  if (event.position) return author + ' shared position ' + event.position.point.map(value => value.toFixed(3)).join(', ');
  if (event.feature) return author + ' marked ' + event.feature.title + ' · revision ' + event.feature.revision;
  if (event.drone) return event.drone.id + ' · ' + [event.drone.state, event.drone.mode, event.drone.warning].filter(Boolean).join(' · ');
  if (event.drones) return event.drones.map(drone => drone.id + ' ' + (drone.state || drone.mode)).join(' · ');
  if (event.status) return author + ' · ' + event.status;
  if (event.field) return event.droneId + ' reported ' + event.field + ': ' + event.value;
  if (event.mode) return event.droneId + ' · ' + event.mode;
  return event.title || author;
}

export const categories = {
  message: 'Communications', observation: 'Communications', 'drone request': 'Communications',
  'message receipt': 'Communications', presence: 'Participants', 'participant joined': 'Participants',
  'participant location': 'Participants', 'map annotation': 'Map', 'drone status': 'Drones',
  'drone observations': 'Drones', 'simulator mode': 'Drones', 'simulator telemetry': 'Drones'
};

export function eventListHtml({events, ended, category, term, limit, nameOf}) {
  const selected = events.filter(event => (!category || (categories[event.type] || 'Lifecycle') === category) &&
    (!term || (event.type + ' ' + describe(event, nameOf)).toLowerCase().includes(term))).reverse();
  const html = selected.length ? selected.slice(0, limit).map(event => `<article class="row">
    <div class="row-title"><strong>${esc(event.type)}</strong><span class="meta">${esc(new Date(event.time).toLocaleString())}</span></div>
    <p>${esc(describe(event, nameOf))}</p>
    ${event.message?.media ? button('media', 'Open photo', 'data-id="' + event.message.media + '"') : ''}
    ${ended ? button('replay', 'Review at this moment', 'data-id="' + event.seq + '"') : ''}
    </article>`).join('') : '<p class="muted">No matching events.</p>';
  return {html, more: selected.length > limit};
}

/** Fold the event log up to a sequence into the incident state a reviewer can inspect. */
export function reconstruct(events, seq) {
  const timeline = events.filter(event => event.seq <= seq);
  const roster = new Map();
  const features = new Map();
  const drones = new Map();
  const updates = [];
  for (const event of timeline) {
    for (const item of event.people || (event.person ? [event.person] : [])) roster.set(item.id, {...item});
    if (event.status && roster.has(event.actor)) roster.get(event.actor).status = event.status;
    if (event.position && roster.has(event.actor)) roster.get(event.actor).position = event.position;
    for (const item of event.features || (event.feature ? [event.feature] : [])) features.set(item.id, item);
    for (const item of event.drones || (event.drone ? [event.drone] : [])) drones.set(item.id, item);
    if (event.message) updates.push({...event.message, receipts: {}});
    if (event.messageId) {
      const update = updates.find(item => item.id === event.messageId);
      if (update) update.receipts[event.actor] = event.state;
    }
  }
  return {current: timeline.at(-1), people: [...roster.values()], features: [...features.values()],
    drones: [...drones.values()], updates};
}

export function replayHtml(projection, nameOf) {
  const list = items => items.length ? '<ul>' + items.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul>' : '<p class="muted">None recorded at this time.</p>';
  return '<h3>Participants</h3>' + list(projection.people.map(item => item.name + ' · ' + item.status +
      (item.position ? ' · ' + item.position.point.map(value => (value * 100).toFixed(1) + '%').join(', ') : ''))) +
    '<h3>Map annotations</h3>' + list(projection.features.map(item => item.title + ' · revision ' + item.revision +
      ' · ' + item.points.map(pair => pair.map(value => (value * 100).toFixed(1) + '%').join(', ')).join(' / '))) +
    '<h3>Drone observations</h3>' + list(projection.drones.map(item => item.id + ' · ' + (item.state || item.mode))) +
    '<h3>Updates and receipts</h3>' + list(projection.updates.map(item => nameOf(item.actor) + ' · ' + item.text + ' · ' +
      Object.entries(item.receipts).map(([id, state]) => nameOf(id) + ' ' + state).join(', ')));
}

import {button, esc, tag, timestamp} from './format.js';
import {droneFreshness, freshness, FRESHNESS_MS} from './freshness.js';

export function peopleHtml({people, me, ended, connected, now}) {
  return people.map(member => {
    const state = freshness(member.position?.at, now,
      connected && member.status === 'connected', Boolean(member.position), FRESHNESS_MS.participant);
    const heldMin = member.position ? Math.floor(Math.max(0, ((ended || now) - member.position.movedAt)) / 60000) : 0;
    const locationText = member.position ? timestamp(member.position.at) + (heldMin >= 1 ? ' · holding ' + heldMin + ' min' : '') : 'Location unavailable';
    return `<div class="row"><div class="row-title"><strong><span class="avatar">${esc(member.name[0].toUpperCase())}</span>${esc(member.name)}${member.id === me ? ' (you)' : ''}</strong>
      ${tag(member.status === 'connected' && !ended && !connected ? 'Disconnected' : member.status)}
      ${heldMin >= 2 && !ended ? '<span class="warning">Not moving</span>' : ''}</div>
      <div class="meta">${esc(member.role)} · ${locationText} ${tag(ended ? 'Archived' : state)}</div></div>`;
  }).join('');
}

export function dronesHtml({drones, droneId, ended, owner, connected, now}) {
  if (!drones.length) return '<p class="muted">No drones connected.</p>';
  return drones.map(drone => {
    const chosen = drone.id === droneId;
    const state = ended ? 'Archived' : droneFreshness(drone, now, connected);
    const view = ended ? 'Archived' : droneFreshness(drone, now, connected, true);
    return `<div class="row">
    <div class="row-title">${button('drone', drone.id, 'data-id="' + drone.id + '" aria-pressed="' + chosen + '"')}${tag(state)}</div>
    <div class="meta">${esc(drone.state || 'State unavailable')} · Observed ${timestamp(drone.observed)} · View ${tag(view)}</div>
    <div class="telemetry">${Object.entries(drone.telemetry || {}).map(([key, value]) =>
      '<span>' + esc(key.replace(/([A-Z])/g, ' $1')) + ' <strong>' + esc(value) + '</strong></span>').join('')}</div>
    ${drone.warning ? '<p class="warning">' + esc(drone.warning) + '</p>' : ''}
    ${owner && !ended && chosen ? button('simulator', 'Simulate link state', 'data-id="' + drone.id + '" class="quiet"') : ''}
    </div>`;
  }).join('');
}

function messageRow(item, {me, ended, live, nameOf}) {
  const route = item.recipients.length ? item.recipients.map(nameOf).join(', ') : 'Everyone';
  const context = item.context.feature ? item.context.feature.title + ' (rev ' +
    item.context.feature.revision + ')' : item.context.point ? 'Map point' : '';
  const own = item.actor === me;
  const delivered = Object.values(item.receipts).filter(Boolean).length;
  const acknowledged = Object.values(item.receipts).filter(value => value === 'acknowledged').length;
  return `<article class="row communication-row ${item.priority ? 'priority' : ''}">
    <div class="row-title"><strong>${esc(nameOf(item.actor))}</strong><span class="meta">${timestamp(item.at)}</span></div>
    <div class="meta">${esc(item.type)} · To ${esc(route)} ${item.priority ? tag('Priority') : ''}</div>
    <p>${esc(item.text)}</p>
    ${context || item.context.drone ? '<div class="meta">Context · ' + esc([context, item.context.drone].filter(Boolean).join(' · ')) + '</div>' : ''}
    ${item.context.feature || item.context.point ? button('context', 'Show map context', 'data-id="' + item.id + '"') : ''}
    ${item.media ? button('media', 'Open photo', 'data-id="' + item.media + '"') : ''}
    ${own || ended ? '<div class="meta">' + delivered + '/' + item.audience.length + ' received · ' +
      acknowledged + ' acknowledged' + (item.audience.length ? ' · ' + esc(item.audience.map(id =>
        nameOf(id) + ' ' + (item.receipts[id] || 'pending')).join(', ')) : '') + '</div>' : ''}
    ${live && item.audience.includes(me) && item.receipts[me] !== 'acknowledged' ?
      button('ack', 'Acknowledge', 'data-id="' + item.id + '"') : ''}
  </article>`;
}

export function messagesHtml({messages, me, ended, live, nameOf}) {
  if (!messages.length) return '<p class="muted">Updates will appear here as people share them.</p>';
  return messages.slice().reverse().map(item => messageRow(item, {me, ended, live, nameOf})).join('');
}

export function feedStatusHtml({drone, ended, connected, now, feedOn}) {
  return tag(ended ? 'Archived' : droneFreshness(drone, now, connected, true)) +
    ' Synthetic view · ' + timestamp(drone.frame?.at) + ' ' +
    button('feed', feedOn ? 'Pause view' : 'Resume view', 'class="quiet"');
}

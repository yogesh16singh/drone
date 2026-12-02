import {esc} from './format.js';
import {droneFreshness} from './freshness.js';

/** Current situation for someone who just arrived. This is the live picture, not the full log. */
export function briefHtml({snapshot, now, connected, ended}) {
  const items = [];
  const hazards = snapshot.features.filter(feature => feature.style === 'hazard');
  items.push(hazards.length
    ? 'No-go: ' + hazards.map(feature => feature.title + ' (revision ' + feature.revision + ')').join(', ')
    : 'No hazard boundary is marked.');
  const areas = snapshot.features.filter(feature => feature.style === 'staging' || feature.style === 'search');
  if (areas.length) items.push('Areas: ' + areas.map(feature => feature.title + ' · ' + feature.style).join(', '));
  if (!snapshot.drones.length) items.push('No drone is connected.');
  for (const drone of snapshot.drones) {
    const state = ended ? 'Archived' : droneFreshness(drone, now, connected);
    items.push([drone.id, drone.state || drone.mode || 'Unknown', state, drone.warning].filter(Boolean).join(' · '));
  }
  const priority = snapshot.messages.findLast(item => item.priority);
  if (priority) {
    const waiting = priority.audience.filter(id => priority.receipts[id] !== 'acknowledged').length;
    items.push('Priority: ' + priority.text + ' · ' + waiting + ' awaiting acknowledgement');
  }
  const quiet = snapshot.people.filter(person => person.status === 'disconnected');
  if (quiet.length) items.push('Connection lost: ' + quiet.map(person => person.name).join(', '));
  const holding = snapshot.people.filter(person => person.status === 'connected' && person.position &&
    now - person.position.movedAt >= 120_000);
  if (holding.length) items.push('Not moving: ' + holding.map(person => person.name).join(', '));
  const latest = snapshot.messages.findLast(item => item !== priority && (item.type === 'observation' || item.type === 'message'));
  if (latest) items.push('Latest: ' + latest.text);
  return '<h2>What you need to know</h2><ul>' + items.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul>';
}

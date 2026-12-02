import {digest} from './access.js';
import {appendEvent} from './events.js';
import {PRESENCE_TIMEOUT_MS} from '../public/freshness.js';

const canSee = (item, auth) => auth.kind === 'owner' && auth.review ||
  !item.recipients?.length || item.recipients.includes(auth.participant) ||
  (item.sender || item.actor) === auth.participant;

/** Materialize presence and simulator observations into the current incident, and shape a viewer's snapshot. */
export function createProjector(store, simulator) {
  function disconnect(incident, now) {
    for (const member of incident.people) {
      if (member.status === 'connected' && now - member.seen > PRESENCE_TIMEOUT_MS) {
        member.status = 'disconnected';
        appendEvent(store, incident, 'presence', {actor: member.id, status: member.status});
      }
    }
  }

  function sampleDrones(incident, now) {
    const previous = incident.drones;
    incident.drones = simulator.sample(incident, now);
    incident.droneLogged ??= {};
    let log = false;
    const keys = value => Object.keys(value || {}).sort().join('\0');
    for (const drone of incident.drones) {
      const before = previous.find(item => item.id === drone.id);
      if (!before || before.state !== drone.state || before.warning !== drone.warning || before.mode !== drone.mode)
        appendEvent(store, incident, 'drone status', {drone});
      const keysChanged = keys(before?.telemetry) !== keys(drone.telemetry);
      if (!incident.droneLogged[drone.id] || keysChanged || now - incident.droneLogged[drone.id] >= 10_000) {
        incident.droneLogged[drone.id] = now;
        log = true;
      }
    }
    if (log) appendEvent(store, incident, 'drone observations', {drones: incident.drones});
  }

  return {
    tick() {
      const now = Date.now();
      store.transaction(() => {
        for (const incident of store.openIncidents()) {
          disconnect(incident, now);
          if (incident.simulate) sampleDrones(incident, now);
          store.saveIncident(incident);
        }
      });
    },
    noteViewer(incident, member) {
      const now = Date.now();
      disconnect(incident, now);
      if (member.status !== 'connected') {
        member.status = 'connected';
        appendEvent(store, incident, 'presence', {actor: member.id, status: 'connected'});
      }
      member.seen = now;
      store.saveIncident(incident);
    }
  };
}

export function visibleState(incident, auth) {
  const {mediaAccess: _media, droneLogged: _logged, telemetryExtras: _extras, ...snapshot} = incident;
  const visible = {...snapshot, people: snapshot.people.map(({seen, ...person}) => person),
    messages: incident.messages.filter(item => canSee(item, auth)).map(item =>
      item.actor === auth.participant || auth.review ? item : {...item, receipts: {[auth.participant]: item.receipts[auth.participant]}})};
  return {snapshot: visible, version: digest(JSON.stringify(visible))};
}

export function visibleEvents(rows, auth) {
  return rows.map(({seq, data}) => ({seq, ...JSON.parse(data)})).filter(item => canSee(item, auth));
}

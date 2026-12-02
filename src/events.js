/** Append one immutable incident event. The log assigns sequence; `time` is the server clock. */
export function appendEvent(store, incident, type, data = {}) {
  const time = Math.max(Date.now(), incident.updated);
  incident.updated = time;
  store.insertEvent(incident.id, {time, type, ...data});
}

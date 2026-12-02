/** Shared freshness policy. The same thresholds drive the server presence timeout and every client state label. */
export const FRESHNESS_MS = {drone: 2000, participant: 10000};
export const PRESENCE_TIMEOUT_MS = 14_000;
export const LINK_TIMEOUT_MS = 7000;

export function freshness(at, now, connected = true, available = true, expected = FRESHNESS_MS.drone) {
  if (!available) return 'Unavailable';
  if (!connected) return 'Disconnected';
  if (!at) return 'Unavailable';
  const age = Math.max(0, now - at);
  if (age >= expected * 5) return 'Stale';
  if (age >= expected * 2) return 'Delayed';
  return 'Live';
}

/** Viewer link loss and source loss both read as disconnected. Frame time is independent of telemetry time. */
export function droneFreshness(drone, now, viewerConnected, frame = false) {
  return freshness(frame ? drone.frame?.at : drone.observed, now,
    viewerConnected && drone.mode !== 'disconnected', drone.mode !== 'unavailable', FRESHNESS_MS.drone);
}

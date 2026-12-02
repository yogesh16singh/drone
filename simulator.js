/** Common simulator contract: return observations only. Telemetry is an open object, and there are no flight commands. */
function reported(incident, id, telemetry) {
  return {...telemetry, ...incident.telemetryExtras?.[id]};
}

export class SiteSimulator {
  sample(incident, now) {
    const elapsed = Math.floor((now - incident.started) / 1000);
    const age = Math.floor(elapsed / 2);
    return [0, 1].map(index => {
      const id = 'UAV-0' + (index + 1);
      const mode = incident.modes[id] || 'normal';
      const previous = incident.drones.find(drone => drone.id === id);
      if (mode === 'unavailable') return {id, mode};
      if (mode === 'disconnected' || mode === 'frozen') {
        const kept = {...previous, id, mode};
        if (kept.telemetry) kept.telemetry = reported(incident, id, kept.telemetry);
        return kept;
      }
      const angle = elapsed / 27 + index * Math.PI;
      const x = 0.5 + Math.cos(angle) * 0.24;
      const y = 0.5 + Math.sin(angle) * 0.20;
      const target = [0.5 + Math.cos(angle + 1) * 0.12, 0.5 + Math.sin(angle + 1) * 0.10];
      const battery = Math.max(7, 94 - Math.floor(elapsed / 8) - index * 21);
      const telemetry = reported(incident, id, {battery: battery + '%', altitude: (52 + index * 20) + ' m',
        heading: Math.round((angle * 180 / Math.PI) % 360) + '°'});
      if (index === 0) telemetry.groundSpeed = '4.2 m/s';
      else {
        telemetry.sensor = 'Thermal';
        if (elapsed >= 20) telemetry.hotspotC = (62 + (elapsed % 9)) + ' °C';
      }
      return {
        id, mode, x, y, target, telemetry, observed: now,
        frame: mode === 'view frozen' ? previous?.frame : {at: now, age, target},
        state: battery <= 15 ? 'Returning to dock' : 'On scene',
        warning: battery <= 25 ? 'Low battery. View may end soon.' : ''
      };
    });
  }
}

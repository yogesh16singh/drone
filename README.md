# Fieldline

A browser workspace for coordinating an incident across drone operators, responders and reviewers. The project implements the FlytBase assignment from scratch.

## Run locally

Use Node.js 24 or newer. The app has no package installation step.

```sh
npm start
```

Open [Fieldline](http://127.0.0.1:3000). Use `npm test` to run the integration and freshness tests. Tests start temporary HTTP servers and use in-memory or temporary SQLite databases.

Docker is also supported with `docker compose up --build`. The Compose service binds to loopback and stores incident data in a named volume. Without Docker, the default database is `data/fieldline.sqlite`. Set `HOST`, `PORT` and `DATABASE` in the process environment to override the defaults. For a multi-device demo, serve it through a trusted HTTPS endpoint and open that address **before** generating invitation links. Browser GPS and clipboard features depend on a secure browser context. Manual grid placement works without GPS.

## Demo

1. Start the warehouse incident and save the private **Owner link**. This is the credential for returning to the incident and its closed record.
2. Use **Invite participant** and open the link in another browser profile or private window. Join as a pilot, fire crew or medical team. Open a third profile to test communication audiences.
3. Set a participant position and mark a hazard area with three or more points. Revise the boundary. Share a photo or an observation with the original annotation attached and inspect its context after a revision.
4. Send a priority message. Check which recipients received or acknowledged it. Use **Request drone eyes** with map context to reach the owner or a pilot.
5. Open the two drone views and compare their telemetry. Use **Simulate link state** to freeze the camera alone, freeze all observations, disconnect the source, or mark it unavailable. Add a telemetry field such as `gas ppm` and confirm it appears beside the fields that drone already reports.
6. Put a participant browser offline and reconnect. The dashboard retains marked last-known values and refreshes when the connection returns. A late joiner can read **What you need to know**, then open **Activity & review** for the record. On a phone, Locate, Share and Message stay on the bottom bar.
7. End the incident. Participant access expires, while the owner can search the record, reconstruct state at a recorded event, inspect photos, or export incident and event data as JSON.

## Layout

The incident log is the record. The incident row is the live view rebuilt from commands and simulator samples.

- `server.js` wires the process. `src/http.js` is the request gateway.
- `src/access.js` issues incident-scoped capabilities. `src/ingest.js` validates commands and appends events through `src/events.js`.
- `src/project.js` materializes presence and drone observations, then builds each viewer's snapshot. `src/store.js` holds the log, current state, media and credentials.
- `simulator.js` is the drone adapter. It reports observations and has no flight commands.
- `public/app.js` is the browser controller. Map drawing, roster and message markup, timeline replay and freshness thresholds live in `public/map.js`, `public/panels.js`, `public/timeline.js` and `public/freshness.js`.

## Design and requirement coverage

- **FR-1 · Incident access and presence.** Owner and guest credentials are separate, random bearer secrets scoped to an incident. Invitations require a display name and issue a participant-specific credential. Tokens are hashed in storage and shared in URL fragments. Presence records joins, departures and reconnections. Closure and the last event commit together.
- **FR-2 · Shared picture.** The dashboard shows incident status, elapsed time, the incident marker, participant locations, drones, and their view footprints. Configure an optional GPS origin for a locally projected site grid. The default industrial site plan is schematic.
- **FR-3 · Drones.** The simulator adapter's `sample(incident, now)` method returns observations and accepts extra telemetry without a schema change. The thermal drone also begins reporting a hotspot temperature during the incident. Views are synthetic optical and thermal renderings. The UI enumerates whatever fields arrive and shows view freshness separately from position and telemetry.
- **FR-4 · Collaboration.** Share text and optional photos, send to everyone or selected responders, acknowledge priority updates, and attach point, line or area annotations. Direct drone requests use the same communications flow. Messages retain the map revision that was attached when they were sent.
- **FR-5 · Review.** SQLite assigns a monotonic event sequence. The live brief gives a late joiner the current hazards, drones, priority orders and connection gaps. The owner can inspect the closed timeline and export it. Point-in-time review reconstructs the participants, annotations, drone status, messages and receipts from events. Directed communications are visible to their audience during response and to the owner during closed review.
- **Freshness and recovery.** A source is delayed after two expected intervals and stale after five. Drone observations expect 2 seconds and participant locations expect 10 seconds. Disconnected and unavailable source states take precedence. A participant holding the same point for two minutes is marked not moving. Presence times out after 14 seconds. The browser polls every 2 seconds, marks a failed connection, and recovers from its last event cursor. Live drone state updates on every simulator cycle. The event log records status changes immediately and position samples about every 10 seconds, so the timeline stays readable. Simulator frames are generated client-side from compact observations. Photos load on demand, response bodies compress when accepted, and unchanged snapshots are omitted.
- **Integrity.** Server timestamps and event sequences order accepted changes. SQLite transactions commit action identifiers, state and events together for safe retries. Closed incident write routes reject changes. Raw database access remains an administrative capability.

## Scope and trade-offs

This is a single-instance assignment implementation. It assumes the host controls access to incident creation and terminates TLS where needed. There is no permanent account directory, flight control, real hardware integration, video transport, or agency radio replacement.

The display uses a schematic site grid and synthetic camera imagery. Browser geolocation can be interrupted by device privacy settings or background suspension. Browser polling and received receipts reflect what reached the participant's browser. An acknowledgement records an explicit user action. Offline write requests report a failure after a bounded retry. Photos support JPEG, PNG and WebP up to 600 KB. The JSON export includes photo identifiers, and the photos themselves remain accessible from the closed record.

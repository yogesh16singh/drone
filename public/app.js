import {briefHtml} from './brief.js';
import {LINK_TIMEOUT_MS} from './freshness.js';
import {button, clock, esc, tag, timestamp} from './format.js';
import {drawFeed, drawMap} from './map.js';
import {dronesHtml, feedStatusHtml, messagesHtml, peopleHtml} from './panels.js';
import {eventListHtml, reconstruct, replayHtml} from './timeline.js';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.hash.slice(1));
const saved = JSON.parse(localStorage.getItem('fieldline.session') || 'null');
const requested = query.get('incident');
let session = requested && requested !== saved?.id ? null : saved;
if (query.has('owner') && requested) session = {id: requested, token: query.get('owner'), role: 'owner'};
let invite = query.get('invite');
if (!invite) history.replaceState(null, '', '/');
if (query.has('owner') && session) localStorage.setItem('fieldline.session', JSON.stringify(session));
let snapshot, me, owner, serverOffset = 0, latestPoll = 0, linkFailed = false;
let cursor = 0, version = '', events = [], eventLimit = 60, polling = false, watch = null;
let droneId = 'UAV-01', featureId = '', editor = null, contextMarker = null, feedOn = true, tab = 'overview';
let toastTimer, imageUrl, lastAlert, initialized = false;
const received = new Set();

function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4400);
}

async function api(route, input, auth = session, signal) {
  const headers = {};
  if (auth?.token) headers.Authorization = 'Bearer ' + auth.token;
  if (input !== undefined) headers['Content-Type'] = 'application/json';
  const path = route ? '/api/incidents/' + auth.id + '/' + route : '/api/incidents';
  const response = await fetch(path, {headers, signal, method: input === undefined ? 'GET' : 'POST',
    body: input === undefined ? undefined : JSON.stringify(input)});
  if (route?.startsWith('media/') && response.ok) return response.blob();
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), {status: response.status});
  return data;
}

function activate(next) {
  session = next;
  localStorage.setItem('fieldline.session', JSON.stringify(next));
  cursor = 0;
  version = '';
  history.replaceState(null, '', '/');
  events = [];
  snapshot = null;
  invite = null;
  initialized = false;
  received.clear();
  $('workspace').hidden = true;
  entry();
  poll();
}

function entry(message = '') {
  $('entry').hidden = false;
  const join = Boolean(invite);
  $('entry').innerHTML = `
    <div class="eyebrow">Fieldline operations</div>
    <h1>${join ? 'Join the response' : 'Live incident response'}</h1>
    <p>${esc(message || (join ? 'Enter your name to open the shared situation map.' :
      'Start a response workspace and invite the people working on the incident.'))}</p>
    ${session && !join ? '<p class="muted">Opening your saved incident…</p>' : `
    <form id="entry-form">
      ${join ? '' : '<label>Incident name<input name="title" required maxlength="160" value="Northpoint warehouse fire"></label><label>Site name<input name="site" maxlength="160" value="Northpoint Industrial Park"></label>'}
      <label>Your name<input name="name" required maxlength="160" autocomplete="name" placeholder="Display name"></label>
      ${join ? '<label>Team or role<input name="role" maxlength="60" placeholder="Fire, medical, pilot…"></label>' : `
      <details><summary>Site and simulator settings</summary>
        <div class="fields"><label>Latitude<input name="latitude" type="number" step="any" min="-85" max="85"></label>
        <label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180"></label></div>
        <label class="inline"><input name="simulate" type="checkbox" checked> Connect two simulated drones</label>
      </details>`}
      <button class="primary">${join ? 'Join incident' : 'Start incident'}</button>
    </form>`}
    ${join ? '<p><a href="/">Start a separate incident</a></p>' : ''}`;
}

function now() { return Date.now() + serverOffset; }
function connected() { return !linkFailed && Date.now() - latestPoll < LINK_TIMEOUT_MS && navigator.onLine; }
function live() { return snapshot && !snapshot.ended; }
function person(id) { return snapshot?.people.find(member => member.id === id)?.name || 'Unknown participant'; }

function scene() {
  return {snapshot, tab, editor, contextMarker, featureId, live: live(), connected: connected(), now: now()};
}

async function poll() {
  if (!session || invite || polling) return;
  const current = session;
  polling = true;
  try {
    let more;
    do {
      const result = await api('state?' + new URLSearchParams({after: cursor, version}),
        undefined, current, AbortSignal.timeout(6000));
      if (current !== session) return;
      if (result.ended && initialized && !snapshot?.ended) {
        events = [];
        cursor = 0;
        initialized = false;
        snapshot = result.snapshot;
        closeDialog();
        stopLocation();
        more = true;
        continue;
      }
      snapshot = result.snapshot || snapshot;
      version = result.version;
      me = result.me;
      owner = result.role === 'owner';
      latestPoll = Date.now();
      serverOffset = result.serverTime - latestPoll;
      linkFailed = false;
      events.push(...result.events);
      cursor = result.cursor;
      more = result.more;
      initialized = true;
      render();
    } while (more);
    if (live()) {
      const priority = snapshot.messages.findLast(item => item.priority && item.actor !== me &&
        item.audience.includes(me) && item.receipts[me] !== 'acknowledged');
      if (priority && priority.id !== lastAlert) {
        lastAlert = priority.id;
        toast('Priority update from ' + person(priority.actor));
        navigator.vibrate?.([170, 90, 170]);
      }
      for (const message of snapshot.messages) {
        if (message.audience.includes(me) && !message.receipts[me] && !received.has(message.id)) {
          received.add(message.id);
          sendAction({type: 'receipt', id: message.id, state: 'received'}, false)
            .catch(() => received.delete(message.id));
        }
      }
    }
  } catch (error) {
    if (current !== session) return;
    if ([403, 404, 410].includes(error.status)) {
      if (localStorage.getItem('fieldline.session') && session) localStorage.removeItem('fieldline.session');
      session = null;
      snapshot = null;
      events = [];
      editor = null;
      closeDialog();
      stopLocation();
      $('workspace').hidden = true;
      setHtml('top-actions', '');
      setHtml('messages', '');
      setHtml('events', '');
      entry(error.message);
    } else {
      linkFailed = true;
      if (snapshot) render();
      else entry('Connection interrupted. Retrying…');
    }
  } finally {
    polling = false;
    if (session && current !== session) poll();
  }
}

async function sendAction(data, refresh = true) {
  const key = Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('');
  const input = {...data, key: data.key || key};
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await api('action', input, session, AbortSignal.timeout(5500));
      if (refresh) poll();
      return response;
    } catch (error) {
      if (error.status || attempt >= 1 || !navigator.onLine) throw error;
    }
  }
}

function setHtml(id, value) {
  if ($(id).dataset.rendered === value) return;
  $(id).dataset.rendered = value;
  $(id).innerHTML = value;
}

function render() {
  if (!snapshot) return;
  $('entry').hidden = true;
  $('workspace').hidden = false;
  const {title, site, people, drones, features, started, ended, messages} = snapshot;
  const clockNow = now();
  const linkUp = connected();
  $('title').textContent = title;
  $('site').textContent = site;
  setHtml('summary', tag(ended ? 'Closed' : 'Active') + '<span>' + clock((ended || clockNow) - started) +
    ' elapsed · Started ' + timestamp(started) + (ended ? ' · Ended ' + timestamp(ended) : '') + '</span>');
  setHtml('top-actions', tag(ended ? 'Read-only review' : linkUp ? 'Live' : 'Disconnected') +
    (owner ? button('recovery', 'Owner link', 'class="quiet"') : button('leave', 'Leave', 'class="quiet"')));
  setHtml('incident-actions', owner && !ended ? button('invite', 'Invite participant', 'class="primary"') +
    button('end', 'End incident', 'class="danger"') : owner ? button('new', 'Start another incident') : '');
  const urgent = messages.findLast(item => item.priority && item.actor !== me && item.audience.includes(me) &&
    item.receipts[me] !== 'acknowledged');
  $('notice').hidden = Boolean(ended) || (linkUp && !urgent);
  setHtml('notice', !linkUp && !ended ? 'Connection lost. Showing last known information. Reconnecting automatically.' :
    urgent ? 'Priority update from ' + esc(person(urgent.actor)) + ' · ' + esc(urgent.text) + ' ' +
    button('ack', 'Acknowledge', 'data-id="' + urgent.id + '"') : '');
  $('compose').hidden = Boolean(ended);
  $('phone-bar').hidden = Boolean(ended);
  setHtml('brief', briefHtml({snapshot, now: clockNow, connected: linkUp, ended}));
  $('map-subtitle').textContent = snapshot.origin ? 'Local site grid · GPS-enabled' : 'Local site grid · Simulated coordinates';
  setHtml('map-actions', ended ? '' : button('annotate', 'Annotate map') + button('place', 'Set my position') +
    (snapshot.origin ? button('gps', watch === null ? 'Share GPS' : 'Stop GPS') : ''));
  setHtml('features', features.map(item => button('feature', item.title, 'data-id="' + item.id +
    '" aria-pressed="' + (featureId === item.id) + '"')).join(''));
  $('drone-count').textContent = drones.length;
  $('people-count').textContent = people.filter(item => item.status === 'connected').length + '/' + people.length;
  setHtml('people', peopleHtml({people, me, ended, connected: linkUp, now: clockNow}));
  setHtml('drones', dronesHtml({drones, droneId, ended, owner, connected: linkUp, now: clockNow}));
  const selected = drones.find(drone => drone.id === droneId);
  $('feed-area').hidden = !selected;
  $('feed').hidden = !feedOn;
  if (selected) {
    setHtml('feed-status', feedStatusHtml({drone: selected, ended, connected: linkUp, now: clockNow, feedOn}));
    if (feedOn) drawFeed($('feed'), selected);
  }
  setHtml('messages', messagesHtml({messages, me, ended, live: live(), nameOf: person}));
  if (tab === 'activity') renderEvents();
  drawMap($('map'), scene());
}

function renderEvents() {
  $('review-summary').textContent = snapshot.ended ? 'Closed record · Search, inspect or export the timeline' :
    'Catch up on what changed since the incident started';
  const {html, more} = eventListHtml({
    events, ended: snapshot.ended, category: $('event-filter').value,
    term: $('event-search').value.trim().toLowerCase(), limit: eventLimit, nameOf: person
  });
  setHtml('events', html);
  $('more-events').hidden = !more;
}

function switchTab(next) {
  tab = next;
  for (const element of document.querySelectorAll('[data-tab]'))
    element.setAttribute('aria-selected', String(element.dataset.tab === next));
  $('overview').hidden = next !== 'overview';
  $('activity').hidden = next !== 'activity';
  if (next === 'activity') renderEvents();
  else drawMap($('map'), scene());
}

function startEdit(type, feature) {
  contextMarker = null;
  editor = {type, id: feature?.id, title: feature?.title || '', shape: feature?.shape || 'point',
    style: feature?.style || 'note', points: feature?.points.slice() || []};
  $('map-editor').hidden = false;
  $('map-wrap').classList.add('editing');
  $('map-editor').innerHTML = type === 'place' ?
    '<p>Choose your position on the map, or enter grid percentages.</p><form id="position-form"><div class="fields"><label>East %<input name="x" type="number" min="0" max="100" step="any" required></label><label>South %<input name="y" type="number" min="0" max="100" step="any" required></label></div><div class="actions"><button>Set position</button>' + button('cancel-edit', 'Cancel') + '</div></form>' :
    `<form id="map-form"><label>Label<input name="title" required maxlength="160" value="${esc(editor.title)}"></label>
    <div class="fields"><label>Geometry<select name="shape">${['point', 'line', 'area'].map(shape =>
      '<option ' + (editor.shape === shape ? 'selected' : '') + '>' + shape + '</option>').join('')}</select></label>
    <label>Category<select name="style">${['note', 'hazard', 'staging', 'search', ...(owner ? ['incident'] : [])].map(style =>
      '<option ' + (editor.style === style ? 'selected' : '') + '>' + style + '</option>').join('')}</select></label></div>
    <p id="map-help"></p><div class="fields"><label>East %<input name="x" type="number" min="0" max="100" step="any"></label><label>South %<input name="y" type="number" min="0" max="100" step="any"></label></div>
    <div class="actions"><button class="primary">Save annotation</button>${button('add-point', 'Add coordinates')}${button('clear-points', 'Clear points')}${button('cancel-edit', 'Cancel')}</div></form>`;
  updateEditor();
}
function updateEditor() {
  if ($('map-help')) $('map-help').textContent = editor.points.length +
    ' points selected. Use the map or add coordinates. Lines need 2 points and areas need 3.';
  drawMap($('map'), scene());
}
function cancelEdit() {
  editor = null;
  $('map-editor').hidden = true;
  $('map-wrap').classList.remove('editing');
  drawMap($('map'), scene());
}
function addPoint(point) {
  if (editor.shape === 'point') editor.points = [point];
  else if (editor.points.length < 64) editor.points.push(point);
  else toast('Use up to 64 points per annotation.');
  updateEditor();
}
$('map').addEventListener('click', event => {
  if (!editor || !live()) return;
  const bounds = $('map').getBoundingClientRect();
  const point = [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height];
  if (editor.type === 'place') {
    $('position-form').elements.x.value = (point[0] * 100).toFixed(2);
    $('position-form').elements.y.value = (point[1] * 100).toFixed(2);
  }
  addPoint(point);
});

function modal(title, html) {
  closeDialog();
  $('dialog-content').innerHTML = '<h2>' + esc(title) + '</h2>' + html;
  $('dialog').showModal();
}
function closeDialog() {
  if ($('dialog').open) $('dialog').close();
  if (imageUrl) { URL.revokeObjectURL(imageUrl); imageUrl = null; }
}
function confirmAction(title, text, action, label) {
  modal(title, '<p>' + esc(text) + '</p><br><div class="actions">' +
    button(action, label, 'class="danger"') + button('close-dialog', 'Cancel') + '</div>');
}
function urlFor(key, token) {
  return location.origin + '/#' + new URLSearchParams({incident: session.id, [key]: token});
}
function shareDialog(title, url, description) {
  modal(title, '<form id="share-form"><p>' + esc(description) + '</p><label>Link<input name="link" readonly value="' +
    esc(url) + '"></label><div class="actions"><button class="primary">Copy link</button>' + button('close-dialog', 'Done') + '</div></form>');
}
function compose(feature, type = 'message') {
  const members = snapshot.people.filter(item => item.id !== me && item.status !== 'left');
  const featureOptions = snapshot.features.map(item => '<option value="' + item.id + '" ' +
    (item.id === feature?.id ? 'selected' : '') + '>' + esc(item.title) + '</option>').join('');
  modal('New update', `<form id="message-form">
    <div class="fields"><label>Type<select name="type"><option value="message" ${type === 'message' ? 'selected' : ''}>Message</option>
    <option value="observation" ${type === 'observation' ? 'selected' : ''}>Field observation</option><option value="drone request">Request drone eyes</option></select></label>
    <label>Map context<select name="feature"><option value="">None</option>${featureOptions}</select></label></div>
    <label>Recipients<select name="recipients" multiple>${members.map(item =>
      '<option value="' + item.id + '">' + esc(item.name + ' · ' + item.role) + '</option>').join('')}</select></label>
    <p class="meta" id="recipient-hint">Leave recipients empty to reach everyone.</p>
    <label>Drone context<select name="drone"><option value="">Any / none</option>${snapshot.drones.map(item => '<option>' + item.id + '</option>').join('')}</select></label>
    <label>Update<textarea name="text" required maxlength="2000" placeholder="What should others know?"></textarea></label>
    <label>Photo <input type="file" name="media" accept="image/jpeg,image/png,image/webp"></label>
    <label class="inline"><input name="priority" type="checkbox"> Priority · ask recipients to acknowledge</label>
    <div class="actions"><button class="primary">Send update</button>${button('close-dialog', 'Cancel')}</div>
  </form>`);
  if (type === 'observation') {
    $('message-form').elements.recipients.disabled = true;
    $('recipient-hint').textContent = 'Observations are shared with everyone.';
  }
}

function stopLocation() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
}
let lastPosition = 0;
function gps() {
  if (watch !== null) { stopLocation(); render(); return; }
  if (!navigator.geolocation || !snapshot.origin) return toast('GPS requires an incident origin and a secure browser context.');
  lastPosition = 0;
  watch = navigator.geolocation.watchPosition(position => {
    if (Date.now() - lastPosition < 5000 || !live()) return;
    const point = geoToPoint(position.coords.latitude, position.coords.longitude);
    if (point.some(value => value < 0 || value > 1)) return toast('Your location is outside the incident grid.');
    lastPosition = Date.now();
    sendAction({type: 'position', point}).catch(error => toast(error.message));
  }, error => { stopLocation(); render(); toast(error.message); }, {maximumAge: 5000, timeout: 12000});
  render();
}
function origin() { return snapshot.origin || [0, 0]; }
function geoToPoint(latitude, longitude) {
  const [lat, lon] = origin();
  return [0.5 + (longitude - lon) * Math.cos(lat * Math.PI / 180) / 0.012,
    0.5 - (latitude - lat) / 0.012];
}

function forget() {
  stopLocation();
  localStorage.removeItem('fieldline.session');
  location.href = '/';
}
function download() {
  const blob = new Blob([JSON.stringify({incident: snapshot, events}, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'fieldline-' + snapshot.id + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function replay(seq) {
  const projection = reconstruct(events, seq);
  modal('Review · ' + new Date(projection.current.time).toLocaleString(),
    replayHtml(projection, person) + button('close-dialog', 'Done'));
}

document.addEventListener('click', async event => {
  const control = event.target.closest('button');
  if (!control) return;
  if (control.dataset.tab) return switchTab(control.dataset.tab);
  const {action, id} = control.dataset;
  if (!action) return;
  try {
    switch (action) {
      case 'close-dialog': return closeDialog();
      case 'invite': {
        const result = await api('invite', {});
        return shareDialog('Invite participant', urlFor('invite', result.invite), 'Share this incident link with responders.');
      }
      case 'recovery': return shareDialog('Owner recovery link', urlFor('owner', session.token),
        'Save this private link to reopen the incident or review its record from another browser.');
      case 'new': return forget();
      case 'end': return confirmAction('End incident?', 'Participant access will stop. The owner can review the closed record.', 'confirm-end', 'End incident');
      case 'confirm-end': await sendAction({type: 'end'}); return closeDialog();
      case 'leave': return confirmAction('Leave incident?', 'Others will see that you left. You can rejoin with an invitation.', 'confirm-leave', 'Leave incident');
      case 'confirm-leave': await sendAction({type: 'leave'}, false); return forget();
      case 'compose': return compose();
      case 'share': return compose(undefined, 'observation');
      case 'annotate': return startEdit('feature');
      case 'place': return startEdit('place');
      case 'cancel-edit': return cancelEdit();
      case 'clear-points': editor.points = []; return updateEditor();
      case 'add-point': {
        const form = $('map-form');
        const {x, y} = form.elements;
        if (!x.value || !y.value || !x.checkValidity() || !y.checkValidity()) return toast('Enter two percentages from 0 to 100.');
        return addPoint([Number(x.value) / 100, Number(y.value) / 100]);
      }
      case 'gps': return gps();
      case 'feature': {
        const item = snapshot.features.find(feature => feature.id === id);
        featureId = id;
        contextMarker = null;
        render();
        const detail = ['Category ' + item.style, 'Revision ' + item.revision, 'Updated ' + timestamp(item.at)].join(' · ');
        return modal(item.title, '<p>' + esc(detail) + '</p><br><div class="actions">' +
          (live() ? button('feature-message', 'Share update', 'data-id="' + id + '"') : '') +
          (live() && (owner || item.actor === me) ? button('edit-feature', 'Revise annotation', 'data-id="' + id + '"') : '') +
          button('close-dialog', 'Done') + '</div>');
      }
      case 'edit-feature': closeDialog(); return startEdit('feature', snapshot.features.find(item => item.id === id));
      case 'feature-message': return compose(snapshot.features.find(item => item.id === id));
      case 'context': {
        const context = snapshot.messages.find(item => item.id === id).context;
        contextMarker = context.feature || {shape: 'point', points: [context.point], style: 'note', title: 'Shared point'};
        drawMap($('map'), scene());
        $('map-wrap').scrollIntoView({block: 'center'});
        return toast('Showing map context as shared');
      }
      case 'drone': droneId = id; return render();
      case 'feed': feedOn = !feedOn; return render();
      case 'simulator':
        return modal('Simulator · ' + id, `<form id="simulator-form"><input name="id" type="hidden" value="${id}">
          <label>Observation condition<select name="mode">${['normal', 'frozen', 'view frozen', 'disconnected', 'unavailable'].map(mode =>
            '<option ' + ((snapshot.modes[id] || 'normal') === mode ? 'selected' : '') + '>' + mode + '</option>').join('')}</select></label>
          <div class="fields"><label>New telemetry field<input name="field" maxlength="40" placeholder="gas ppm"></label>
          <label>Value<input name="value" maxlength="80" placeholder="14 ppm"></label></div>
          <p class="meta">A new field is shown with the other telemetry. No schema change is required.</p>
          <div class="actions"><button class="primary">Apply</button>${button('close-dialog', 'Cancel')}</div></form>`);
      case 'ack': return await sendAction({type: 'receipt', id, state: 'acknowledged'});
      case 'media': {
        const blob = await api('media/' + id);
        closeDialog();
        modal('Field photo', '<img id="photo" alt="Photo shared by a participant">' + button('close-dialog', 'Done'));
        imageUrl = URL.createObjectURL(blob);
        $('photo').src = imageUrl;
        return;
      }
      case 'export': return download();
      case 'replay': return replay(Number(id));
      case 'more-events': eventLimit += 60; return renderEvents();
    }
  } catch (error) { toast(error.message); }
});

function loadPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file?.size) return resolve(undefined);
    if (file.size > 600_000 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
      return reject(new Error('Choose a JPEG, PNG or WebP image under 600 KB.'));
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.readAsDataURL(file);
  });
}

document.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  try {
    switch (form.id) {
      case 'entry-form': {
        const input = Object.fromEntries(data);
        input.latitude = input.latitude ? Number(input.latitude) : undefined;
        input.longitude = input.longitude ? Number(input.longitude) : undefined;
        input.simulate = data.has('simulate');
        const result = invite ? await api('join', input, {id: requested, token: invite}) : await api('', input);
        return activate(result);
      }
      case 'share-form':
        try { await navigator.clipboard.writeText(data.get('link')); toast('Link copied'); }
        catch { form.elements.link.select(); toast('Copy the selected link from the field.'); }
        return;
      case 'message-form': {
        const recipients = data.getAll('recipients');
        await sendAction({type: data.get('type'), text: data.get('text'), recipients,
          feature: data.get('feature'), drone: data.get('drone'), priority: data.has('priority'),
          media: await loadPhoto(data.get('media'))});
        return closeDialog();
      }
      case 'map-form':
        await sendAction({...editor, type: 'feature', title: data.get('title')});
        return cancelEdit();
      case 'position-form':
        await sendAction({type: 'position', point: [Number(data.get('x')) / 100, Number(data.get('y')) / 100], manual: true});
        return cancelEdit();
      case 'simulator-form': {
        const id = data.get('id');
        await sendAction({type: 'simulator', id, mode: data.get('mode')});
        const field = String(data.get('field') || '').trim();
        if (field) await sendAction({type: 'telemetry', id, field, value: data.get('value')});
        return closeDialog();
      }
    }
  } catch (error) { toast(error.message); }
  finally { if (submit?.isConnected) submit.disabled = false; }
});

document.addEventListener('change', event => {
  const field = event.target;
  if (field.id === 'event-filter') { eventLimit = 60; renderEvents(); }
  if (field.form?.id === 'map-form' && ['shape', 'style'].includes(field.name)) {
    editor[field.name] = field.value;
    if (editor.shape === 'point') editor.points = editor.points.slice(0, 1);
    updateEditor();
  }
  if (field.form?.id === 'message-form' && field.name === 'type') {
    const recipients = field.form.elements.recipients;
    recipients.disabled = field.value === 'observation';
    $('recipient-hint').textContent = field.value === 'drone request' ?
      'Select the incident owner or one or more pilots.' : 'Leave recipients empty to reach everyone.';
  }
});
$('event-search').addEventListener('input', () => { eventLimit = 60; renderEvents(); });
window.addEventListener('online', poll);
window.addEventListener('offline', () => { linkFailed = true; render(); });
new ResizeObserver(() => {
  drawMap($('map'), scene());
  if (snapshot && feedOn) {
    const drone = snapshot.drones.find(item => item.id === droneId);
    if (drone) drawFeed($('feed'), drone);
  }
}).observe($('map-wrap'));
entry();
poll();
setInterval(poll, 2000);

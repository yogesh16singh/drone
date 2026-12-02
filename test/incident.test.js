import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server.js';
import {freshness} from '../public/freshness.js';

async function launch(options) {
  const server = createApp(options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function api(path, token, data) {
    const headers = data ? {'Content-Type':'application/json'} : {};
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(base + '/api/incidents' + path, {
      headers, method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined
    });
    return {status:response.status, data:await response.json()};
  }
  return {api, close: () => new Promise(resolve => server.close(resolve))};
}

test('incident lifecycle, scoped access, private updates, acknowledgments and read-only history', async t => {
  const {api, close} = await launch();
  t.after(close);
  const created = await api('', null, {title:'Warehouse incident', name:'Operator'});
  assert.equal(created.status, 201);
  const owner = created.data;
  const path = '/' + owner.id + '/';
  const get = (route, token) => api(path + route, token);
  const post = (route, token, data) => api(path + route, token, data);
  assert.equal((await get('state')).status, 403);
  const {data:{invite}} = await post('invite',owner.token,{});
  assert.equal((await get('state',invite)).status, 403);
  const {data:pilot} = await post('join',invite,{name:'Ari',role:'Pilot'});
  const {data:medic} = await post('join',invite,{name:'Max',role:'Medical'});
  const {data:{me:pilotId}} = await get('state',pilot.token);
  const {data:{me:medicId}} = await get('state',medic.token);
  const initial = await get('state',owner.token);
  assert.equal(initial.data.snapshot.drones.length, 2);
  assert.ok(initial.data.snapshot.drones.every(drone => drone.frame));
  assert.equal((await get('state?version=' + initial.data.version,owner.token)).data.snapshot, undefined);

  const action = (token, payload) => post('action', token, payload);
  const feature = {key:'zone',type:'feature',title:'Setback zone',style:'hazard',shape:'area',
    points:[[.1,.1],[.2,.4],[.3,.1]]};
  assert.equal((await action(medic.token,feature)).status,200);
  const {data:{snapshot}} = await get('state',owner.token);
  const id = snapshot.features.find(item => item.title === feature.title).id;
  assert.equal((await action(pilot.token,{...feature,id,key:'unauthorized'})).status,403);
  const message = {key:'message',type:'drone request',text:'Check the site marker',feature:id,
    recipients:[pilotId],priority:true};
  assert.equal((await action(medic.token,{...message,recipients:[medicId]})).status,400);
  assert.equal((await action(medic.token,message)).status,200);
  assert.equal((await action(medic.token,message)).status,200);
  assert.equal((await action(medic.token,{...feature,id,key:'revision',title:'Expanded zone'})).status,200);
  const pilotState = (await get('state',pilot.token)).data;
  assert.equal(pilotState.snapshot.messages.length,1);
  const stored = pilotState.snapshot.messages[0];
  assert.equal(stored.context.feature.revision,1);
  assert.equal(pilotState.snapshot.features.find(item => item.id === id).revision,2);
  assert.equal((await get('state',owner.token)).data.snapshot.messages.length,0);
  assert.equal((await action(pilot.token,{key:'ack',type:'receipt',id:stored.id,state:'acknowledged'})).status,200);
  const medicMessages = (await get('state',medic.token)).data.snapshot.messages;
  assert.equal(medicMessages[0].receipts[pilotId],'acknowledged');

  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8pFJ0AAAAASUVORK5CYII=';
  assert.equal((await action(medic.token,{key:'photo',type:'message',text:'Site photo',
    recipients:[pilotId],media:'data:image/png;base64,' + png})).status,200);
  const photo = (await get('state',pilot.token)).data.snapshot.messages.find(item => item.media);
  assert.equal((await get('media/' + photo.media,owner.token)).status,404);

  const {data:other} = await api('',null,{title:'Another incident',name:'Owner'});
  assert.equal((await api('/' + other.id + '/state',pilot.token)).status,403);
  assert.equal((await action(medic.token,{key:'no-end',type:'end'})).status,403);
  assert.equal((await action(owner.token,{key:'end',type:'end'})).status,200);
  assert.equal((await get('state',medic.token)).status,410);
  assert.equal((await post('join',invite,{name:'Late'})).status,410);
  const closed = (await get('state',owner.token)).data;
  assert.ok(closed.snapshot.ended);
  assert.equal(closed.snapshot.messages.length,2);
  assert.equal(closed.events.at(-1).type,'incident ended');
  assert.equal((await action(owner.token,{...feature,key:'closed'})).status,409);
});

test('closed review survives process restart', async t => {
  const dir = mkdtempSync(join(tmpdir(),'fieldline-test-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const database = join(dir,'incident.sqlite');
  const first = await launch({database});
  let incident;
  try {
    incident = (await first.api('',null,{title:'Persistent',name:'Operator'})).data;
    await first.api('/' + incident.id + '/action',incident.token,{type:'end',key:'end'});
  } finally { await first.close(); }
  const second = await launch({database});
  try {
    const review = await second.api('/' + incident.id + '/state',incident.token);
    assert.equal(review.data.events.at(-1).type,'incident ended');
  } finally { await second.close(); }
});

test('an unforeseen telemetry field stays on the drone that reported it', async t => {
  const {api, close} = await launch({tickMs: 20});
  t.after(close);
  const {data: owner} = await api('', null, {title: 'Telemetry', name: 'Operator'});
  const path = '/' + owner.id;
  const invite = (await api(path + '/invite', owner.token, {})).data.invite;
  const medic = (await api(path + '/join', invite, {name: 'Max', role: 'Medical'})).data;
  assert.equal((await api(path + '/action', medic.token, {key: 'denied', type: 'telemetry', id: 'UAV-02', field: 'gasPpm', value: '1 ppm'})).status, 403);
  assert.equal((await api(path + '/action', owner.token, {key: 'gas', type: 'telemetry', id: 'UAV-02', field: 'gasPpm', value: '14 ppm'})).status, 200);
  let thermal;
  for (let attempt = 0; attempt < 40; attempt++) {
    const drone = (await api(path + '/state', owner.token)).data.snapshot.drones.find(item => item.id === 'UAV-02');
    if (drone?.telemetry?.gasPpm === '14 ppm' && drone.telemetry.sensor === 'Thermal') { thermal = drone; break; }
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  assert.equal(thermal.telemetry.gasPpm, '14 ppm');
  const optical = (await api(path + '/state', owner.token)).data.snapshot.drones.find(item => item.id === 'UAV-01');
  assert.equal(optical.telemetry.gasPpm, undefined);
  await new Promise(resolve => setTimeout(resolve, 120));
  const events = (await api(path + '/state', owner.token)).data.events;
  assert.equal(events.filter(event => event.type === 'drone observations').length, 1);
  assert.equal(events.some(event => event.type === 'simulator telemetry' && event.field === 'gasPpm'), true);
});

test('freshness boundaries and disconnected source precedence', () => {
  assert.equal(freshness(1000,4999),'Live');
  assert.equal(freshness(1000,5000),'Delayed');
  assert.equal(freshness(1000,11000),'Stale');
  assert.equal(freshness(1000,11000,false),'Disconnected');
  assert.equal(freshness(1000,11000,false,false),'Unavailable');
  assert.equal(freshness(undefined,11000),'Unavailable');
});

test('simulator can freeze the view while telemetry continues, then disconnect', async t => {
  const {api, close} = await launch({tickMs:20});
  t.after(close);
  const {data:owner} = await api('',null,{title:'Simulator test',name:'Operator'});
  const path = '/' + owner.id;
  const poll = () => api(path + '/state',owner.token);
  const select = result => result.data.snapshot.drones[0];
  async function until(predicate) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const drone = select(await poll());
      if (predicate(drone)) return drone;
      await new Promise(resolve => setTimeout(resolve,10));
    }
    assert.fail('Simulator condition did not appear.');
  }
  await api(path + '/action',owner.token,{key:'freeze',type:'simulator',id:'UAV-01',mode:'view frozen'});
  const first = await until(drone => drone.mode === 'view frozen');
  const later = await until(drone => drone.observed > first.observed);
  assert.equal(later.frame.at,first.frame.at);
  await api(path + '/action',owner.token,{key:'disconnect',type:'simulator',id:'UAV-01',mode:'disconnected'});
  const offline = await until(drone => drone.mode === 'disconnected');
  assert.equal(offline.frame.at,first.frame.at);
});

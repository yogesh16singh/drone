import {createServer} from 'node:http';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SiteSimulator} from './simulator.js';
import {handleRequest} from './src/http.js';
import {createProjector} from './src/project.js';
import {openStore} from './src/store.js';

const root = dirname(fileURLToPath(import.meta.url));

export function createApp({database = ':memory:', simulator = new SiteSimulator(), tickMs = 2000} = {}) {
  const store = openStore(database);
  const projector = createProjector(store, simulator);
  const timer = setInterval(() => {
    try { projector.tick(); }
    catch (error) { console.error('Simulator cycle failed', error); }
  }, tickMs).unref();
  const server = createServer((request, response) => handleRequest(request, response, {
    store, projector, simulator, publicDir: resolve(root, 'public')
  }));
  server.on('close', () => { clearInterval(timer); store.close(); });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  createApp({database: resolve(process.env.DATABASE || 'data/fieldline.sqlite')}).listen(port, host, () =>
    console.log('Fieldline running at http://' + host + ':' + port));
}

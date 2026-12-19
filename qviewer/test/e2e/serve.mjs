import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const root = fileURLToPath(new URL('../../dist/', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.lmp': 'application/octet-stream', '.zip': 'application/zip', '.pak': 'application/octet-stream', '.bsp': 'application/octet-stream' };
http.createServer((req, res) => {
  let p = req.url.split('?')[0].replace(/\/$/, '') || '/index.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'access-control-allow-origin': '*' });
  fs.createReadStream(f).pipe(res);
}).listen(4173, () => console.log('serving', root, 'on 4173'));

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, 'dist');
const port = Number(process.env.PORT) || 4817;
const types = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'application/javascript',
  mjs: 'application/javascript', json: 'application/json', png: 'image/png', svg: 'image/svg+xml', wasm: 'application/wasm' };

http.createServer((request, response) => {
  let filename;
  try {
    const url = new URL(request.url, 'http://localhost');
    filename = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  } catch { response.writeHead(400).end(); return; }
  if (!filename.startsWith(root + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
    response.writeHead(404).end(); return;
  }
  response.writeHead(200, { 'Content-Type': types[path.extname(filename).slice(1)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(filename).pipe(response);
}).listen(port, '127.0.0.1', () => console.log(`Classnote http://127.0.0.1:${port}/`));

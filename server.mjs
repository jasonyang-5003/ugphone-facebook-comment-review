import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

const routes = new Map([
  ['/', ['index.html', 'text/html']],
  ['/guide.html', ['guide.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/comments.js', ['comments.js', 'text/javascript']],
  ['/apify.js', ['apify.js', 'text/javascript']],
  ['/demo.js', ['demo.js', 'text/javascript']],
  ['/favicon.ico', ['favicon.ico', 'image/x-icon']],
  ['/demo-proof.png', ['demo-proof.png', 'image/png']],
]);

const server = createServer(async (request, response) => {
  response.setHeader('Content-Security-Policy', "default-src 'self'; connect-src https://api.apify.com; img-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-cache');
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const route = routes.get(request.url.split('?')[0]);
  if (!route) {
    response.writeHead(404).end('Not found');
    return;
  }
  const [fileName, type] = route;
  const file = new URL('public/' + fileName, import.meta.url);
  try {
    const { size } = await stat(file);
    response.writeHead(200, { 'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type, 'Content-Length': size });
    if (request.method === 'HEAD') response.end();
    else createReadStream(file).on('error', () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end('Not found');
  }
});

const port = Number(process.env.UGPHONE_PORT || 4173);
server.listen(port, '127.0.0.1', () => console.log('UgPhone 评论收集台 http://localhost:' + port));

import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { collectDiscordWithImages, getDiscordImage } from './desktop/discord-service.mjs';
import { getDiscordBot } from './public/discord.js';

const routes = new Map([
  ['/', ['index.html', 'text/html']],
  ['/discord', ['index.html', 'text/html']],
  ['/guide.html', ['guide.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/comments.js', ['comments.js', 'text/javascript']],
  ['/apify.js', ['apify.js', 'text/javascript']],
  ['/demo.js', ['demo.js', 'text/javascript']],
  ['/x-demo.js', ['x-demo.js', 'text/javascript']],
  ['/favicon.ico', ['favicon.ico', 'image/x-icon']],
  ['/demo-proof.png', ['demo-proof.png', 'image/png']],
  ['/discord.js', ['discord.js', 'text/javascript']],
  ['/discord-review.js', ['discord-review.js', 'text/javascript']],
]);

async function discordAction(request, response, route) {
  const host = request.headers.host;
  if (!['localhost:' + port, '127.0.0.1:' + port].includes(host) ||
      request.headers.origin !== 'http://' + host || request.method !== 'POST' ||
      request.headers['content-type'] !== 'application/json') {
    response.writeHead(403).end();
    return;
  }
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    let body = '';
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 4096) {
        response.writeHead(413).end();
        return;
      }
    }
    const { token, url, start, end } = JSON.parse(body);
    if (route === '/api/discord/connect') {
      response.end(JSON.stringify(await getDiscordBot(token)));
      return;
    }
    response.end(JSON.stringify(await collectDiscordWithImages(token, url, start, end)));
  } catch (error) {
    response.writeHead(400).end(JSON.stringify({ error: error instanceof SyntaxError ? 'Discord 返回的数据格式无效。' : error.message }));
  }
}

const server = createServer(async (request, response) => {
  response.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self' https://api.apify.com; img-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-cache');
  const path = request.url.split('?')[0];
  if (['/api/discord/connect', '/api/discord/collect'].includes(path)) {
    await discordAction(request, response, path);
    return;
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (path.startsWith('/discord-image/')) {
    const image = getDiscordImage(path.slice('/discord-image/'.length));
    if (!image) response.writeHead(404).end();
    else response.writeHead(200, { 'Content-Type': image.type, 'Cache-Control': 'no-store' }).end(request.method === 'HEAD' ? undefined : image.bytes);
    return;
  }
  const route = routes.get(path);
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

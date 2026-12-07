import { randomUUID } from 'node:crypto';
import { collectDiscord } from '../public/discord.js';

const discordImages = new Map();
let imageBytes = 0;
const imageBudget = 256 * 1024 * 1024;

async function cacheDiscordImage(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password ||
      !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.host) ||
      !url.pathname.startsWith('/attachments/')) throw new Error();
  const image = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25000) });
  const type = image.headers.get('content-type')?.split(';')[0];
  if (!image.ok || !/^image\/(?:jpeg|png|gif|webp|bmp|avif|apng|tiff|heic|heif)$/.test(type || '')) {
    await image.body?.cancel();
    throw new Error();
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of image.body) {
    length += chunk.byteLength;
    if (length > imageBudget) throw new Error();
    chunks.push(chunk);
  }
  while (imageBytes + length > imageBudget && discordImages.size) {
    const oldest = discordImages.keys().next().value;
    imageBytes -= discordImages.get(oldest).bytes.length;
    discordImages.delete(oldest);
  }
  const id = randomUUID();
  const bytes = Buffer.concat(chunks, length);
  discordImages.set(id, { type, bytes });
  imageBytes += length;
  return '/discord-image/' + id;
}


export function getDiscordImage(id) {
  return discordImages.get(id);
}

export async function collectDiscordWithImages(token, url, start, end) {
  const result = await collectDiscord(token, url, start, end);
  let missingImages = 0;
  for (const message of result.messages) {
    const photos = [];
    for (const url of message.photos) {
      try {
        photos.push(await cacheDiscordImage(url));
      } catch {
        missingImages++;
        message.missingImages = (message.missingImages || 0) + 1;
      }
    }
    message.photos = photos;
  }
  return { ...result, missingImages };
}

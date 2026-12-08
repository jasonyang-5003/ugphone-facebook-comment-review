const api = 'https://discord.com/api/v10';

function validateToken(token) {
  if (typeof token !== 'string' || !token || token.length > 512 || /\s/.test(token)) throw new Error('请输入完整的 Discord Bot Token。');
}

async function request(token, path) {
  let response;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      response = await fetch(api + path, { headers: { Authorization: 'Bot ' + token }, redirect: 'error', signal: AbortSignal.timeout(35000) });
    } catch {
      throw new Error('暂时无法连接 Discord，请检查网络后重试。');
    }
    if (response.status !== 429 || attempt === 3) break;
    const retry = Number(response.headers.get('Retry-After')) || 1;
    if (retry > 30) break;
    await new Promise(resolve => setTimeout(resolve, Math.ceil(retry * 1000)));
  }
  if (!response.ok) {
    const messages = { 401: 'Discord Bot Token 无效。', 403: 'Bot 没有目标频道的查看或读取历史消息权限。', 404: '找不到该频道或帖子。', 429: 'Discord 暂时限流，请稍后重试。' };
    throw new Error(messages[response.status] || 'Discord 返回 HTTP ' + response.status + '。');
  }
  return response.json();
}

export function discordUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password ||
        !['discord.com', 'discordapp.com', 'www.discord.com', 'www.discordapp.com'].includes(url.host)) return null;
    const match = url.pathname.match(/^\/channels\/(\d{1,20})\/(\d{1,20})(?:\/(\d{1,20}))?\/?$/);
    return match ? { guildId: match[1], channelId: match[2], messageId: match[3] || '' } : null;
  } catch { return null; }
}

async function allMessages(token, channelId, start, end) {
  const found = [];
  let before = String(BigInt(end - 1420070400000) << 22n);
  while (true) {
    const query = new URLSearchParams({ limit: '100' });
    if (before) query.set('before', before);
    const messages = await request(token, `/channels/${channelId}/messages?${query}`);
    if (!Array.isArray(messages) || !messages.length) break;
    for (const message of messages) {
      const time = Date.parse(message.timestamp);
      if (time >= start && time < end) found.push(message);
      if (time < start) return found;
      before = message.id;
    }
    if (messages.length < 100) break;
  }
  return found;
}

async function threadChannels(token, guildId, channelId, beforeTime) {
  const active = await request(token, '/guilds/' + guildId + '/threads/active');
  const channels = active.threads.filter(thread => thread.parent_id === channelId);
  let before;
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (before) query.set('before', new Date(before).toISOString());
    const archived = await request(token, '/channels/' + channelId + '/threads/archived/public?' + query);
    channels.push(...(archived.threads || []));
    before = archived.threads?.at(-1)?.thread_metadata?.archive_timestamp;
    if (!archived.has_more || !before || Date.parse(before) < beforeTime) break;
  } while (true);
  return [...new Map(channels.map(channel => [channel.id, channel])).values()];
}

function attachmentPhotos(message) {
  return (message.attachments || []).filter(file => /^(?:image\/|image\.)/i.test(file.content_type || '') || /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i.test(file.filename || '')).map(file => file.url);
}

function normalize(message, extra = {}) {
  return {
    id: message.id,
    timestamp: message.timestamp,
    authorId: message.author?.id,
    parentId: message.message_reference?.message_id || extra.parentId,
    text: message.content || '',
    postTitle: extra.postTitle || '',
    photos: attachmentPhotos(message),
    url: `https://discord.com/channels/${message.guild_id || extra.guildId || '@me'}/${message.channel_id}/${message.id}`,
    reply: extra.reply || Boolean(message.message_reference),
  };
}

export async function collectDiscord(token, input, start, end) {
  validateToken(token);
  const target = discordUrl(input);
  if (!target) throw new Error('请输入有效的 Discord 频道或论坛帖子链接。');
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1420070400000 || end <= start || end > 8640000000000000) {
    throw new Error('请填写有效的北京时间开始和截止时间。');
  }
  const application = await request(token, '/applications/@me');
  if (!(application.flags & ((1 << 18) | (1 << 19)))) {
    throw new Error('请在 Discord Developer Portal 的 Bot 设置中启用 Message Content Intent。');
  }
  const messages = [];
  const channel = await request(token, `/channels/${target.channelId}`);
  if (channel.guild_id !== target.guildId) throw new Error('链接中的 Discord 服务器与频道不匹配。');
  if (![0, 5, 10, 11, 12, 15, 16].includes(channel.type)) throw new Error('请选择文字频道、论坛频道或帖子链接。');
  const forum = [15, 16].includes(channel.type);
  const isThread = [10, 11, 12].includes(channel.type);
  const linkedChannels = [channel];
  if (forum || [0, 5].includes(channel.type)) {
    const threads = await threadChannels(token, target.guildId, target.channelId, start);
    linkedChannels.push(...threads);
  }
  for (const source of linkedChannels) {
    if ([15, 16].includes(source.type)) continue;
    const batch = await allMessages(token, source.id, start, end);
    for (const message of batch) {
      const thread = isThread || source.id !== channel.id;
      messages.push(normalize(message, {
        guildId: target.guildId,
        postTitle: thread && message.id === source.id ? source.name : '',
        parentId: thread && message.id !== source.id ? source.id : undefined,
        reply: thread && message.id !== source.id,
      }));
    }
  }
  const unique = [...new Map(messages.map(message => [message.id, message])).values()];
  return { messages: unique, channelName: channel.name || 'Discord 频道' };
}

export async function getDiscordBot(token) {
  validateToken(token);
  const bot = await request(token, '/users/@me');
  if (!bot.id || !bot.bot) throw new Error('这个 Token 不是 Discord Bot Token。');
  return { id: bot.id, username: bot.username || 'Discord Bot' };
}

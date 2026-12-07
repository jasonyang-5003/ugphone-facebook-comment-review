import { app, BrowserWindow, clipboard, ipcMain, protocol, safeStorage, session, shell } from 'electron';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAccount, startRun, startXRun, getRun, getComments } from '../public/apify.js';
import { facebookUrl, xPost, httpsUrl } from '../public/comments.js';

import { getDiscordBot, discordUrl } from '../public/discord.js';
import { collectDiscordWithImages, getDiscordImage } from './discord-service.mjs';

const appUrl = 'ugphone-review://app';
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/discord', ['index.html', 'text/html']],
  ['/guide.html', ['guide.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/apify.js', ['apify.js', 'text/javascript']],
  ['/comments.js', ['comments.js', 'text/javascript']],
  ['/demo.js', ['demo.js', 'text/javascript']],
  ['/x-demo.js', ['x-demo.js', 'text/javascript']],
  ['/discord.js', ['discord.js', 'text/javascript']],
  ['/discord-review.js', ['discord-review.js', 'text/javascript']],
  ['/demo-proof.png', ['demo-proof.png', 'image/png']],
  ['/favicon.ico', ['favicon.ico', 'image/x-icon']],
]);

protocol.registerSchemesAsPrivileged([
  { scheme: 'ugphone-review', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let window;
let connection;
let vaultPath;
let discordConnection;
let discordVaultPath;
let discordRestoreError;

function accountInfo() {
  return connection ? { id: connection.id, username: connection.username } : null;
}

async function restoreConnection() {
  let ciphertext;
  try {
    ciphertext = await readFile(vaultPath);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error('无法读取本机保存的 Apify 连接。');
  }
  try {
    const saved = JSON.parse(safeStorage.decryptString(ciphertext));
    if (typeof saved.token !== 'string' || !saved.id || typeof saved.username !== 'string') throw new Error();
    connection = saved;
  } catch {
    throw new Error('Windows 无法解密已保存的连接，请重新连接 Apify。');
  }
}

async function connect(token) {
  if (typeof token !== 'string' || !token.trim() || token.length > 512 || /\s/.test(token)) {
    throw new Error('请输入完整的 Apify API Token。');
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 加密当前不可用，无法保存 Token。');
  const account = await getAccount(token);
  const next = { ...account, token };
  const tempPath = vaultPath + '.tmp';
  try {
    await writeFile(tempPath, safeStorage.encryptString(JSON.stringify(next)));
    await rename(tempPath, vaultPath);
  } catch {
    await rm(tempPath, { force: true }).catch(() => {});
    throw new Error('无法加密保存 Apify 连接，请检查本机应用数据目录。');
  }
  connection = next;
  return accountInfo();
}

async function disconnect() {
  await rm(vaultPath, { force: true });
  connection = null;
}

function currentToken(owner) {
  if (!connection || owner !== connection.id) throw new Error('请连接发起该任务的 Apify 账号。');
  return connection.token;
}

function checkedId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(value)) throw new Error('Apify 任务或数据集编号无效。');
  return value;
}

function isPage(value) {
  return typeof value === 'string' && ['/', '/discord', '/guide.html']
    .some(path => value.split('#')[0] === appUrl + path);
}

async function connectDiscord(token) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 加密当前不可用。');
  const account = await getDiscordBot(token);
  const next = { ...account, token };
  const temp = discordVaultPath + '.tmp';
  try {
    await writeFile(temp, safeStorage.encryptString(JSON.stringify(next)));
    await rename(temp, discordVaultPath);
  } catch {
    await rm(temp, { force: true }).catch(() => {});
    throw new Error('无法加密保存 Discord 连接。');
  }
  discordConnection = next;
  discordRestoreError = null;
  return account;
}

function registerBridge(restoreError) {
  const actions = {
    account: () => {
      if (restoreError && !connection) throw restoreError;
      return accountInfo();
    },
    discordAccount: () => {
      if (discordRestoreError) throw discordRestoreError;
      return discordConnection ? { id: discordConnection.id, username: discordConnection.username } : null;
    },
    discordConnect: connectDiscord,
    discordDisconnect: async () => {
      await rm(discordVaultPath, { force: true });
      discordConnection = null;
      discordRestoreError = null;
    },
    discordCollect: (url, start, end) => {
      if (!discordConnection) throw new Error('请先连接 Discord Bot。');
      return collectDiscordWithImages(discordConnection.token, url, start, end);
    },
    connect,
    disconnect,
    start: (owner, value, limit) => {
      const inputUrl = typeof value === 'string' ? value : '';
      const validLimit = limit !== null && (!Number.isSafeInteger(limit) || limit < 1);
      if (validLimit) throw new Error('抓取条数无效。');
      const x = xPost(inputUrl);
      if (x) return startXRun(currentToken(owner), x.id, limit);
      const facebook = facebookUrl(inputUrl);
      if (!facebook) {
        throw new Error('请输入有效的 Facebook 或 X 帖子 HTTPS 链接。');
      }
      return startRun(currentToken(owner), facebook, limit);
    },
    run: (owner, id) => getRun(currentToken(owner), checkedId(id)),
    comments: (owner, id) => getComments(currentToken(owner), checkedId(id), () => {}),
    copy: text => {
      if (typeof text !== 'string' || !/^[0-9]+(?:\n[0-9]+)*$/.test(text)) throw new Error('UID 名单格式无效。');
      clipboard.writeText(text);
    },
  };

  let editingConnection = false;
  for (const [name, handle] of Object.entries(actions)) {
    ipcMain.handle('review:' + name, async (event, ...args) => {
      if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame ||
          !isPage(event.senderFrame.url)) return { error: '此页面无权使用桌面接口。' };
      const editing = ['connect', 'disconnect', 'discordConnect', 'discordDisconnect'].includes(name);
      if (editing && editingConnection) return { error: '连接操作正在进行，请稍候。' };
      if (editing) editingConnection = true;
      try {
        return { value: await handle(...args) };
      } catch (error) {
        return { error: error.code ? '无法完成本机操作，请重试。' : error.message };
      } finally {
        if (editing) editingConnection = false;
      }
    });
  }
}

async function serveAsset(request) {
  const url = new URL(request.url);
  if (url.host === 'app' && url.pathname.startsWith('/discord-image/')) {
    const image = getDiscordImage(url.pathname.slice('/discord-image/'.length));
    return image ? new Response(new Uint8Array(image.bytes), { headers: { 'Content-Type': image.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }) : new Response('Not found', { status: 404 });
  }
  const asset = url.host === 'app' && assets.get(url.pathname);
  if (!asset) return new Response('Not found', { status: 404 });
  const [file, type] = asset;
  const bytes = await readFile(new URL('../public/' + file, import.meta.url));
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type,
      'Content-Security-Policy': "default-src 'self'; connect-src 'none'; img-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function openWindow() {
  window = new BrowserWindow({
    title: 'UgPhone 评论收集',
    width: 1270,
    height: 900,
    minWidth: 390,
    minHeight: 560,
    autoHideMenuBar: true,
    icon: fileURLToPath(new URL('../public/favicon.ico', import.meta.url)),
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
    },
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (!isPage(url)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    const safe = httpsUrl(url);
    if (safe && (facebookUrl(safe) || xPost(safe) || discordUrl(safe) ||
        safe === 'https://discord.com/developers/applications' ||
        safe === 'https://discord.com/oauth2/authorize?client_id=1577971747557212190&scope=bot&permissions=66560' ||
        ['console.apify.com', 'www.apify.com'].includes(new URL(safe).hostname))) {
      void shell.openExternal(safe).catch(() => {});
    }
    return { action: 'deny' };
  });
  void window.loadURL(appUrl + '/');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  app.whenReady().then(async () => {
    vaultPath = join(app.getPath('userData'), 'apify-connection.bin');
    discordVaultPath = join(app.getPath('userData'), 'discord-connection.bin');
    try {
      const saved = JSON.parse(safeStorage.decryptString(await readFile(discordVaultPath)));
      if (typeof saved.token !== 'string' || !saved.id || typeof saved.username !== 'string') throw new Error();
      discordConnection = saved;
    } catch (error) {
      if (error.code !== 'ENOENT') discordRestoreError = new Error('无法读取已保存的 Discord 连接，请重新连接。');
    }
    let restoreError;
    try {
      await restoreConnection();
    } catch (error) {
      restoreError = error;
    }
    protocol.handle('ugphone-review', serveAsset);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    registerBridge(restoreError);
    openWindow();
  });

  app.on('window-all-closed', () => app.quit());
}

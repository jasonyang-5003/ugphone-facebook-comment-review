import { app, BrowserWindow, clipboard, ipcMain, protocol, safeStorage, session, shell } from 'electron';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAccount, startRun, getRun, getComments } from '../public/apify.js';
import { facebookUrl, httpsUrl } from '../public/comments.js';

const appUrl = 'ugphone-review://app';
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/guide.html', ['guide.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/apify.js', ['apify.js', 'text/javascript']],
  ['/comments.js', ['comments.js', 'text/javascript']],
  ['/demo.js', ['demo.js', 'text/javascript']],
  ['/demo-proof.png', ['demo-proof.png', 'image/png']],
  ['/favicon.ico', ['favicon.ico', 'image/x-icon']],
]);

protocol.registerSchemesAsPrivileged([
  { scheme: 'ugphone-review', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let window;
let connection;
let vaultPath;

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
  return value === appUrl + '/' || value === appUrl + '/guide.html';
}

function registerBridge(restoreError) {
  const actions = {
    account: () => {
      if (restoreError && !connection) throw restoreError;
      return accountInfo();
    },
    connect,
    disconnect,
    start: (owner, value, limit) => {
      const url = facebookUrl(typeof value === 'string' ? value : '');
      if (!url || (limit !== null && (!Number.isSafeInteger(limit) || limit < 1))) {
        throw new Error('帖子链接或抓取条数无效。');
      }
      return startRun(currentToken(owner), url, limit);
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
      const editing = name === 'connect' || name === 'disconnect';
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
    if (safe && (facebookUrl(safe) || ['console.apify.com', 'www.apify.com'].includes(new URL(safe).hostname))) {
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

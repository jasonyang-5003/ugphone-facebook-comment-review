import { getAccount, startRun, getRun, getComments } from './apify.js';
import { facebookUrl, groupComments, copyableUids, extractUids, migrateReviewUids } from './comments.js';
import { demoRows, demoProof } from './demo.js';

const byId = id => document.getElementById(id);
const authKey = 'ugphone-apify-v1';
const desktop = window.ugphoneDesktop;
if (desktop) {
  byId('token-hint').textContent = 'Token 使用 Windows 加密保存，关掉软件再打开也可继续使用。';
}
const draftKey = 'ugphone-review-v1';
const pageSize = 20;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function load(key, fallback) {
  try {
    return JSON.parse(sessionStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

let auth = desktop ? null : load(authKey, null);
const draft = load(draftKey, { groups: [], pending: null, isDemo: false, loaded: false, complete: false });
let rejected = false;
let page = 0;
let busy = false;
let copying = false;

function notice(id, message = '', tone = 'info') {
  const node = byId(id);
  node.dataset.tone = tone;
  node.textContent = message;
  node.hidden = !message;
}

function saveDraft() {
  try {
    sessionStorage.setItem(draftKey, JSON.stringify(draft));
  } catch {
    notice('review-feedback', '当前浏览器存储空间不足，刷新后可能无法续审。可在本页继续审核和复制。', 'warn');
  }
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, className, click) {
  const node = make('button', className, label);
  node.type = 'button';
  node.addEventListener('click', click);
  return node;
}

function renderAccount() {
  byId('account-label').textContent = auth ? '已连接 · ' + auth.username : '连接 Apify';
  byId('account-button').classList.toggle('connected', !!auth);
  byId('account-title').textContent = auth ? '管理 Apify 连接' : '连接 Apify';
  byId('connect').textContent = auth ? '验证并更换' : '验证并连接';
  byId('disconnect').hidden = !auth;
}

function openAccount() {
  const field = byId('token');
  field.value = '';
  field.type = 'password';
  byId('toggle-token').textContent = '显示';
  notice('account-feedback');
  byId('account-dialog').showModal();
}

byId('account-button').addEventListener('click', openAccount);
byId('toggle-token').addEventListener('click', () => {
  const field = byId('token');
  field.type = field.type === 'password' ? 'text' : 'password';
  byId('toggle-token').textContent = field.type === 'password' ? '显示' : '隐藏';
});
byId('account-dialog').addEventListener('close', () => { byId('token').value = ''; });
byId('account-form').addEventListener('submit', async event => {
  event.preventDefault();
  const token = byId('token').value.trim();
  if (!token) return;
  const connect = byId('connect');
  connect.disabled = true;
  notice('account-feedback', '正在验证 Apify 连接…');
  try {
    if (desktop) {
      auth = await desktop.connect(token);
    } else {
      const account = await getAccount(token);
      const connection = { ...account, token };
      try {
        sessionStorage.setItem(authKey, JSON.stringify(connection));
      } catch {
        throw new Error('浏览器禁止会话存储，请启用后再连接。');
      }
      auth = connection;
    }
    renderAccount();
    byId('account-dialog').close();
    if (draft.pending?.owner === auth.id) void continueRun();
    else if (draft.pending) notice('run-feedback', '有一项抓取待恢复，请连接发起该任务的 Apify 账号。', 'warn');
    else notice('run-feedback');
  } catch (error) {
    notice('account-feedback', error.message, 'error');
  } finally {
    connect.disabled = false;
  }
});
byId('disconnect').addEventListener('click', async () => {
  try {
    if (desktop) await desktop.disconnect();
    else sessionStorage.removeItem(authKey);
    auth = null;
    renderAccount();
    byId('account-dialog').close();
    notice('run-feedback', '已断开 Apify 连接。');
  } catch (error) {
    notice('account-feedback', error.message, 'error');
  }
});

for (const close of document.querySelectorAll('[data-close]')) {
  close.addEventListener('click', () => close.closest('dialog').close());
}

function putEntry(entry) {
  const node = make('div', 'entry');
  if (entry.reply) node.append(make('span', 'reply-label', '楼中楼回复'));
  if (entry.text) node.append(make('p', '', entry.text));
  const proofs = make('div', 'proofs');
  for (const photo of entry.photos) {
    const thumb = button('', 'proof', () => {
      byId('large-image').src = photo;
      byId('image-dialog').showModal();
    });
    thumb.setAttribute('aria-label', '查看截图大图');
    const image = make('img');
    image.alt = '截图凭证';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      thumb.replaceWith(make('span', 'unavailable', '截图无法加载，请查看原评论。'));
    });
    image.src = photo;
    thumb.append(image);
    proofs.append(thumb);
  }
  if (entry.photos.length) node.append(proofs);
  if (!entry.text && !entry.photos.length) node.append(make('p', 'unavailable', '没有可显示的正文或截图'));
  if (entry.url) {
    const link = make('a', '', '查看原评论 ↗');
    link.href = entry.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    node.append(link);
  }
  return node;
}

function changed() {
  draft.complete = false;
  notice('review-feedback');
  saveDraft();
}

function putUid(group) {
  const cell = make('div', 'uid');
  if (group.uids.length) {
    for (const uid of group.uids) cell.append(make('strong', 'uid-value', uid));
  } else cell.append(make('span', 'uid-empty', '待补填'));
  cell.append(button(group.uids.length ? '修改' : '补填 UID', 'text-button', () => {
    const field = make('input');
    field.type = 'text';
    field.pattern = '[0-9０-９ ]*';
    field.setAttribute('aria-label', 'UgPhone UID');
    field.title = '多个 UID 用空格分隔';
    field.value = group.uids.join(' ');
    const form = make('form');
    form.append(field, button('取消', 'text-button', renderReview));
    const save = make('button', 'text-button', '保存');
    save.type = 'submit';
    form.append(save);
    form.addEventListener('submit', event => {
      event.preventDefault();
      group.uids = extractUids(field.value);
      changed();
      renderReview();
    });
    cell.replaceChildren(form);
    field.focus();
    field.select();
  }));
  return cell;
}

function renderReview() {
  const currentCount = draft.groups.filter(group => !group.rejected).length;
  const rejectedCount = draft.groups.length - currentCount;
  const copyCount = copyableUids(draft.groups).length;
  byId('current-count').textContent = currentCount;
  byId('rejected-count').textContent = rejectedCount;
  byId('copy-count').textContent = copyCount + ' 个 UID 可复制';
  byId('copy-label').textContent = draft.complete ? '重新复制 UID' : '确认审核完成并复制';
  byId('copy').disabled = !copyCount || busy || copying;
  byId('demo-badge').hidden = !draft.isDemo;
  byId('review-description').textContent = draft.isDemo ? '使用虚构评论体验审核和复制。' :
    draft.complete ? '审核已完成。' : '检查评论和截图，再复制当前队列的 UID。';
  for (const [id, selected] of [['current-tab', !rejected], ['rejected-tab', rejected]]) {
    byId(id).classList.toggle('active', selected);
    byId(id).setAttribute('aria-pressed', String(selected));
  }

  const filtered = draft.groups.filter(group => group.rejected === rejected);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.min(page, pageCount - 1);
  byId('pagination').hidden = pageCount < 2;
  byId('page-number').textContent = (page + 1) + ' / ' + pageCount;
  byId('previous').disabled = page === 0;
  byId('next').disabled = page === pageCount - 1;
  const rows = byId('rows');
  rows.replaceChildren();
  if (!filtered.length) {
    const empty = make('div', 'empty');
    const art = make('span', 'empty-art');
    art.setAttribute('aria-hidden', 'true');
    art.append(make('span', 'icon i-comment'));
    const title = rejected ? '没有移除的评论' : draft.groups.length ? '当前队列已清空' : draft.loaded ? '未找到可审核的评论' : '还没有评论';
    const tip = rejected ? '从当前队列移除的评论会出现在这里。' :
      draft.loaded ? '' : '输入活动帖链接开始抓取，或先查看示例。';
    empty.append(art, make('strong', '', title));
    if (tip) empty.append(make('p', '', tip));
    rows.append(empty);
    return;
  }
  for (const group of filtered.slice(page * pageSize, (page + 1) * pageSize)) {
    const row = make('article', 'comment-row');
    const content = make('div', 'comment-content');
    content.append(...group.entries.map(putEntry));
    const move = button(rejected ? '恢复' : '×', 'button icon-button ' + (rejected ? 'restore' : 'remove'), () => {
      group.rejected = !rejected;
      changed();
      renderReview();
      rows.querySelector('.icon-button')?.focus();
      if (!rows.querySelector('.icon-button')) byId(rejected ? 'rejected-tab' : 'current-tab').focus();
    });
    move.setAttribute('aria-label', rejected ? '恢复此评论' : '移至不符合要求');
    move.title = move.getAttribute('aria-label');
    row.append(putUid(group), content, move);
    rows.append(row);
  }
}

byId('current-tab').addEventListener('click', () => { rejected = false; page = 0; renderReview(); });
byId('rejected-tab').addEventListener('click', () => { rejected = true; page = 0; renderReview(); });
byId('previous').addEventListener('click', () => { page--; renderReview(); });
byId('next').addEventListener('click', () => { page++; renderReview(); });

function newReview(groups, isDemo) {
  Object.assign(draft, { groups, isDemo, loaded: true, complete: false });
  rejected = false;
  page = 0;
  notice('review-feedback');
  renderReview();
  saveDraft();
}

byId('demo').addEventListener('click', () => {
  if (draft.loaded && !draft.isDemo && !window.confirm('打开示例将替换当前审核列表，是否继续？')) return;
  const groups = groupComments(demoRows);
  groups[0].entries[1].photos.push(demoProof);
  groups[2].entries[0].photos.push(demoProof);
  draft.resultFeedback = null;
  notice('run-feedback');
  newReview(groups, true);
  byId('review-title').scrollIntoView({ block: 'nearest' });
});

function setBusy(value) {
  busy = value;
  byId('start').disabled = value;
  byId('demo').disabled = value;
  byId('account-button').disabled = value;
  byId('resume').hidden = value || !draft.pending;
  byId('discard').hidden = value || !draft.pending;
  byId('copy').disabled = value || !copyableUids(draft.groups).length || copying;
}

function signaledLimit(run) {
  const message = run.statusMessage || '';
  const charge = Number(run.usageTotalUsd);
  const cap = Number(run.maxTotalChargeUsd);
  return /(?:cap(?:ped)?|limit|quota|budget|insufficient|balance)/i.test(message) && !/capped\s*=\s*0\b/i.test(message) ||
    Number.isFinite(charge) && Number.isFinite(cap) && cap > 0 && charge >= cap;
}

async function finishRun(initial = null) {
  const { id, limit } = draft.pending;
  const readRun = () => desktop ? desktop.run(auth.id, id) : getRun(auth.token, id);
  let run = initial || await readRun();
  while (['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING'].includes(run.status)) {
    notice('run-feedback', 'Apify 正在抓取评论和回复…');
    await delay(2500);
    run = await readRun();
  }
  if (run.status !== 'SUCCEEDED') {
    draft.pending = null;
    saveDraft();
    notice('run-feedback', '抓取未成功（' + run.status + '）。请检查 Apify 任务记录、帖子的公开可见性与账号额度。', 'error');
    return;
  }
  if (!run.defaultDatasetId) throw new Error('Apify 未返回结果数据集，可尝试继续读取。');
  notice('run-feedback', '抓取完成，正在读取评论…');
  const rows = desktop ? await desktop.comments(auth.id, run.defaultDatasetId) :
    await getComments(auth.token, run.defaultDatasetId, count => {
    notice('run-feedback', '正在读取评论，已取得 ' + count + ' 条结果…');
  });
  const groups = groupComments(rows);
  draft.pending = null;
  const limited = Boolean(limit && rows.length >= limit) || signaledLimit(run);
  const message = !groups.length ? '没有找到可审核的评论，请检查活动帖链接和评论可见性。' :
    '已读取 ' + rows.length + ' 条评论及回复，整理为 ' + groups.length + ' 组。';
  draft.resultFeedback = {
    message: message + (limited ? ' 已达到抓取条数、额度或费用限制，结果可能不完整。' : ''),
    tone: limited || !groups.length ? 'warn' : 'success',
  };
  newReview(groups, false);
  notice('run-feedback', draft.resultFeedback.message, draft.resultFeedback.tone);
}

async function continueRun() {
  if (busy || !draft.pending) return;
  if (!auth || draft.pending.owner !== auth.id) {
    if (!byId('account-dialog').open) openAccount();
    return;
  }
  setBusy(true);
  try {
    await finishRun();
  } catch (error) {
    notice('run-feedback', error.message + ' 可继续读取同一次抓取。', 'error');
  } finally {
    setBusy(false);
  }
}

byId('resume').addEventListener('click', continueRun);
byId('discard').addEventListener('click', () => {
  if (!draft.pending || !window.confirm('放弃从当前标签页读取这次任务？任务记录仍可在 Apify 查看。')) return;
  draft.pending = null;
  saveDraft();
  setBusy(false);
  notice('run-feedback', '已放弃在此页读取该任务。');
});
byId('capture-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  if (draft.pending) {
    notice('run-feedback', '当前还有一项抓取待恢复。请先继续读取结果。', 'warn');
    return;
  }
  const url = facebookUrl(byId('post-url').value.trim());
  if (!url) {
    notice('run-feedback', '请输入有效的 Facebook 活动帖 HTTPS 链接。', 'error');
    byId('post-url').focus();
    return;
  }
  if (!auth) {
    openAccount();
    return;
  }
  if (draft.loaded && !draft.isDemo && !window.confirm('新结果会替换当前审核列表，是否继续抓取？')) return;
  const limit = byId('limit').valueAsNumber || null;
  setBusy(true);
  notice('run-feedback', '正在提交抓取任务…');
  try {
    const run = desktop ? await desktop.start(auth.id, url, limit) : await startRun(auth.token, url, limit);
    draft.pending = { id: run.id, owner: auth.id, limit };
    draft.url = url;
    draft.limit = limit;
    saveDraft();
    await finishRun(run);
  } catch (error) {
    const help = draft.pending ? ' 可继续读取同一次抓取。' : ' 若提交时发生超时，请先在 Apify 查看任务记录。';
    notice('run-feedback', error.message + help, 'error');
  } finally {
    setBusy(false);
  }
});

function copyComplete(count) {
  draft.complete = true;
  if (byId('copy-dialog').open) byId('copy-dialog').close();
  renderReview();
  notice('review-feedback', '审核已完成，已复制 ' + count + ' 个 UID。', 'success');
  saveDraft();
}

async function copyReview() {
  if (busy || copying) return;
  const uids = copyableUids(draft.groups);
  if (!uids.length) return;
  const text = uids.join('\n');
  copying = true;
  byId('copy').disabled = true;
  byId('rows').inert = true;
  try {
    if (desktop) await desktop.copy(text);
    else await navigator.clipboard.writeText(text);
    copyComplete(uids.length);
  } catch {
    byId('copy-text').value = text;
    if (!byId('copy-dialog').open) byId('copy-dialog').showModal();
    byId('copy-text').focus();
    byId('copy-text').select();
  } finally {
    copying = false;
    byId('rows').inert = false;
    byId('copy').disabled = busy || !copyableUids(draft.groups).length;
  }
}

byId('copy').addEventListener('click', copyReview);
byId('retry-copy').addEventListener('click', copyReview);
byId('confirm-manual').addEventListener('click', () => copyComplete(copyableUids(draft.groups).length));

const migrated = draft.groups.map(migrateReviewUids).some(Boolean);
if (migrated) {
  draft.complete = false;
  saveDraft();
}

if (draft.url) {
  byId('post-url').value = draft.url;
  byId('limit').value = draft.limit ?? '';
}
if (desktop) {
  setBusy(true);
  try {
    auth = await desktop.account();
  } catch (error) {
    notice('account-feedback', error.message, 'error');
    notice('run-feedback', error.message, 'error');
  }
}
renderAccount();
renderReview();
setBusy(false);
if (draft.pending && auth?.id === draft.pending.owner) void continueRun();
else if (draft.pending) notice('run-feedback', '重新连接发起任务的 Apify 账号后可继续读取。', 'warn');
else if (draft.resultFeedback) notice('run-feedback', draft.resultFeedback.message, draft.resultFeedback.tone);

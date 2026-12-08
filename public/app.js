import { getAccount, startRun, startXRun, getRun, getComments } from './apify.js';
import { facebookUrl, xPost, groupComments, copyableUids, latestUid, mergeReviewGroups, migrateReviewUids } from './comments.js';
import { demoRows, demoProof } from './demo.js';
import { xDemoPostId, xDemoRows } from './x-demo.js';
import { discordUrl } from './discord.js';
import { prepareDiscordReview, detectRegions, regions } from './discord-review.js';

const byId = id => document.getElementById(id);
const authKey = 'ugphone-apify-v1';
const discordAuthKey = 'ugphone-discord-v1';
const discordPage = location.pathname === '/discord';
const desktop = window.ugphoneDesktop;
if (desktop) {
  byId('token-hint').textContent = 'Token 使用 Windows 加密保存，关掉软件再打开也可继续使用。';
}
const socialDraftKey = 'ugphone-review-v1';
const discordDraftKey = 'ugphone-discord-review-v1';
const draftKey = discordPage ? discordDraftKey : socialDraftKey;
let pageSize = 20;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function load(key, fallback) {
  try {
    return JSON.parse(sessionStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

let auth = desktop ? null : load(authKey, null);
let discordAuth = desktop ? null : load(discordAuthKey, null);
const emptyDraft = { groups: [], pending: null, isDemo: false, loaded: false, complete: false };
const legacyDraft = load(socialDraftKey, null);
if (legacyDraft?.platform === 'discord' && !load(discordDraftKey, null)) {
  try { sessionStorage.setItem(discordDraftKey, JSON.stringify({ ...legacyDraft, pending: null })); } catch {}
}
const draft = discordPage
  ? load(discordDraftKey, { ...emptyDraft, platform: 'discord' })
  : legacyDraft?.platform === 'discord' ? { ...emptyDraft, pending: legacyDraft.pending } : legacyDraft ?? emptyDraft;
let rejected = false;
let page = 0;
let busy = false;
let copying = false;
let provider = 'facebook';
let regionFilter = '';
const beijingTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' });

async function discordAction(action, body) {
  if (desktop) {
    return action === 'connect' ? desktop.discordConnect(body.token) : desktop.discordCollect(body.url, body.start, body.end);
  }
  const response = await fetch('/api/discord/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '本地 Discord 服务暂时不可用。');
  return result;
}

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

function updatePlatform(platform) {
  provider = platform;
  const xMode = platform === 'x';
  const discordMode = platform === 'discord';
  byId('platform-symbol').textContent = xMode ? 'X' : 'f';
  if (discordMode) byId('platform-symbol').textContent = 'D';
  byId('platform-name').textContent = discordMode ? 'Discord 活动回复' : xMode ? 'X 活动回复' : 'Facebook 与 X';
  byId('platform-symbol').parentElement.classList.toggle('x-mode', xMode || discordMode);
  byId('capture-title').textContent = discordMode ? '抓取 Discord 内容' : '抓取评论';
  byId('capture-note').textContent = discordMode ? '使用 Discord Bot Token，按北京时间读取频道和论坛帖子。' :
    xMode ? '使用已连接的 Apify 账号额度。X 抓取单次费用上限为 0.50 美元。' : '使用已连接的 Apify 账号额度。';
  byId('post-url').parentElement.firstChild.textContent = discordMode ? 'Discord 频道或论坛链接' : 'Facebook 或 X 活动帖链接';
  byId('post-url').placeholder = discordMode ? 'https://discord.com/channels/…' : 'Facebook 或 X 活动帖链接';
  byId('discord-time').hidden = !discordMode;
  byId('limit-field').hidden = discordMode;
  byId('limit').disabled = discordMode;
  renderAccount();
}

byId('post-url').addEventListener('input', event => {
  if (!discordPage) updatePlatform(xPost(event.target.value) ? 'x' : 'facebook');
});

function button(label, className, click) {
  const node = make('button', className, label);
  node.type = 'button';
  node.addEventListener('click', click);
  return node;
}

function renderAccount() {
  const discordMode = provider === 'discord';
  const connection = discordMode ? discordAuth : auth;
  byId('account-label').textContent = connection ? '已连接 · ' + connection.username : discordMode ? '连接 Discord Bot' : '连接 Apify';
  byId('account-button').classList.toggle('connected', !!connection);
  byId('connect').textContent = connection ? '验证并更换' : '验证并连接';
  byId('disconnect').hidden = !connection;
}

function openAccount() {
  const field = byId('token');
  field.value = '';
  field.type = 'password';
  byId('toggle-token').textContent = '显示';
  notice('account-feedback');
  const discordMode = provider === 'discord';
  byId('account-title').textContent = discordMode ? '连接 Discord Bot' : auth ? '管理 Apify 连接' : '连接 Apify';
  byId('account-description').hidden = discordMode;
  byId('token').placeholder = discordMode ? 'Bot Token…' : 'apify_api_…';
  byId('token-label').textContent = discordMode ? 'Discord Bot Token' : 'Apify API Token';
  byId('token-guide').hidden = discordMode;
  byId('discord-connection-guide').hidden = !discordMode;
  byId('discord-token-step').hidden = !discordMode;
  byId('discord-token-instructions').hidden = !discordMode;
  byId('account-form').classList.toggle('discord-step', discordMode);
  byId('token-hint').textContent = discordMode ? desktop ? 'Token 使用 Windows 加密保存。' : 'Token 只保存在当前标签页。验证通过后不会显示在审核列表中。' : desktop ? 'Token 使用 Windows 加密保存，关掉软件再打开也可继续使用。' : 'Token 保存在当前标签页，刷新后可以继续使用。';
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
  const discordMode = provider === 'discord';
  connect.disabled = true;
  notice('account-feedback', discordMode ? '正在验证 Discord Bot…' : '正在验证 Apify 连接…');
  try {
    if (discordMode) {
      const account = await discordAction('connect', { token });
      const connection = desktop ? account : { ...account, token };
      if (!desktop) sessionStorage.setItem(discordAuthKey, JSON.stringify(connection));
      discordAuth = connection;
    } else if (desktop) {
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
    if (discordMode) { notice('run-feedback', 'Discord Bot 已连接。'); return; }
    if (draft.pending?.owner === auth?.id) void continueRun();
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
    const discordMode = provider === 'discord';
    if (discordMode) { if (desktop) await desktop.discordDisconnect(); else sessionStorage.removeItem(discordAuthKey); discordAuth = null; }
    else { if (desktop) await desktop.disconnect(); else sessionStorage.removeItem(authKey); auth = null; }
    renderAccount();
    byId('account-dialog').close();
    notice('run-feedback', discordMode ? '已断开 Discord Bot。' : '已断开 Apify 连接。');
  } catch (error) {
    notice('account-feedback', error.message, 'error');
  }
});

for (const close of document.querySelectorAll('[data-close]')) {
  close.addEventListener('click', () => close.closest('dialog').close());
}

function putEntry(entry) {
  const node = make('div', 'entry');
  if (Number.isFinite(Date.parse(entry.timestamp))) node.append(make('time', 'reply-label', beijingTime.format(new Date(entry.timestamp))));
  if (entry.postTitle) node.append(make('strong', '', entry.postTitle));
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
  if (entry.missingImages) node.append(make('p', 'unavailable', entry.missingImages + ' 张图片未能保存，请查看原消息。'));
  if (entry.hasPhotoAttachment && !entry.photos.length) {
    node.append(make('p', 'unavailable', '已上传图片，采集结果仅有缩略图。请查看原评论。'));
  }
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
  byId('footer-feedback').textContent = '';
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
    field.pattern = '[0-9０-９]{5,}';
    field.required = true;
    field.setAttribute('aria-label', 'UgPhone UID');
    field.title = '请输入一个至少 5 位的 UID';
    field.value = group.uids.join(' ');
    const form = make('form');
    form.append(field, button('取消', 'text-button', renderReview));
    const save = make('button', 'text-button', '保存');
    save.type = 'submit';
    form.append(save);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const uid = latestUid(field.value);
      if (!uid) return;
      for (const member of group.members) member.uids = [uid];
      changed();
      renderReview();
    });
    cell.replaceChildren(form);
    field.focus();
    field.select();
  }));
  const select = make('select');
  select.setAttribute('aria-label', '兑换码服务器');
  for (const [code, name] of [['', '待确认服务器'], ...Object.entries(regions)]) {
    const option = make('option', '', code ? name + '（' + code + '）' : name);
    option.value = code;
    select.append(option);
  }
  select.value = group.region;
  select.addEventListener('change', () => {
    for (const member of group.members) member.region = select.value;
    changed();
    renderReview();
  });
  cell.append(select);
  return cell;
}

function matchesRegion(group) {
  return !regionFilter || group.region === (regionFilter === 'pending' ? '' : regionFilter);
}

function reviewUids(groups = mergeReviewGroups(draft.groups)) {
  const discordAll = draft.platform === 'discord' && !regionFilter;
  return copyableUids(groups.filter(group => matchesRegion(group) && (!discordAll || group.region)));
}

function isRejected(group) {
  return group.rejected || !group.uids.length;
}

function canExcludeForMissingImage(group) {
  return !isRejected(group) && !group.entries.some(entry => entry.photos.length || entry.hasPhotoAttachment || entry.missingImages);
}

function syncCopyButtons(count = reviewUids().length) {
  for (const id of ['copy', 'copy-bottom']) byId(id).disabled = !count || busy || copying;
}

function goToPage(index) {
  page = index;
  renderReview();
  byId('review-title').focus({ preventScroll: true });
  byId('review-title').scrollIntoView({ block: 'start' });
}

function renderPagination(pageCount) {
  byId('pagination').hidden = pageCount < 2;
  byId('previous').disabled = page === 0;
  byId('next').disabled = page === pageCount - 1;
  byId('jump-page-number').max = pageCount;
  byId('jump-page-number').value = page + 1;
  const visible = pageCount <= 7
    ? Array.from({ length: pageCount }, (_, index) => index)
    : [...new Set([0, page - 1, page, page + 1, pageCount - 1])].filter(index => index >= 0 && index < pageCount);
  const links = byId('page-links');
  links.replaceChildren();
  let previous = -1;
  for (const index of visible) {
    if (index > previous + 1) links.append(make('span', '', '…'));
    const link = button(String(index + 1), 'button', () => goToPage(index));
    link.setAttribute('aria-label', '第 ' + (index + 1) + ' 页');
    if (index === page) link.setAttribute('aria-current', 'page');
    links.append(link);
    previous = index;
  }
}

function regionLabel() {
  return regionFilter === 'pending' ? '待确认服务器' : regions[regionFilter];
}

function renderReview() {
  const discordMode = draft.platform === 'discord';
  const groups = mergeReviewGroups(draft.groups);
  const selectedGroups = groups.filter(matchesRegion);
  const currentCount = selectedGroups.filter(group => !isRejected(group)).length;
  const rejectedCount = selectedGroups.length - currentCount;
  const copyCount = reviewUids(groups).length;
  byId('review-options').hidden = !draft.loaded;
  byId('review-footer').hidden = !draft.loaded;
  byId('exclude-no-image').disabled = !groups.some(canExcludeForMissingImage);
  const filters = byId('region-filters');
  filters.hidden = !discordMode && !draft.loaded;
  if (!filters.hidden) {
    filters.replaceChildren(...[['', '全部服务器'], ...Object.entries(regions), ['pending', '待确认服务器']].map(([code, name]) => {
      const filter = button(regions[code] ? name + '（' + code + '）' : name,
        'button' + (code === regionFilter ? ' active' : ''), () => {
          regionFilter = code;
          page = 0;
          notice('review-feedback');
          byId('footer-feedback').textContent = '';
          renderReview();
          filters.querySelector('[aria-pressed="true"]')?.focus();
        });
      filter.setAttribute('aria-pressed', String(code === regionFilter));
      return filter;
    }));
  }
  byId('current-count').textContent = currentCount;
  byId('rejected-count').textContent = rejectedCount;
  byId('copy-count').textContent = copyCount + ' 个 UID 可复制';
  byId('copy-label').textContent = discordMode || regionFilter ? '复制' + (regionLabel() || '全部') + ' UID' :
    draft.complete ? '重新复制 UID' : '确认审核完成并复制';
  syncCopyButtons(copyCount);
  byId('demo-badge').hidden = !draft.isDemo;
  byId('review-description').textContent = discordMode || draft.loaded ? '检查 UID、服务器和图片，按服务器复制通过的名单。' :
    draft.isDemo ? '使用虚构评论体验审核和复制。' :
    draft.complete ? '审核已完成。' : '检查评论和截图，再复制当前队列的 UID。';
  for (const [id, selected] of [['current-tab', !rejected], ['rejected-tab', rejected]]) {
    byId(id).classList.toggle('active', selected);
    byId(id).setAttribute('aria-pressed', String(selected));
  }

  const filtered = selectedGroups.filter(group => isRejected(group) === rejected);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.min(page, pageCount - 1);
  renderPagination(pageCount);
  const rows = byId('rows');
  rows.replaceChildren();
  if (!filtered.length) {
    const empty = make('div', 'empty');
    const art = make('span', 'empty-art');
    art.setAttribute('aria-hidden', 'true');
    art.append(make('span', 'icon i-comment'));
    const title = rejected ? '没有移除的评论' : draft.groups.length ? '当前队列已清空' : draft.loaded ? '未找到可审核的评论' : '还没有评论';
    const tip = rejected ? '从当前队列移除的评论会出现在这里。' :
      draft.loaded ? '' : discordPage ? '输入 Discord 频道或论坛链接，或先查看示例。' : '输入活动帖链接开始抓取，或先查看示例。';
    empty.append(art, make('strong', '', title));
    if (tip) empty.append(make('p', '', tip));
    rows.append(empty);
    return;
  }
  const pageGroups = pageSize === Infinity ? filtered : filtered.slice(page * pageSize, (page + 1) * pageSize);
  for (const group of pageGroups) {
    const row = make('article', 'comment-row');
    const content = make('div', 'comment-content');
    for (const entry of group.entries) content.append(putEntry(entry));
    const move = button(rejected ? '恢复' : '×', 'button icon-button ' + (rejected ? 'restore' : 'remove'), () => {
      for (const member of group.members) member.rejected = !rejected;
      changed();
      renderReview();
      rows.querySelector('.icon-button')?.focus();
      if (!rows.querySelector('.icon-button')) byId(rejected ? 'rejected-tab' : 'current-tab').focus();
    });
    move.setAttribute('aria-label', rejected ? '恢复此评论' : '移至不符合要求');
    move.title = move.getAttribute('aria-label');
    if (!group.uids.length) {
      move.disabled = true;
      move.title = '补填至少 5 位的 UID 后即可恢复';
    }
    row.append(putUid(group), content, move);
    rows.append(row);
  }
}

byId('current-tab').addEventListener('click', () => { rejected = false; page = 0; renderReview(); });
byId('rejected-tab').addEventListener('click', () => { rejected = true; page = 0; renderReview(); });
byId('previous').addEventListener('click', () => goToPage(page - 1));
byId('next').addEventListener('click', () => goToPage(page + 1));
byId('jump-page').addEventListener('submit', event => {
  event.preventDefault();
  goToPage(byId('jump-page-number').valueAsNumber - 1);
});
byId('page-size').addEventListener('change', event => {
  pageSize = event.target.value === 'all' ? Infinity : Number(event.target.value);
  page = 0;
  renderReview();
});
byId('exclude-no-image').addEventListener('click', () => {
  const excluded = mergeReviewGroups(draft.groups).filter(canExcludeForMissingImage);
  for (const group of excluded) {
    for (const member of group.members) member.rejected = true;
  }
  changed();
  renderReview();
  notice('review-feedback', '已将 ' + excluded.length + ' 条未上传图片的审核条目移至不符合要求。', 'success');
});

function assignMissingRegion(group) {
  if (typeof group.region === 'string') return false;
  const candidates = detectRegions(group.entries.map(entry => entry.text).join('\n'));
  group.region = candidates.length === 1 ? candidates[0] : '';
  return true;
}

function newReview(groups, isDemo) {
  for (const group of groups) assignMissingRegion(group);
  Object.assign(draft, { groups, isDemo, loaded: true, complete: false, uidRulesVersion: 2 });
  rejected = false;
  page = 0;
  regionFilter = '';
  notice('review-feedback');
  byId('footer-feedback').textContent = '';
  renderReview();
  saveDraft();
}

function confirmReplaceReview() {
  return !draft.loaded || draft.isDemo || window.confirm('打开示例将替换当前审核列表，是否继续？');
}

byId('demo').addEventListener('click', () => {
  if (!confirmReplaceReview()) return;
  const groups = groupComments(demoRows);
  groups[0].entries[1].photos.push(demoProof);
  groups[2].entries[0].photos.push(demoProof);
  draft.platform = 'facebook';
  draft.resultFeedback = null;
  showRunDetails();
  updatePlatform('facebook');
  notice('run-feedback');
  newReview(groups, true);
  byId('review-title').scrollIntoView({ block: 'nearest' });
});

byId('x-demo').addEventListener('click', () => {
  if (!confirmReplaceReview()) return;
  const result = groupComments(xDemoRows, xDemoPostId);
  const groups = result.groups;
  for (const group of groups) {
    for (const entry of group.entries) {
      entry.photos = entry.photos.map(photo => photo.endsWith('/ugphone-demo-proof.jpg') ? demoProof : photo);
    }
  }
  draft.platform = 'x';
  draft.resultFeedback = null;
  showRunDetails();
  updatePlatform('x');
  notice('run-feedback', 'X 示例包含 ' + result.replyCount + ' 条虚构回复。');
  newReview(groups, true);
  byId('review-title').scrollIntoView({ block: 'nearest' });
});

byId('discord-demo').addEventListener('click', () => {
  if (!confirmReplaceReview()) return;
  const examples = [
    ['UID: 77889900\nServer: America', [demoProof]],
    ['UID 00734920\n服务器：德国', []],
    ['77889900 香港', []],
    ['UID 11223344\nSingapore', []],
    ['UID 55112233\nHK', []],
    ['我想参加活动！UID 00664422', []],
  ];
  const messages = examples.map(([text, photos], index) => ({
    id: String(10 - index), timestamp: '2026-12-03T11:' + (25 - index) + ':00+08:00', text, photos,
    reply: index === 3, postTitle: index === 4 ? '活动投稿' : '',
  }));
  draft.platform = 'discord';
  draft.resultFeedback = null;
  showRunDetails();
  updatePlatform('discord');
  notice('run-feedback', 'Discord 示例包含 6 条消息，可检查图片、同 UID 合并和服务器分类。');
  newReview(prepareDiscordReview(messages), true);
  byId('review-title').scrollIntoView({ block: 'nearest' });
});

function setBusy(value) {
  busy = value;
  byId('start').disabled = value;
  byId('demo').disabled = value;
  byId('x-demo').disabled = value;
  byId('discord-demo').disabled = value;
  byId('account-button').disabled = value;
  byId('resume').hidden = value || !draft.pending;
  byId('discard').hidden = value || !draft.pending;
  syncCopyButtons();
}

function signaledLimit(run) {
  const message = String(run.statusMessage || '');
  const cap = Number(run.maxTotalChargeUsd);
  const charge = Number(run.usageTotalUsd);
  const confirmed = /\bcapped\s*=\s*[1-9]\d*\b|(?:cost|charge|budget|spending|usage|quota)\s+(?:cap|limit)\s+(?:was\s+)?(?:reached|exceeded)|(?:reached|exceeded)\s+(?:the\s+)?(?:cost|charge|budget|spending|usage|quota)\s+(?:cap|limit)|(?:quota|balance)\s+(?:exhausted|depleted)/i.test(message);
  const atCap = !/\bcapped\s*=\s*0\b/i.test(message) && cap > 0 && charge >= cap;
  return confirmed || atCap;
}

function showRunDetails(id) {
  const link = byId('run-details');
  link.hidden = !id;
  if (id) link.href = 'https://console.apify.com/actors/runs/' + encodeURIComponent(id);
}

async function finishRun(initial = null) {
  const { id, limit, platform, postId } = draft.pending;
  showRunDetails(id);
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
  const normalized = platform === 'x'
    ? groupComments(rows, postId, limit ?? 1000)
    : { groups: groupComments(rows), replyCount: rows.length };
  const groups = normalized.groups;
  draft.pending = null;
  const resultLimit = platform === 'x' ? (limit ?? 1000) : limit;
  const reachedCount = Boolean(resultLimit && rows.length >= resultLimit);
  const reachedBudget = signaledLimit(run);
  let message = '已读取 ' + normalized.replyCount + ' 条评论及回复，整理为 ' + groups.length + ' 组。';
  if (platform === 'x' && groups.length) {
    message = 'Apify 返回 ' + rows.length + ' 条记录，纳入 ' + normalized.replyCount + ' 条回复，整理为 ' + groups.length + ' 组。';
  }
  if (!rows.length) {
    message = 'Apify 数据集返回 0 条结果。请打开运行详情查看 Kaito 日志和帖子回复可见性。';
    if (platform !== 'x') message = 'Apify 数据集返回 0 条结果。请打开运行详情查看抓取日志。';
  } else if (!groups.length) {
    message = 'Apify 返回 ' + rows.length + ' 条记录，网页未找到符合当前帖子和回复字段的记录。请查看运行详情中的 Output。';
  }
  if (reachedCount) message += ' 已达到设置的条数，结果可能不完整。';
  if (reachedBudget) message += ' Apify 显示已触及额度或费用上限，结果可能不完整。';
  draft.resultFeedback = {
    id, message,
    tone: reachedCount || reachedBudget || !groups.length ? 'warn' : 'success',
  };
  draft.platform = platform || 'facebook';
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
  const inputUrl = byId('post-url').value.trim();
  if (discordPage) {
    if (!discordUrl(inputUrl)) {
      notice('run-feedback', '请输入有效的 Discord 频道或论坛帖子链接。', 'error');
      byId('post-url').focus();
      return;
    }
    if (!discordAuth) { openAccount(); return; }
    const startValue = byId('start-time').value;
    const endValue = byId('end-time').value;
    const start = Date.parse(startValue + ':00+08:00');
    const end = Date.parse(endValue + ':00+08:00') + 60000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      notice('run-feedback', '请填写有效的北京时间开始和截止时间。', 'error');
      return;
    }
    if (draft.loaded && !draft.isDemo && !window.confirm('新结果会替换当前审核列表，是否继续抓取？')) return;
    setBusy(true);
    notice('run-feedback', '正在读取 Discord 消息和图片…');
    try {
      const result = await discordAction('collect', { token: discordAuth.token, url: inputUrl, start, end });
      Object.assign(draft, {
        platform: 'discord', url: inputUrl, discordRange: { startValue, endValue },
        resultFeedback: {
          message: '已读取 ' + result.messages.length + ' 条 Discord 消息。' +
            (result.missingImages ? ' 有 ' + result.missingImages + ' 张图片未能保存，可查看原消息。' : ''),
          tone: result.missingImages ? 'warn' : 'success',
        },
      });
      showRunDetails();
      newReview(prepareDiscordReview(result.messages), false);
      notice('run-feedback', draft.resultFeedback.message, draft.resultFeedback.tone);
    } catch (error) {
      notice('run-feedback', error.message, 'error');
    } finally {
      setBusy(false);
    }
    return;
  }
  if (draft.pending) {
    notice('run-feedback', '当前还有一项抓取待恢复。请先继续读取结果。', 'warn');
    return;
  }
  const facebook = facebookUrl(inputUrl);
  const x = xPost(inputUrl);
  if (!facebook && !x) {
    notice('run-feedback', '请输入有效的 Facebook 或 X 活动帖链接。', 'error');
    byId('post-url').focus();
    return;
  }
  if (!auth) {
    openAccount();
    return;
  }
  if (draft.loaded && !draft.isDemo && !window.confirm('新结果会替换当前审核列表，是否继续抓取？')) return;
  const limit = byId('limit').valueAsNumber || null;
  if (x && limit > 1000000) {
    notice('run-feedback', 'X 抓取条数最多可设为 100 万。', 'error');
    return;
  }
  setBusy(true);
  notice('run-feedback', '正在提交抓取任务…');
  try {
    const run = desktop ? await desktop.start(auth.id, inputUrl, limit) :
      x ? await startXRun(auth.token, x.id, limit) : await startRun(auth.token, facebook, limit);
    draft.pending = { id: run.id, owner: auth.id, limit, platform: x ? 'x' : 'facebook', postId: x?.id || '' };
    draft.url = inputUrl;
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
  const message = draft.platform === 'discord' || regionFilter
    ? '已复制' + (regionLabel() || '全部服务器') + '的 ' + count + ' 个 UID。'
    : '审核已完成，已复制 ' + count + ' 个 UID。';
  notice('review-feedback', message, 'success');
  byId('footer-feedback').textContent = message;
  saveDraft();
}

async function copyReview() {
  if (busy || copying) return;
  const uids = reviewUids();
  if (!uids.length) return;
  const text = uids.join('\n');
  copying = true;
  syncCopyButtons(uids.length);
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
    syncCopyButtons();
  }
}

byId('copy').addEventListener('click', copyReview);
byId('copy-bottom').addEventListener('click', copyReview);
byId('retry-copy').addEventListener('click', copyReview);
byId('confirm-manual').addEventListener('click', () => copyComplete(reviewUids().length));

const migrated = draft.groups.length > 0 && draft.uidRulesVersion !== 2;
if (migrated) {
  for (const group of draft.groups) migrateReviewUids(group, draft.platform);
  draft.uidRulesVersion = 2;
}
const regionsAssigned = draft.groups.map(assignMissingRegion).some(Boolean);
if (migrated) draft.complete = false;
if (migrated || regionsAssigned) saveDraft();

if (draft.url) {
  byId('post-url').value = draft.url;
  byId('limit').value = draft.limit ?? '';
}
if (draft.discordRange) {
  byId('start-time').value = draft.discordRange.startValue;
  byId('end-time').value = draft.discordRange.endValue;
}
if (discordPage) {
  document.title = 'Discord 评论收集 · UgPhone';
  byId('page-title').textContent = 'Discord 评论收集';
  byId('page-section').textContent = 'Discord';
  byId('page-description').textContent = '按时间收集频道消息、论坛回复和图片，审核后按服务器复制 UID。';
  byId('social-nav').classList.remove('selected');
  byId('social-nav').removeAttribute('aria-current');
  byId('discord-nav').classList.add('selected');
  byId('discord-nav').setAttribute('aria-current', 'page');
  byId('demo').hidden = true;
  byId('x-demo').hidden = true;
  byId('discord-demo').hidden = false;
}
updatePlatform(discordPage ? 'discord' : xPost(byId('post-url').value) ? 'x' : draft.platform || 'facebook');
if (desktop) {
  setBusy(true);
  try {
    if (discordPage) discordAuth = await desktop.discordAccount();
    else auth = await desktop.account();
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
else if (draft.resultFeedback?.id) {
  showRunDetails(draft.resultFeedback.id);
  notice('run-feedback', draft.resultFeedback.message, draft.resultFeedback.tone);
} else if (draft.resultFeedback && !draft.groups.length) {
  notice('run-feedback', '上一次抓取的记录数和运行编号未保留。请在 Apify 的 Runs 中查看该次任务的 Output 和 Log。', 'warn');
} else if (draft.resultFeedback) {
  notice('run-feedback', draft.resultFeedback.message, draft.resultFeedback.tone);
}

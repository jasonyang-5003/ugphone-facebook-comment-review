export function httpsUrl(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

export function facebookUrl(value) {
  const safe = httpsUrl(value);
  if (!safe) return '';
  const url = new URL(safe);
  const isFacebook = url.hostname === 'facebook.com' || url.hostname.endsWith('.facebook.com') || url.hostname === 'fb.watch';
  return isFacebook && url.pathname !== '/' ? url.href : '';
}

export function extractUids(text) {
  const normalized = text.replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xff10));
  return [...new Set(normalized.match(/[0-9]+/g) || [])];
}

function previousUidCandidates(text) {
  const standalone = text.trim().replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xff10));
  if (/^[0-9]+$/.test(standalone)) return [standalone];

  const matches = text.matchAll(/(?<![a-z0-9_])uid[\s:：#=\-]*([0-9]+)(?![a-z0-9_]|[.,][0-9])/gi);
  return Array.from(matches, match => match[1]);
}

export function migrateReviewUids(group) {
  if (Array.isArray(group.uids)) return false;
  const previous = new Set(group.entries.flatMap(entry => previousUidCandidates(entry.text)));
  const previousUid = previous.size === 1 ? [...previous][0] : '';
  const savedUid = group.uid || '';
  group.uids = savedUid === previousUid
    ? [...new Set(group.entries.flatMap(entry => extractUids(entry.text)))]
    : extractUids(savedUid);
  delete group.uid;
  return true;
}

function images(attachments) {
  const urls = new Set();
  function visit(value, imageContext = false) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, imageContext);
      return;
    }
    const type = String(value.type || value.mediaType || value.__typename || '');
    const isImage = imageContext || /photo|image|picture/i.test(type) ||
      Object.keys(value).some(key => /^(photo|image|picture)(Url|Uri|Src)?$/i.test(key));
    const explicitOther = /video|link|gif|sticker/i.test(type) && !isImage;
    if (explicitOther) return;
    for (const [key, item] of Object.entries(value)) {
      const imageField = /image|thumb|picture|photo|preview/i.test(key);
      if (typeof item === 'object') {
        visit(item, imageField || isImage || /^(media|attachment)$/i.test(key));
        continue;
      }
      const url = httpsUrl(item);
      if (!url) continue;
      const path = new URL(url).pathname;
      const hasImageExtension = /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(path);
      const imageHost = /(?:^|\.)(?:fbcdn\.net|fbsbx\.com)$/i.test(new URL(url).hostname);
      if (imageField || (isImage && /^(url|uri|src)$/i.test(key) && !facebookUrl(url)) ||
          (hasImageExtension || (imageHost && !/\.(?:mp4|webm)$/i.test(path)))) urls.add(url);
    }
  }
  visit(attachments);
  return [...urls];
}

const asId = value => typeof value === 'string' && value.trim() ? value :
  Number.isSafeInteger(value) ? String(value) : '';

function normalize(row, index) {
  const commentId = asId(row.commentId);
  const internalId = asId(row.id);
  const url = facebookUrl(row.commentUrl);
  const text = typeof row.text === 'string' ? row.text : '';
  const query = url ? new URL(url).searchParams : new URLSearchParams();
  const replyFromUrl = query.get('reply_comment_id');
  const commentFromUrl = query.get('comment_id');
  const idFromUrl = replyFromUrl || commentFromUrl;
  const parentIds = [
    row.replyToCommentId, row.parentReply?.commentId, row.parentReply?.id,
    row.parentComment?.commentId, row.parentComment?.id, row.parentCommentId,
    row.parentId, replyFromUrl ? commentFromUrl : null,
  ].map(asId).filter(Boolean);
  return {
    id: commentId || internalId || idFromUrl || url || 'row-' + index,
    aliases: [commentId, internalId, idFromUrl].filter(Boolean),
    parentIds,
    authorId: asId(row.profileId) || asId(row.author?.id),
    nested: Number(row.threadingDepth) > 0 || Boolean(replyFromUrl),
    url, text,
    photos: images(row.attachments),
  };
}

export function groupComments(rows) {
  const unique = new Map();
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== 'object' || ![row.commentId, row.id, row.commentUrl, row.text, row.attachments?.length].some(Boolean)) continue;
    const comment = normalize(row, index);
    if (!unique.has(comment.id)) unique.set(comment.id, comment);
  }

  const byId = new Map();
  for (const comment of unique.values()) {
    for (const alias of [comment.id, ...comment.aliases]) byId.set(alias, comment);
  }

  const groupsByRoot = new Map();
  for (const comment of unique.values()) {
    let root = comment;
    const visited = new Set([root]);
    while (root.parentIds.length) {
      const parent = root.parentIds.map(id => byId.get(id)).find(Boolean);
      if (!parent || visited.has(parent)) break;
      root = parent;
      visited.add(root);
    }
    const sameAuthor = root.authorId && comment.authorId === root.authorId;
    if (!sameAuthor || root.nested || root.parentIds.length) root = comment;
    if (!groupsByRoot.has(root.id)) groupsByRoot.set(root.id, { root, replies: [] });
    if (root !== comment) groupsByRoot.get(root.id).replies.push(comment);
  }

  const groups = [];
  const byAuthorAndUid = new Map();
  for (const { root, replies } of groupsByRoot.values()) {
    const comments = [root, ...replies];
    const uids = [...new Set(comments.flatMap(comment => extractUids(comment.text)))];
    const mergeKey = !root.parentIds.length && !root.nested && root.authorId && uids.length === 1
      ? JSON.stringify([root.authorId, uids[0]]) : '';
    const entries = comments.map(comment => ({
      text: comment.text,
      url: comment.url,
      photos: comment.photos,
      reply: comment !== root || comment.nested || Boolean(comment.parentIds.length),
    }));
    if (mergeKey && byAuthorAndUid.has(mergeKey)) {
      byAuthorAndUid.get(mergeKey).entries.push(...entries);
    } else {
      const group = { id: root.id, uids, entries, rejected: false };
      groups.push(group);
      if (mergeKey) byAuthorAndUid.set(mergeKey, group);
    }
  }
  return groups;
}

export function copyableUids(groups) {
  return [...new Set(groups.filter(group => !group.rejected).flatMap(group => group.uids))];
}

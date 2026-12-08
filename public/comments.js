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

function digitRuns(text) {
  const normalized = text.replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xff10));
  return normalized.match(/[0-9]+/g) || [];
}

export function latestUid(text) {
  return digitRuns(text).findLast(uid => uid.length >= 5) || '';
}

export function xPost(value) {
  const safe = httpsUrl(value);
  if (!safe) return null;
  const url = new URL(safe);
  if (!['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com', 'mobile.twitter.com', 'mobile.x.com'].includes(url.host)) return null;
  const match = url.pathname.match(/^\/(?:[a-z0-9_]+\/status|i\/web\/status)\/([0-9]{1,20})(?:\/(?:photo|video)\/[0-9]+)?\/?$/i);
  return match ? { id: match[1], url: 'https://x.com/i/web/status/' + match[1] } : null;
}

function previousUidCandidates(text) {
  const standalone = text.trim().replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xff10));
  if (/^[0-9]+$/.test(standalone)) return [standalone];

  const matches = text.matchAll(/(?<![a-z0-9_])uid[\s:：#=\-]*([0-9]+)(?![a-z0-9_]|[.,][0-9])/gi);
  return Array.from(matches, match => match[1]);
}

export function migrateReviewUids(group, platform) {
  const entryTexts = group.entries.map(entry => {
    const text = [entry.postTitle, entry.text].filter(Boolean).join('\n');
    if (platform === 'discord') return text.replace(/https?:\/\/[^\s<>]+|<[@#:][^>]+>|<a:[^>]+>|<t:[^>]+>/giu, ' ');
    if (platform === 'x') return text.replace(/https?:\/\/\S+|@[a-z0-9_]+/gi, ' ');
    return text;
  });
  const saved = group.uids ?? (group.uid ? [group.uid] : []);
  const previous = [...new Set(entryTexts.flatMap(Array.isArray(group.uids) ? digitRuns : previousUidCandidates))];
  const expected = platform === 'discord' || !Array.isArray(group.uids)
    ? previous.length === 1 ? previous : []
    : previous;
  const wasAutomatic = saved.length === expected.length && saved.every(uid => expected.includes(uid));
  const uid = latestUid((wasAutomatic ? entryTexts : saved).join('\n'));
  group.uids = uid ? [uid] : [];
  delete group.uid;
}

function facebookPhotos(attachments) {
  const originals = new Set();
  let hasPreview = false;
  function visit(value, imageContext = false, previewContext = false) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, imageContext, previewContext);
      return;
    }
    const type = String(value.type || value.mediaType || value.__typename || '');
    const isImage = imageContext || /photo|image|picture/i.test(type) ||
      Object.keys(value).some(key => /^(photo|image|picture)(Url|Uri|Src)?$/i.test(key));
    const explicitOther = /video|link|gif|sticker/i.test(type) && !isImage;
    if (explicitOther) return;
    const isPreviewType = /thumb|preview|low.?res|blur/i.test(type);
    for (const [key, item] of Object.entries(value)) {
      const imageField = /image|thumb|picture|photo|preview/i.test(key);
      const isPreview = previewContext || isPreviewType || /thumb|preview|low.?res|blur/i.test(key);
      if (typeof item === 'object') {
        visit(item, imageField || isImage || /^(media|attachment)$/i.test(key), isPreview);
        continue;
      }
      const url = httpsUrl(item);
      if (!url) continue;
      const path = new URL(url).pathname;
      const hasImageExtension = /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(path);
      const imageHost = /(?:^|\.)(?:fbcdn\.net|fbsbx\.com)$/i.test(new URL(url).hostname);
      if (imageField || (isImage && /^(url|uri|src)$/i.test(key) && !facebookUrl(url)) ||
          (hasImageExtension || (imageHost && !/\.(?:mp4|webm)$/i.test(path)))) {
        if (isPreview) hasPreview = true;
        else originals.add(url);
      }
    }
  }
  visit(attachments);
  return {
    photos: [...originals],
    hasPhotoAttachment: originals.size > 0 || hasPreview,
  };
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
    url, text, timestamp: row.createdAt || row.timestamp || row.time,
    ...facebookPhotos(row.attachments),
  };
}

function normalizeXReply(row, postId) {
  const raw = row.legacy || row;
  const author = row.author || row.user || row.core?.user_results?.result;
  const replyId = asId(row.id_str ?? raw.id_str ?? row.rest_id ?? row.id ?? row.tweetId ?? row.tweet_id);
  const conversationId = asId(raw.conversation_id_str ?? row.conversationIdStr ?? row.conversationId ?? row.conversation_id);
  const parentId = asId(raw.in_reply_to_status_id_str ?? row.inReplyToIdStr ?? row.inReplyToId ??
    row.inReplyToStatusId ?? row.in_reply_to_status_id ??
    row.referenced_tweets?.find(reference => reference.type === 'replied_to')?.id);
  if (!/^\d{1,20}$/.test(replyId) || replyId === postId || row.isRetweet || (conversationId && conversationId !== postId) ||
      (!parentId && conversationId !== postId)) return null;

  const text = [row.note_tweet?.note_tweet_results?.result?.text, raw.full_text, row.fullText, row.full_text, row.text, raw.text]
    .find(value => typeof value === 'string') || '';
  const uidText = text.replace(/https?:\/\/\S+|@[a-z0-9_]+/gi, '');
  const media = [raw.extended_entities?.media, row.extendedEntities?.media, raw.entities?.media,
    row.media, row.attachments?.media].flat().filter(Boolean);
  const photos = new Set();
  for (const item of media) {
    const url = httpsUrl(item.mediaUrlHttps || item.mediaUrl || item.media_url_https || item.media_url ||
      item.url || item.src || item);
    if (!url) continue;
    const image = new URL(url);
    if (['photo', 'image'].includes(item.type) ||
        (!item.type && image.hostname === 'pbs.twimg.com' && image.pathname.startsWith('/media/'))) photos.add(url);
  }

  return {
    id: replyId,
    aliases: [replyId],
    parentIds: parentId && parentId !== postId ? [parentId] : [],
    authorId: asId(author?.id_str ?? author?.rest_id ?? author?.id ?? raw.user_id_str ?? row.author_id),
    nested: Boolean(parentId && parentId !== postId),
    url: 'https://x.com/i/web/status/' + replyId,
    text, uidText, photos: [...photos], timestamp: raw.created_at || row.createdAt || row.timestamp,
  };
}

export function groupComments(rows, xPostId, limit) {
  const unique = new Map();
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== 'object') continue;
    if (!xPostId && ![row.commentId, row.id, row.commentUrl, row.text, row.attachments?.length].some(Boolean)) continue;
    const comment = xPostId ? normalizeXReply(row, xPostId) : normalize(row, index);
    if (comment && !unique.has(comment.id)) unique.set(comment.id, comment);
    if (xPostId && limit && unique.size >= limit) break;
  }

  const groups = groupReplies([...unique.values()]);
  return xPostId ? { groups, replyCount: unique.size } : groups;
}

export function groupReplies(comments) {
  const byId = new Map();
  for (const comment of comments) {
    for (const alias of [comment.id, ...comment.aliases]) byId.set(alias, comment);
  }

  const groupsByRoot = new Map();
  for (const comment of comments) {
    let root = comment;
    const visited = new Set([root]);
    while (root.parentIds.length) {
      const parent = root.parentIds.map(id => byId.get(id)).find(Boolean);
      if (!parent || visited.has(parent)) break;
      root = parent;
      visited.add(root);
    }
    const sameAuthor = root.authorId && comment.authorId === root.authorId;
    if (!sameAuthor) root = comment;
    if (!groupsByRoot.has(root.id)) groupsByRoot.set(root.id, { root, replies: [] });
    if (root !== comment) groupsByRoot.get(root.id).replies.push(comment);
  }

  return [...groupsByRoot.values()].map(({ root, replies }) => {
    const ordered = [root, ...replies.sort((a, b) => {
      if (a.timestamp && b.timestamp) return Date.parse(a.timestamp) - Date.parse(b.timestamp) || compareNumericIds(a.id, b.id);
      return compareNumericIds(a.id, b.id);
    })];
    const uid = ordered.map(comment => latestUid(comment.uidText ?? comment.text)).findLast(Boolean);
    const entries = ordered.map(comment => ({
      text: comment.text,
      postTitle: comment.postTitle,
      timestamp: comment.timestamp,
      url: comment.url,
      photos: comment.photos,
      hasPhotoAttachment: comment.hasPhotoAttachment,
      missingImages: comment.missingImages,
      reply: comment !== root || comment.nested || Boolean(comment.parentIds.length),
    }));
    return { id: root.id, uids: uid ? [uid] : [], entries, rejected: false };
  });
}

function compareNumericIds(a, b) {
  return /^\d+$/.test(a) && /^\d+$/.test(b) ? a.length - b.length || a.localeCompare(b) : 0;
}

export function mergeReviewGroups(groups) {
  const merged = new Map();
  for (const group of groups) {
    const uid = group.uids[0];
    const key = uid ? 'uid:' + uid : 'comment:' + group.id;
    const latestTime = group.entries.reduce((latest, entry) => Math.max(latest, Date.parse(entry.timestamp) || 0), 0);
    if (!merged.has(key)) merged.set(key, { ...group, entries: [], members: [], latestTime, latestId: group.id });
    const review = merged.get(key);
    review.members.push(group);
    for (const entry of group.entries) review.entries.push(entry);
    // A prior rejection stays in effect when saved reviews are merged.
    review.rejected ||= group.rejected;
    const order = latestTime - review.latestTime || compareNumericIds(group.id, review.latestId);
    if (order > 0) {
      review.region = group.region;
      review.latestTime = latestTime;
      review.latestId = group.id;
    }
  }
  return [...merged.values()];
}

export function copyableUids(groups) {
  return [...new Set(groups.filter(group => !group.rejected).flatMap(group => group.uids))];
}

import { extractUids } from './comments.js';

export const regions = { US: '美国', DE: '德国', HK: '香港', SG: '新加坡' };

const regionNames = {
  US: /(?<![a-z])(?:u\.?s\.?a|u\.s\.?|united states(?: of america)?|estados unidos|e\.?e\.?u\.?u\.?|vereinigte staaten|america)(?![a-z])|美国|美國|アメリカ|미국/,
  DE: /(?<![a-z])(?:germany|deutschland|alemania|alemanha|allemagne)(?![a-z])|德国|德國|ドイツ|독일/,
  HK: /(?<![a-z])(?:hong[\s-]*kong|h\.k\.?|xiang gang)(?![a-z])|香港|홍콩/,
  SG: /(?<![a-z])(?:singapore|singapura|singapur|s\.g\.?)(?![a-z])|新加坡|シンガポール|싱가포르/,
};

function participationText(text) {
  return text.replace(/https?:\/\/[^\s<>]+|<[@#:][^>]+>|<a:[^>]+>|<t:[^>]+>/giu, ' ');
}

export function detectRegions(text) {
  const cleaned = participationText(text).normalize('NFKD').replace(/\p{M}/gu, '');
  const words = cleaned.toLowerCase().replace(/\b(?:(?:latin|south|central|north)\s+america|america\s+(?:latina|del sur|do sul|central|del norte|do norte))\b/g, ' ');
  const fields = cleaned.split(/[\r\n,;，；|]+/).map(line => line.trim());
  return Object.keys(regions).filter(code => {
    if (regionNames[code].test(words)) return true;
    if (new RegExp('(?<![a-zA-Z])' + code + '(?![a-zA-Z])').test(cleaned) &&
        (code !== 'DE' || fields.some(line => /\bDE\b/.test(line) && /server|region|servidor|服务器|伺服器|\d|^DE$/i.test(line)))) return true;
    const compact = new RegExp('^(?:(?:uid|id)[ :#=：-]*)?\\d*[ \\t/#:=：-]*' + code + '(?:[ \\t/#:=：-]*(?:(?:uid|id)[ :#=：-]*)?\\d+)?$', 'i');
    const labeled = new RegExp('(?:server|region|servidor|服务器|伺服器|区服)[ \\t:#=：-]*' + code + '(?![a-z])', 'i');
    return fields.some(line => compact.test(line) || labeled.test(line));
  });
}

export function prepareDiscordReview(messages) {
  const rows = messages.map(message => {
    const text = [message.postTitle, message.text].filter(Boolean).join('\n');
    const candidates = extractUids(participationText(text));
    const regionCandidates = detectRegions(text);
    return {
      ...message, candidates, regionCandidates,
      uid: candidates.length === 1 ? candidates[0] : '',
      region: regionCandidates.length === 1 ? regionCandidates[0] : '',
      rejected: false,
    };
  }).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp) ||
    b.id.length - a.id.length || b.id.localeCompare(a.id));
  return rows.map(row => {
    return {
      id: row.id,
      uids: row.uid ? [row.uid] : [],
      region: row.region,
      rejected: false,
      entries: [{ text: row.text, postTitle: row.postTitle, timestamp: row.timestamp, photos: row.photos || [],
        missingImages: row.missingImages, url: row.url, reply: Boolean(row.reply) }],
    };
  });
}

export function duplicateDiscordRows(groups) {
  const seen = new Set();
  const duplicates = new Set();
  for (const group of groups) {
    const [uid] = group.uids;
    if (!uid) continue;
    if (seen.has(uid)) duplicates.add(group.id);
    seen.add(uid);
  }
  return duplicates;
}

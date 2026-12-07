const base = 'https://api.apify.com/v2';

async function request(token, path, options = {}) {
  const headers = { Authorization: 'Bearer ' + token };
  if (options.body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(base + path, {
      ...options, headers, credentials: 'omit',
      signal: AbortSignal.timeout(35000),
    });
  } catch {
    throw new Error('暂时无法连接 Apify，请检查网络后重试。');
  }
  if (!response.ok) {
    const messages = {
      401: 'API Token 无效或已失效，请重新连接。',
      402: 'Apify 余额或额度不足，请检查使用情况。',
      403: '当前 Token 没有此操作的权限，或账号额度不足。请检查 Apify 账号设置。',
      429: '请求过于频繁，请稍后重试。',
    };
    throw new Error(messages[response.status] || 'Apify 返回 HTTP ' + response.status + '，请稍后重试。');
  }
  return { body: await response.json(), headers: response.headers };
}

export async function getAccount(token) {
  const { body } = await request(token, '/users/me');
  if (!body.data?.id) throw new Error('Apify 未返回账号信息，请检查 Token 权限。');
  return { id: body.data.id, username: body.data.username || 'Apify 用户' };
}

export async function startRun(token, url, limit) {
  const input = { startUrls: [{ url }], includeNestedComments: true, viewOption: 'RANKED_UNFILTERED' };
  if (limit) input.resultsLimit = limit;
  const { body } = await request(token, '/acts/apify~facebook-comments-scraper/runs', {
    method: 'POST', body: JSON.stringify(input),
  });
  if (!body.data?.id) throw new Error('Apify 未返回任务编号。');
  return body.data;
}

export async function startXRun(token, postId, limit) {
  const post = String(postId || '');
  if (!/^\d{1,20}$/.test(post)) throw new Error('X 帖子编号无效。');
  const input = {
    conversation_ids: [post],
    max_items_per_conversation: limit ?? 1000,
  };
  const { body } = await request(token,
    '/acts/kaitoeasyapi~twitter-reply/runs?maxTotalChargeUsd=0.50',
    { method: 'POST', body: JSON.stringify(input) });
  if (!body.data?.id) throw new Error('Apify 未返回 X 抓取任务编号。');
  return body.data;
}

export async function getRun(token, id) {
  const { body } = await request(token, '/actor-runs/' + encodeURIComponent(id));
  return body.data;
}

export async function getComments(token, datasetId, onProgress) {
  const rows = [];
  const pageSize = 250;
  while (true) {
    const { body, headers } = await request(token, '/datasets/' + encodeURIComponent(datasetId) +
      '/items?format=json&limit=' + pageSize + '&offset=' + rows.length);
    if (!Array.isArray(body)) throw new Error('Apify 返回的数据集格式无效。');
    rows.push(...body);
    onProgress(rows.length);
    const total = headers.get('X-Apify-Pagination-Total');
    if (!body.length || (total !== null ? rows.length >= Number(total) : body.length < pageSize)) return rows;
  }
}

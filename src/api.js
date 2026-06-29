import {
  loadCredential,
  rememberRedactionSecret,
  sanitizeForOutput,
  sanitizeText,
} from './credentials.js';

export async function getConfig(options = {}) {
  return loadCredential(options);
}

export async function socialmemoryRequest(path, { method = 'GET', body = null, config = null } = {}) {
  const credential = config || await getConfig();
  const { baseUrl, token } = credential;
  rememberRedactionSecret(token);

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    const safePayload = sanitizeForOutput(payload, [token]);
    if (!response.ok) {
      const message = payload?.error || `socialmemory request failed with status ${response.status}.`;
      const error = new Error(sanitizeText(message, [token]));
      error.status = response.status;
      error.payload = safePayload;
      throw error;
    }
    return safePayload;
  } catch (error) {
    if (error?.status) throw error;
    const safeError = new Error(sanitizeText(error?.message || 'socialmemory request failed.', [token]));
    safeError.status = error?.status || null;
    throw safeError;
  }
}

export function compactPost(item) {
  if (!item) return null;
  return {
    id: item.id,
    url: item.url,
    text: item.text,
    note: item.note,
    tags: item.tags || [],
    author: item.author || {},
    media: item.media || {},
    itemType: item.itemType,
    sourceCreatedAt: item.sourceCreatedAt,
    updatedAt: item.updatedAt,
    similarity: item.similarity,
  };
}

function cleanText(value) {
  return String(value || '').trim();
}

function escapeMarkdownLinkText(value) {
  return cleanText(value).replaceAll('[', '\\[').replaceAll(']', '\\]');
}

function truncateText(value, maxLength = 220) {
  const text = cleanText(value).replace(/\s+/g, ' ');
  return text.length > maxLength ? `${text.slice(0, maxLength).trim()}...` : text;
}

function formatSourceDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function getAuthorLabel(author = {}) {
  const name = cleanText(author.name || author.displayName);
  const rawHandle = cleanText(author.handle || author.username);
  const handle = rawHandle ? `@${rawHandle.replace(/^@+/, '')}` : '';
  if (name && handle) return `${name} (${handle})`;
  return name || handle || 'Saved X post';
}

function getPostLinkLabel(post) {
  const author = getAuthorLabel(post?.author || {});
  const date = formatSourceDate(post?.sourceCreatedAt);
  return date ? `${author}, ${date}` : author;
}

export function buildSearchAnswer({ posts = [], resultSetUrl = '', meta = {} } = {}) {
  const resultCount = posts.length;
  if (resultCount === 0) {
    return 'I did not find strong saved X post matches for that search.';
  }

  const matchWord = resultCount === 1 ? 'match' : 'matches';
  const lines = [`I found ${resultCount} likely ${matchWord}:`, ''];

  posts.forEach((post, index) => {
    const label = escapeMarkdownLinkText(getPostLinkLabel(post));
    const url = cleanText(post?.url);
    const linkLine = url
      ? `${index + 1}. [${label}](${url})`
      : `${index + 1}. ${label} - No original X link is stored for this saved item.`;
    lines.push(linkLine);

    const excerpt = truncateText(post?.text || post?.title || post?.description || post?.note);
    if (excerpt) lines.push(`   ${excerpt}`);
  });

  if (resultSetUrl) {
    lines.push('', `View search results in socialmemory app: ${resultSetUrl}`);
  } else if (meta?.resultSetError) {
    lines.push('', `I could not create the socialmemory result-set link: ${meta.resultSetError}`);
  }

  return lines.join('\n');
}

export function textResult(payload) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(sanitizeForOutput(payload), null, 2),
      },
    ],
  };
}

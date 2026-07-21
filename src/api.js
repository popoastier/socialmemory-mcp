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
      const message = payload?.error || `Socialmemory request failed with status ${response.status}.`;
      const error = new Error(sanitizeText(message, [token]));
      error.status = response.status;
      error.code = sanitizeText(payload?.code || '', [token]).slice(0, 120);
      if (typeof payload?.retryable === 'boolean') error.retryable = payload.retryable;
      error.payload = safePayload;
      throw error;
    }
    return safePayload;
  } catch (error) {
    if (error?.status) throw error;
    const safeError = new Error(sanitizeText(error?.message || 'Socialmemory request failed.', [token]));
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
    title: item.title || '',
    description: item.description || '',
    attachedContext: item.attachedContext || {},
    provenance: item.provenance || {},
    evidence: item.evidence || {},
    searchExcerpt: item.searchExcerpt || item.excerpt || '',
    retrievedBy: item.retrievedBy || item.evidence?.foundBy || [],
  };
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

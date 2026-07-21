// Generated from packages/x-archive-core/src. Do not edit this copy directly.
const X_SNOWFLAKE_EPOCH_MS = 1288834974657n;

function validDateIso(value) {
  if (value === null || value === undefined || value === '') return '';
  const timestamp = typeof value === 'number' ? value : Date.parse(String(value));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '';
}

export function publicationTimeFromXPostId(sourceId) {
  const raw = String(sourceId || '').trim();
  if (!/^\d+$/.test(raw)) return null;
  try {
    const milliseconds = (BigInt(raw) >> 22n) + X_SNOWFLAKE_EPOCH_MS;
    const numericMilliseconds = Number(milliseconds);
    if (!Number.isSafeInteger(numericMilliseconds) || numericMilliseconds <= 0) return null;
    const publishedAt = validDateIso(numericMilliseconds);
    return publishedAt ? { publishedAt, publishedAtSource: 'x_post_id' } : null;
  } catch {
    return null;
  }
}

/**
 * Resolve X publication time without ever using import, insert, update, or
 * sync time as a substitute.
 */
export function resolvePublicationTime({ payloadCreatedAt, sourceId } = {}) {
  const payloadTime = validDateIso(payloadCreatedAt);
  if (payloadTime) {
    return { publishedAt: payloadTime, publishedAtSource: 'x_payload' };
  }
  return publicationTimeFromXPostId(sourceId)
    || { publishedAt: null, publishedAtSource: null };
}

export function summarizePublicationTimeCoverage(items = []) {
  const summary = { total: 0, dated: 0, undated: 0, coveragePercent: 0 };
  for (const item of Array.isArray(items) ? items : []) {
    summary.total += 1;
    if (validDateIso(item?.publishedAt || item?.published_at)) summary.dated += 1;
    else summary.undated += 1;
  }
  summary.coveragePercent = summary.total
    ? Number(((summary.dated / summary.total) * 100).toFixed(2))
    : 100;
  return summary;
}

export function clean(value, maxLength = 1000) {
  const text = String(value || '').trim();
  return text.length > maxLength ? text.slice(0, maxLength).trim() : text;
}

export function normalizeLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 10;
  return Math.min(Math.max(Math.floor(parsed), 1), 50);
}

export function normalizeCandidateLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 30;
  return Math.min(Math.max(Math.floor(parsed), 1), 50);
}

export function normalizeCandidateOffset(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(Math.max(Math.floor(parsed), 0), 149);
}

export function normalizeMode(value) {
  return ['keyword', 'meaning', 'hybrid'].includes(value) ? value : 'keyword';
}

export function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return Array.from(new Set(tags.map((tag) => clean(tag, 80)).filter(Boolean)));
}

export function normalizeSearchProbes(probes) {
  if (!Array.isArray(probes)) return [];
  return Array.from(new Set(probes.map((probe) => clean(probe, 160)).filter(Boolean))).slice(0, 8);
}

export function normalizeItemIds(ids, maxItems = Infinity) {
  if (!Array.isArray(ids)) return [];
  return Array.from(new Set(ids.map((id) => clean(id, 100)).filter(Boolean))).slice(0, maxItems);
}

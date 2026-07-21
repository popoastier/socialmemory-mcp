// Generated from packages/x-archive-core/src. Do not edit this copy directly.
export const SYNC_PROTOCOL_VERSION = 2;
export const SYNC_MODES = Object.freeze(['full', 'incremental']);
export const SYNC_SOURCES = Object.freeze(['bookmarks', 'likes', 'folders']);
export const SYNC_RUN_STATES = Object.freeze([
  'idle',
  'checking_x',
  'running',
  'paused_interrupted',
  'paused_rate_limited',
  'paused_safety_budget',
  'partial',
  'success',
  'error',
  'needs_x_sign_in',
  'cooldown',
]);
export const TERMINAL_SOURCE_REASONS = Object.freeze([
  'end_of_timeline',
  'known_source_boundary',
  'no_folders',
  'recent_folder_window',
]);
export const PAUSE_REASONS = Object.freeze(['interrupted', 'rate_limited', 'safety_budget']);

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function clean(value) {
  return String(value || '').trim();
}

function validateAgainstRules(input, rules) {
  const errors = [];
  if (!isPlainObject(input)) return { ok: false, errors: ['request must be an object'] };
  for (const [field, rule] of Object.entries(rules)) {
    const value = input[field];
    if (rule.required && (value === undefined || value === null || value === '')) {
      errors.push(`${field} is required`);
      continue;
    }
    if (value === undefined || value === null) continue;
    if (rule.type === 'string' && typeof value !== 'string') errors.push(`${field} must be a string`);
    if (rule.type === 'integer' && !Number.isInteger(value)) errors.push(`${field} must be an integer`);
    if (rule.type === 'boolean' && typeof value !== 'boolean') errors.push(`${field} must be a boolean`);
    if (rule.type === 'array' && !Array.isArray(value)) errors.push(`${field} must be an array`);
    if (rule.enum && !rule.enum.includes(value)) errors.push(`${field} has an unsupported value`);
    if (rule.min !== undefined && typeof value === 'number' && value < rule.min) errors.push(`${field} is below its minimum`);
    if (rule.max !== undefined && typeof value === 'number' && value > rule.max) errors.push(`${field} exceeds its maximum`);
  }
  return { ok: errors.length === 0, errors };
}

export const syncV2Schemas = Object.freeze({
  start: {
    protocolVersion: { required: true, type: 'integer', enum: [SYNC_PROTOCOL_VERSION] },
    mode: { required: true, type: 'string', enum: SYNC_MODES },
    clientVersion: { required: true, type: 'string' },
  },
  commitPage: {
    protocolVersion: { required: true, type: 'integer', enum: [SYNC_PROTOCOL_VERSION] },
    runId: { required: true, type: 'string' },
    source: { required: true, type: 'string', enum: SYNC_SOURCES },
    pageKey: { required: true, type: 'string' },
    cursorIn: { type: 'string' },
    cursorOut: { type: 'string' },
    reachedEnd: { required: true, type: 'boolean' },
    items: { required: true, type: 'array' },
  },
  commitFolders: {
    protocolVersion: { required: true, type: 'integer', enum: [SYNC_PROTOCOL_VERSION] },
    runId: { required: true, type: 'string' },
    folders: { required: true, type: 'array' },
  },
  pause: {
    protocolVersion: { required: true, type: 'integer', enum: [SYNC_PROTOCOL_VERSION] },
    runId: { required: true, type: 'string' },
    reason: { required: true, type: 'string', enum: PAUSE_REASONS },
    retryAfter: { type: 'string' },
    errorCode: { type: 'string' },
  },
  restartSource: {
    protocolVersion: { required: true, type: 'integer', enum: [SYNC_PROTOCOL_VERSION] },
    runId: { required: true, type: 'string' },
    source: { required: true, type: 'string', enum: SYNC_SOURCES },
    scopeId: { type: 'string' },
    errorCode: { type: 'string' },
  },
  pageCommitResponse: {
    committed: { required: true, type: 'boolean' },
    idempotentReplay: { required: true, type: 'boolean' },
    page: { required: true, type: 'integer', min: 1 },
    newUniqueItems: { required: true, type: 'integer', min: 0 },
    newForSource: { required: true, type: 'integer', min: 0 },
    updatedContent: { required: true, type: 'integer', min: 0 },
    knownForSource: { required: true, type: 'integer', min: 0 },
    invalidItems: { required: true, type: 'integer', min: 0 },
    nextCursorAccepted: { required: true, type: 'boolean' },
    sourceState: { required: true, type: 'string' },
    runState: { required: true, type: 'string', enum: SYNC_RUN_STATES },
  },
});

export function validateSyncV2(operation, input) {
  const rules = syncV2Schemas[operation];
  if (!rules) return { ok: false, errors: [`unsupported sync operation: ${clean(operation) || 'unknown'}`] };
  const result = validateAgainstRules(input, rules);
  if (operation === 'commitPage' && result.ok) {
    if (input.items.length > 100) result.errors.push('items cannot contain more than 100 posts');
    if (!input.reachedEnd && !clean(input.cursorOut)) result.errors.push('cursorOut is required until the source reaches its end');
    if (clean(input.cursorIn) && clean(input.cursorIn) === clean(input.cursorOut)) {
      result.errors.push('cursorOut must advance; a repeated cursor is not completion');
    }
    result.ok = result.errors.length === 0;
  }
  return result;
}

export function incrementalBoundaryState({ consecutiveKnownPages = 0, newForSource = 0, threshold = 2 } = {}) {
  const nextConsecutiveKnownPages = newForSource === 0 ? consecutiveKnownPages + 1 : 0;
  return {
    consecutiveKnownPages: nextConsecutiveKnownPages,
    reachedKnownSourceBoundary: nextConsecutiveKnownPages >= threshold,
  };
}

export function sourceCompletion({
  mode,
  source = '',
  reachedEnd,
  completionReason,
  consecutiveKnownPages = 0,
  pagesFetched = 0,
} = {}) {
  if (reachedEnd && completionReason === 'end_of_timeline') return { complete: true, reason: completionReason };
  if (mode === 'incremental' && completionReason === 'known_source_boundary' && consecutiveKnownPages >= 2) {
    return { complete: true, reason: completionReason };
  }
  if (mode === 'incremental'
    && source === 'folders'
    && completionReason === 'recent_folder_window'
    && pagesFetched >= 2
    && consecutiveKnownPages >= 2) {
    return { complete: true, reason: completionReason };
  }
  if (completionReason === 'no_folders') return { complete: true, reason: completionReason };
  return { complete: false, reason: null };
}

export function evaluateRunCompletion({ sources = [], pauseReason = '', hasError = false } = {}) {
  if (hasError) return { state: 'error', completionReason: null };
  if (pauseReason) {
    const state = PAUSE_REASONS.includes(pauseReason) ? `paused_${pauseReason}` : 'partial';
    return { state, completionReason: null };
  }
  if (!Array.isArray(sources) || sources.length === 0) return { state: 'running', completionReason: null };
  if (sources.some((source) => source?.state === 'error' || source?.state === 'partial')) {
    return { state: 'partial', completionReason: null };
  }
  const complete = sources.every((source) => TERMINAL_SOURCE_REASONS.includes(source?.completionReason));
  return complete
    ? { state: 'success', completionReason: 'all_sources_complete' }
    : { state: 'running', completionReason: null };
}

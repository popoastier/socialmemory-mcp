// Generated from packages/x-archive-core/src. Do not edit this copy directly.
import { buildSyncV2PageCommit, classifyXSyncError } from './sync-client.js';

const DEFAULT_MAX_PAGES = 3;
const DEFAULT_MAX_DURATION_MS = 20_000;
const MAX_CURSOR_RESTARTS = 1;
const MAX_RETRYABLE_ATTEMPTS = 3;
const COMMIT_PAUSE_MESSAGE = 'Socialmemory could not save this page. Your saved place is safe. Please try again later.';

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function clean(value, maximum = 500) {
  return String(value || '').trim().slice(0, maximum);
}

function boundedPositiveInteger(value, fallback, maximum) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, maximum);
}

function normalizedBudget(value) {
  if (value === Infinity) return Infinity;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return Infinity;
  return parsed;
}

function retryDelayMs(attempt, randomFn) {
  return Math.min(8_000, (2 ** (attempt - 1)) * 1_000)
    + Math.floor(Math.max(0, Number(randomFn()) || 0) * 500);
}

function isRetryableServerRequestError(error = {}) {
  if (typeof error?.retryable === 'boolean') return error.retryable;
  const status = Number(error?.status || 0);
  const code = clean(error?.code, 120).toLowerCase();
  return status === 408
    || status === 425
    || status === 429
    || status >= 500
    || code === 'network_error'
    || code === '57014';
}

async function commitPageWithRetry({ request, commit, delayFn, randomFn }) {
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_RETRYABLE_ATTEMPTS; attempt += 1) {
    try {
      return await request(commit);
    } catch (error) {
      lastError = error;
      if (!isRetryableServerRequestError(error) || attempt >= MAX_RETRYABLE_ATTEMPTS) throw error;
      await delayFn(retryDelayMs(attempt, randomFn));
    }
  }
  throw lastError;
}

function pausedStatus(runState) {
  const state = clean(runState, 60);
  return state.startsWith('paused_') ? state : 'paused_interrupted';
}

async function pause(request, runId, reason, details = {}) {
  const run = await request({
    action: 'pause',
    runId,
    reason,
    retryAfter: details.retryAfter || null,
    errorCode: details.errorCode || '',
    errorMessage: clean(details.errorMessage, 500),
  });
  return run;
}

async function blockSource(request, runId, work, details = {}) {
  return request({
    action: 'block_source',
    runId,
    source: work.source,
    scopeId: work.scopeId || '',
    retryAfter: details.retryAfter || null,
    errorCode: details.errorCode || '',
    errorMessage: clean(details.errorMessage, 500),
  });
}

/**
 * Runs a bounded, restart-safe piece of one sync. The server owns the cursor;
 * callers only provide X transport and durable local scheduling.
 */
export async function runSyncV2Slice({
  runId,
  request,
  fetchWork,
  maxPages = DEFAULT_MAX_PAGES,
  maxDurationMs = DEFAULT_MAX_DURATION_MS,
  xRequestBudget = Infinity,
  resume = true,
  delayFn = delay,
  nowFn = Date.now,
  randomFn = Math.random,
  onProgress = null,
  onCursorTrace = null,
} = {}) {
  if (!clean(runId) || typeof request !== 'function' || typeof fetchWork !== 'function') {
    throw new TypeError('Sync slice needs a run id, server request function, and X page fetcher.');
  }

  const pageLimit = boundedPositiveInteger(maxPages, DEFAULT_MAX_PAGES, 100);
  const durationLimit = boundedPositiveInteger(maxDurationMs, DEFAULT_MAX_DURATION_MS, 120_000);
  const requestBudget = normalizedBudget(xRequestBudget);
  const startedAt = nowFn();
  let pagesCommitted = 0;
  let xRequests = 0;
  let shouldResume = Boolean(resume);

  while (pagesCommitted < pageLimit && nowFn() - startedAt < durationLimit) {
    if (xRequests >= requestBudget) {
      const run = await pause(request, runId, 'safety_budget', {
        errorCode: 'x_request_safety_budget',
        errorMessage: 'Automatic X request safety budget reached. Continue the same sync when ready.',
      });
      return { status: 'paused_safety_budget', run, pagesCommitted, xRequests };
    }

    const work = await request({ action: 'next', runId, resume: shouldResume });
    shouldResume = false;
    if (!work?.available) {
      if (work?.readyToFinish) {
        const run = await request({ action: 'finish', runId });
        return { status: 'success', run, pagesCommitted, xRequests };
      }
      if (work?.paused) {
        return {
          status: pausedStatus(work.runState),
          retryAfter: work.retryAfter || '',
          pagesCommitted,
          xRequests,
        };
      }
      if (work?.blocked) {
        return {
          status: 'partial',
          resumable: work.resumable !== false,
          retryAfter: work.retryAfter || '',
          pagesCommitted,
          xRequests,
        };
      }
      return { status: 'in_progress', pagesCommitted, xRequests };
    }
    if (typeof onProgress === 'function') await onProgress({ type: 'work', work });

    let payload;
    let fetchError = null;
    for (let attempt = 1; attempt <= MAX_RETRYABLE_ATTEMPTS; attempt += 1) {
      if (xRequests >= requestBudget) break;
      xRequests += 1;
      try {
        const fetched = await fetchWork(work);
        payload = fetched?.payload || fetched;
        fetchError = null;
        break;
      } catch (error) {
        fetchError = error;
        const classification = classifyXSyncError(error);
        if (classification.kind !== 'retryable' || attempt >= MAX_RETRYABLE_ATTEMPTS) break;
        await delayFn(retryDelayMs(attempt, randomFn));
      }
    }

    if (fetchError) {
      const classification = classifyXSyncError(fetchError);
      if (classification.kind === 'cursor_stalled') {
        if (Number(work.cursorRestartCount || 0) < MAX_CURSOR_RESTARTS) {
          await request({
            action: 'restart_source',
            runId,
            source: work.source,
            scopeId: work.scopeId || '',
            errorCode: classification.errorCode,
          });
          continue;
        }
        await blockSource(request, runId, work, {
          errorCode: 'x_cursor_restart_limit',
          errorMessage: 'X returned the same timeline cursor after one safe restart. This source was stopped to avoid a request loop.',
        });
        continue;
      }
      if (classification.kind === 'cursor_expired') {
        if (Number(work.cursorRestartCount || 0) >= MAX_CURSOR_RESTARTS) {
          await blockSource(request, runId, work, {
            errorCode: 'x_cursor_restart_limit',
            errorMessage: 'X repeatedly rejected this source cursor. Other sources can continue while this saved place remains resumable.',
          });
          continue;
        }
        await request({
          action: 'restart_source',
          runId,
          source: work.source,
          scopeId: work.scopeId || '',
          errorCode: classification.errorCode,
        });
        continue;
      }
      if (classification.kind === 'rate_limited') {
        const run = await pause(request, runId, 'rate_limited', {
          retryAfter: classification.retryAfter || null,
          errorCode: classification.errorCode,
          errorMessage: 'X asked socialmemory to wait before continuing.',
        });
        return {
          status: 'paused_rate_limited',
          run,
          retryAfter: classification.retryAfter,
          pagesCommitted,
          xRequests,
          errorCode: classification.errorCode,
        };
      }
      if (classification.kind === 'signed_out') {
        const run = await pause(request, runId, 'interrupted', {
          errorCode: classification.errorCode,
          errorMessage: 'The selected X browser session is no longer signed in.',
        });
        return {
          status: 'needs_x_sign_in',
          run,
          pagesCommitted,
          xRequests,
          errorCode: classification.errorCode,
        };
      }
      if (classification.kind === 'session_changed') {
        const run = await pause(request, runId, 'interrupted', {
          errorCode: classification.errorCode,
          errorMessage: 'The signed-in X account changed before the next page. The saved cursor was not used on the new account.',
        });
        return {
          status: 'paused_interrupted',
          run,
          pagesCommitted,
          xRequests,
          errorCode: classification.errorCode,
        };
      }
      if (classification.kind === 'retryable') {
        const run = await pause(request, runId, 'interrupted', {
          errorCode: classification.errorCode,
          errorMessage: 'X is temporarily unavailable. The saved cursor can be continued later.',
        });
        return {
          status: 'paused_interrupted',
          run,
          pagesCommitted,
          xRequests,
          errorCode: classification.errorCode,
        };
      }
      const run = await request({
        action: 'fail',
        runId,
        source: work.source,
        scopeId: work.scopeId || '',
        errorCode: classification.errorCode,
        errorMessage: 'X returned a response that this sync source could not safely continue.',
      });
      return { status: 'partial', resumable: false, run, pagesCommitted, xRequests };
    }

    let commit;
    try {
      commit = buildSyncV2PageCommit({
        work: { ...work, runId },
        payload,
        folder: work.folder || null,
        cursorTrace: onCursorTrace,
      });
    } catch (error) {
      const classification = classifyXSyncError(error);
      if (classification.kind === 'cursor_stalled') {
        if (error?.repeatedPageProof) {
          const confirmation = await request({
            action: 'complete_repeated_page',
            runId,
            ...error.repeatedPageProof,
          });
          if (confirmation?.confirmed) continue;
        }
        if (Number(work.cursorRestartCount || 0) < MAX_CURSOR_RESTARTS) {
          await request({
            action: 'restart_source',
            runId,
            source: work.source,
            scopeId: work.scopeId || '',
            errorCode: classification.errorCode,
          });
          continue;
        }
        await blockSource(request, runId, work, {
          errorCode: 'x_cursor_restart_limit',
          errorMessage: 'X returned the same timeline cursor after one safe restart. This source was stopped to avoid a request loop.',
        });
        continue;
      }
      if (classification.kind === 'source_blocked') {
        await blockSource(request, runId, work, {
          errorCode: classification.errorCode,
          errorMessage: 'X returned an unrecognized page shape. This source can continue safely after X responds normally.',
        });
        continue;
      }
      if (classification.kind === 'cursor_expired') {
        if (Number(work.cursorRestartCount || 0) >= MAX_CURSOR_RESTARTS) {
          await blockSource(request, runId, work, {
            errorCode: 'x_cursor_restart_limit',
            errorMessage: 'X repeatedly rejected this source cursor. Other sources can continue while this saved place remains resumable.',
          });
          continue;
        }
        await request({
          action: 'restart_source',
          runId,
          source: work.source,
          scopeId: work.scopeId || '',
          errorCode: classification.errorCode,
        });
        continue;
      }
      const run = await request({
        action: 'fail',
        runId,
        source: work.source,
        scopeId: work.scopeId || '',
        errorCode: classification.errorCode || clean(error?.code, 120),
        errorMessage: 'X returned an unrecognized page shape, so this source was not marked complete.',
      });
      return { status: 'partial', resumable: false, run, pagesCommitted, xRequests };
    }
    let commitResult;
    try {
      commitResult = await commitPageWithRetry({ request, commit, delayFn, randomFn });
    } catch (error) {
      const errorCode = clean(error?.code, 120) || 'SYNC_PAGE_COMMIT_FAILED';
      const run = await pause(request, runId, 'interrupted', {
        errorCode,
        errorMessage: COMMIT_PAUSE_MESSAGE,
      }).catch(() => null);
      return {
        status: 'paused_interrupted',
        run,
        pagesCommitted,
        xRequests,
        errorCode,
        errorMessage: COMMIT_PAUSE_MESSAGE,
      };
    }
    pagesCommitted += 1;
    if (typeof onProgress === 'function') {
      await onProgress({ type: 'commit', work, commit, result: commitResult });
    }

    if (pagesCommitted < pageLimit && nowFn() - startedAt < durationLimit) {
      const jitter = Math.floor(Math.max(0, Number(randomFn()) || 0) * 350);
      await delayFn(650 + jitter);
    }
  }

  return { status: 'in_progress', pagesCommitted, xRequests };
}

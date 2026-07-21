// Generated from packages/x-archive-core/src. Do not edit this copy directly.
function clean(value, maximum = 160) {
  return String(value || '').trim().slice(0, maximum);
}

function action(kind, label, href = '', operation = '') {
  return {
    kind,
    label,
    ...(href ? { href } : {}),
    ...(operation ? { operation } : {}),
  };
}

function presentation({
  key,
  tone,
  title,
  body,
  primaryAction = null,
  secondaryAction = null,
  retryAt = '',
} = {}) {
  return {
    key,
    tone,
    title,
    body,
    primaryAction,
    secondaryAction,
    retryAt: clean(retryAt, 100),
  };
}

export function getSyncRunState(input = {}) {
  return clean(input?.state || input?.status || input?.latestRun?.state || input?.latestRun?.status, 60).toLowerCase();
}

export function getSyncErrorCode(input = {}) {
  const direct = clean(input?.errorCode || input?.lastErrorCode, 120);
  if (direct) return direct;
  const latestRun = input?.latestRun && typeof input.latestRun === 'object' ? input.latestRun : input;
  const runCode = clean(latestRun?.errorCode || latestRun?.lastErrorCode, 120);
  if (runCode) return runCode;
  const sources = Array.isArray(latestRun?.sources) ? latestRun.sources : [];
  return clean(
    sources.find((source) => clean(source?.lastErrorCode, 120))?.lastErrorCode,
    120,
  );
}

function automaticRetry(input, body) {
  return presentation({
    key: 'automatic_retry',
    tone: 'warning',
    title: 'Sync will continue automatically',
    body,
    retryAt: input?.retryAfter || input?.autoRetryAt || input?.latestRun?.retryAfter,
  });
}

function retryRequired(body) {
  return presentation({
    key: 'retry_required',
    tone: 'warning',
    title: 'Sync needs another try',
    body,
    primaryAction: action('sync', 'Try Again', '', 'continue'),
  });
}

/**
 * Converts internal sync state into the complete user-facing contract used by
 * the extension popup, library, and settings. Technical errors deliberately
 * influence the selected state but are never copied into the visible text.
 */
export function getSyncPresentation(input = {}) {
  const state = getSyncRunState(input);
  const errorCode = getSyncErrorCode(input).toLowerCase();
  const recoveryState = clean(input?.recoveryState, 40).toLowerCase();
  const blockedReason = clean(input?.blockedReason, 60).toLowerCase();

  if (input?.accessBlocked) {
    return presentation({
      key: 'access_required',
      tone: 'error',
      title: 'Chrome Sync needs active socialmemory access',
      body: 'Open your plan settings to restore access. Your existing library is still available.',
      primaryAction: action('manage_access', 'Open Plan Settings'),
    });
  }

  if (input?.needsReconnect) {
    return presentation({
      key: 'reconnect',
      tone: 'warning',
      title: 'Reconnect Chrome Sync',
      body: 'This browser connection has expired. Click Reconnect to connect it to your socialmemory account again.',
      primaryAction: action('reconnect', 'Reconnect'),
    });
  }

  if (input?.supported === false) {
    return presentation({
      key: 'unsupported_browser',
      tone: 'warning',
      title: 'Open socialmemory in desktop Chrome to sync',
      body: 'You can keep using your library here. Syncing requires desktop Chrome with the socialmemory extension.',
      primaryAction: action('agent_access', 'Open Agent Access'),
    });
  }

  if (input?.statusUnavailable) {
    return presentation({
      key: 'status_unavailable',
      tone: 'warning',
      title: 'Sync status is temporarily unavailable',
      body: 'You do not need to do anything. socialmemory will check again automatically; your existing library is safe.',
    });
  }

  if (input?.pending || input?.statusLoading) {
    return presentation({
      key: 'checking_status',
      tone: 'info',
      title: 'Checking Chrome Sync',
      body: 'No action is needed. This status will update as soon as the check finishes.',
    });
  }

  if (input?.unconfirmed) {
    return presentation({
      key: 'extension_unconfirmed',
      tone: 'warning',
      title: 'Chrome could not confirm the extension',
      body: 'Click Check Again. If Chrome still cannot detect the extension, reconnect it from Chrome Sync settings.',
      primaryAction: action('check', 'Check Again'),
    });
  }

  if (input?.installed === false) {
    return presentation({
      key: 'extension_missing',
      tone: 'warning',
      title: 'Set up Chrome Sync',
      body: 'Install and connect the socialmemory extension to sync your X likes and bookmarks from this browser.',
      primaryAction: action('setup', 'Set Up Chrome Sync'),
    });
  }

  if (input?.installed && input?.connected === false) {
    return presentation({
      key: 'extension_disconnected',
      tone: 'warning',
      title: 'Connect this extension to socialmemory',
      body: 'Click Connect to link this browser to your socialmemory account. Your existing library will not be changed.',
      primaryAction: action('reconnect', 'Connect'),
    });
  }

  if (state === 'needs_x_sign_in' || errorCode === 'x_signed_out' || (input?.installed && input?.connected && input?.xSignedIn === false)) {
    return presentation({
      key: 'x_sign_in',
      tone: 'warning',
      title: 'Sign in to X to continue',
      body: 'Click Open X and sign in. When you return, socialmemory will check again automatically. Your saved progress will be kept.',
      primaryAction: action('open_x', 'Open X', 'https://x.com'),
    });
  }

  if (input?.syncing || state === 'checking_x' || state === 'running') {
    return presentation({
      key: 'running',
      tone: 'info',
      title: 'Syncing your latest likes and bookmarks',
      body: 'You can keep using your library while new posts are added.',
    });
  }

  if (blockedReason === 'cooldown' || state === 'cooldown') {
    return presentation({
      key: 'cooldown',
      tone: 'info',
      title: 'Your library was refreshed recently',
      body: 'No action is needed. Sync will be available again after the short wait that protects your X account.',
      retryAt: input?.cooldownUntil,
    });
  }

  if (blockedReason === 'in_progress') {
    return presentation({
      key: 'already_running',
      tone: 'info',
      title: 'Sync is already running',
      body: 'No action is needed. This status will update as the current sync continues.',
    });
  }

  if (['success', 'complete', 'completed'].includes(state)) {
    const added = Math.max(0, Number(input?.addedItems ?? input?.newUniqueItems ?? input?.latestRun?.newUniqueItems ?? 0));
    return presentation({
      key: 'complete',
      tone: 'success',
      title: added > 0
        ? `Added ${added.toLocaleString('en-US')} new ${added === 1 ? 'post' : 'posts'}`
        : 'Your library is up to date',
      body: 'Sync finished successfully.',
      primaryAction: action('sync', 'Sync Again', '', 'start'),
    });
  }

  if (state === 'paused_rate_limited') {
    const retryAt = clean(
      input?.retryAfter || input?.autoRetryAt || input?.latestRun?.retryAfter,
      100,
    );
    if (recoveryState === 'scheduled' || retryAt) {
      return presentation({
        ...automaticRetry(input, 'X temporarily paused requests. You do not need to click anything; socialmemory will continue automatically as soon as X allows it.'),
        key: 'waiting_for_x',
      });
    }
    return retryRequired('X has paused this sync several times. Your library and saved progress are safe. Wait a few minutes, then click Try Again to continue from the saved place.');
  }

  if (state === 'paused_safety_budget') {
    return presentation({
      key: 'safety_pause',
      tone: 'warning',
      title: 'Sync paused to protect your X account',
      body: 'socialmemory reached this run\'s request safety limit. Click Continue Sync when you are ready; it will resume from the saved place.',
      primaryAction: action('sync', 'Continue Sync', '', 'continue'),
    });
  }

  if (errorCode === 'x_session_changed') {
    return presentation({
      key: 'x_account_switch',
      tone: 'warning',
      title: 'Switch back to the X account that started this sync',
      body: 'Click Open X and switch back to the account that started this sync. When you return, socialmemory will check again automatically. Your saved progress is safe.',
      primaryAction: action('open_x', 'Open X', 'https://x.com'),
    });
  }

  if (errorCode === 'local_checkpoint_missing') {
    return presentation({
      key: 'safe_restart_required',
      tone: 'warning',
      title: 'Chrome Sync needs a safe restart',
      body: 'This extension cannot verify an older unfinished sync after being reinstalled. Open Chrome Sync settings and use Full resync to start safely from newest. Your existing library is unchanged.',
      primaryAction: action('settings', 'Open Chrome Sync Settings'),
    });
  }

  const isRepeatedPage = errorCode === 'x_cursor_did_not_advance';
  const isRejectedSavedPlace = errorCode === 'x_cursor_restart_limit';
  const isTemporaryTechnicalFailure = isRepeatedPage
    || isRejectedSavedPlace
    || errorCode === 'x_temporarily_unavailable'
    || errorCode === 'sync_page_commit_failed'
    || errorCode === 'network_error';
  if (state.startsWith('paused_') && recoveryState === 'scheduled' && isTemporaryTechnicalFailure) {
    return automaticRetry(
      input,
      isRepeatedPage
        ? 'X sent the same page twice, so socialmemory stopped to avoid duplicate requests. You do not need to do anything; socialmemory will try again automatically in a few minutes.'
        : isRejectedSavedPlace
          ? 'X could not continue from the saved place, so socialmemory stopped before making repeated requests. You do not need to do anything; socialmemory will try again automatically in a few minutes.'
        : 'A temporary connection problem paused this sync. You do not need to do anything; socialmemory will try again automatically in a few minutes.',
    );
  }

  if (state.startsWith('paused_') && isRepeatedPage) {
    return retryRequired('socialmemory tried again, but X sent the same page again. Your library and saved progress are safe. Wait a few minutes, then click Try Again.');
  }

  if (state.startsWith('paused_') && errorCode === 'x_cursor_restart_limit') {
    return retryRequired('X would not accept the saved page position after socialmemory restarted safely from the newest posts. Your library and saved progress are safe. Wait a few minutes, then click Try Again.');
  }

  if (state.startsWith('paused_') && isTemporaryTechnicalFailure) {
    return retryRequired('socialmemory tried again, but the temporary problem is still happening. Your existing library and saved progress are safe. Wait a few minutes, then click Try Again.');
  }

  if (state.startsWith('paused_')) {
    return retryRequired('The sync stopped before it finished, but your existing library and saved progress are safe. Click Try Again to continue from the saved place.');
  }

  if (state === 'partial' || input?.partial) {
    const stale = Boolean(input?.metadata?.stale);
    const canContinue = input?.continuationAvailable === true
      || input?.resumable === true
      || input?.latestRun?.resumable === true;
    return presentation({
      key: 'partial',
      tone: 'warning',
      title: stale ? 'Sync stopped before finishing' : 'Some posts synced, but the sync did not finish',
      body: canContinue
        ? 'Some likes, bookmarks, or bookmark folders could not finish syncing. Your existing library and saved progress are safe. Wait a few minutes, then click Try Again to continue from the saved place.'
        : 'Some likes, bookmarks, or bookmark folders could not finish syncing. Your existing library is safe. Click Try Again to start a new incremental check.',
      primaryAction: action('sync', 'Try Again', '', canContinue ? 'continue' : 'start'),
    });
  }

  if (state === 'error' || input?.error) {
    return presentation({
      key: 'failed',
      tone: 'error',
      title: 'Sync could not start',
      body: 'Your existing library is safe. Open Chrome Sync settings and follow the action shown there.',
      primaryAction: action('settings', 'Open Chrome Sync Settings'),
    });
  }

  return presentation({
    key: 'ready',
    tone: 'success',
    title: 'Ready to sync',
    body: 'Click Sync Now to add your latest X likes and bookmarks.',
    primaryAction: action('sync', 'Sync Now', '', 'start'),
  });
}

export function syncPresentationCanStart(presentationValue) {
  return presentationValue?.primaryAction?.kind === 'sync';
}

export function getSyncActionOperation(presentationValue) {
  if (presentationValue?.primaryAction?.kind !== 'sync') return '';
  return clean(presentationValue.primaryAction.operation || 'start', 20).toLowerCase();
}

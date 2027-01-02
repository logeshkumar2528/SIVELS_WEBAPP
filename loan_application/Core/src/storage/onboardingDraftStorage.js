const DB_NAME = 'sivels-onboarding-drafts';
const DB_VERSION = 1;
const DRAFT_STORE = 'drafts';
const MIGRATION_LOCK = 'legacy-v9-migration';
const LEGACY_PREFIX = 'sivels-rm-onboarding-drafts-v9:';

function hasIndexedDb() {
  return typeof indexedDB !== 'undefined';
}

function deadlineFrom(timeoutMs) {
  return Date.now() + Math.max(250, Number(timeoutMs) || 2500);
}

function assertWithinDeadline(deadline) {
  if (Date.now() >= deadline) throw new Error('Onboarding draft storage recovery timed out.');
}

function openDatabase(deadline) {
  if (!hasIndexedDb()) return Promise.reject(new Error('IndexedDB is unavailable in this browser.'));
  assertWithinDeadline(deadline);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    const remaining = Math.max(1, deadline - Date.now());
    const timer = setTimeout(() => reject(new Error('IndexedDB opening timed out.')), remaining);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DRAFT_STORE)) {
        db.createObjectStore(DRAFT_STORE, { keyPath: 'sourceKey' });
      }
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error || new Error('Unable to open IndexedDB for onboarding drafts.'));
    };
    request.onblocked = () => {
      clearTimeout(timer);
      reject(new Error('IndexedDB is blocked by another browser context.'));
    };
  });
}

function runTransaction(db, mode, operation, deadline) {
  assertWithinDeadline(deadline);
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(DRAFT_STORE, mode);
    const store = transaction.objectStore(DRAFT_STORE);
    const timer = setTimeout(() => {
      try { transaction.abort(); } catch {}
      reject(new Error('IndexedDB draft transaction timed out.'));
    }, Math.max(1, deadline - Date.now()));
    let result;
    let failed = false;

    transaction.oncomplete = () => {
      clearTimeout(timer);
      if (!failed) resolve(result);
    };
    transaction.onerror = () => {
      clearTimeout(timer);
      failed = true;
      reject(transaction.error || new Error('IndexedDB draft transaction failed.'));
    };
    transaction.onabort = () => {
      clearTimeout(timer);
      failed = true;
      reject(transaction.error || new Error('IndexedDB draft transaction was aborted.'));
    };

    try {
      const operationResult = operation(store);
      if (operationResult && typeof operationResult === 'object' && 'onsuccess' in operationResult) {
        operationResult.onsuccess = () => {
          result = operationResult.result;
        };
      } else {
        result = operationResult;
      }
    } catch (error) {
      failed = true;
      try { transaction.abort(); } catch {}
      reject(error);
    }
  });
}

async function withExclusiveMigrationLock(work, deadline) {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    return { skipped: true, reason: 'Exclusive browser migration locking is unavailable.' };
  }

  let completed = false;
  const result = await navigator.locks.request(
    MIGRATION_LOCK,
    { mode: 'exclusive', ifAvailable: true },
    async (lock) => {
      if (!lock) return { skipped: true, reason: 'Another tab is migrating onboarding drafts.' };
      assertWithinDeadline(deadline);
      completed = true;
      return work(deadline);
    },
  );
  return completed ? result : (result || { skipped: true, reason: 'Migration lock was not acquired.' });
}

function listLegacyKeys() {
  const keys = [];
  if (typeof localStorage === 'undefined') return keys;
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key && key.startsWith(LEGACY_PREFIX)) keys.push(key);
  }
  return keys;
}

function isScopedLegacyKey(key) {
  const suffix = key.slice(LEGACY_PREFIX.length);
  const parts = suffix.split(':');
  return parts.length === 2 && Boolean(parts[0].trim()) && Boolean(parts[1].trim());
}

async function migrateKey(db, sourceKey, deadline) {
  assertWithinDeadline(deadline);
  const sourceRaw = localStorage.getItem(sourceKey);
  if (sourceRaw === null) return { sourceKey, skipped: true, reason: 'Source disappeared.' };

  let payload;
  try {
    payload = JSON.parse(sourceRaw);
  } catch (error) {
    return { sourceKey, skipped: true, reason: 'Source JSON is invalid.', error };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { sourceKey, skipped: true, reason: 'Source draft shape is not an application map.' };
  }

  const record = {
    sourceKey,
    schemaVersion: 1,
    sourceRaw,
    payload,
    migratedAt: new Date().toISOString(),
  };
  await runTransaction(db, 'readwrite', (store) => store.put(record), deadline);
  const verified = await runTransaction(db, 'readonly', (store) => {
    return store.get(sourceKey);
  }, deadline);

  if (!verified || verified.sourceRaw !== sourceRaw) {
    return { sourceKey, skipped: true, reason: 'IndexedDB read-back verification failed.' };
  }
  assertWithinDeadline(deadline);

  // There is no atomic compare-and-delete operation for localStorage. The
  // exclusive Web Lock plus this final exact re-read is the safety boundary.
  // Any source change leaves the original value intact.
  if (localStorage.getItem(sourceKey) !== sourceRaw) {
    return { sourceKey, skipped: true, reason: 'Source changed during migration.' };
  }
  localStorage.removeItem(sourceKey);
  if (localStorage.getItem(sourceKey) !== null) {
    return { sourceKey, skipped: true, reason: 'Migrated source could not be released.' };
  }
  return { sourceKey, migrated: true };
}

export async function migrateLegacyOnboardingDrafts({ timeoutMs = 2500 } = {}) {
  const deadline = deadlineFrom(timeoutMs);
  if (typeof localStorage === 'undefined') return { migrated: 0, skipped: true, reason: 'localStorage is unavailable.' };
  const keys = listLegacyKeys().filter(isScopedLegacyKey);
  if (keys.length === 0) return { migrated: 0, skipped: false, reason: 'No scoped v9 drafts found.' };

  try {
    return await withExclusiveMigrationLock(async (lockDeadline) => {
      const db = await openDatabase(lockDeadline);
      try {
        const results = [];
        for (const key of keys) results.push(await migrateKey(db, key, lockDeadline));
        const skipped = results.filter((item) => !item.migrated);
        return {
          migrated: results.filter((item) => item.migrated).length,
          results,
          failed: skipped.length > 0,
          ...(skipped.length > 0
            ? { error: new Error(`Some onboarding drafts were retained: ${skipped.map((item) => `${item.sourceKey}: ${item.reason}`).join('; ')}`) }
            : {}),
        };
      } finally {
        db.close();
      }
    }, deadline);
  } catch (error) {
    return { migrated: 0, failed: true, error };
  }
}

export async function readOnboardingDraftScope(sourceKey, { timeoutMs = 2500 } = {}) {
  const deadline = deadlineFrom(timeoutMs);
  try {
    const db = await openDatabase(deadline);
    try {
      const record = await runTransaction(db, 'readonly', (store) => store.get(sourceKey), deadline);
      return { available: true, found: Boolean(record), payload: record?.payload || null };
    } finally {
      db.close();
    }
  } catch (error) {
    return { available: false, found: false, payload: null, error };
  }
}

export async function writeOnboardingDraftScope(sourceKey, payload, { timeoutMs = 2500 } = {}) {
  const deadline = deadlineFrom(timeoutMs);
  try {
    const db = await openDatabase(deadline);
    try {
      await runTransaction(db, 'readwrite', (store) => store.put({
        sourceKey,
        schemaVersion: 1,
        payload,
        updatedAt: new Date().toISOString(),
      }), deadline);
      const verified = await runTransaction(db, 'readonly', (store) => store.get(sourceKey), deadline);
      if (!verified || JSON.stringify(verified.payload) !== JSON.stringify(payload)) {
        throw new Error('IndexedDB onboarding draft read-back verification failed.');
      }
      return { available: true, verified: true };
    } finally {
      db.close();
    }
  } catch (error) {
    return { available: false, verified: false, error };
  }
}

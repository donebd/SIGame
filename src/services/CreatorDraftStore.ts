import type { GeneratedPack } from './ai/types';

const legacyKey = 'si_creator_last_pack';
let connection: Promise<IDBDatabase> | undefined;

function openStore(): Promise<IDBDatabase> {
  return connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('sigame-creator', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// IndexedDB structured cloning keeps File data and shared references in originalFiles.
export async function saveDraft(pack: GeneratedPack): Promise<void> {
  const db = await openStore();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('drafts', 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore('drafts').put(pack, 'last');
  });
  localStorage.removeItem(legacyKey);
}

export function migrateLegacyDraft(json: string): GeneratedPack {
  const pack: GeneratedPack = JSON.parse(json);
  for (const round of pack.rounds) {
    for (const theme of round.themes) {
      for (const q of theme.questions) {
        if (q.localFile || q.localAnswerFile || Object.keys(q.originalFiles ?? {}).length) {
          q.missingAttachment = true;
        }
        delete q.localFile;
        delete q.localAnswerFile;
        delete q.originalFiles;
      }
    }
  }
  return pack;
}

export async function loadDraft(): Promise<GeneratedPack | undefined> {
  const legacy = localStorage.getItem(legacyKey);
  try {
    const db = await openStore();
    const saved = await new Promise<GeneratedPack | undefined>((resolve, reject) => {
      const request = db.transaction('drafts').objectStore('drafts').get('last');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (saved) return saved;
  } catch (err) {
    if (!legacy) throw err;
  }
  return legacy ? migrateLegacyDraft(legacy) : undefined;
}

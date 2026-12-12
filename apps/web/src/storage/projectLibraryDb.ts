export const LIBRARY_DB_NAME = 'web-motion-studio-v1';
export const LIBRARY_DB_VERSION = 1;

const STORE_PROJECTS = 'projects';
const STORE_MEDIA_BLOBS = 'mediaBlobs';
const STORE_FONTS = 'fonts';
const INDEX_MEDIA_BY_PROJECT = 'byProject';

export interface SavedProjectRecord {
  id: string;
  title: string;
  fileName: string;
  xml: string;
  width: number;
  height: number;
  fps: number;
  totalTime: number;
  layerCount: number;
  mediaCount: number;
  thumbnailDataUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SavedMediaBlobRecord {
  key: string; // `${projectId}::${uri}`
  projectId: string;
  uri: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  updatedAt: number;
}

export interface SavedFontRecord {
  id: string;
  name: string; // Clean font family name (e.g. "Montserrat-Bold")
  fileName: string; // Original filename (e.g. "Montserrat-Bold.ttf")
  amFontUri: string; // `imported?name=${fileName}`
  data: ArrayBuffer;
  sizeBytes: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// In-Memory Fallback Store (Node / SSR / Private Browsing Fallback)
// ---------------------------------------------------------------------------

const memoryProjects = new Map<string, SavedProjectRecord>();
const memoryMediaBlobs = new Map<string, SavedMediaBlobRecord>();
const memoryFonts = new Map<string, SavedFontRecord>();

let idSequence = 0;
let dbPromise: Promise<IDBDatabase> | null = null;
let idbUnavailableForSession = false;

function cloneProjectRecord(record: SavedProjectRecord): SavedProjectRecord {
  return { ...record };
}

function cloneMediaBlobRecord(record: SavedMediaBlobRecord): SavedMediaBlobRecord {
  return { ...record };
}

function cloneFontRecord(record: SavedFontRecord): SavedFontRecord {
  return {
    ...record,
    data: record.data.slice(0),
  };
}

function sortByUpdatedDesc<T extends { id?: string; key?: string; updatedAt: number }>(
  items: T[],
): T[] {
  return items.sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt - a.updatedAt;
    }
    const idA = a.id ?? a.key ?? '';
    const idB = b.id ?? b.key ?? '';
    return idA.localeCompare(idB);
  });
}

function inferMimeTypeFromFileName(fileName: string): string {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.flac')) return 'audio/flac';
  return 'application/octet-stream';
}

function sanitizeFileName(rawName: string): string {
  const trimmed = rawName.trim();
  const segments = trimmed.split(/[\\/]/);
  const base = segments[segments.length - 1]?.trim() ?? '';
  return base.length > 0 ? base : 'CustomFont.ttf';
}

export function extractFontFamilyName(fileName: string): string {
  const cleanFileName = sanitizeFileName(fileName);
  const stripped = cleanFileName.replace(/\.(ttf|otf|woff2?|ttc|eot)$/i, '');
  const trimmed = stripped.trim();
  return trimmed.length > 0 ? trimmed : 'CustomFont';
}

export function makeMediaBlobKey(projectId: string, uri: string): string {
  return `${projectId}::${uri}`;
}

// ---------------------------------------------------------------------------
// Public Utilities
// ---------------------------------------------------------------------------

export function generateLibraryId(prefix = 'item'): string {
  const safePrefix = prefix.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'item';
  idSequence += 1;

  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${safePrefix}_${globalThis.crypto.randomUUID()}`;
  }

  const timePart = Date.now().toString(36);
  const seqPart = idSequence.toString(36);
  const randPart = Math.random().toString(36).slice(2, 10);
  return `${safePrefix}_${timePart}_${seqPart}_${randPart}`;
}

export function isLibraryPersistenceAvailable(): boolean {
  return (
    !idbUnavailableForSession &&
    typeof indexedDB !== 'undefined' &&
    indexedDB !== null &&
    typeof indexedDB.open === 'function'
  );
}

export function clearLibraryMemoryStoreForTests(): void {
  memoryProjects.clear();
  memoryMediaBlobs.clear();
  memoryFonts.clear();
  idSequence = 0;
  dbPromise = null;
  idbUnavailableForSession = false;
}

// ---------------------------------------------------------------------------
// IndexedDB Connection & Transaction Helpers
// ---------------------------------------------------------------------------

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function deleteProjectMediaWithinStore(mediaStore: IDBObjectStore, projectId: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const index = mediaStore.index(INDEX_MEDIA_BY_PROJECT);
    const range = IDBKeyRange.only(projectId);
    const cursorReq = index.openKeyCursor(range);

    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        resolve();
        return;
      }
      mediaStore.delete(cursor.primaryKey);
      cursor.continue();
    };

    cursorReq.onerror = () => {
      reject(cursorReq.error ?? new Error('Failed iterating project media blobs'));
    };
  });
}

async function openLibraryDb(): Promise<IDBDatabase | null> {
  if (!isLibraryPersistenceAvailable()) {
    return null;
  }

  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(LIBRARY_DB_NAME, LIBRARY_DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains(STORE_MEDIA_BLOBS)) {
          const mediaStore = db.createObjectStore(STORE_MEDIA_BLOBS, { keyPath: 'key' });
          mediaStore.createIndex(INDEX_MEDIA_BY_PROJECT, 'projectId', { unique: false });
        } else if (request.transaction) {
          const mediaStore = request.transaction.objectStore(STORE_MEDIA_BLOBS);
          if (!mediaStore.indexNames.contains(INDEX_MEDIA_BY_PROJECT)) {
            mediaStore.createIndex(INDEX_MEDIA_BY_PROJECT, 'projectId', { unique: false });
          }
        }

        if (!db.objectStoreNames.contains(STORE_FONTS)) {
          db.createObjectStore(STORE_FONTS, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        reject(request.error ?? new Error('Failed to open IndexedDB library'));
      };

      request.onblocked = () => {
        reject(new Error('IndexedDB library open request was blocked'));
      };
    });
  }

  try {
    return await dbPromise;
  } catch {
    dbPromise = null;
    idbUnavailableForSession = true;
    return null;
  }
}

// ---------------------------------------------------------------------------
// Projects Store API
// ---------------------------------------------------------------------------

export async function listSavedProjects(): Promise<SavedProjectRecord[]> {
  const db = await openLibraryDb();
  if (!db) {
    const items = Array.from(memoryProjects.values(), cloneProjectRecord);
    return sortByUpdatedDesc(items);
  }

  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const store = tx.objectStore(STORE_PROJECTS);
  const records = (await requestToPromise(store.getAll())) as SavedProjectRecord[];
  return sortByUpdatedDesc(records);
}

export async function getSavedProject(id: string): Promise<SavedProjectRecord | null> {
  const db = await openLibraryDb();
  if (!db) {
    const found = memoryProjects.get(id);
    return found ? cloneProjectRecord(found) : null;
  }

  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const store = tx.objectStore(STORE_PROJECTS);
  const found = (await requestToPromise(store.get(id))) as SavedProjectRecord | undefined;
  return found ?? null;
}

export async function saveProjectRecord(record: SavedProjectRecord): Promise<void> {
  const db = await openLibraryDb();
  if (!db) {
    memoryProjects.set(record.id, cloneProjectRecord(record));
    return;
  }

  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore(STORE_PROJECTS);
  store.put(record);
  await done;
}

export async function deleteSavedProject(id: string): Promise<void> {
  const db = await openLibraryDb();
  if (!db) {
    memoryProjects.delete(id);
    for (const [key, blobRecord] of memoryMediaBlobs.entries()) {
      if (blobRecord.projectId === id) {
        memoryMediaBlobs.delete(key);
      }
    }
    return;
  }

  const tx = db.transaction([STORE_PROJECTS, STORE_MEDIA_BLOBS], 'readwrite');
  const done = transactionDone(tx);
  const projectStore = tx.objectStore(STORE_PROJECTS);
  const mediaStore = tx.objectStore(STORE_MEDIA_BLOBS);

  projectStore.delete(id);
  await deleteProjectMediaWithinStore(mediaStore, id);
  await done;
}

// ---------------------------------------------------------------------------
// Project Media Blobs Store API
// ---------------------------------------------------------------------------

export async function saveProjectMediaBlob(
  projectId: string,
  uri: string,
  fileName: string,
  blob: Blob,
): Promise<void> {
  const cleanFileName = fileName.trim() || uri;
  const record: SavedMediaBlobRecord = {
    key: makeMediaBlobKey(projectId, uri),
    projectId,
    uri,
    fileName: cleanFileName,
    mimeType: blob.type || inferMimeTypeFromFileName(cleanFileName),
    blob,
    updatedAt: Date.now(),
  };

  const db = await openLibraryDb();
  if (!db) {
    memoryMediaBlobs.set(record.key, cloneMediaBlobRecord(record));
    return;
  }

  const tx = db.transaction(STORE_MEDIA_BLOBS, 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore(STORE_MEDIA_BLOBS);
  store.put(record);
  await done;
}

export async function listProjectMediaBlobs(projectId: string): Promise<SavedMediaBlobRecord[]> {
  const db = await openLibraryDb();
  if (!db) {
    const matches: SavedMediaBlobRecord[] = [];
    for (const entry of memoryMediaBlobs.values()) {
      if (entry.projectId === projectId) {
        matches.push(cloneMediaBlobRecord(entry));
      }
    }
    return sortByUpdatedDesc(matches);
  }

  const tx = db.transaction(STORE_MEDIA_BLOBS, 'readonly');
  const store = tx.objectStore(STORE_MEDIA_BLOBS);
  const index = store.index(INDEX_MEDIA_BY_PROJECT);
  const records = (await requestToPromise(
    index.getAll(IDBKeyRange.only(projectId)),
  )) as SavedMediaBlobRecord[];
  return sortByUpdatedDesc(records);
}

export async function deleteProjectMediaBlobs(projectId: string): Promise<void> {
  const db = await openLibraryDb();
  if (!db) {
    for (const [key, blobRecord] of memoryMediaBlobs.entries()) {
      if (blobRecord.projectId === projectId) {
        memoryMediaBlobs.delete(key);
      }
    }
    return;
  }

  const tx = db.transaction(STORE_MEDIA_BLOBS, 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore(STORE_MEDIA_BLOBS);
  await deleteProjectMediaWithinStore(store, projectId);
  await done;
}

// ---------------------------------------------------------------------------
// Custom Fonts Store API
// ---------------------------------------------------------------------------

export async function saveCustomFont(
  file: File | { name: string; data: ArrayBuffer },
): Promise<SavedFontRecord> {
  const fileName = sanitizeFileName(file.name);
  const name = extractFontFamilyName(fileName);
  const amFontUri = `imported?name=${fileName}`;

  const rawBuffer =
    'data' in file && file.data !== undefined ? file.data : await (file as File).arrayBuffer();
  const data = rawBuffer.slice(0);
  const updatedAt = Date.now();

  const existingFonts = await listCustomFonts();
  const existing = existingFonts.find(
    (font) => font.fileName.toLowerCase() === fileName.toLowerCase(),
  );

  const record: SavedFontRecord = {
    id: existing?.id ?? generateLibraryId('font'),
    name,
    fileName,
    amFontUri,
    data,
    sizeBytes: data.byteLength,
    updatedAt,
  };

  const db = await openLibraryDb();
  if (!db) {
    memoryFonts.set(record.id, cloneFontRecord(record));
    return cloneFontRecord(record);
  }

  const tx = db.transaction(STORE_FONTS, 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore(STORE_FONTS);
  store.put(record);
  await done;
  return cloneFontRecord(record);
}

export async function listCustomFonts(): Promise<SavedFontRecord[]> {
  const db = await openLibraryDb();
  if (!db) {
    const items = Array.from(memoryFonts.values(), cloneFontRecord);
    return sortByUpdatedDesc(items);
  }

  const tx = db.transaction(STORE_FONTS, 'readonly');
  const store = tx.objectStore(STORE_FONTS);
  const records = (await requestToPromise(store.getAll())) as SavedFontRecord[];
  return sortByUpdatedDesc(records);
}

export async function deleteCustomFont(id: string): Promise<void> {
  const db = await openLibraryDb();
  if (!db) {
    memoryFonts.delete(id);
    return;
  }

  const tx = db.transaction(STORE_FONTS, 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore(STORE_FONTS);
  store.delete(id);
  await done;
}

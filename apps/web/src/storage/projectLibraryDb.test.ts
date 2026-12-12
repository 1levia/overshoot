import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLibraryMemoryStoreForTests,
  deleteCustomFont,
  deleteProjectMediaBlobs,
  deleteSavedProject,
  extractFontFamilyName,
  generateLibraryId,
  getSavedProject,
  isLibraryPersistenceAvailable,
  listCustomFonts,
  listProjectMediaBlobs,
  listSavedProjects,
  makeMediaBlobKey,
  saveCustomFont,
  saveProjectMediaBlob,
  saveProjectRecord,
  type SavedProjectRecord,
} from './projectLibraryDb';

function makeProject(
  overrides: Partial<SavedProjectRecord> & { id: string },
): SavedProjectRecord {
  const now = 1_700_000_000_000;
  return {
    title: 'Sample Comp',
    fileName: 'sample.xml',
    xml: '<scene title="Sample Comp" width="1080" height="1920" fps="60" totalTime="5000" />',
    width: 1080,
    height: 1920,
    fps: 60,
    totalTime: 5000,
    layerCount: 4,
    mediaCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('projectLibraryDb', () => {
  beforeEach(() => {
    clearLibraryMemoryStoreForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearLibraryMemoryStoreForTests();
  });

  describe('utilities & fallback detection', () => {
    it('generates unique prefixed library IDs', () => {
      const a = generateLibraryId('proj');
      const b = generateLibraryId('proj');
      const c = generateLibraryId();

      expect(a).toMatch(/^proj_/);
      expect(b).toMatch(/^proj_/);
      expect(c).toMatch(/^item_/);
      expect(a).not.toBe(b);
    });

    it('reports persistence unavailable in Node without indexedDB and falls back to memory', async () => {
      expect(typeof indexedDB).toBe('undefined');
      expect(isLibraryPersistenceAvailable()).toBe(false);

      const record = makeProject({ id: 'proj_mem' });
      await saveProjectRecord(record);
      const loaded = await getSavedProject('proj_mem');
      expect(loaded).toEqual(record);
    });

    it('falls back cleanly to in-memory storage if indexedDB.open throws', async () => {
      const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: {
          open: () => {
            throw new Error('SecurityError: IndexedDB disabled');
          },
        },
      });

      try {
        expect(isLibraryPersistenceAvailable()).toBe(true);
        const project = makeProject({ id: 'proj_fallback', title: 'Private Tab Project' });
        await saveProjectRecord(project);
        expect(isLibraryPersistenceAvailable()).toBe(false);

        const loaded = await getSavedProject('proj_fallback');
        expect(loaded?.title).toBe('Private Tab Project');
      } finally {
        if (originalDescriptor) {
          Object.defineProperty(globalThis, 'indexedDB', originalDescriptor);
        } else {
          delete (globalThis as { indexedDB?: unknown }).indexedDB;
        }
      }
    });
  });

  describe('project CRUD & sorting', () => {
    it('creates, retrieves, updates, sorts by updatedAt descending, and deletes projects', async () => {
      expect(await listSavedProjects()).toEqual([]);
      expect(await getSavedProject('missing')).toBeNull();

      const oldest = makeProject({
        id: 'proj_1',
        title: 'Intro Edit',
        createdAt: 1000,
        updatedAt: 1000,
      });
      const middle = makeProject({
        id: 'proj_2',
        title: 'Main Promo',
        thumbnailDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        createdAt: 1500,
        updatedAt: 2500,
      });
      const newest = makeProject({
        id: 'proj_3',
        title: 'Outro Reel',
        createdAt: 2000,
        updatedAt: 4000,
        layerCount: 38,
        totalTime: 17200,
      });

      await saveProjectRecord(oldest);
      await saveProjectRecord(newest);
      await saveProjectRecord(middle);

      const initialList = await listSavedProjects();
      expect(initialList.map((p) => p.id)).toEqual(['proj_3', 'proj_2', 'proj_1']);

      const fetched = await getSavedProject('proj_2');
      expect(fetched).toEqual(middle);

      // Update oldest project with a newer updatedAt -> should move to index 0
      const updatedOldest: SavedProjectRecord = {
        ...oldest,
        title: 'Intro Edit v2',
        updatedAt: 9000,
      };
      await saveProjectRecord(updatedOldest);

      const reordered = await listSavedProjects();
      expect(reordered.map((p) => p.id)).toEqual(['proj_1', 'proj_3', 'proj_2']);
      expect(reordered[0]?.title).toBe('Intro Edit v2');

      // Delete middle project
      await deleteSavedProject('proj_2');
      expect(await getSavedProject('proj_2')).toBeNull();
      expect((await listSavedProjects()).map((p) => p.id)).toEqual(['proj_1', 'proj_3']);
    });
  });

  describe('media blob association & cascade deletion', () => {
    it('stores, upserts, scopes per project, and deletes media blobs cleanly', async () => {
      const p1 = makeProject({ id: 'proj_a', mediaCount: 2 });
      const p2 = makeProject({ id: 'proj_b', mediaCount: 1 });
      await saveProjectRecord(p1);
      await saveProjectRecord(p2);

      const imgBlob = new Blob(['png-bytes'], { type: 'image/png' });
      const audioBlob = new Blob(['wav-bytes']); // empty type should infer audio/wav
      const otherBlob = new Blob(['mp4-bytes'], { type: 'video/mp4' });

      await saveProjectMediaBlob('proj_a', 'am:hero.png', 'hero.png', imgBlob);
      await saveProjectMediaBlob('proj_a', 'am:bgm.wav', 'bgm.wav', audioBlob);
      await saveProjectMediaBlob('proj_b', 'am:clip.mp4', 'clip.mp4', otherBlob);

      const aBlobs = await listProjectMediaBlobs('proj_a');
      expect(aBlobs).toHaveLength(2);
      expect(aBlobs.map((b) => b.key).sort()).toEqual([
        makeMediaBlobKey('proj_a', 'am:bgm.wav'),
        makeMediaBlobKey('proj_a', 'am:hero.png'),
      ]);

      const bgm = aBlobs.find((b) => b.uri === 'am:bgm.wav');
      expect(bgm?.mimeType).toBe('audio/wav');
      expect(bgm?.fileName).toBe('bgm.wav');

      // Overwrite existing URI for proj_a without duplicating
      const updatedImgBlob = new Blob(['new-png-bytes-longer'], { type: 'image/png' });
      await saveProjectMediaBlob('proj_a', 'am:hero.png', 'hero_v2.png', updatedImgBlob);
      const aBlobsAfterUpsert = await listProjectMediaBlobs('proj_a');
      expect(aBlobsAfterUpsert).toHaveLength(2);
      const heroAfter = aBlobsAfterUpsert.find((b) => b.uri === 'am:hero.png');
      expect(heroAfter?.fileName).toBe('hero_v2.png');
      expect(heroAfter?.blob.size).toBe(updatedImgBlob.size);

      // deleteProjectMediaBlobs only clears that project's blobs, keeping project record & other blobs
      await deleteProjectMediaBlobs('proj_a');
      expect(await listProjectMediaBlobs('proj_a')).toEqual([]);
      expect(await getSavedProject('proj_a')).not.toBeNull();
      expect(await listProjectMediaBlobs('proj_b')).toHaveLength(1);
    });

    it('cascades deletion of associated media blobs when deleting a saved project', async () => {
      await saveProjectRecord(makeProject({ id: 'proj_cascade', mediaCount: 2 }));
      await saveProjectRecord(makeProject({ id: 'proj_keep', mediaCount: 1 }));

      await saveProjectMediaBlob(
        'proj_cascade',
        'am:photo1.jpg',
        'photo1.jpg',
        new Blob(['img-1'], { type: 'image/jpeg' }),
      );
      await saveProjectMediaBlob(
        'proj_cascade',
        'am:photo2.jpg',
        'photo2.jpg',
        new Blob(['img-2'], { type: 'image/jpeg' }),
      );
      await saveProjectMediaBlob(
        'proj_keep',
        'am:keep.png',
        'keep.png',
        new Blob(['keep'], { type: 'image/png' }),
      );

      expect(await listProjectMediaBlobs('proj_cascade')).toHaveLength(2);
      expect(await listProjectMediaBlobs('proj_keep')).toHaveLength(1);

      await deleteSavedProject('proj_cascade');

      expect(await getSavedProject('proj_cascade')).toBeNull();
      expect(await listProjectMediaBlobs('proj_cascade')).toEqual([]);

      // Unrelated project and its media blobs remain intact
      expect(await getSavedProject('proj_keep')).not.toBeNull();
      const keptBlobs = await listProjectMediaBlobs('proj_keep');
      expect(keptBlobs).toHaveLength(1);
      expect(keptBlobs[0]?.uri).toBe('am:keep.png');
    });
  });

  describe('custom fonts CRUD & URI generation', () => {
    it('extracts clean font family names across font extensions and multi-dot filenames', () => {
      expect(extractFontFamilyName('Montserrat-Bold.ttf')).toBe('Montserrat-Bold');
      expect(extractFontFamilyName('Inter.Display.woff2')).toBe('Inter.Display');
      expect(extractFontFamilyName('ClashGrotesk-Medium.OTF')).toBe('ClashGrotesk-Medium');
      expect(extractFontFamilyName('fonts/Space Mono.woff')).toBe('Space Mono');
    });

    it('saves, lists sorted by updatedAt desc, upserts duplicate filenames, and deletes custom fonts', async () => {
      let fakeNow = 10_000;
      vi.spyOn(Date, 'now').mockImplementation(() => {
        fakeNow += 1000;
        return fakeNow;
      });

      const buf1 = new Uint8Array([0, 1, 0, 0, 10, 20, 30, 40]).buffer;
      const buf2 = new Uint8Array([79, 84, 84, 79, 1, 2, 3, 4, 5, 6]).buffer;

      const font1 = await saveCustomFont({ name: 'Montserrat-Bold.ttf', data: buf1 });
      expect(font1.id).toMatch(/^font_/);
      expect(font1.name).toBe('Montserrat-Bold');
      expect(font1.fileName).toBe('Montserrat-Bold.ttf');
      expect(font1.amFontUri).toBe('imported?name=Montserrat-Bold.ttf');
      expect(font1.sizeBytes).toBe(8);
      expect(font1.data.byteLength).toBe(8);

      const font2 = await saveCustomFont({ name: 'Syne-ExtraBold.otf', data: buf2 });
      expect(font2.name).toBe('Syne-ExtraBold');
      expect(font2.amFontUri).toBe('imported?name=Syne-ExtraBold.otf');
      expect(font2.sizeBytes).toBe(10);

      // Sorted by updatedAt descending (font2 was saved after font1)
      const list1 = await listCustomFonts();
      expect(list1.map((f) => f.fileName)).toEqual(['Syne-ExtraBold.otf', 'Montserrat-Bold.ttf']);

      // Re-uploading the same filename updates in place and bumps updatedAt to top
      const buf1Updated = new Uint8Array([0, 1, 0, 0, 99, 98, 97, 96, 95, 94, 93, 92]).buffer;
      const font1Reuploaded = await saveCustomFont({
        name: 'Montserrat-Bold.ttf',
        data: buf1Updated,
      });
      expect(font1Reuploaded.id).toBe(font1.id);
      expect(font1Reuploaded.sizeBytes).toBe(12);

      const list2 = await listCustomFonts();
      expect(list2).toHaveLength(2);
      expect(list2.map((f) => f.fileName)).toEqual(['Montserrat-Bold.ttf', 'Syne-ExtraBold.otf']);

      // Delete font1
      await deleteCustomFont(font1.id);
      const list3 = await listCustomFonts();
      expect(list3).toHaveLength(1);
      expect(list3[0]?.id).toBe(font2.id);
    });

    it('accepts a File object directly in saveCustomFont', async () => {
      const file = new File([new Uint8Array([119, 79, 70, 50, 1, 2, 3])], 'SpaceGrotesk.woff2', {
        type: 'font/woff2',
      });
      const saved = await saveCustomFont(file);
      expect(saved.name).toBe('SpaceGrotesk');
      expect(saved.fileName).toBe('SpaceGrotesk.woff2');
      expect(saved.amFontUri).toBe('imported?name=SpaceGrotesk.woff2');
      expect(saved.sizeBytes).toBe(7);
      expect(new Uint8Array(saved.data)).toEqual(new Uint8Array([119, 79, 70, 50, 1, 2, 3]));
    });
  });
});

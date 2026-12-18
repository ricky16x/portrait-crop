/**
 * Carries photos from the home page to the multiple page. A file picker can only be opened by a
 * click, not by a page that has just loaded, so the picking has to happen before the move.
 * The photos wait in the browser's own storage and are deleted as soon as they are read.
 * They are stored as plain bytes, because storing File objects failed in tests with the Firefox
 * and Safari engines.
 */
const STORE = 'photos';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('handoff', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const request = use(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

interface Parcel {
  name: string;
  type: string;
  bytes: ArrayBuffer;
}

export const clearHandoff = () => run((store) => store.clear()).catch(() => {});

/** Moves to the multiple page with these photos. One record each, so only one is in memory at a time. */
export async function sendToMultiple(files: File[]) {
  let sent = true;
  try {
    await run((store) => store.clear());
    for (const [i, file] of files.entries()) {
      const parcel: Parcel = { name: file.name, type: file.type, bytes: await file.arrayBuffer() };
      await run((store) => store.put(parcel, i));
    }
  } catch (e) {
    console.error(e);
    sent = false;
    await clearHandoff();
  }
  location.href = sent ? './multiple.html' : './multiple.html#again';
}

export async function receiveFiles(): Promise<File[]> {
  const files: File[] = [];
  try {
    for (const key of await run((store) => store.getAllKeys())) {
      const { name, type, bytes } = await run<Parcel>((store) => store.get(key));
      files.push(new File([bytes], name, { type }));
    }
  } catch (e) {
    console.error(e);
  }
  await clearHandoff();
  return files;
}

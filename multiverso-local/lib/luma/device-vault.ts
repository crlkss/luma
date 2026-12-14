const native = () => document.documentElement.classList.contains("luma-android");
export const usesNativeProfileVault = native;

let database: Promise<IDBDatabase> | undefined;
function openVault() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("luma-device-vault", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("records");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => { database = undefined; throw error; });
}

async function record<T>(operation: (store: IDBObjectStore) => IDBRequest<T>, write = false) {
  const db = await openVault();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction("records", write ? "readwrite" : "readonly");
    const request = operation(transaction.objectStore("records"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

let generatedKey: Promise<CryptoKey> | undefined;
async function deviceKey() {
  const existing = await record(store => store.get("key")) as CryptoKey | undefined;
  if (existing) return existing;
  return generatedKey ??= (async () => {
    const key = await crypto.subtle.generateKey({name: "AES-GCM", length: 256}, false, ["encrypt", "decrypt"]);
    // Store the non-extractable key. Concurrent tabs converge on the first successful write.
    try { await record(store => store.add(key, "key"), true); }
    catch (error) {
      const other = await record(store => store.get("key")) as CryptoKey | undefined;
      if (other) return other;
      throw error;
    }
    return key;
  })().finally(() => { generatedKey = undefined; });
}

const context = (id: string) => new TextEncoder().encode(id);

export async function readDeviceRecord<T>(id: string): Promise<T | undefined> {
  const value = await record(store => store.get(id)) as {iv: Uint8Array<ArrayBuffer>; cipher: ArrayBuffer} | undefined;
  if (!value) return undefined;
  const bytes = await crypto.subtle.decrypt({name: "AES-GCM", iv: value.iv, additionalData: context(id)},
    await deviceKey(), value.cipher);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

export async function writeDeviceRecord(id: string, value: unknown) {
  if (value === undefined) {
    await record(store => store.delete(id), true);
    return;
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: context(id)}, await deviceKey(),
    new TextEncoder().encode(JSON.stringify(value)));
  await record(store => store.put({iv, cipher}, id), true);
}

export function rememberedPin(id: string) { return readDeviceRecord<string>("pin:" + id); }
export function saveRememberedPin(id: string, pin?: string) { return writeDeviceRecord("pin:" + id, pin); }

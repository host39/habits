import type { SyncRecord } from "@habits/contracts";
import type { Envelope } from "@rsauth/vault";

/** A record as the server has it. Only sealed records and deletions are kept, never plaintext. */
export type Cached = Pick<SyncRecord, "kind" | "id" | "seq"> & { data: Envelope | null };

/** Encrypted records on this device, so that a new session downloads only what changed. */
export function cache(account: string) {
  const name = `habits.records.${account}`;

  function run<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T> | undefined
  ): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(name, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore("records", { keyPath: ["kind", "id"] });
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        // Another tab turned encryption off and deletes the database.
        db.onversionchange = () => db.close();
        const transaction = db.transaction("records", mode);
        const request = work(transaction.objectStore("records"));
        transaction.oncomplete = () => {
          db.close();
          resolve(request?.result);
        };
        transaction.onabort = () => {
          db.close();
          reject(transaction.error);
        };
      };
    });
  }

  return {
    async load(): Promise<Cached[]> {
      return (await run<Cached[]>("readonly", (store) => store.getAll())) ?? [];
    },
    /** Another tab can be ahead, so an older record never replaces a newer one. */
    async save(records: Cached[]): Promise<void> {
      await run("readwrite", (store) => {
        for (const record of records) {
          const stored = store.get([record.kind, record.id]);
          stored.onsuccess = () => {
            if (!stored.result || stored.result.seq < record.seq) store.put(record);
          };
        }
        return undefined;
      });
    },
    clear(): Promise<void> {
      return new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    },
  };
}

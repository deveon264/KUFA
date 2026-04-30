let store = new Map<string, string>();

const AsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    return store.has(key) ? (store.get(key) as string) : null;
  },
  async setItem(key: string, value: string): Promise<void> {
    store.set(key, value);
  },
  async removeItem(key: string): Promise<void> {
    store.delete(key);
  },
  async clear(): Promise<void> {
    store.clear();
  },
  async getAllKeys(): Promise<string[]> {
    return Array.from(store.keys());
  },
};

export function __resetAsyncStorage(): void {
  store = new Map();
}

export function __seedAsyncStorage(entries: Record<string, string>): void {
  store = new Map(Object.entries(entries));
}

export function __snapshotAsyncStorage(): Record<string, string> {
  return Object.fromEntries(store);
}

export default AsyncStorage;

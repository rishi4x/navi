interface ChromeStorageArea {
  set(items: Record<string, unknown>): Promise<void>;
}

interface ChromeStorage {
  local?: ChromeStorageArea;
}

interface ChromeRuntime {
  sendMessage(message: Record<string, unknown>): Promise<unknown>;
  getURL(path: string): string;
}

interface ChromeTabs {
  create(createProperties: { url: string; active?: boolean }): Promise<unknown>;
}

declare const chrome:
  | {
      storage?: ChromeStorage;
      runtime?: ChromeRuntime;
      tabs?: ChromeTabs;
    }
  | undefined;

// The part of the Tizen Web Device API the page uses.
interface TizenAppControlData {
  key: string;
  value: string[];
}
interface TizenFileHandle {
  toURI(): string;
}
interface TizenApi {
  ApplicationControl: new (
    operation: string,
    uri: null,
    mime: null,
    category: null,
    data: TizenAppControlData[]
  ) => object;
  ApplicationControlData: new (key: string, value: string[]) => TizenAppControlData;
  application: {
    launchAppControl(
      control: object,
      appId: string | null,
      onSuccess?: () => void,
      onError?: (error: Error) => void,
      reply?: { onsuccess(data: TizenAppControlData[]): void; onfailure(): void } | null
    ): void;
    getAppsContext(
      onSuccess: (contexts: { appId: string }[]) => void,
      onError?: (error: Error) => void
    ): void;
    launch(appId: string, onSuccess?: () => void, onError?: (error: Error) => void): void;
    getCurrentApplication(): {
      contextId: string;
      exit(): void;
      hide(): void;
      getRequestedAppControl(): {
        appControl: { data: TizenAppControlData[] };
        replyResult(data?: TizenAppControlData[]): void;
      };
    };
  };
  systeminfo: { getCapability(key: string): unknown };
  tvinputdevice: {
    registerKeyBatch(
      keys: string[],
      onSuccess?: () => void,
      onError?: (error: Error) => void
    ): void;
  };
  filesystem: {
    /** Tizen 5.0 and later. */
    openFile?(path: string, mode: string): { readData(): Uint8Array<ArrayBuffer>; close(): void };
    resolve(
      location: string,
      onSuccess: (file: TizenFileHandle) => void,
      onError: (error: Error) => void,
      mode: string
    ): void;
  };
}
declare const tizen: TizenApi | undefined;

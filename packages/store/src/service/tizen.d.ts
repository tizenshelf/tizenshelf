// The part of the Tizen Web Device API the store service uses.
interface TizenApplicationContext {
  appId: string;
}
interface TizenApplicationInformation {
  id: string;
  packageId?: string;
  version?: string;
  /** False for what has no tile of its own, such as a service. */
  show?: boolean;
}
interface TizenAppControlData {
  key: string;
  value: string[];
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
      appId: string,
      onSuccess?: () => void,
      onError?: (error: Error) => void
    ): void;
    getAppsContext(
      onSuccess: (contexts: TizenApplicationContext[]) => void,
      onError?: (error: Error) => void
    ): void;
    /** Synchronous: throws NotFoundError when no such app is installed. */
    getAppInfo(appId: string): TizenApplicationInformation;
    /** Synchronous; needs the partner privilege appmanager.certificate. */
    getAppCerts(appId: string): { type: string; value: string }[];
    getCurrentApplication(): {
      exit(): void;
      getRequestedAppControl(): {
        appControl: { data: TizenAppControlData[] };
        /** The app that asks; not on every TV. */
        callerAppId?: string;
      };
    };
    launch(appId: string, onSuccess?: () => void, onError?: (error: Error) => void): void;
  };
  filesystem: {
    resolve(
      location: string,
      onSuccess: (file: { toURI(): string }) => void,
      onError: (error: Error) => void,
      mode: string
    ): void;
  };
  time: {
    getCurrentDateTime(): {
      getFullYear(): number;
      getMonth(): number;
      getDate(): number;
      getHours(): number;
      getMinutes(): number;
      getSeconds(): number;
    };
  };
  systeminfo: {
    getCapability(key: string): unknown;
    getPropertyValue(
      property: string,
      onSuccess: (value: unknown) => void,
      onError?: (error: Error) => void
    ): void;
  };
}
declare const tizen: TizenApi | undefined;

// A stand-in for the native plugin: a bridge to real sockets owned by the test.
interface Bridge {
  connect(host: string, port: number): number;
  write(id: number, data: string): Promise<void>;
  end(id: number): void;
  close(id: number): void;
  on(event: string, handler: (payload: unknown) => void): void;
}
declare const bridge: Bridge;

export const Tcp = {
  connect: (options: { host: string; port: number }) =>
    Promise.resolve({ id: bridge.connect(options.host, options.port) }),
  write: (options: { id: number; data: string }) => bridge.write(options.id, options.data),
  end: (options: { id: number }) => Promise.resolve(bridge.end(options.id)),
  close: (options: { id: number }) => Promise.resolve(bridge.close(options.id)),
  addListener: (event: string, handler: (payload: unknown) => void) => {
    bridge.on(event, handler);
    return Promise.resolve({ remove: () => Promise.resolve() });
  }
};

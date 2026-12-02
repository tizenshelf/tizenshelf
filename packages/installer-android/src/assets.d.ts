// Files the bundler imports as text, and the types of untyped modules.
declare module "*.cer" {
  const text: string;
  export default text;
}
declare module "*.crt" {
  const text: string;
  export default text;
}
// des.js ships no types: the part the crypto shim uses.
declare module "des.js" {
  interface Cipher {
    update(data: Uint8Array): number[];
    final(): number[];
  }
  interface Options {
    type: "encrypt" | "decrypt";
    key: Uint8Array;
    iv: Uint8Array;
    padding: boolean;
  }
  export const EDE: unknown;
  export const CBC: { instantiate(base: unknown): { create(options: Options): Cipher } };
}

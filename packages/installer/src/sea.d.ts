// The part of node:sea this program uses (Node 22 and newer; the typings of Node 18 do not know it).
declare module "node:sea" {
  export function isSea(): boolean;
  export function getRawAsset(key: string): ArrayBuffer;
}

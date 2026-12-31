import * as buffers from "./buffers";
import * as canonical from "./canonical-json";
import * as catalog from "./catalog";
import * as configXml from "./config-xml";
import * as der from "./der";
import * as devPack from "./dev-pack";
import * as device from "./device";
import * as errors from "./errors";
import * as handoffExchange from "./handoff-exchange";
import * as hash from "./hash";
import * as image from "./image";
import * as moduleSource from "./module-source";
import * as packageId from "./package-id";
import * as packer from "./packer";
import * as pkcs12 from "./pkcs12";
import * as samsungCert from "./samsung-cert";
import * as sdb from "./sdb";
import * as sdbSync from "./sdb-sync";
import * as sign from "./sign";
import * as sigstore from "./sigstore";
import * as tar from "./tar";
import * as tpk from "./tpk";
import * as tufVerify from "./tuf-verify";
import * as websocket from "./websocket";
import * as x509 from "./x509";
import * as xml from "./xml";
import * as zip from "./zip";

export const VERSION = "0.0.0";

export { readPkcs12 } from "./pkcs12";
export { signCheckedWgt, signFiles, signWgt } from "./sign";
export { canonicalJson } from "./canonical-json";
export type {
  Badge,
  CatalogEntry,
  Category,
  ImagePin,
  ScreenshotPin,
  TvFile,
  ScreenshotBy,
  Kind,
  Requirement,
  RevocationList,
  Source
} from "./catalog";
export {
  ART_MAX_BYTES,
  currentVersion,
  EVERYONE_HOURS,
  isNativePrivilege,
  isPublicPrivilege,
  isRevoked,
  revocationReason,
  isRolledOut,
  MAX_CHANGES,
  nativeHosts,
  PUBLIC_PRIVILEGES,
  readRevocations,
  REQUIREMENTS,
  tizenBelow,
  validateEntry,
  withFile
} from "./catalog";
export { TIZEN_TV_YEARS, tvYear, tvYears, versionLabel, versionParts } from "./labels";
export type { VersionParts } from "./labels";
export {
  BOOKKEEPING_FIELDS,
  installedPart,
  PRESENTATION_FIELDS,
  VERSION_FACTS,
  VERSION_PINS
} from "./approval";
export { httpFetch } from "./fetch";
export { checkImage, imageInfo, imageType } from "./image";
export { readPng, startColours, titleContrast } from "./start-colours";
export { packModule, repackWgt } from "./packer";
export type { PackInput, RuntimeFiles } from "./packer";
export {
  counterOf,
  entryPackageId,
  packageIdFor,
  trialPackageIdFor,
  widgetVersionFor
} from "./package-id";
export { moduleFileUrl, parseModuleSpec, readModuleManifest } from "./module-source";
export type { ModuleManifest, ModuleSpec } from "./module-source";
export { sdbPull, sdbPush } from "./sdb-sync";
export { connectWebSocket } from "./websocket";
export type { WebSocketClient } from "./websocket";
export { readTarGz, readTarGzChecked } from "./tar";
export { attributeOf, parseXml } from "./xml";
export type { XmlAttribute, XmlElement } from "./xml";
export {
  CATALOG_RECOVERY_SIGNERS,
  CATALOG_SIGNERS,
  fetchTarget,
  refreshCatalog
} from "./tuf-verify";
export type { CatalogTrust, TrustState } from "./tuf-verify";
export { verifyBundle } from "./sigstore";
export type { SignerPolicy, Verified } from "./sigstore";
export {
  buffers,
  canonical,
  catalog,
  configXml,
  der,
  devPack,
  device,
  errors,
  handoffExchange,
  hash,
  image,
  moduleSource,
  packageId,
  packer,
  pkcs12,
  samsungCert,
  sdb,
  sdbSync,
  sign,
  sigstore,
  tar,
  tpk,
  tufVerify,
  websocket,
  x509,
  xml,
  zip
};

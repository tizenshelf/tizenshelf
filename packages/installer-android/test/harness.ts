// Runs inside a context that has no Node modules, to prove the bundle brings what the core needs.
import { createHash, createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { readPkcs12 } from "@tizenshelf/core/dist/pkcs12";
import { signWgt } from "@tizenshelf/core/dist/sign";
import { inflateEntry, readZip } from "@tizenshelf/core/dist/zip";
import { sdbShell } from "@tizenshelf/core/dist/sdb";
import { sdbPush } from "@tizenshelf/core/dist/sdb-sync";

declare const input: {
  p12: { author: string; distributor: string; password: string };
  widget: string;
  port: number;
};

async function run(): Promise<Record<string, unknown>> {
  const author = readPkcs12(Buffer.from(input.p12.author, "base64"), input.p12.password);
  const distributor = readPkcs12(Buffer.from(input.p12.distributor, "base64"), input.p12.password);
  const signed = signWgt(Buffer.from(input.widget, "base64"), { author, distributor });
  const text = (name: string): string => {
    const entry = readZip(signed).find((candidate) => candidate.name === name);
    return entry ? inflateEntry(entry).toString("utf8") : "";
  };
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update("sealed in the page", "utf8"), cipher.final()]);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(cipher.getAuthTag());
  const opened = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  const duid = await sdbShell("0 getduid", { host: "192.0.2.9", port: input.port });
  const pushed: number[] = [];
  await sdbPush(Buffer.alloc(300, 5), "/home/owner/share/tmp/sdk_tools/x.bin", {
    host: "192.0.2.9",
    port: input.port,
    onProgress: (sent) => pushed.push(sent)
  });
  return {
    keyPem: author.keyPem,
    chain: author.chain.map((der) => der.toString("base64")),
    authorSignature: text("author-signature.xml"),
    distributorSignature: text("signature1.xml"),
    hash: createHash("sha256").update("abc").digest("hex"),
    opened,
    duid,
    pushed
  };
}

void run().then(
  (result) => {
    (globalThis as unknown as { done(r: unknown): void }).done(result);
  },
  (error: unknown) => {
    (globalThis as unknown as { fail(r: unknown): void }).fail(String(error));
  }
);

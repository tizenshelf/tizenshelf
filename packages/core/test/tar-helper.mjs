import zlib from "node:zlib";

// A minimal tar writer for tests: ustar headers, GNU long names, PAX paths.
export function header({
  name,
  size = 0,
  type = "0",
  prefix = "",
  link = "",
  magic = "ustar\0" + "00"
}) {
  const block = Buffer.alloc(512);
  block.write(name.slice(0, 100), 0, "utf8");
  block.write("0000644\0", 100);
  block.write("0000000\0", 108);
  block.write("0000000\0", 116);
  block.write(size.toString(8).padStart(11, "0") + "\0", 124);
  block.write("00000000000\0", 136);
  block.fill(0x20, 148, 156);
  block.write(type, 156);
  block.write(link, 157);
  block.write(magic, 257);
  block.write(prefix, 345);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return block;
}

export function entry(options, data = Buffer.alloc(0)) {
  const body = Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
  return Buffer.concat([header({ ...options, size: data.length }), body]);
}

export function file(name, text, options = {}) {
  const data = Buffer.isBuffer(text) ? text : Buffer.from(text);
  if (Buffer.byteLength(name) > 100 && options.long === "gnu") {
    return Buffer.concat([
      entry({ name: "././@LongLink", type: "L" }, Buffer.from(name + "\0")),
      entry({ name: name.slice(0, 100) }, data)
    ]);
  }
  if (options.long === "pax") {
    return Buffer.concat([
      entry({ name: "PaxHeader", type: "x" }, pax({ path: name })),
      entry({ name: "x" }, data)
    ]);
  }
  if (options.prefix) return entry({ name, prefix: options.prefix }, data);
  return entry({ name }, data);
}

// PAX records, each "length key=value\n" with the length counting itself.
export function pax(records) {
  return Buffer.from(
    Object.entries(records)
      .map(([key, value]) => {
        const body = ` ${key}=${value}\n`;
        let length = Buffer.byteLength(body) + 1;
        while (String(length).length + Buffer.byteLength(body) !== length) length += 1;
        return `${length}${body}`;
      })
      .join("")
  );
}

export const directory = (name) => entry({ name, type: "5" });
export const symlink = (name, target) => entry({ name, type: "2", link: target });

export function tarGz(...entries) {
  return zlib.gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
}

export const globalHeader = (text) =>
  entry({ name: "pax_global_header", type: "g" }, Buffer.from(text));

export const entryOf = (type) => entry({ name: "package/odd", type });

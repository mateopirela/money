import { crc32 } from 'node:zlib';
import { readFile } from 'node:fs/promises';

const dosTime = (d) => [(d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
  ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate()];

/** ZIP sin comprimir (los PNG ya lo están). entries: [{name, data?: Buffer|string, path?}]. Lee un archivo a la vez. */
export async function* zipStream(entries, date = new Date()) {
  const [time, day] = dosTime(date);
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const data = e.path ? await readFile(e.path) : Buffer.from(e.data);
    const name = Buffer.from(e.name);
    const h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x0800, 2); // UTF-8
    h.writeUInt16LE(time, 6); h.writeUInt16LE(day, 8);
    h.writeUInt32LE(crc32(data), 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(data.length, 18);
    h.writeUInt16LE(name.length, 22);
    yield Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), h, name]);
    yield data;
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, tail.subarray(0, 14), name]));
    offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(central.length, 4); end.writeUInt16LE(central.length, 6);
  end.writeUInt32LE(dir.length, 8); end.writeUInt32LE(offset, 12);
  yield Buffer.concat([dir, Buffer.from('PK\x05\x06', 'latin1'), end]);
}

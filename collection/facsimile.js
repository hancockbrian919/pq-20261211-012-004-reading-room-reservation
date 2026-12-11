import {deflateSync} from 'node:zlib';

const width = 176;
const height = 230;

function crc(data) {
  let value = 0xffffffff;
  for (const byte of data) {
    value ^= byte;
    for (let i = 0; i < 8; i++) {
      value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    }
  }
  return (value ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  result.write(type, 4, 4, 'ascii');
  result.set(data, 8);
  result.writeUInt32BE(crc(result.subarray(4, 8 + data.length)), 8 + data.length);
  return result;
}

function ink(x, y, tone, version) {
  const centered = x > 22 && x < 152;
  if (!centered) return false;
  if (y >= 26 && y < 31) return x < 110 + tone * 2;
  if (y >= 61 && y < 180 && y % 13 <= 2) {
    const edge = 112 + ((y + tone * 7 + version * 9) % 29);
    return x < edge && (x + tone + y) % 17 < 13;
  }
  return y > 194 && y < 199 && x > 104 && x < 143;
}

export function facsimile(leaf) {
  const data = Buffer.alloc((width + 1) * height);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const shade = (row * 13 + column * 31 + (row ^ column)) % 25;
      const grain = ink(column, row, leaf.tone, leaf.version);
      data[row * (width + 1) + column + 1] = grain ? 58 + shade : 227 + shade;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

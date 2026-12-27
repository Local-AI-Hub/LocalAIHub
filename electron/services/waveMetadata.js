const fs = require('fs');

// Seek past sample data instead of loading entire recordings. Unsupported codecs,
// RF64 and unfinished streaming headers have no trustworthy RIFF duration here.
function waveMetadata(input) {
  let fd;
  try {
    const memory = Buffer.isBuffer(input);
    if (!memory) fd = fs.openSync(input, 'r');
    const size = memory ? input.length : fs.fstatSync(fd).size;
    function read(offset, length) {
      if (offset + length > size) throw Error('Short WAV');
      if (memory) return input.subarray(offset, offset + length);
      const bytes = Buffer.alloc(length);
      if (fs.readSync(fd, bytes, 0, length, offset) !== length) throw Error('Short WAV');
      return bytes;
    }
    const head = read(0, 12);
    const end = 8 + head.readUInt32LE(4);
    if (head.toString('latin1',0,4) !== 'RIFF' || head.toString('latin1',8) !== 'WAVE' || end > size) return null;
    let fmt, data, pos = 12;
    for (let count = 0; pos < end && count < 1024; count++) {
      const header = read(pos, 8);
      const tag = header.toString('latin1',0,4);
      const n = header.readUInt32LE(4);
      pos += 8;
      if (pos + n > end) return null;
      if (tag === 'fmt ') {
        if (fmt || n < 16) return null;
        fmt = read(pos, Math.min(n,40));
      } else if (tag === 'data') {
        if (data !== undefined) return null;
        data = n;
      }
      pos += n + (n & 1);
    }
    if (pos !== end || !fmt || !data) return null;
    let codec = fmt.readUInt16LE(0);
    const channels = fmt.readUInt16LE(2), sampleRate = fmt.readUInt32LE(4);
    const rate = fmt.readUInt32LE(8), block = fmt.readUInt16LE(12), bitDepth = fmt.readUInt16LE(14);
    if (codec === 65534) {
      if (fmt.length < 40 || fmt.readUInt16LE(16) < 22 || fmt.readUInt16LE(18) > bitDepth ||
          fmt.toString('hex',26) !== '000000001000800000aa00389b71') return null;
      codec = fmt.readUInt16LE(24);
    }
    if (!(codec === 1 ? [8,16,24,32] : codec === 3 ? [32,64] : []).includes(bitDepth) ||
        !channels || !sampleRate || block !== channels * bitDepth / 8 || rate !== block * sampleRate || data % block) return null;
    return {channels, sampleRate, bitDepth, durationSeconds:data / rate};
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
module.exports = waveMetadata;

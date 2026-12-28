const fs = require('fs');
const path = require('path');

const outPath = path.join(__dirname, 'public/audio/pack_wolf_howl.wav');
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const sampleRate = 44100;
const dur = 1.2;
const numSamples = Math.floor(sampleRate * dur);
const numOfChan = 2;
const dataSize = numSamples * numOfChan * 2;
const bufferSize = 44 + dataSize;
const ab = Buffer.alloc(bufferSize);

ab.write('RIFF', 0);
ab.writeUInt32LE(36 + dataSize, 4);
ab.write('WAVE', 8);
ab.write('fmt ', 12);
ab.writeUInt32LE(16, 16);
ab.writeUInt16LE(1, 20);
ab.writeUInt16LE(numOfChan, 22);
ab.writeUInt32LE(sampleRate, 24);
ab.writeUInt32LE(sampleRate * numOfChan * 2, 28);
ab.writeUInt16LE(numOfChan * 2, 32);
ab.writeUInt16LE(16, 34);
ab.write('data', 36);
ab.writeUInt32LE(dataSize, 40);

let offset = 44;
for (let i = 0; i < numSamples; i++) {
  const t = i / sampleRate;
  const progress = t / dur;

  const vibrato = Math.sin(t * 24) * 8 * Math.sin(progress * Math.PI);
  const baseFreq = progress < 0.2
    ? 280 + progress * 5 * 500
    : progress < 0.6
    ? 780 - (progress - 0.2) * 2.5 * 200
    : 680 - (progress - 0.6) * 2.5 * 230;

  const freq = baseFreq + vibrato;
  const howl = Math.sin(2 * Math.PI * freq * t) * 0.5 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.25;
  const breath = (Math.random() * 2 - 1) * 0.08 * (1 - progress);

  const env = Math.sin(progress * Math.PI) * Math.pow(1 - progress, 0.4);
  const val = Math.max(-1, Math.min(1, (howl + breath) * env * 0.85));

  const intVal = val < 0 ? Math.floor(val * 32768) : Math.floor(val * 32767);
  ab.writeInt16LE(intVal, offset);
  ab.writeInt16LE(intVal, offset + 2);
  offset += 4;
}

fs.writeFileSync(outPath, ab);
console.log(`Generated public wolf howl asset: ${outPath}`);

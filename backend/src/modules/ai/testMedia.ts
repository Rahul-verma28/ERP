// What the model test sends: a small picture of the number 4827, and half a second of quiet sound.

/** The number in TEST_PICTURE; a model that reads pictures must say it back */
export const TEST_NUMBER = '4827';
/** PNG, 240 x 96, black on white */
export const TEST_PICTURE =
  'iVBORw0KGgoAAAANSUhEUgAAAPAAAABgAQAAAAALSMJ8AAABnUlEQVR42u2WMW7jMBBFHyUBYRFg1W1pHSEnCJSTLY+SozA3yBG4N2AAF0RAa1KQtkWaUrPNFlIhyHic4cyfT8JK2Hs6Dnzg/w3/1YAyJRcREYm9CIhEfokBJfnJ0REEDGfOreQBvuEdz7JXmkNa2EMAjwXTwC6vMGA3kvd2s28L7vklCq9lUP64bfhm3EbyUad1fyQMJb52s8AMBF3imxYqtTnuTsxVe8eqt6nEAZh8GHJfdq6S63vmaa1rd6tlPH9qsqamxG4CfZlzwaIasgypIjM/qmZn6GBOAi1d5TVC9ppEkvHWXpP8MkmBOJTRiwq9BDiJeCUSnsropSObCd8lkdalRQD/ZAO4oRCpuzYF+gWwGnwVHTTgRh3BjMBY4vtyuQ9rlfxLX0Y7DQsL83rctR0iZj3uGgdFcRC6/eug+umHXew0JDM3sR0pzugKuwhmaiQ/Seh9csSHmjb29gHZubjOn9eyTQNPlzmdNWlGj8VheMB6Pci2z+M27tZqVXdq6EWMkgCcFm5GFXWv8+t3eAhWx1+LAx/43/APE4rKVInBo6oAAAAASUVORK5CYII=';

/** Half a second of 16 kHz mono 16-bit WAV: a soft tone, only to see that a recording is taken */
export function testRecording(): string {
  const samples = 8000;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16_000, 24);
  buf.writeUInt32LE(32_000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(Math.sin((i / 16_000) * 2 * Math.PI * 440) * 3000), 44 + i * 2);
  return buf.toString('base64');
}

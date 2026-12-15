/**
 * Minimal Edge TTS client for Node.
 *
 * Based on the protocol used by Microsoft Edge's Read Aloud feature and the
 * MsEdgeTTS project (MIT). The Sec-MS-GEC token algorithm follows
 * https://github.com/rany2/edge-tts/pull/492.
 */
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const WSS_URL = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';
const SEC_MS_GEC_VERSION = '2-143.0.3650.96';
const DELIM = '\r\n\r\n';
const EDGE_COPYRIGHT = 'Copyright (C) Microsoft Corporation. All rights reserved.';

const SWAP_FIRST_WORD = { swappedWord: 0xEF0569FB, swappedSum: 0x76F50F34, swappedProduct: 0xC3EFEA97 };
const SWAP_SECOND_WORD = { swappedWord: 0xC31713DB, swappedSum: 0x1881CE3C, swappedProduct: 0x35BD1EC9 };
const MIX_FIRST_WORD = [0xCF98B111, 0x87085B9F, 0x12CEB96D, 0x257E1D83];
const MIX_SECOND_WORD = [0xA27416F5, 0xD38396FF, 0x7C932B89, 0xBFA49F69];

function swapHalves(value) {
  return ((value << 16) | (value >>> 16)) >>> 0;
}

function swapTerm(word, key, multipliers) {
  const sum = Math.imul(word, key) + Math.imul(swapHalves(word), multipliers.swappedWord);
  const product = Math.imul(swapHalves(sum), multipliers.swappedSum) >>> 0;
  return (Math.imul(swapHalves(product), multipliers.swappedProduct) + product) >>> 0;
}

function swapAndMultiply(value, multipliers) {
  let result = value;
  for (const multiplier of multipliers) {
    result = Math.imul(swapHalves(result), multiplier) >>> 0;
  }
  return result;
}

function toUpperHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

async function secMsGec(trustedClientToken) {
  const ticks = Math.floor(Date.now() / 1000) + 11644473600;
  const rounded = ticks - (ticks % 300);
  const windowsTicks = rounded * 10000000;
  const message = new TextEncoder().encode(`${EDGE_COPYRIGHT}${windowsTicks}${trustedClientToken}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', message));
  const digestView = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const firstKey = (digestView.getUint32(0, true) | 1) >>> 0;
  const secondKey = (digestView.getUint32(4, true) | 1) >>> 0;

  const padded = new Uint8Array(Math.ceil(message.length / 8) * 8);
  padded.set(message);
  const words = new DataView(padded.buffer);
  let swapSum = 0;
  let lastSwap = 0;
  let mix = 0;
  let mixSum = 0;
  for (let offset = 0; offset < padded.length; offset += 8) {
    const firstWord = words.getUint32(offset, true);
    const secondWord = words.getUint32(offset + 4, true);
    const firstSwap = swapTerm(firstWord, firstKey, SWAP_FIRST_WORD);
    lastSwap = swapTerm(secondWord, secondKey, SWAP_SECOND_WORD);
    swapSum = (swapSum + firstSwap + lastSwap) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + firstWord, firstKey), MIX_FIRST_WORD);
    mixSum = (mixSum + mix) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + secondWord, secondKey), MIX_SECOND_WORD);
    mixSum = (mixSum + mix) >>> 0;
  }

  const checksum = new Uint8Array(8);
  const checksumView = new DataView(checksum.buffer);
  checksumView.setUint32(0, lastSwap ^ mix, true);
  checksumView.setUint32(4, swapSum ^ mixSum, true);
  return `${toUpperHex(checksum)}-${toUpperHex(digest)}`;
}

function escapeXml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function languageOf(voice) {
  return voice.match(/^[a-z]{2,}-[A-Z]{2}/)?.[0] ?? 'en-US';
}

function ssml(text, voice) {
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${languageOf(voice)}">`
    + `<voice name="${escapeXml(voice)}">`
    + `<prosody pitch="default" rate="default" volume="default">${escapeXml(text)}</prosody>`
    + '</voice></speak>';
}

/**
 * Synthesize one line. Resolves to MP3 bytes and Edge WordBoundary metadata.
 *
 * @param {string} text
 * @param {string} voice
 * @param {{ outputFormat?: string, timeoutMs?: number }} [options]
 */
export async function synthesizeEdge(text, voice, options = {}) {
  const outputFormat = options.outputFormat ?? 'audio-24khz-48kbitrate-mono-mp3';
  const timeoutMs = options.timeoutMs ?? 30000;
  const requestId = randomBytes(16).toString('hex');
  const connectionId = randomBytes(16).toString('hex');
  const token = await secMsGec(TRUSTED_CLIENT_TOKEN);
  const url = `${WSS_URL}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`
    + `&Sec-MS-GEC=${encodeURIComponent(token)}`
    + `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`
    + `&ConnectionId=${connectionId}`;

  const audioChunks = [];
  const metadata = [];
  let settled = false;
  let timer;

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      },
    });
    ws.binaryType = 'arraybuffer';

    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* closed */ }
      if (error) reject(error);
      else if (!audioChunks.length) reject(new Error('Edge TTS returned no audio'));
      else resolve({ audio: Buffer.concat(audioChunks), boundaries: metadata });
    };

    timer = setTimeout(() => finish(new Error(`Edge TTS timed out after ${timeoutMs}ms`)), timeoutMs);
    ws.once('error', (error) => finish(error));

    ws.once('open', () => {
      const config = {
        context: {
          synthesis: {
            audio: {
              metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'true' },
              outputFormat,
            },
          },
        },
      };
      ws.send(`Content-Type:application/json; charset=utf-8\r\nPath:speech.config${DELIM}${JSON.stringify(config)}`);
      const request = `X-RequestId:${requestId}\r\nContent-Type:application/ssml+xml\r\nPath:ssml${DELIM}${ssml(text, voice)}`;
      ws.send(request);
    });

    ws.on('message', (data) => {
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buffer.includes(Buffer.from('Path:turn.end'))) {
        finish();
        return;
      }
      if (buffer.includes(Buffer.from('Path:audio.metadata'))) {
        const start = buffer.indexOf(Buffer.from(DELIM)) + DELIM.length;
        try {
          const payload = JSON.parse(buffer.subarray(start).toString('utf8'));
          for (const item of payload.Metadata ?? []) {
            if (item.Type !== 'WordBoundary') continue;
            metadata.push({
              text: item.Data.text.Text,
              start: item.Data.Offset / 1e7,
              end: (item.Data.Offset + item.Data.Duration) / 1e7,
            });
          }
        } catch {
          // Ignore malformed metadata frames.
        }
        return;
      }
      if (buffer.includes(Buffer.from('Path:audio\r\n'))) {
        const marker = Buffer.from('Path:audio\r\n');
        const start = buffer.indexOf(marker) + marker.length;
        audioChunks.push(buffer.subarray(start));
      }
    });
  });
}

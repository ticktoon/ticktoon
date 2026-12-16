#!/usr/bin/env node
/**
 * Generate narration audio and caption cues with Edge TTS (@andresaya/edge-tts).
 *
 * narration.txt holds one line per caption. Each line is synthesized separately,
 * so the timeline gets exact line offsets. Edge returns WordBoundary metadata for
 * every word; cue boundaries and word times are real, and characters inside a
 * word are distributed evenly across that word.
 *
 * Usage:
 *   npm run voice
 *   npm run voice -- --write
 *   npm run voice -- --voice zh-CN-YunxiNeural
 */
import {
  copyFile, mkdir, mkdtemp, readFile, rm, writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { synthesizeEdge } from './edge-tts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

function usage() {
  console.log([
    'Usage: npm run voice -- [narration.txt] [options]',
    '',
    '  --voice NAME        Edge voice id (default: English, or Chinese for CJK text)',
    '  --gap SECONDS       silence between lines (default: 0.15)',
    '  --start SECONDS     where narration starts (default: 0.3)',
    '  --out-dir DIR       audio folder (default: assets/audio/narration)',
    '  --max-cue-chars N   hard split for long cues (default: 80)',
    '  --write             merge audio + cues into timeline.json',
    '  --dry-run           list lines and voice without synthesis',
    '',
    'narration.txt: one line per caption; blank lines and # comments ignored.',
  ].join('\n'));
}

function valueOf(flag) {
  const index = args.indexOf(flag);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
  return value;
}

if (args.includes('--help') || args.includes('-h')) {
  usage();
  process.exit(0);
}

const voiceArg = valueOf('--voice');
const gap = Number(valueOf('--gap') ?? 0.15);
const start = Number(valueOf('--start') ?? 0.3);
const outDir = valueOf('--out-dir') ?? 'assets/audio/narration';
const maxCueChars = Number(valueOf('--max-cue-chars') ?? 80);
const write = args.includes('--write');
const dryRun = args.includes('--dry-run');
const scriptArg = args.find((arg, index) => !arg.startsWith('--')
  && (index === 0 || !args[index - 1]?.startsWith('--')));
const scriptFile = path.resolve(root, scriptArg ?? 'narration.txt');

if (!Number.isFinite(gap) || gap < 0) throw new Error('--gap must be a non-negative number');
if (!Number.isFinite(start) || start < 0) throw new Error('--start must be a non-negative number');
if (!Number.isFinite(maxCueChars) || maxCueChars < 10) throw new Error('--max-cue-chars must be >= 10');

const configFile = path.join(root, 'ticktoon.json');
let config;
try {
  config = JSON.parse(await readFile(configFile, 'utf8'));
} catch {
  throw new Error('ticktoon.json not found; run this from a Ticktoon project');
}

let lines;
try {
  lines = (await readFile(scriptFile, 'utf8'))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
} catch {
  throw new Error(`cannot read ${path.relative(root, scriptFile)}`);
}
if (!lines.length) throw new Error(`${path.relative(root, scriptFile)} has no narration lines`);

const isCjk = (text) => /[㐀-鿿]/.test(text);
const defaultVoice = isCjk(lines[0]) ? 'zh-CN-XiaoxiaoNeural' : 'en-US-AndrewNeural';
const voice = voiceArg ?? defaultVoice;

function round(value) {
  return Number(value.toFixed(3));
}

async function synthesize(text, mediaFile) {
  const result = await synthesizeEdge(text, voice);
  if (!result.boundaries.length) {
    throw new Error('Edge TTS returned no word boundaries');
  }
  await writeFile(mediaFile, result.audio);
  return {
    boundaries: result.boundaries,
    duration: result.boundaries.at(-1).end + 0.15,
  };
}

function align(text, boundaries) {
  let cursor = 0;
  const words = [];
  for (const boundary of boundaries) {
    const index = text.indexOf(boundary.text, cursor);
    if (index < 0) continue;
    words.push({
      ...boundary,
      charStart: index,
      charEnd: index + boundary.text.length,
    });
    cursor = index + boundary.text.length;
  }
  return words;
}

function sentenceEnd(text, index) {
  if (!/[.!?;…。！？；]/.test(text[index] ?? '')) return false;
  let next = index + 1;
  while (next < text.length && /["'”’)】]/.test(text[next])) next += 1;
  return next >= text.length || /\s/.test(text[next]);
}

function groupCues(text, words) {
  if (!words.length) throw new Error('WordBoundary could not be aligned to the narration text');
  const groups = [];
  let from = 0;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    let endChar = word.charEnd;
    while (endChar < text.length && /[.,!?;:…。！？；：]/.test(text[endChar])) endChar += 1;
    const last = index === words.length - 1;
    const long = endChar - words[from].charStart > maxCueChars;
    if (sentenceEnd(text, word.charEnd) || last || long) {
      groups.push({
        words: words.slice(from, index + 1),
        text: text.slice(words[from].charStart, endChar).trim(),
        cueEndChar: endChar,
      });
      from = index + 1;
    }
  }
  return groups;
}

function fillChars(chars, cueStart, cueEnd) {
  let index = 0;
  while (index < chars.length) {
    if (chars[index]) {
      index += 1;
      continue;
    }
    let end = index;
    while (end < chars.length && !chars[end]) end += 1;
    const previous = index > 0 ? chars[index - 1][1] : cueStart;
    const next = end < chars.length ? chars[end][0] : cueEnd;
    const from = Math.max(cueStart, previous);
    const to = Math.max(from, Math.min(cueEnd, next));
    for (let i = index; i < end; i += 1) {
      const a = from + (to - from) * (i - index) / (end - index);
      const b = from + (to - from) * (i - index + 1) / (end - index);
      chars[i] = [a, b];
    }
    index = end;
  }
  return chars;
}

function buildChars(cueText, group, lineStart, cueStart, cueEnd) {
  const offset = group.words[0].charStart;
  const chars = new Array(cueText.length).fill(null);
  for (const word of group.words) {
    const from = word.charStart - offset;
    const to = word.charEnd - offset;
    const span = to - from;
    if (span <= 0 || from < 0 || to > chars.length) continue;
    const wordStart = lineStart + word.start;
    const wordEnd = lineStart + word.end;
    for (let i = 0; i < span; i += 1) {
      chars[from + i] = [
        wordStart + (wordEnd - wordStart) * i / span,
        wordStart + (wordEnd - wordStart) * (i + 1) / span,
      ];
    }
  }
  fillChars(chars, cueStart, cueEnd);
  return Array.from(cueText, (text, index) => {
    const [a, b] = chars[index];
    return {
      text,
      start: round(Math.max(cueStart, Math.min(cueEnd, a))),
      end: round(Math.max(cueStart, Math.min(cueEnd, Math.max(a, b)))),
    };
  });
}

function buildTimeline(outputs) {
  const audio = [];
  const cues = [];
  let cursor = start;
  for (const output of outputs) {
    const lineStart = cursor;
    const speechEnd = output.boundaries.at(-1).end;
    const lineDuration = Math.max(speechEnd + 0.05, output.audioDuration ?? 0);
    audio.push({
      src: `${outDir.replace(/\\/g, '/').replace(/\/$/, '')}/${output.name}`,
      at: round(lineStart),
      duration: round(lineDuration),
      role: 'narration',
      volume: 1,
    });

    const words = align(output.text, output.boundaries);
    for (const group of groupCues(output.text, words)) {
      const first = group.words[0];
      const last = group.words.at(-1);
      const cueStart = round(lineStart + first.start);
      const cueEnd = round(Math.min(lineStart + lineDuration, lineStart + last.end + 0.12));
      cues.push({
        text: group.text,
        start: cueStart,
        end: cueEnd,
        chars: buildChars(group.text, group, lineStart, cueStart, cueEnd),
      });
    }
    cursor = lineStart + lineDuration + gap;
  }
  return { audio, cues, end: cues.at(-1)?.end ?? start };
}

async function mergeTimeline(generated) {
  const timelineFile = path.join(root, 'timeline.json');
  let existing = {};
  try {
    existing = JSON.parse(await readFile(timelineFile, 'utf8'));
  } catch {
    // Start a new timeline.
  }
  const keptAudio = (Array.isArray(existing.audio) ? existing.audio : [])
    .filter((event) => event && (event.role === 'bgm' || event.role === 'sfx'));
  const timeline = { audio: [...keptAudio, ...generated.audio], cues: generated.cues };
  await writeFile(timelineFile, `${JSON.stringify(timeline, null, 2)}\n`, 'utf8');

  const needed = Math.ceil(generated.end + 0.05);
  if (Number(config.duration) < needed) {
    config.duration = needed;
    await writeFile(configFile, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    console.log(`duration: ${needed}s (extended to fit narration)`);
  }
  return keptAudio.length;
}

console.log(`voice: ${lines.length} line(s) from ${path.relative(root, scriptFile)}`);
console.log(`voice id: ${voice}`);
if (dryRun) {
  lines.forEach((line, index) => console.log(`  ${String(index + 1).padStart(2, '0')}  ${line}`));
  process.exit(0);
}

const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ticktoon-voice-'));
try {
  const outputs = [];
  for (let index = 0; index < lines.length; index += 1) {
    const name = `line-${String(index + 1).padStart(2, '0')}.mp3`;
    const mediaFile = path.join(tempDir, name);
    const { boundaries, duration } = await synthesize(lines[index], mediaFile);
    outputs.push({
      name,
      mediaFile,
      text: lines[index],
      boundaries,
      audioDuration: duration,
    });
    console.log(`  ${name}  ${round(boundaries.at(-1).end)}s  ${boundaries.length} words`);
  }

  const timeline = buildTimeline(outputs);
  await mkdir(path.join(root, outDir), { recursive: true });
  for (const output of outputs) {
    await copyFile(output.mediaFile, path.join(root, outDir, output.name));
  }
  await writeFile(path.join(root, 'voice.timeline.json'), `${JSON.stringify(timeline, null, 2)}\n`, 'utf8');

  console.log(`audio: ${path.join(outDir, '*').replace(/\\/g, '/')}`);
  console.log(`cues:  ${timeline.cues.length}, ends at ${timeline.end.toFixed(2)}s`);
  console.log('wrote voice.timeline.json');
  if (write) {
    const kept = await mergeTimeline(timeline);
    console.log(`wrote timeline.json (kept ${kept} non-narration audio event(s))`);
  } else {
    console.log('run again with --write to merge into timeline.json');
  }
} finally {
  await rm(tempDir, { recursive: true, force: true });
}

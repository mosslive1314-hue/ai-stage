// Headless deployment adapter for OpenFilm's public render module; no Studio is started.
import { parseArgs } from 'node:util';
import { render } from '../vendor/openfilm/packages/openfilm/src/render.mjs';
import { readFile, writeFile, realpath } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve, relative, isAbsolute } from 'node:path';

const { values, positionals } = parseArgs({ options: { fps: { type: 'string' }, out: { type: 'string' } }, allowPositionals: true });
if (positionals.length !== 1 || positionals[0] !== 'render' || !values.out || !/^edited[a-f0-9]{32}\.mp4$/.test(values.out)) throw new Error('Invalid film delivery request');
const fps = Number(values.fps);
if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('Invalid film frame rate');
async function transcode(source, target) {
  await new Promise((yes, no) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-n', '-i', source, '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '18', '-b:v', '0', '-g', '1', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', target], { stdio: ['ignore', 'ignore', 'inherit'] });
    const stop = () => { child.kill('SIGTERM'); };
    process.once('SIGTERM', stop);
    child.once('error', error => { process.off('SIGTERM', stop); no(error); });
    child.once('close', code => { process.off('SIGTERM', stop); code === 0 ? yes() : no(new Error('Viewport video normalization failed')); });
  });
}
try {
  const root = await realpath(process.cwd());
  const manifest = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8'));
  let html = await readFile(resolve(root, 'film.html'), 'utf8');
  const normalized = [];
  for (const part of manifest.parts) {
    if (!/^assets\/camera\d+Part\d+\.(mp4|webm)$/.test(part.path)) throw new Error('Invalid viewport media path');
    if (!part.path.endsWith('.mp4')) continue;
    const source = await realpath(resolve(root, part.path)), offset = relative(root, source);
    if (offset.startsWith('..') || isAbsolute(offset)) throw new Error('Viewport media escaped project');
    // The ARM64 headless shell cannot decode this browser's H.264 captures.
    // Keep original clips and timeline, and render a VP9 sidecar with identical timing.
    const path = part.path.replace(/\.mp4$/, '.' + values.out.slice(6, -4) + '.webm');
    await transcode(source, resolve(root, path));
    html = html.split(part.path).join(path);
    normalized.push({ source: part.path, path, codec: 'vp9' });
  }
  const entry = 'renderFilm' + values.out.slice(6, -4) + '.html';
  await writeFile(resolve(root, entry), html, { flag: 'wx' });
  await writeFile(resolve(root, entry + '.json'), JSON.stringify({ normalized, sourceTimeline: 'film.html', sourceTake: manifest.takeId }), { flag: 'wx' });
  const result = await render([], { timeline: html, fps, out: values.out, workers: 1, straight: false, fine: true });
  for (const line of result.lines ?? []) console.log(line);
  if (result.ok === false) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : 'OpenFilm rendering failed');
  process.exitCode = 1;
}

import { z } from "@toonflow/nodes-scaffold/runtime";

export type VoiceAudio = { format: "pcm-f32le"; sampleRate: 16000; data: string };
export type TakeVoiceCue = { id: string; actor: string; role: "director-input"; offsetUs: number; durationUs: number; digest: string; samples: number };
export type TakeRecordingClock = { id: string; startedAt: number };
export function readVoiceAudio(input: unknown): { audio: VoiceAudio; pcm: Uint8Array; samples: number } {
  const audio = z.strictObject({ format: z.literal("pcm-f32le"), sampleRate: z.literal(16000), data: z.string().min(21336).max(1280000).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).parse(input);
  const decoded = atob(audio.data), pcm = Uint8Array.from(decoded, character => character.charCodeAt(0));
  if (btoa(decoded) !== audio.data || pcm.length % 4 || pcm.length < 16000 || pcm.length > 960000) throw new Error("语音应为 0.25–15 秒的 16kHz 单声道 PCM");
  const view = new DataView(pcm.buffer);
  for (let index = 0; index < pcm.length; index += 4) { const sample = view.getFloat32(index, true); if (!Number.isFinite(sample) || Math.abs(sample) > 1) throw new Error("语音包含无效采样"); }
  return { audio, pcm, samples: pcm.length / 4 };
}
export function voiceWav(pcm: Uint8Array) {
  const data = new Uint8Array(44 + pcm.length), view = new DataView(data.buffer);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) data[offset + i] = value.charCodeAt(i); };
  text(0, "RIFF"); view.setUint32(4, data.length - 8, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 3, true); view.setUint16(22, 1, true); view.setUint32(24, 16000, true); view.setUint32(28, 64000, true); view.setUint16(32, 4, true); view.setUint16(34, 32, true); text(36, "data"); view.setUint32(40, pcm.length, true); data.set(pcm, 44);
  return data;
}

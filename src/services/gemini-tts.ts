// Gemini TTS gọi trực tiếp từ máy bằng key trong máy. Cùng cách làm với server bản web:
// cùng model dự phòng, cùng giọng, cùng prompt theo trình độ, ghép PCM thành WAV, cache file,
// và tính thời điểm bắt đầu từng câu để tô sáng câu đang đọc.
import { fromByteArray, toByteArray } from 'base64-js';
import { ALIGN_URL } from '@/config';
import { alignSentences } from '@/services/align';
import { Directory, File, Paths } from 'expo-file-system';

import { getKeys, getLevel, getModel, type Level } from '@/services/gemini-settings';
import { samplesToPcm, trimTailBurst } from '@/utils/audio';
import {
  computeMarks,
  detectSpeakers,
  findPauses,
  flatSentences,
  type Pause,
  splitSentences,
} from '@/utils/sentences';

// Các model TTS thử lần lượt (giống server)
export const TTS_MODELS = [
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
  'gemini-3.1-flash-tts-preview',
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
] as const;

// Chỉ hai model này cần tách hội thoại thành từng lượt nói (mỗi lượt khai báo speaker) và nhận cách đọc qua systemInstruction;
// các model còn lại nhận cả hội thoại thành một khối văn bản có nhãn "Tên:" kèm chỉ dẫn cách đọc ngay trong nội dung.
const TURN_SPLIT_MODELS: readonly string[] = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];

const VOICE = 'Kore';
const SPEAKER_VOICES = [VOICE, 'Puck'];
const SAMPLE_RATE = 24000;
const CHUNK_MAX = 3000;
const CACHE_VERSION = 'v3'; // đổi số này khi định dạng cache thay đổi (v3: bỏ audio cũ có chỉ dẫn bị đọc thành tiếng / đuôi rè)

// Gemini hiểu chỉ dẫn dạng "Say <cách đọc>: <nội dung>"; giống LEVEL_PROMPTS trong server
const LEVEL_PROMPTS: Record<Level, string> = {
  A1: 'Say very slowly and clearly, like a teacher speaking to a beginner, with a short pause between sentences: ',
  A2: 'Say slowly and clearly, with a short pause between sentences: ',
  B1: 'Say at a slightly slow, clear pace: ',
  B2: 'Say at a natural, moderate pace: ',
  C1: 'Say at a natural conversational pace: ',
  C2: 'Say at a fast, fluent native-speaker pace: ',
};

type GeminiBody = {
  candidates?: { content?: { parts?: { text?: string; inlineData?: { data?: string; mimeType?: string } }[] } }[];
  error?: { message?: string };
};

export class GeminiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const endpoint = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

export async function callGemini(model: string, key: string, body: object): Promise<GeminiBody> {
  const res = await fetch(endpoint(model), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: GeminiBody = {};
  try {
    data = JSON.parse(text) as GeminiBody;
  } catch {
    // không phải JSON, giữ data rỗng
  }
  if (!res.ok) throw new GeminiError(res.status, data.error?.message || text.slice(0, 200));
  return data;
}

// Key hết hạn mức (429) hoặc sai / bị khoá (401, 403) được cho nghỉ, lần sau thử key khác trước.
// Trạng thái nghỉ chỉ nằm trong bộ nhớ, mở lại app là thử lại từ đầu.
const cooldown = new Map<string, number>();
const COOL_QUOTA = 10 * 60 * 1000;
const COOL_AUTH = 60 * 60 * 1000;

export async function withKeys<T>(model: string, keys: string[], fn: (key: string) => Promise<T>): Promise<T> {
  const now = Date.now();
  const ready = keys.filter((k) => (cooldown.get(`${model}|${k}`) ?? 0) <= now);
  let last: unknown = null;
  for (const key of ready.length ? ready : keys) {
    try {
      return await fn(key);
    } catch (e) {
      last = e;
      const id = `${model}|${key}`;
      const status = e instanceof GeminiError ? e.status : 0;
      if (status === 429) cooldown.set(id, Date.now() + COOL_QUOTA);
      else if (status === 401 || status === 403) cooldown.set(id, Date.now() + COOL_AUTH);
    }
  }
  throw last instanceof Error ? last : new Error('Không có key Gemini dùng được.');
}

// Gộp các dòng nguyên vẹn thành đoạn <= CHUNK_MAX ký tự, để nhãn người nói vẫn ở đầu dòng
function chunkLines(content: string, max = CHUNK_MAX): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    if (line.length > max) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
      for (let i = 0; i < line.length; i += max) out.push(line.slice(i, i + max));
      continue;
    }
    if (cur && cur.length + 1 + line.length > max) {
      out.push(cur);
      cur = line;
    } else {
      cur = cur ? `${cur}\n${line}` : line;
    }
  }
  if (cur) out.push(cur);
  return out;
}

type Pcm = { bytes: Uint8Array; rate: number };

// Hội thoại 2 người: tách thành từng lượt nói, mỗi lượt khai báo người nói (chỉ dùng cho TURN_SPLIT_MODELS)
function turnParts(text: string, names: [string, string]): { text: string; speech_metadata: { speaker: string } }[] {
  const segs: { speaker: string; text: string }[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const m = /^\s*([^:]+):\s*(.*)$/.exec(line);
    const who = m ? m[1].trim() : '';
    if (m && names.includes(who)) segs.push({ speaker: who, text: m[2].trim() });
    else if (segs.length) segs[segs.length - 1].text += `\n${line.trim()}`;
    else segs.push({ speaker: names[0], text: line.trim() });
  }
  return segs.map((g) => ({ text: g.text, speech_metadata: { speaker: g.speaker } }));
}

// Cách đọc cho model 3.8 (lấy từ LEVEL_PROMPTS, bỏ "Say " ở đầu và dấu ":" ở cuối). Model 3.8 đọc nguyên văn mọi chữ trong contents,
// nên cách đọc không được nằm trong nội dung mà gửi qua systemInstruction.
const styleInstruction = (level: Level): string =>
  `Read the user's text aloud exactly as written, in this style: ${LEVEL_PROMPTS[level].replace(/^Say\s+/i, '').replace(/:\s*$/, '').trim()}. ` +
  'Never speak these instructions or any other words that are not in the text.';

async function ttsChunk(
  model: string,
  key: string,
  text: string,
  level: Level,
  speakers: [string, string] | null,
): Promise<Pcm> {
  const splitsTurns = TURN_SPLIT_MODELS.includes(model);
  const contentParts = splitsTurns
    ? speakers
      ? turnParts(text, speakers)
      : [{ text }]
    : [
        {
          text: speakers
            ? `${LEVEL_PROMPTS[level].replace(/:\s*$/, '')}. Read this conversation between ${speakers[0]} and ${speakers[1]}:\n${text}`
            : LEVEL_PROMPTS[level] + text,
        },
      ];
  const speechConfig = speakers
    ? {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: speakers.map((name, k) => ({
            speaker: name,
            voiceConfig: { prebuiltVoiceConfig: { voiceName: SPEAKER_VOICES[k] } },
          })),
        },
      }
    : { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } };

  const send = (withStyle: boolean) =>
    callGemini(model, key, {
      contents: [{ role: 'user', parts: contentParts }],
      ...(withStyle ? { systemInstruction: { parts: [{ text: styleInstruction(level) }] } } : {}),
      generationConfig: { responseModalities: ['AUDIO'], speechConfig },
    });
  let data: GeminiBody;
  try {
    data = await send(splitsTurns);
  } catch (e) {
    // Model không nhận systemInstruction (HTTP 400): gửi lại không kèm cách đọc, tránh phải đổi model chỉ vì lý do này
    if (splitsTurns && e instanceof GeminiError && e.status === 400 && /instruction/i.test(e.message)) data = await send(false);
    else throw e;
  }
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const inline = parts.find((p) => p.inlineData?.data)?.inlineData;
  if (!inline?.data) throw new GeminiError(200, 'Gemini không trả về âm thanh.');
  const rate = Number(/rate=(\d+)/.exec(inline.mimeType ?? '')?.[1]) || SAMPLE_RATE;
  const rawBytes = toByteArray(inline.data);
  // Cắt tiếng rè ở cuối đoạn (nếu có); không có nhiễu thì giữ nguyên
  const samples = pcmSamples(rawBytes);
  const trimmed = trimTailBurst(samples, rate);
  return { bytes: trimmed.length < samples.length ? samplesToPcm(trimmed) : rawBytes, rate };
}

// PCM 16-bit little-endian -> mẫu có dấu
function pcmSamples(bytes: Uint8Array): Int16Array {
  const n = bytes.length >> 1;
  const out = new Int16Array(n);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true);
  return out;
}

// WAV 16-bit mono từ PCM thô (giống wavFromPcm của server)
function wavFromPcm(pcm: Uint8Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const dv = new DataView(out.buffer);
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i);
  };
  str(0, 'RIFF');
  dv.setUint32(4, 36 + pcm.length, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  str(36, 'data');
  dv.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

// Xóa mọi file audio cache của một ghi chú (khi đổi nội dung hoặc xóa ghi chú)
export function clearNoteCache(noteId: string): void {
  try {
    const prefix = `tts-${noteId}-`;
    for (const item of new Directory(Paths.cache).list()) {
      if (item instanceof File && item.name.startsWith(prefix)) item.delete();
    }
  } catch {
    // thư mục cache chưa có hoặc không đọc được: không có gì để xóa
  }
}

// Hash ngắn để đặt tên file cache theo nội dung
function hashOf(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

export type Synth = {
  uri: string;
  cached: boolean;
  marks: number[] | null;
  ends: number[] | null;
  refining: boolean; // còn đang tính mốc chính xác ở nền
};

type CacheMeta = {
  marks: number[] | null;
  ends?: number[] | null;
  src?: string;
  pauseMarks?: number[] | null; // mốc theo khoảng nghỉ (để so sánh)
  geminiMarks?: number[]; // mốc Gemini trả về (đang dùng để phát)
  geminiEnds?: number[];
};

type Pause = { a: number; b: number; dur: number };

// Gửi WAV lên Gemini, nhờ đọc thời điểm bắt đầu / kết thúc của từng câu (giây, tính từ đầu audio)
async function timeWithGemini(
  wav: Uint8Array,
  texts: string[],
  keys: string[],
  model: string,
  dur: number,
): Promise<{ starts: number[]; ends: number[] } | null> {
  const list = texts.map((t, i) => `${i + 1}. ${t}`).join('\n');
  const prompt =
    `The audio reads the numbered sentences below, in order. For each sentence give the time in MILLISECONDS ` +
    `(integers), measured from the start of the audio, when the speaker starts and finishes saying it. Ignore silence. ` +
    `Reply ONLY with a JSON array of ${texts.length} objects like [{"i": 1, "start": 0, "end": 1200}].\n\n${list}`;
  try {
    const data = await withKeys(model, keys, (key) =>
      callGemini(model, key, {
        contents: [
          {
            role: 'user',
            parts: [{ inlineData: { mimeType: 'audio/wav', data: fromByteArray(wav) } }, { text: prompt }],
          },
        ],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    );
    const raw = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    const arr = JSON.parse(raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim()) as unknown;
    if (!Array.isArray(arr) || arr.length !== texts.length) return null;

    const clamp = (x: number) => Math.max(0, Math.min(dur, x));
    const starts: number[] = [];
    const ends: number[] = [];
    for (const it of arr as { start?: unknown; end?: unknown }[]) {
      // Gemini trả về mili giây; đổi sang giây để dùng trong app
      const s0 = Number(it?.start) / 1000;
      const e0 = Number(it?.end) / 1000;
      if (!Number.isFinite(s0) || !Number.isFinite(e0)) return null;
      starts.push(clamp(s0));
      ends.push(clamp(e0));
    }
    // Mốc phải theo thứ tự thời gian
    for (let k = 1; k < starts.length; k++) if (starts[k] < starts[k - 1]) return null;
    return { starts, ends };
  } catch {
    return null;
  }
}

// Mốc Gemini dùng nguyên văn; chỉ sửa khi thứ tự bị đảo (đầu câu không lùi về trước cuối câu trước)
function orderedTimes(g: { starts: number[]; ends: number[] }): { starts: number[]; ends: number[] } {
  const starts = g.starts.slice();
  const ends = g.ends.slice();
  for (let k = 0; k < starts.length; k++) {
    if (k > 0 && starts[k] < ends[k - 1]) starts[k] = ends[k - 1];
    if (ends[k] < starts[k]) ends[k] = starts[k];
  }
  return { starts, ends };
}

// Các câu theo đúng thứ tự hiển thị (cùng cách tách với ghi chú)
const sentenceTexts = (content: string): string[] => content.split('\n').flatMap((l) => (l ? splitSentences(l) : []));

// Nội dung có dấu tiếng Việt thì nhận diện bằng tiếng Việt, còn lại là tiếng Anh
const languageOfNote = (content: string): string =>
  /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳýỷỹ]/i.test(content) ? 'vi' : 'en';

async function tryAlign(uri: string, texts: string[], lang: string): Promise<{ marks: number[]; ends: number[] } | null> {
  if (!ALIGN_URL || !texts.length) return null;
  try {
    return await alignSentences(uri, texts, lang);
  } catch {
    return null; // dịch vụ tắt hoặc lỗi: dùng cách căn theo khoảng nghỉ
  }
}

// Tính mốc chính xác ở nền (Whisper trước, Gemini nếu cần). Xong thì ghi lại cache và báo qua onTiming.
async function refineTiming(
  file: File,
  meta: File,
  texts: string[],
  lang: string,
  pauseMarks: number[] | null,
  gem: { wav: Uint8Array; keys: string[]; dur: number } | null,
  onTiming?: (r: Synth) => void,
): Promise<void> {
  let marks = pauseMarks;
  let ends: number[] | null = null;
  try {
    const aligned = await tryAlign(file.uri, texts, lang);
    if (aligned) {
      marks = aligned.marks;
      ends = aligned.ends;
      writeMeta(meta, { marks, ends, src: 'whisper', pauseMarks });
    } else if (gem) {
      const g = await timeWithGemini(gem.wav, texts, gem.keys, await getModel(), gem.dur);
      if (g) {
        const t = orderedTimes(g);
        marks = t.starts;
        ends = t.ends;
        writeMeta(meta, { marks, ends, src: 'gemini', pauseMarks, geminiMarks: g.starts, geminiEnds: g.ends });
      }
    }
  } catch {
    // lỗi thì giữ mốc theo khoảng nghỉ
  }
  onTiming?.({ uri: file.uri, cached: !gem, marks, ends, refining: false });
}

const writeMeta = (meta: File, data: CacheMeta): void => {
  meta.create({ overwrite: true });
  meta.write(JSON.stringify(data));
};

// Đọc cả ghi chú bằng Gemini. Trả về file WAV trong bộ nhớ đệm của máy và thời điểm bắt đầu từng câu.
// Nếu đã đọc nội dung này trước đó (cùng trình độ, cùng hội thoại) thì dùng lại file cũ, không gọi Gemini.
export async function synthesizeNote(
  content: string,
  noteId: string,
  onTiming?: (r: Synth) => void,
): Promise<Synth> {
  const keys = await getKeys();
  if (!keys.length) throw new Error('Chưa có key Gemini. Vào tab Cài đặt để thêm key.');

  const level = await getLevel();
  const speakers = detectSpeakers(content);
  const chunks = chunkLines(content);
  if (!chunks.length) throw new Error('Không có nội dung để đọc.');

  // Tên file có mã ghi chú để xóa được đúng file khi đổi nội dung hoặc xóa ghi chú
  const name = `tts-${noteId}-${hashOf(`${CACHE_VERSION}|${level}|${speakers ? speakers.join('|') : ''}|${content}`)}`;
  const file = new File(Paths.cache, `${name}.wav`);
  const meta = new File(Paths.cache, `${name}.json`);
  const texts = sentenceTexts(content);
  const lang = languageOfNote(content);

  if (file.exists) {
    let saved: CacheMeta | null = null;
    if (meta.exists) {
      try {
        saved = JSON.parse(await meta.text()) as CacheMeta;
      } catch {
        saved = null;
      }
    }
    // Có mốc rồi thì phát ngay; mốc cũ (theo khoảng nghỉ/Gemini) được căn lại bằng Whisper ở nền
    const pending = saved?.src !== 'whisper' && !!ALIGN_URL;
    if (pending) void refineTiming(file, meta, texts, lang, saved?.marks ?? null, null, onTiming);
    return { uri: file.uri, cached: true, marks: saved?.marks ?? null, ends: saved?.ends ?? null, refining: pending };
  }

  let lastErr: Error = new Error('không rõ lỗi');
  for (const model of TTS_MODELS) {
    try {
      const pieces: Pcm[] = [];
      for (const text of chunks) {
        pieces.push(await withKeys(model, keys, (key) => ttsChunk(model, key, text, level, speakers)));
      }

      // Thời điểm bắt đầu mỗi đoạn và các quãng lặng (chỗ nối giữa các đoạn luôn là ranh giới câu)
      const pauses: Pause[] = [];
      let t0 = 0;
      pieces.forEach((piece, n) => {
        if (n > 0) pauses.push({ a: t0, b: t0, dur: 0.5 });
        const samples = pcmSamples(piece.bytes);
        for (const p of findPauses(samples, piece.rate, t0)) pauses.push(p);
        t0 += samples.length / piece.rate;
      });
      const marks = computeMarks(flatSentences(content, speakers), pauses, t0);

      const total = pieces.reduce((n, p) => n + p.bytes.length, 0);
      const pcm = new Uint8Array(total);
      let off = 0;
      for (const p of pieces) {
        pcm.set(p.bytes, off);
        off += p.bytes.length;
      }
      const rate = pieces[pieces.length - 1].rate;

      file.create({ overwrite: true });
      const wav = wavFromPcm(pcm, rate);
      file.write(wav);

      // Ghi ngay mốc theo khoảng nghỉ để phát luôn; mốc chính xác tính nền rồi báo qua onTiming
      writeMeta(meta, { marks, ends: null, src: 'pause', pauseMarks: marks });
      console.log('[timing]', JSON.stringify({ src: 'pause', pause: marks }));
      void refineTiming(file, meta, texts, lang, marks, { wav, keys, dur: t0 }, onTiming);
      return { uri: file.uri, cached: false, marks, ends: null, refining: true };
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw new Error(`Gemini không đọc được: ${lastErr.message}`);
}

// Thử một key: gọi model dịch với một câu ngắn
export async function testKey(key: string, model: string): Promise<{ ok: boolean; text: string }> {
  try {
    const data = await callGemini(model, key, {
      contents: [{ role: 'user', parts: [{ text: 'Reply with the single word: OK' }] }],
    });
    const sample = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
    return { ok: true, text: `dùng được ✓ (${sample.slice(0, 40) || 'không có nội dung'})` };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : 'lỗi không xác định' };
  }
}

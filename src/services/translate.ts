// Dịch: ưu tiên Gemini bằng key đã nhập trong Cài đặt (có từ loại, ổn định);
// không có key hoặc lỗi thì dùng Google Translate trực tiếp. Giọng đọc bằng giọng máy.
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Speech from 'expo-speech';

import { callGemini, withKeys } from '@/services/gemini-tts';
import { getKeys, getModel } from '@/services/gemini-settings';
import { languageOf } from '@/services/speech';

export const TARGET_LANG = 'vi';

export type DictGroup = { pos: string; terms: string[] };
export type Translation =
  | { ok: true; text: string; from: string; to: string; dict: DictGroup[]; ipa?: string }
  | { ok: false; error: string };

const cache = new Map<string, Translation>();
const CACHE_MAX = 200;

const LANG_NAME: Record<string, string> = { vi: 'Vietnamese', en: 'English' };

// Dịch bằng Gemini, trả về JSON: bản dịch và từ loại (nếu là từ đơn)
async function translateWithGemini(text: string, target: string): Promise<Translation> {
  const keys = await getKeys();
  if (!keys.length) throw new Error('no-key');
  const model = await getModel();
  const single = !/\s/.test(text.trim()) && text.trim().length <= 40;
  const lang = LANG_NAME[target] ?? target;
  const shape =
    '{"from": "<source language code>", "text": "<translation>", ' +
    '"ipa": "<IPA transcription of the source text, without slashes>", ' +
    `"dict": [{"pos": "<part of speech in ${lang}>", "terms": ["<meaning>", ...]}]}`;
  const prompt =
    `Translate the text below into ${lang}. ` +
    `Reply ONLY with JSON of this shape: ${shape}. ` +
    (single
      ? 'The text is a single word: give its IPA (American English) in ipa, and list its common meanings grouped by part of speech in dict.'
      : 'The text is not a single word: give the IPA (American English) of the whole text in ipa, word by word, keeping the same word order and keeping every punctuation mark (, . ? ! ; :) from the text at the same position; set dict to [].') +
    `\n\nText:\n${text.slice(0, 5000)}`;

  const data = await withKeys(model, keys, (key) =>
    callGemini(model, key, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  );
  const raw = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  const j = JSON.parse(raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim()) as {
    from?: string;
    text?: string;
    ipa?: string;
    dict?: { pos?: string; terms?: string[] }[];
  };
  if (!j.text) throw new Error('empty');
  const dict: DictGroup[] = (j.dict ?? []).flatMap((g) =>
    g.pos && Array.isArray(g.terms) && g.terms.length ? [{ pos: String(g.pos), terms: g.terms.map(String) }] : [],
  );
    let ipa = typeof j.ipa === 'string' ? j.ipa.replace(/[\/\[\]]/g, '').trim() : '';
  // Đảm bảo dấu câu cuối của văn bản gốc luôn có trong phiên âm
  const endMark = text.trim().match(/[.!?;:]+$/)?.[0];
  if (ipa && endMark && !/[.!?;:]$/.test(ipa)) ipa += endMark;
  return { ok: true, text: j.text, from: j.from || 'auto', to: target, dict, ...(ipa ? { ipa } : {}) };
}

// Google Translate trực tiếp (dự phòng, dễ bị giới hạn khi dùng nhiều)
async function translateWithGoogle(text: string, target: string): Promise<Translation> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
    target,
  )}&dt=t&dt=bd&q=${encodeURIComponent(text.slice(0, 5000))}`;
  const r = await fetch(url);
  if (r.status === 429) throw new Error('rate-limit');
  if (!r.ok) throw new Error(`http-${r.status}`);
  const d = (await r.json()) as unknown[];

  const parts = Array.isArray(d[0]) ? (d[0] as unknown[]) : [];
  const out = parts.map((p) => (Array.isArray(p) && typeof p[0] === 'string' ? p[0] : '')).join('');
  if (!out) throw new Error('empty');

  const posRaw = Array.isArray(d[1]) ? (d[1] as unknown[]) : [];
  const dict: DictGroup[] = posRaw.flatMap((g) => {
    if (!Array.isArray(g)) return [];
    const terms = Array.isArray(g[2])
      ? (g[2] as unknown[]).flatMap((t) => (Array.isArray(t) && typeof t[0] === 'string' ? [t[0]] : []))
      : [];
    return terms.length ? [{ pos: String(g[0]), terms }] : [];
  });
  const from = typeof d[2] === 'string' ? d[2] : 'auto';
  return { ok: true, text: out, from, to: target, dict };
}

export async function translateText(text: string, target: string = TARGET_LANG): Promise<Translation> {
  const key = `${target}|${text}`;
  const hit = cache.get(key);
  if (hit) return hit;

  let res: Translation | null = null;
  try {
    res = await translateWithGemini(text, target);
  } catch {
    res = null; // không có key hoặc Gemini lỗi: thử Google
  }
  if (!res) {
    try {
      res = await translateWithGoogle(text, target);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      res = {
        ok: false,
        error:
          msg === 'rate-limit'
            ? 'Quá nhiều lượt dịch, thử lại sau ít phút. Hoặc thêm key Gemini trong Cài đặt.'
            : 'Không dịch được. Kiểm tra mạng hoặc thêm key Gemini trong Cài đặt.',
      };
    }
  }

  if (res.ok) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, res);
  }
  return res;
}

// ---- Đọc từ / đoạn trong hộp dịch: giọng Google (như web), lỗi thì dùng giọng máy ----
let player: AudioPlayer | null = null;
let listener: { remove: () => void } | null = null;

const ttsUrl = (text: string, lang: string) =>
  `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`;

// Google TTS chỉ nhận đoạn ngắn (~180 ký tự): cắt theo khoảng trắng
function splitForTts(text: string, max = 180): string[] {
  const out: string[] = [];
  let cur = '';
  for (const piece of text.split(/(\s+)/)) {
    if ((cur + piece).length > max) {
      if (cur.trim()) out.push(cur.trim());
      cur = piece.trimStart();
    } else {
      cur += piece;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function releasePlayer(): void {
  listener?.remove();
  listener = null;
  if (player) {
    try {
      player.pause();
      player.remove();
    } catch {
      // đã giải phóng rồi
    }
    player = null;
  }
}

export function stopSpeak(): void {
  releasePlayer();
  Speech.stop();
}

export async function speakText(text: string, lang?: string): Promise<void> {
  stopSpeak();
  const tl = lang ?? (languageOf(text) === 'vi-VN' ? 'vi' : 'en');
  const chunks = splitForTts(text);
  if (!chunks.length) return;

  try {
    const check = await fetch(ttsUrl(chunks[0], tl));
    if (!check.ok) throw new Error('tts-unavailable');
    await setAudioModeAsync({ playsInSilentMode: true });

    // Đọc lần lượt từng đoạn, hết đoạn này thì sang đoạn sau
    const playAt = (i: number) => {
      if (i >= chunks.length) {
        releasePlayer();
        return;
      }
      releasePlayer();
      const p = createAudioPlayer(ttsUrl(chunks[i], tl));
      player = p;
      listener = p.addListener('playbackStatusUpdate', (st) => {
        if (st.didJustFinish) playAt(i + 1);
      });
      p.play();
    };
    playAt(0);
  } catch {
    Speech.speak(text, { language: tl === 'vi' ? 'vi-VN' : 'en-US', rate: 0.9 });
  }
}

// Đánh dấu các từ / cụm từ đã lưu trong nội dung ghi chú (giống bản web).
// Khớp nguyên từ, không phân biệt hoa thường; cụm từ dài được ưu tiên trước.
import type { Word } from '@/types/sheet';

// Ranh giới từ: không đứng sát chữ / số / dấu thanh
const WORD_BEFORE = '(^|[^\\p{L}\\p{M}\\p{N}_])';
const WORD_AFTER = '(?![\\p{L}\\p{M}\\p{N}_])';
// Dự phòng nếu môi trường không hỗ trợ \p{...}: dùng dải ký tự Latin mở rộng (gồm tiếng Việt)
const FALLBACK_BEFORE = '(^|[^A-Za-z0-9_\\u00C0-\\u1EF9])';
const FALLBACK_AFTER = '(?![A-Za-z0-9_\\u00C0-\\u1EF9])';

export const wordKey = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

export type SavedMatcher = { re: RegExp; map: Map<string, Word> };

export function buildSavedMatcher(words: Word[]): SavedMatcher | null {
  const map = new Map<string, Word>();
  for (const w of words) {
    const k = wordKey(w.src);
    if (k && k.length <= 300 && !map.has(k)) map.set(k, w);
  }
  if (!map.size) return null;

  const alt = [...map.keys()]
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
    .join('|');

  try {
    return { re: new RegExp(`${WORD_BEFORE}(${alt})${WORD_AFTER}`, 'giu'), map };
  } catch {
    try {
      return { re: new RegExp(`${FALLBACK_BEFORE}(${alt})${FALLBACK_AFTER}`, 'gi'), map };
    } catch {
      return null;
    }
  }
}

export type Segment = { text: string; word?: Word };

// Tách một dòng thành các đoạn thường và đoạn đã lưu (có kèm từ để hiển thị nghĩa)
export function segmentLine(line: string, matcher: SavedMatcher | null): Segment[] {
  if (!matcher || !line) return [{ text: line }];
  const out: Segment[] = [];
  let pos = 0;
  matcher.re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = matcher.re.exec(line))) {
    const text = m[2];
    if (!text) {
      matcher.re.lastIndex++;
      continue;
    }
    const start = m.index + m[1].length;
    const end = start + text.length;
    if (start > pos) out.push({ text: line.slice(pos, start) });
    out.push({ text: line.slice(start, end), word: matcher.map.get(wordKey(text)) });
    pos = end;
  }
  if (pos < line.length) out.push({ text: line.slice(pos) });
  return out;
}

// Mã từ giống bản web (để từ lưu trên app và web trùng nhau trên Sheet)
export const wordIdOf = (s: string): string => s.trim().toLowerCase();

export type Token = { text: string; word: boolean };

// Tách đoạn văn thành từ và phần còn lại (dấu cách, dấu câu) để từng từ chạm được
export function splitWords(text: string): Token[] {
  let parts: string[];
  try {
    parts = text.split(/([\p{L}\p{M}\p{N}'’-]+)/u);
  } catch {
    parts = text.split(/([A-Za-z0-9À-ỹ'’-]+)/);
  }
  return parts
    .map((p, i) => ({ text: p, word: i % 2 === 1 && /[A-Za-z0-9À-ỹ]/.test(p) }))
    .filter((t) => t.text.length > 0);
}

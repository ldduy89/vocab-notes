// Gọi thẳng Apps Script của Google Sheet (không qua server Node)
import { SHEET_SCRIPT_URL, SHEET_SECRET } from '@/config';
import type { Note, Word } from '@/types/sheet';

type Ok = { ok: boolean; error?: string };

// Hàng thô từ Apps Script: id có thể là số, ghi chú cũ có thể thiếu trường
type RawWord = Omit<Word, 'id'> & { id: string | number };
type RawNote = {
  id: string | number;
  title: string;
  content: string;
  compare?: string;
  group?: string;
  pos?: number | string;
  createdAt?: number;
  updatedAt?: number;
};

async function getJson<T>(params: Record<string, string> = {}): Promise<T & Ok> {
  const qs = new URLSearchParams({ secret: SHEET_SECRET, ...params }).toString();
  const res = await fetch(`${SHEET_SCRIPT_URL}?${qs}`);
  const json = (await res.json()) as T & Ok;
  if (!json.ok) throw new Error(json.error || 'Không lấy được dữ liệu');
  return json;
}

async function postJson(body: Record<string, unknown>): Promise<Ok> {
  // text/plain để không bị preflight CORS khi chạy trên web; Apps Script vẫn đọc được JSON
  const res = await fetch(SHEET_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret: SHEET_SECRET, ...body }),
  });
  const json = (await res.json()) as Ok;
  if (!json.ok) throw new Error(json.error || 'Không lưu được');
  return json;
}

export async function fetchWords(): Promise<Word[]> {
  const { words = [] } = await getJson<{ words?: RawWord[] }>();
  return words.map((w) => ({ ...w, id: String(w.id) }));
}

export async function fetchNotes(): Promise<Note[]> {
  const { notes = [] } = await getJson<{ notes?: RawNote[] }>({ what: 'notes' });
  return notes.map((n) => ({
    id: String(n.id),
    title: n.title,
    content: n.content,
    compare: n.compare ?? '',
    group: (n.group ?? '').trim(),
    pos: Number(n.pos) || 0,
    createdAt: n.createdAt ?? 0,
    updatedAt: n.updatedAt ?? 0,
  }));
}

export async function upsertNote(note: Note): Promise<void> {
  await postJson({ action: 'note-upsert', note });
}

export async function removeNote(id: string): Promise<void> {
  await postJson({ action: 'note-remove', id });
}

// Từ đã lưu khi dịch: cùng định dạng với web (action add / remove, cột Words)
export async function upsertWord(w: Word): Promise<void> {
  const [from = '', to = ''] = w.lang.split('→');
  await postJson({
    action: 'add',
    word: { id: w.id, src: w.src, meaning: w.meaning, detail: w.detail, from, to, savedAt: w.savedAt, manual: w.manual },
  });
}

export async function removeWordRemote(id: string): Promise<void> {
  await postJson({ action: 'remove', id });
}

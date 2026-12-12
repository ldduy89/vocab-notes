// Gọi thẳng Apps Script của Google Sheet (không qua server Node)
import { getSheetConfig, isValidSheetUrl, type SheetConfig } from '@/services/sheet-settings';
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

// Lấy cấu hình từ Cài đặt; chưa nhập thì báo để người dùng vào Cài đặt
async function requireConfig(): Promise<SheetConfig> {
  const config = await getSheetConfig();
  if (!config.url || !config.secret) throw new Error('Chưa cấu hình Google Sheet. Vào Cài đặt để nhập địa chỉ và mã bí mật.');
  return config;
}

async function getJson<T>(params: Record<string, string> = {}, override?: SheetConfig): Promise<T & Ok> {
  const { url, secret } = override ?? (await requireConfig());
  const qs = new URLSearchParams({ secret, ...params }).toString();
  const res = await fetch(`${url}?${qs}`);
  const json = (await res.json()) as T & Ok;
  if (!json.ok) throw new Error(json.error || 'Không lấy được dữ liệu');
  return json;
}

async function postJson(body: Record<string, unknown>): Promise<Ok> {
  const { url, secret } = await requireConfig();
  // text/plain để không bị preflight CORS khi chạy trên web; Apps Script vẫn đọc được JSON
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret, ...body }),
  });
  const json = (await res.json()) as Ok;
  if (!json.ok) throw new Error(json.error || 'Không lưu được');
  return json;
}

// Thử kết nối bằng cấu hình đang nhập (chưa cần lưu)
export async function testSheet(config: SheetConfig): Promise<{ ok: boolean; text: string }> {
  const url = config.url.trim();
  const secret = config.secret.trim();
  if (!isValidSheetUrl(url)) return { ok: false, text: 'Địa chỉ phải bắt đầu bằng https://script.google.com và kết thúc bằng /exec' };
  if (!secret) return { ok: false, text: 'Chưa nhập mã bí mật' };
  try {
    const { notes = [] } = await getJson<{ notes?: unknown[] }>({ what: 'notes' }, { url, secret });
    return { ok: true, text: `Kết nối được (${notes.length} ghi chú)` };
  } catch (e) {
    return { ok: false, text: e instanceof Error && e.message ? e.message : 'Không kết nối được' };
  }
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

// Cấu hình (tab "Cấu hình"): các cặp khóa → giá trị dạng chữ
export type RemoteConfig = Record<string, string>;

export async function fetchConfig(): Promise<RemoteConfig> {
  const { config = {} } = await getJson<{ config?: RemoteConfig }>({ what: 'config' });
  return config;
}

export async function pushConfig(config: RemoteConfig): Promise<void> {
  await postJson({ action: 'config-set', config });
}

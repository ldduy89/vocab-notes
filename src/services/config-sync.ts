// Đồng bộ cài đặt (key Gemini, model, trình độ nghe) với tab "Cấu hình" trên Google Sheet.
// Địa chỉ và mã bí mật của Sheet thì không đồng bộ được (cần có chúng mới nối được Sheet), nên vẫn nhập tay trên mỗi máy.
// Sheet là bản gốc: mở app / vào Cài đặt thì kéo từ Sheet về; sửa cài đặt thì đẩy lên Sheet.
import {
  LEVELS,
  getKeys,
  getLevel,
  getModel,
  saveKeys,
  setLevel,
  setModel,
  type Level,
} from '@/services/gemini-settings';
import { fetchConfig, pushConfig, type RemoteConfig } from '@/services/sheet';
import { getSheetConfig } from '@/services/sheet-settings';

const K_KEYS = 'gemini.keys';
const K_MODEL = 'gemini.model';
const K_LEVEL = 'tts.level';

export type SyncResult = 'pulled' | 'pushed' | 'skipped';

async function sheetReady(): Promise<boolean> {
  const { url, secret } = await getSheetConfig();
  return Boolean(url && secret);
}

// Đẩy cài đặt trên máy lên Sheet. Chưa cấu hình Sheet thì bỏ qua.
export async function pushLocalConfig(): Promise<SyncResult> {
  if (!(await sheetReady())) return 'skipped';
  const config: RemoteConfig = {
    [K_KEYS]: JSON.stringify(await getKeys()),
    [K_MODEL]: await getModel(),
    [K_LEVEL]: await getLevel(),
  };
  await pushConfig(config);
  return 'pushed';
}

// Kéo cài đặt từ Sheet về máy. Sheet còn trống (lần đầu) thì đẩy cài đặt trên máy lên.
export async function pullRemoteConfig(): Promise<SyncResult> {
  if (!(await sheetReady())) return 'skipped';
  const remote = await fetchConfig();
  if (Object.keys(remote).length === 0) return pushLocalConfig();

  if (remote[K_KEYS] !== undefined) {
    try {
      const list: unknown = JSON.parse(remote[K_KEYS] || '[]');
      if (Array.isArray(list)) await saveKeys(list.filter((k): k is string => typeof k === 'string' && k.length > 0));
    } catch {
      // ô key trên Sheet bị sửa sai định dạng: giữ nguyên key trên máy
    }
  }
  if (remote[K_MODEL]?.trim()) await setModel(remote[K_MODEL]);
  if ((LEVELS as readonly string[]).includes(remote[K_LEVEL] ?? '')) await setLevel(remote[K_LEVEL] as Level);
  return 'pulled';
}

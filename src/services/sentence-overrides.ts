// Mốc đầu / cuối câu do người dùng chỉnh, lưu theo ghi chú và trình độ (giống bản web).
// Mốc chỉnh gắn với trình độ vì tốc độ đọc khác nhau thì thời lượng khác nhau.
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Ovr = { text: string; start?: number; end?: number };
export type OvrMap = Record<string, Ovr>; // khoá: "dòng-phần", ví dụ "2-0"

const keyOf = (noteId: string, level: string) => `tts.ovr.${noteId}.${level}`;

export async function loadOverrides(noteId: string, level: string): Promise<OvrMap> {
  try {
    const raw = await AsyncStorage.getItem(keyOf(noteId, level));
    return raw ? (JSON.parse(raw) as OvrMap) : {};
  } catch {
    return {};
  }
}

export async function saveOverrides(noteId: string, level: string, map: OvrMap): Promise<void> {
  try {
    if (!Object.keys(map).length) await AsyncStorage.removeItem(keyOf(noteId, level));
    else await AsyncStorage.setItem(keyOf(noteId, level), JSON.stringify(map));
  } catch {
    // bỏ qua: chỉ là lưu tạm trên máy
  }
}

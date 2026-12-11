// Bản sao dữ liệu trên máy để mở app nhanh và xem được khi offline
import AsyncStorage from '@react-native-async-storage/async-storage';

export const CACHE_KEYS = {
  words: 'cache.words',
  notes: 'cache.notes',
} as const;

export async function loadCache<T>(key: string): Promise<T | null> {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

export async function saveCache(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // bỏ qua: cache chỉ là bản sao tạm
  }
}

// Cấu hình Google Sheet (Apps Script Web App) lưu trong máy, nhập ở màn Cài đặt.
// Mã bí mật lưu trong SecureStore (web không có thì dùng AsyncStorage), địa chỉ lưu trong AsyncStorage.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const URL_STORE = 'sheet.url';
const SECRET_STORE = 'sheet.secret';

export type SheetConfig = { url: string; secret: string };

// Bản nhớ tạm để mỗi lần gọi Sheet không phải đọc lại bộ nhớ
let cached: SheetConfig | null = null;

// Địa chỉ Apps Script phải kết thúc bằng /exec
export const isValidSheetUrl = (url: string): boolean => /^https:\/\/script\.google\.com\/.+\/exec$/.test(url.trim());

async function readSecret(): Promise<string> {
  if (Platform.OS !== 'web') {
    try {
      return (await SecureStore.getItemAsync(SECRET_STORE)) ?? '';
    } catch {
      // rơi xuống AsyncStorage
    }
  }
  return (await AsyncStorage.getItem(SECRET_STORE)) ?? '';
}

async function writeSecret(secret: string): Promise<void> {
  if (Platform.OS !== 'web') {
    try {
      if (secret) await SecureStore.setItemAsync(SECRET_STORE, secret);
      else await SecureStore.deleteItemAsync(SECRET_STORE);
      return;
    } catch {
      // rơi xuống AsyncStorage
    }
  }
  if (secret) await AsyncStorage.setItem(SECRET_STORE, secret);
  else await AsyncStorage.removeItem(SECRET_STORE);
}

export async function getSheetConfig(): Promise<SheetConfig> {
  if (cached) return cached;
  const url = ((await AsyncStorage.getItem(URL_STORE)) ?? '').trim();
  const secret = (await readSecret()).trim();
  cached = { url, secret };
  return cached;
}

export async function saveSheetConfig(config: SheetConfig): Promise<void> {
  const url = config.url.trim();
  const secret = config.secret.trim();
  if (url) await AsyncStorage.setItem(URL_STORE, url);
  else await AsyncStorage.removeItem(URL_STORE);
  await writeSecret(secret);
  cached = { url, secret };
}

export async function clearSheetConfig(): Promise<void> {
  await saveSheetConfig({ url: '', secret: '' });
}

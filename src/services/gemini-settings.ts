// Cài đặt Gemini lưu trong máy: key lưu trong bộ nhớ bảo mật (SecureStore), model và trình độ lưu trong AsyncStorage
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

export const DEFAULT_MODEL = 'gemini-flash-lite-latest';
export const MAX_KEYS = 20;
export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type Level = (typeof LEVELS)[number];

const KEYS_STORE = 'gemini.keys';
const MODEL_STORE = 'gemini.model';
const LEVEL_STORE = 'tts.level';

export const keyHint = (key: string): string => key.slice(-4);

export async function getKeys(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(KEYS_STORE);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string' && k.length > 0) : [];
  } catch {
    return [];
  }
}

export async function saveKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) await SecureStore.deleteItemAsync(KEYS_STORE);
  else await SecureStore.setItemAsync(KEYS_STORE, JSON.stringify(keys));
}

// Thêm nhiều key (mỗi dòng một key), bỏ key trùng và giới hạn số lượng
export async function addKeys(text: string): Promise<{ added: number; total: number }> {
  const next = await getKeys();
  let added = 0;
  for (const line of text.split(/\r?\n/)) {
    const key = line.trim();
    if (!key || next.includes(key)) continue;
    if (next.length >= MAX_KEYS) break;
    next.push(key);
    added++;
  }
  await saveKeys(next);
  return { added, total: next.length };
}

export async function removeKey(index: number): Promise<void> {
  const keys = await getKeys();
  keys.splice(index, 1);
  await saveKeys(keys);
}

export async function getModel(): Promise<string> {
  return (await AsyncStorage.getItem(MODEL_STORE)) || DEFAULT_MODEL;
}

export async function setModel(model: string): Promise<void> {
  await AsyncStorage.setItem(MODEL_STORE, model.trim() || DEFAULT_MODEL);
}

export async function getLevel(): Promise<Level> {
  const v = await AsyncStorage.getItem(LEVEL_STORE);
  return (LEVELS as readonly string[]).includes(v ?? '') ? (v as Level) : 'B2';
}

export async function setLevel(level: Level): Promise<void> {
  await AsyncStorage.setItem(LEVEL_STORE, level);
}

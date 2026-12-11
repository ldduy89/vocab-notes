import { useCallback, useEffect, useState } from 'react';

import { CACHE_KEYS, loadCache, saveCache } from '@/services/cache';
import { fetchWords, removeWordRemote, upsertWord } from '@/services/sheet';
import type { Word } from '@/types/sheet';
import { wordIdOf } from '@/utils/saved-words';

export type NewWord = { src: string; meaning: string; detail: string; from: string; to: string };

// Từ vựng đọc từ Google Sheet; lưu thêm / bỏ từ khi dịch
export function useWords() {
  const [words, setWords] = useState<Word[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadCache<Word[]>(CACHE_KEYS.words).then((cached) => {
      if (cached) setWords(cached);
    });
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchWords();
      setWords(list);
      saveCache(CACHE_KEYS.words, list);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Không tải được từ vựng');
    } finally {
      setLoading(false);
    }
  }, []);

  const addWord = useCallback(
    async (input: NewWord) => {
      const w: Word = {
        id: wordIdOf(input.src),
        src: input.src.slice(0, 500),
        meaning: input.meaning,
        detail: input.detail,
        lang: `${input.from}→${input.to}`,
        savedAt: Date.now(),
        manual: false,
      };
      const next = [w, ...words.filter((x) => x.id !== w.id)];
      setWords(next);
      saveCache(CACHE_KEYS.words, next);
      try {
        await upsertWord(w);
        setError(null);
      } catch {
        setError('Đã lưu trên máy, chưa đồng bộ lên Sheet.');
      }
    },
    [words],
  );

  const removeWord = useCallback(
    async (id: string) => {
      const next = words.filter((x) => x.id !== id);
      setWords(next);
      saveCache(CACHE_KEYS.words, next);
      try {
        await removeWordRemote(id);
        setError(null);
      } catch {
        setError('Đã bỏ trên máy, chưa đồng bộ lên Sheet.');
      }
    },
    [words],
  );

  return { words, loading, error, reload, addWord, removeWord };
}

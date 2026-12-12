import { useCallback, useEffect, useMemo, useState } from 'react';

import { CACHE_KEYS, loadCache, saveCache } from '@/services/cache';
import { clearNoteCache } from '@/services/gemini-tts';
import { clearOverridesFor } from '@/services/sentence-overrides';
import { fetchNotes, removeNote, upsertNote } from '@/services/sheet';
import type { Note, NoteDraft } from '@/types/sheet';
import { groupBlocks, newId, sortByPos } from '@/utils/notes';

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
// Thông báo lỗi kèm lý do (nếu có)
const withReason = (text: string, e: unknown) => {
  const reason = e instanceof Error && e.message ? e.message : '';
  return reason ? `${text}: ${reason}` : text;
};

// Ghi chú: lưu trên máy trước, rồi đẩy lên Google Sheet
export function useNotes() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<string[]>([]);

  const commit = useCallback((next: Note[]) => {
    const sorted = sortByPos(next);
    setNotes(sorted);
    saveCache(CACHE_KEYS.notes, sorted);
  }, []);

  // Hiện bản đã lưu trước để mở nhanh, rồi tải lại từ Sheet
  useEffect(() => {
    loadCache<Note[]>(CACHE_KEYS.notes).then((cached) => {
      if (cached) setNotes(sortByPos(cached));
    });
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      commit(await fetchNotes());
    } catch (e) {
      setError(messageOf(e, 'Không tải được ghi chú'));
    } finally {
      setLoading(false);
    }
  }, [commit]);

  const save = useCallback(
    async (draft: NoteDraft) => {
      const now = Date.now();
      const existing = draft.id ? notes.find((n) => n.id === draft.id) : undefined;
      const note: Note = existing
        ? { ...existing, title: draft.title, content: draft.content, compare: draft.compare, group: draft.group, updatedAt: now }
        : {
            id: newId(),
            title: draft.title,
            content: draft.content,
            compare: draft.compare,
            group: draft.group,
            createdAt: now,
            updatedAt: now,
            pos: notes.length ? Math.min(...notes.map((n) => n.pos)) - 1 : 0,
          };
      // Đổi nội dung thì audio cũ không còn đúng: xóa cache của ghi chú
      if (existing && existing.content !== draft.content) clearNoteCache(existing.id);
      commit(existing ? notes.map((n) => (n.id === note.id ? note : n)) : [note, ...notes]);
      try {
        await upsertNote(note);
        setError(null);
      } catch (e) {
        setError(withReason('Đã lưu trên máy, chưa đồng bộ lên Sheet', e));
      }
    },
    [notes, commit],
  );

  const remove = useCallback(
    async (id: string) => {
      clearNoteCache(id);
      clearOverridesFor(id);
      commit(notes.filter((n) => n.id !== id));
      try {
        await removeNote(id);
        setError(null);
      } catch (e) {
        setError(withReason('Đã xóa trên máy, chưa xóa được trên Sheet', e));
      }
    },
    [notes, commit],
  );

  const toggleGroup = useCallback((name: string) => {
    setCollapsed((c) => (c.includes(name) ? c.filter((g) => g !== name) : [...c, name]));
  }, []);

  const blocks = useMemo(() => groupBlocks(notes), [notes]);
  const groups = useMemo(() => blocks.map((b) => b.name).filter((n) => n !== ''), [blocks]);

  return { notes, blocks, groups, loading, error, collapsed, toggleGroup, reload, save, remove };
}

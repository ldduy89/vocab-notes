import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, SectionList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { NoteEditor } from '@/components/note-editor';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset } from '@/constants/theme';
import { useNotes } from '@/hooks/use-notes';
import { useWords } from '@/hooks/use-words';
import type { Note, NoteDraft } from '@/types/sheet';
import { NO_GROUP, fmtDate, groupOf } from '@/utils/notes';

type Section = { title: string; count: number; data: Note[] };

export default function NotesScreen() {
  const { notes, blocks, groups, loading, error, collapsed, toggleGroup, reload, save, remove } = useNotes();
  const [editor, setEditor] = useState<NoteDraft | null>(null);
  const { words, reload: reloadWords, addWord, removeWord } = useWords();

  // Mở tab hoặc quay lại tab thì tải lại từ Sheet
  useFocusEffect(
    useCallback(() => {
      reload();
      reloadWords();
    }, [reload, reloadWords]),
  );

  const hasGroups = groups.length > 0;
  const sections: Section[] = useMemo(
    () =>
      blocks.map((b) => ({
        title: b.name,
        count: b.items.length,
        data: collapsed.includes(b.name) ? [] : b.items,
      })),
    [blocks, collapsed],
  );

  return (
    <ThemedView className="flex-1">
      <SafeAreaView className="w-full flex-1" style={{ paddingBottom: BottomTabInset }}>
        <View className="flex-row items-center justify-between px-4 py-2">
          <ThemedText type="smallBold">Ghi chú</ThemedText>
          <View className="flex-row items-center gap-2">
            <Pressable onPress={reload} disabled={loading} className="px-2 py-1">
              <ThemedText type="small" themeColor="textSecondary">
                {loading ? 'Đang tải…' : 'Tải lại'}
              </ThemedText>
            </Pressable>
            <Pressable
              onPress={() => setEditor({ title: '', content: '', compare: '', group: '' })}
              className="rounded-lg bg-[#1976d2] px-4 py-2 active:opacity-70">
              <ThemedText type="smallBold" className="text-white">
                + Thêm
              </ThemedText>
            </Pressable>
          </View>
        </View>

        {error ? (
          <ThemedText type="small" className="px-4 pb-2 text-[#c62828]">
            {error}
          </ThemedText>
        ) : null}

        <SectionList<Note, Section>
          style={{ flex: 1 }}
          sections={sections}
          keyExtractor={(n) => n.id}
          contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 16 }}
          onRefresh={reload}
          refreshing={loading}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) =>
            hasGroups ? (
              <Pressable onPress={() => toggleGroup(section.title)} className="mt-2 flex-row items-center gap-2 py-2">
                <ThemedText type="small" themeColor="textSecondary" className="w-4">
                  {collapsed.includes(section.title) ? '▸' : '▾'}
                </ThemedText>
                <ThemedText type="smallBold" className="flex-1 text-[#e5c07b]">
                  {section.title || NO_GROUP}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {section.count}
                </ThemedText>
              </Pressable>
            ) : null
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => setEditor({ ...item, group: groupOf(item) })}>
              <ThemedView type="backgroundElement" className="gap-0.5 rounded-lg p-4">
                <ThemedText type="smallBold" numberOfLines={1}>
                  {item.title}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {fmtDate(item.createdAt || item.updatedAt)}
                </ThemedText>
              </ThemedView>
            </Pressable>
          )}
          ListEmptyComponent={
            loading ? (
              <ActivityIndicator className="py-4" />
            ) : (
              <ThemedText type="small" themeColor="textSecondary" className="mt-6 px-4 text-center">
                Chưa có ghi chú. Bấm “+ Thêm” để tạo.
              </ThemedText>
            )
          }
        />
      </SafeAreaView>

      {editor ? (
        <NoteEditor
          draft={editor}
          groups={groups}
          words={words}
          onSaveWord={addWord}
          onRemoveWord={removeWord}
          onSave={save}
          onDelete={remove}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </ThemedView>
  );
}

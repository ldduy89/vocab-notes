import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, SectionList, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { NoteEditor } from '@/components/note-editor';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, Spacing } from '@/constants/theme';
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
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <ThemedText type="smallBold">Ghi chú</ThemedText>
          <View style={styles.headerActions}>
            <Pressable onPress={reload} disabled={loading} style={styles.textButton}>
              <ThemedText type="small" themeColor="textSecondary">
                {loading ? 'Đang tải…' : 'Tải lại'}
              </ThemedText>
            </Pressable>
            <Pressable
              onPress={() => setEditor({ title: '', content: '', compare: '', group: '' })}
              style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
              <ThemedText type="smallBold" style={styles.addButtonText}>
                + Thêm
              </ThemedText>
            </Pressable>
          </View>
        </View>

        {error ? (
          <ThemedText type="small" style={styles.error}>
            {error}
          </ThemedText>
        ) : null}

        <SectionList<Note, Section>
          style={styles.list}
          sections={sections}
          keyExtractor={(n) => n.id}
          contentContainerStyle={styles.listContent}
          onRefresh={reload}
          refreshing={loading}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) =>
            hasGroups ? (
              <Pressable onPress={() => toggleGroup(section.title)} style={styles.groupHeader}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.chevron}>
                  {collapsed.includes(section.title) ? '▸' : '▾'}
                </ThemedText>
                <ThemedText type="smallBold" style={styles.groupName}>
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
              <ThemedView type="backgroundElement" style={styles.card}>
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
              <ActivityIndicator style={styles.footer} />
            ) : (
              <ThemedText type="small" themeColor="textSecondary" style={styles.empty}>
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

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, width: '100%', paddingBottom: BottomTabInset },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  textButton: { paddingVertical: Spacing.one, paddingHorizontal: Spacing.two },
  addButton: {
    backgroundColor: '#1976d2',
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.two,
  },
  addButtonText: { color: '#ffffff' },
  pressed: { opacity: 0.7 },
  error: { color: '#c62828', paddingHorizontal: Spacing.three, paddingBottom: Spacing.two },
  list: { flex: 1 },
  listContent: { gap: Spacing.two, paddingHorizontal: Spacing.three, paddingBottom: Spacing.three },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    marginTop: Spacing.two,
  },
  chevron: { width: Spacing.three },
  groupName: { flex: 1, color: '#e5c07b' },
  card: { padding: Spacing.three, borderRadius: Spacing.two, gap: Spacing.half },
  footer: { paddingVertical: Spacing.three },
  empty: { textAlign: 'center', marginTop: Spacing.four, paddingHorizontal: Spacing.three },
});

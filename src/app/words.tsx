import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useWords } from '@/hooks/use-words';
import type { Word } from '@/types/sheet';
import { norm } from '@/utils/notes';

export default function WordsScreen() {
  const theme = useTheme();
  const { words, loading, error, reload } = useWords();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Word | null>(null);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  const filtered = useMemo(() => {
    const s = norm(query.trim());
    if (!s) return words;
    return words.filter((w) => norm(`${w.src} ${w.meaning} ${w.detail}`).includes(s));
  }, [words, query]);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.top}>
          <ThemedText type="smallBold">Từ vựng</ThemedText>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Tìm từ, nghĩa…"
            placeholderTextColor={theme.textSecondary}
            autoCorrect={false}
            autoCapitalize="none"
            style={[styles.search, { color: theme.text, backgroundColor: theme.backgroundElement }]}
          />
          <ThemedText type="small" themeColor="textSecondary">
            {filtered.length} từ
          </ThemedText>
        </View>

        {error ? (
          <ThemedText type="small" style={styles.error}>
            {error}
          </ThemedText>
        ) : null}

        <FlatList<Word>
          style={styles.list}
          data={filtered}
          keyExtractor={(w) => w.id}
          contentContainerStyle={styles.listContent}
          onRefresh={reload}
          refreshing={loading}
          ListEmptyComponent={
            <ThemedText type="small" themeColor="textSecondary" style={styles.empty}>
              {loading ? 'Đang tải…' : 'Chưa có từ nào.'}
            </ThemedText>
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => setPicked(item)}>
              <ThemedView type="backgroundElement" style={styles.card}>
                <ThemedText type="smallBold">{item.src}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                  {item.meaning}
                </ThemedText>
              </ThemedView>
            </Pressable>
          )}
        />
      </SafeAreaView>

      <Modal visible={!!picked} transparent animationType="fade" onRequestClose={() => setPicked(null)}>
        <Pressable style={styles.backdrop} onPress={() => setPicked(null)}>
          <Pressable>
            <ThemedView type="backgroundElement" style={styles.modal}>
              {picked ? (
                <>
                  <ThemedText type="subtitle">{picked.src}</ThemedText>
                  <ThemedText type="default">{picked.meaning}</ThemedText>
                  {picked.detail ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      {picked.detail}
                    </ThemedText>
                  ) : null}
                  {picked.lang ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      {picked.lang}
                    </ThemedText>
                  ) : null}
                </>
              ) : null}
              <Pressable onPress={() => setPicked(null)} style={styles.close}>
                <ThemedText type="smallBold" style={styles.closeText}>
                  Đóng
                </ThemedText>
              </Pressable>
            </ThemedView>
          </Pressable>
        </Pressable>
      </Modal>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, width: '100%', paddingBottom: BottomTabInset },
  top: { paddingHorizontal: Spacing.three, paddingVertical: Spacing.two, gap: Spacing.two },
  search: { borderRadius: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two, fontSize: 15 },
  error: { color: '#c62828', paddingHorizontal: Spacing.three, paddingBottom: Spacing.two },
  list: { flex: 1 },
  listContent: { gap: Spacing.two, paddingHorizontal: Spacing.three, paddingBottom: Spacing.three },
  card: { padding: Spacing.three, borderRadius: Spacing.two, gap: Spacing.half },
  empty: { textAlign: 'center', marginTop: Spacing.four },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: Spacing.three },
  modal: { borderRadius: Spacing.three, padding: Spacing.three, gap: Spacing.two },
  close: { alignSelf: 'flex-end', paddingVertical: Spacing.two, paddingHorizontal: Spacing.three, marginTop: Spacing.two },
  closeText: { color: '#1976d2' },
});

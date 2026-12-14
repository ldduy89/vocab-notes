import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset } from '@/constants/theme';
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
    <ThemedView className="flex-1">
      <SafeAreaView className="w-full flex-1" style={{ paddingBottom: BottomTabInset }}>
        <View className="gap-2 px-4 py-2">
          <ThemedText type="smallBold">Từ vựng</ThemedText>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Tìm từ, nghĩa…"
            placeholderTextColor={theme.textSecondary}
            autoCorrect={false}
            autoCapitalize="none"
            className="rounded-lg px-4 py-2 text-[15px]"
            style={{ color: theme.text, backgroundColor: theme.backgroundElement }}
          />
          <ThemedText type="small" themeColor="textSecondary">
            {filtered.length} từ
          </ThemedText>
        </View>

        {error ? (
          <ThemedText type="small" className="px-4 pb-2 text-[#c62828]">
            {error}
          </ThemedText>
        ) : null}

        <FlatList<Word>
          style={{ flex: 1 }}
          data={filtered}
          keyExtractor={(w) => w.id}
          contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 16 }}
          onRefresh={reload}
          refreshing={loading}
          ListEmptyComponent={
            <ThemedText type="small" themeColor="textSecondary" className="mt-6">
              {loading ? 'Đang tải…' : 'Chưa có từ nào.'}
            </ThemedText>
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => setPicked(item)}>
              <ThemedView type="backgroundElement" className="gap-0.5 rounded-lg p-4">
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
        <Pressable className="flex-1 justify-center bg-black/50 p-4" onPress={() => setPicked(null)}>
          <Pressable>
            <ThemedView type="backgroundElement" className="gap-2 rounded-2xl p-4">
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
              <Pressable onPress={() => setPicked(null)} className="mt-2 self-end px-4 py-2">
                <ThemedText type="smallBold" className="text-[#1976d2]">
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

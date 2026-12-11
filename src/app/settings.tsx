import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  DEFAULT_MODEL,
  LEVELS,
  MAX_KEYS,
  addKeys,
  getKeys,
  getLevel,
  getModel,
  keyHint,
  removeKey,
  saveKeys,
  setLevel,
  setModel,
  type Level,
} from '@/services/gemini-settings';
import { testKey } from '@/services/gemini-tts';

type TestLine = { hint: string; ok: boolean; text: string };

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Lỗi không xác định');

export default function SettingsScreen() {
  const theme = useTheme();
  const [keys, setKeys] = useState<string[]>([]);
  const [newKeys, setNewKeys] = useState('');
  const [model, setModelText] = useState(DEFAULT_MODEL);
  const [level, setLevelState] = useState<Level>('B2');
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const [tests, setTests] = useState<TestLine[]>([]);
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    setKeys(await getKeys());
    setModelText(await getModel());
    setLevelState(await getLevel());
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const save = async () => {
    try {
      let msg = 'Đã lưu ✓';
      if (newKeys.trim()) {
        const r = await addKeys(newKeys);
        setNewKeys('');
        msg = `Đã lưu ✓ (thêm ${r.added} key; hiện có ${r.total}/${MAX_KEYS})`;
      }
      await setModel(model);
      await load();
      setNotice({ text: msg, ok: true });
    } catch (e) {
      setNotice({ text: errText(e), ok: false });
    }
  };

  const removeAt = async (index: number) => {
    await removeKey(index);
    await load();
  };

  const clearAll = () =>
    Alert.alert('Xóa tất cả key', 'Xóa toàn bộ key Gemini đã lưu trên máy?', [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Xóa',
        style: 'destructive',
        onPress: async () => {
          await saveKeys([]);
          await load();
          setNotice({ text: 'Đã xóa hết key ✓', ok: true });
        },
      },
    ]);

  // Thử các key vừa nhập (chưa lưu); không nhập gì thì thử các key đã lưu
  const runTest = async () => {
    const list = newKeys.trim()
      ? newKeys.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      : keys;
    if (!list.length) {
      setNotice({ text: 'Chưa có key để thử.', ok: false });
      return;
    }
    setTesting(true);
    setTests([]);
    const out: TestLine[] = [];
    for (const key of list) {
      const r = await testKey(key, model);
      out.push({ hint: keyHint(key), ok: r.ok, text: r.text });
      setTests([...out]);
    }
    setTesting(false);
    setNotice({
      text: `${out.filter((x) => x.ok).length}/${out.length} key dùng được`,
      ok: out.some((x) => x.ok),
    });
  };

  const pickLevel = async (l: Level) => {
    setLevelState(l);
    await setLevel(l);
  };

  const inputStyle = [styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }];

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.body}>
          <ThemedText type="subtitle">Cài đặt</ThemedText>
          <ThemedText type="smallBold" style={styles.sectionTop}>
            Giọng đọc
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Trình độ nghe quyết định tốc độ đọc. Áp dụng cho lần đọc tiếp theo.
          </ThemedText>
          <View style={styles.chips}>
            {LEVELS.map((l) => {
              const on = level === l;
              return (
                <Pressable
                  key={l}
                  onPress={() => pickLevel(l)}
                  style={[styles.chip, { borderColor: '#61afef' }, on && { backgroundColor: '#61afef' }]}>
                  <ThemedText type="small">{l}</ThemedText>
                </Pressable>
              );
            })}
          </View>


          <ThemedText type="smallBold">Gemini (đọc to ghi chú)</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Key lưu trong bộ nhớ bảo mật của máy, không gửi lên server. Không có key thì nút Đọc dùng giọng máy.
            Lấy key tại aistudio.google.com/apikey. Có thể thêm nhiều key (tối đa {MAX_KEYS}) để xoay vòng khi hết hạn mức.
          </ThemedText>

          {keys.map((k, i) => (
            <View key={`${i}-${keyHint(k)}`} style={[styles.row, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="small">
                #{i + 1} …{keyHint(k)}
              </ThemedText>
              <Pressable onPress={() => removeAt(i)} hitSlop={8}>
                <ThemedText type="small" style={styles.danger}>
                  Xóa
                </ThemedText>
              </Pressable>
            </View>
          ))}

          <ThemedText type="small" themeColor="textSecondary">
            Thêm API key (mỗi dòng một key)
          </ThemedText>
          <TextInput
            value={newKeys}
            onChangeText={setNewKeys}
            multiline
            autoCorrect={false}
            autoCapitalize="none"
            spellCheck={false}
            placeholder="AIza…"
            placeholderTextColor={theme.textSecondary}
            style={[...inputStyle, styles.area]}
          />

          <ThemedText type="small" themeColor="textSecondary">
            Model thử / dịch
          </ThemedText>
          <TextInput
            value={model}
            onChangeText={setModelText}
            autoCorrect={false}
            autoCapitalize="none"
            style={inputStyle}
          />

          <View style={styles.actions}>
            <Pressable onPress={save} style={[styles.button, styles.primary]}>
              <ThemedText type="smallBold" style={styles.primaryText}>
                Lưu
              </ThemedText>
            </Pressable>
            <Pressable onPress={runTest} disabled={testing} style={[styles.button, { borderColor: theme.backgroundSelected }]}>
              <ThemedText type="smallBold">{testing ? 'Đang thử…' : 'Thử'}</ThemedText>
            </Pressable>
            {keys.length > 0 ? (
              <Pressable onPress={clearAll} style={[styles.button, { borderColor: theme.backgroundSelected }]}>
                <ThemedText type="smallBold" style={styles.danger}>
                  Xóa tất cả
                </ThemedText>
              </Pressable>
            ) : null}
          </View>

          {notice ? (
            <ThemedText type="small" style={notice.ok ? styles.ok : styles.danger}>
              {notice.text}
            </ThemedText>
          ) : null}
          {tests.map((t, i) => (
            <ThemedText key={i} type="small" style={t.ok ? styles.ok : styles.danger}>
              …{t.hint}: {t.text}
            </ThemedText>
          ))}

        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, width: '100%', paddingBottom: BottomTabInset },
  body: { padding: Spacing.three, gap: Spacing.two, paddingBottom: Spacing.six },
  section: { marginTop: Spacing.four },
  sectionTop: { marginTop: Spacing.two },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.two,
  },
  input: { borderRadius: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two, fontSize: 15 },
  area: { minHeight: 90, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, marginTop: Spacing.two },
  button: { borderWidth: 1, borderRadius: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  primary: { backgroundColor: '#1976d2', borderColor: '#1976d2' },
  primaryText: { color: '#ffffff' },
  danger: { color: '#c62828' },
  ok: { color: '#2e7d32' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { borderWidth: 1, borderRadius: Spacing.three, paddingHorizontal: Spacing.three, paddingVertical: Spacing.one },
});

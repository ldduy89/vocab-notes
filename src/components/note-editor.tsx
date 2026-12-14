import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import type { ReactNode, RefObject } from 'react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, TextInput, View, useWindowDimensions, type TextStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { Highlight, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getKeys, getLevel } from '@/services/gemini-settings';
import { synthesizeNote } from '@/services/gemini-tts';
import { loadOverrides, saveOverrides, type Ovr, type OvrMap } from '@/services/sentence-overrides';
import { readLines } from '@/services/speech';
import { speakText, stopSpeak, translateText, type Translation } from '@/services/translate';
import type { NoteDraft, Word } from '@/types/sheet';
import { NO_GROUP, groupOf } from '@/utils/notes';
import { DragItem, DragSelectText } from '@/components/drag-select-text';
import { buildSavedMatcher, segmentLine, splitWords, wordIdOf } from '@/utils/saved-words';
import { sentenceAt, splitSentences } from '@/utils/sentences';

type Props = {
  draft: NoteDraft;
  groups: string[];
  words: Word[];
  onSaveWord: (input: { src: string; meaning: string; detail: string; from: string; to: string }) => Promise<void>;
  onRemoveWord: (id: string) => Promise<void>;
  onSave: (draft: NoteDraft) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
};

type Mode = 'view' | 'edit';

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const ICON = 24; // cỡ icon chung cho các nút điều khiển
const RATE_STORE = 'tts.rate';
const LINE_COLOR = '#3e4451';

// Thời gian (ms) của một lần tự cuộn theo câu đang đọc: càng lớn càng chậm, mượt
const SCROLL_MS = 700;

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
// Hiển thị mốc câu dạng 00:00.000 (phút:giây.mili giây)
const fmtMs = (sec: number) => {
  const ms = Math.max(0, Math.round(sec * 1000));
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
};

// Ghi chú cũ mở ở chế độ xem (giống trang web), bấm "Sửa" để chỉnh.
// Ghi chú mới mở thẳng ở chế độ sửa.
// Không dùng Modal: lớp phủ nằm trong màn hình, lấy khoảng cách từ safe area để không bị đè lên status bar.
type PlayerBarProps = {
  pos: number;
  dur: number;
  playing: boolean;
  rate: number;
  onToggle: () => void;
  onStep: (dir: number) => void;
  onSeek: (frac: number) => void;
  onRate: () => void;
  bg: string;
  text: string;
  loop?: { start: number; end: number } | null; // vùng đang lặp, tính bằng giây
};

// Thanh điều khiển audio: dùng chung cho màn xem và hộp chỉnh câu. Có riêng phần kéo tua.
function PlayerBar({ pos, dur, playing, rate, onToggle, onStep, onSeek, onRate, bg, text, loop }: PlayerBarProps) {
  const [dragFrac, setDragFrac] = useState<number | null>(null);
  const barRef = useRef<View>(null);
  const geom = useRef({ left: 0, width: 0 });
  const seekRef = useRef(onSeek);
  seekRef.current = onSeek;

  const measure = () => {
    barRef.current?.measureInWindow((x, _y, w) => {
      geom.current = { left: x, width: w };
    });
  };
  const fracFromPage = (pageX: number) => {
    const { left, width } = geom.current;
    return width > 0 ? Math.max(0, Math.min(1, (pageX - left) / width)) : 0;
  };
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => setDragFrac(fracFromPage(e.nativeEvent.pageX)),
        onPanResponderMove: (e) => setDragFrac(fracFromPage(e.nativeEvent.pageX)),
        onPanResponderRelease: (e) => {
          const f = fracFromPage(e.nativeEvent.pageX);
          setDragFrac(null);
          seekRef.current(f);
        },
        onPanResponderTerminate: () => setDragFrac(null),
      }),
    [],
  );

  const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
  const shownPct = dragFrac !== null ? dragFrac * 100 : pct;
  const loopLeft = loop && dur > 0 ? Math.max(0, Math.min(100, (loop.start / dur) * 100)) : 0;
  const loopWidth = loop && dur > 0 ? Math.max(0, Math.min(100, ((loop.end - loop.start) / dur) * 100)) : 0;
  const shownTime = dragFrac !== null && dur > 0 ? `${fmt(dragFrac * dur)} / ${fmt(dur)}` : `${fmt(pos)} / ${fmt(dur)}`;

  return (
    <View style={[styles.player, { backgroundColor: bg }]}>
      <View ref={barRef} collapsable={false} style={styles.seekBar} onLayout={measure} {...pan.panHandlers}>
        <View style={styles.seekTrack} pointerEvents="none">
          <View style={[styles.seekFill, { width: `${shownPct}%` }]} />
        </View>
        <View style={[styles.thumb, { left: `${shownPct}%` }]} pointerEvents="none" />
        {loop && loopWidth > 0 ? (
          <View style={[styles.loopBand, { left: `${loopLeft}%`, width: `${loopWidth}%` }]} pointerEvents="none" />
        ) : null}
      </View>
      <View style={styles.ctrlRow}>
        <Pressable onPress={() => onStep(-1)} style={styles.ctrl}>
          <Ionicons name="play-skip-back" size={ICON} color={text} />
        </Pressable>
        <Pressable onPress={onToggle} style={styles.ctrl}>
          <Ionicons name={playing ? 'pause' : 'play'} size={ICON} color={text} />
        </Pressable>
        <Pressable onPress={() => onStep(1)} style={styles.ctrl}>
          <Ionicons name="play-skip-forward" size={ICON} color={text} />
        </Pressable>
        <View style={styles.spacer} />
        <ThemedText type="small" themeColor="textSecondary" style={styles.time}>
          {shownTime}
        </ThemedText>
        <Pressable onPress={onRate} style={styles.rate}>
          <ThemedText type="smallBold" style={styles.rateText}>
            {rate}×
          </ThemedText>
        </Pressable>
      </View>
    </View>
  );
}

export function NoteEditor({ draft, groups, words, onSaveWord, onRemoveWord, onSave, onDelete, onClose }: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const isNew = !draft.id;

  const [mode, setMode] = useState<Mode>(isNew ? 'edit' : 'view');
  const [saved, setSaved] = useState<NoteDraft>(draft); // bản đã lưu, dùng cho chế độ xem
  const [form, setForm] = useState<NoteDraft>(draft); // bản đang chỉnh
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Từ đã lưu được tô sáng trong nội dung; chạm vào để xem nghĩa
  // Dịch từ khi chạm vào một từ trong nội dung; từ đã lưu hiện nghĩa đã lưu
  const [tr, setTr] = useState<string | null>(null);
  const [trRes, setTrRes] = useState<Translation | null>(null);
  const [trLoading, setTrLoading] = useState(false);
  const trSaved = useMemo(() => (tr ? words.find((w) => w.id === wordIdOf(tr)) ?? null : null), [tr, words]);
  const closeTr = () => {
    stopSpeak();
    setTr(null);
  };
  const openTranslate = (text: string) => {
    setTr(text);
    setTrRes(null);
  };
  useEffect(() => {
    if (!tr || trSaved) return;
    let alive = true;
    setTrLoading(true);
    translateText(tr).then((r) => {
      if (!alive) return;
      setTrRes(r);
      setTrLoading(false);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tr, !!trSaved]);
  const toggleSave = async () => {
    if (!tr) return;
    if (trSaved) {
      await onRemoveWord(trSaved.id);
      return;
    }
    if (!trRes || !trRes.ok) return;
    await onSaveWord({
      src: tr,
      meaning: trRes.text,
      detail: trRes.dict.map((g) => `${g.pos}: ${g.terms.join(', ')}`).join('\n'),
      from: trRes.from,
      to: trRes.to,
    });
  };
  const matcher = useMemo(() => buildSavedMatcher(words), [words]);

  // Dòng nội dung, câu của từng dòng và chỉ số câu toàn ghi chú (cùng thứ tự với khi tạo audio)
  const lines = useMemo(() => saved.content.split('\n'), [saved.content]);
  const compareLines = useMemo(() => saved.compare.split('\n'), [saved.compare]);
  const partsByLine = useMemo(() => lines.map((l) => (l ? splitSentences(l) : [])), [lines]);
  const partStarts = useMemo(
    () =>
      lines.map((line, i) => {
        let pos = 0;
        return partsByLine[i].map((part) => {
          const idx = line.indexOf(part, pos);
          const at = idx < 0 ? pos : idx;
          pos = at + part.length;
          return at;
        });
      }),
    [lines, partsByLine],
  );
  const sentList = useMemo(
    () => partsByLine.flatMap((ps, i) => ps.map((text, k) => ({ line: i, part: k, text }))),
    [partsByLine],
  );
  const base = useMemo(() => {
    const out: number[] = [];
    let c = 0;
    for (const ps of partsByLine) {
      out.push(c);
      c += ps.length;
    }
    return out;
  }, [partsByLine]);

  // Có key Gemini thì đọc bằng Gemini, không có thì đọc bằng giọng máy
  const [hasKeys, setHasKeys] = useState(false);

  // Gemini: một file audio cho cả ghi chú
  const [ttsBusy, setTtsBusy] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [timingBusy, setTimingBusy] = useState(false); // đang tính mốc chính xác ở nền
  const [gemLoaded, setGemLoaded] = useState(false);
  const [gemPlaying, setGemPlaying] = useState(false);
  const [gemPos, setGemPos] = useState(0);
  const [gemDur, setGemDur] = useState(0);
  const [activeSent, setActiveSent] = useState(-1); // câu đang đọc (Gemini)
  const [loopLine, setLoopLine] = useState<number | null>(null); // dòng đang lặp lại
  const [loopSent, setLoopSent] = useState<number | null>(null); // câu đang lặp lại
  const [ovr, setOvr] = useState<OvrMap>({}); // mốc chỉnh tay của ghi chú (theo trình độ)
  const [editOpen, setEditOpen] = useState(false); // màn hình chỉnh câu toàn đoạn
  const editScrollRef = useRef<ScrollView>(null);
  const editYs = useRef<Record<number, number>>({});
  const [rate, setRate] = useState(1);
  const [rateOpen, setRateOpen] = useState(false);
  const [lockScroll, setLockScroll] = useState(false); // khóa cuộn khi đang kéo chọn chữ

  const playerRef = useRef<AudioPlayer | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tokenRef = useRef(0); // tăng mỗi lần giải phóng, để bỏ kết quả của lần tạo âm thanh đã bị huỷ
  const loadingRef = useRef(false);
  const marksRef = useRef<number[] | null>(null); // thời điểm bắt đầu từng câu của audio đang phát
  const loopRef = useRef<number | null>(null); // dòng đang lặp (đọc trong interval)
  const loopSentRef = useRef<number | null>(null); // câu đang lặp (đọc trong interval)
  const rawMarksRef = useRef<number[] | null>(null); // mốc tự động từ audio (chưa chỉnh)
  const rawEndsRef = useRef<number[] | null>(null); // cuối câu từ dịch vụ căn thời gian (nếu có)
  const endsRef = useRef<number[] | null>(null); // cuối mỗi câu sau khi áp mốc chỉnh (câu cuối = Infinity)
  const ovrRef = useRef<OvrMap>({});
  const levelRef = useRef<string>('B2');
  const endRef = useRef<number | null>(null); // dừng khi đến đây (đọc cả dòng)
  const rateRef = useRef(1);
  // Tự cuộn theo dòng đang đọc
  const scrollRef = useRef<ScrollView>(null);
  const lineYs = useRef<Record<number, number>>({});
  const lineHs = useRef<Record<number, number>>({});
  type Box = { y: number; h: number; raf: number | null };
  const mainBox = useRef<Box>({ y: 0, h: 0, raf: null });
  const editHs = useRef<Record<number, number>>({});
  const editBox = useRef<Box>({ y: 0, h: 0, raf: null });
  const cancelFollow = (box: Box) => {
    if (box.raf !== null) cancelAnimationFrame(box.raf);
    box.raf = null;
  };
  useEffect(
    () => () => {
      cancelFollow(mainBox.current);
      cancelFollow(editBox.current);
    },
    [],
  );
  // Chỉ cuộn khi mục đang đọc sắp ra khỏi màn hình, đưa nó lên khoảng 1/3 màn hình, và cuộn chậm theo SCROLL_MS
  const followTo = (ref: RefObject<ScrollView | null>, box: Box, top: number, height: number) => {
    if (box.h <= 0) return;
    const bottom = top + height;
    if (top >= box.y + 24 && bottom <= box.y + box.h - 60) return;
    const from = box.y;
    const to = Math.max(0, top - box.h * 0.3);
    if (Math.abs(to - from) < 2) return;
    cancelFollow(box);
    const t0 = Date.now();
    const step = () => {
      const k = Math.min(1, (Date.now() - t0) / SCROLL_MS);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // easeInOutQuad
      ref.current?.scrollTo({ y: from + (to - from) * e, animated: false });
      box.raf = k < 1 ? requestAnimationFrame(step) : null;
    };
    box.raf = requestAnimationFrame(step);
  };
  // Nút Back (Android) và vuốt cạnh: đóng lớp đang mở trước (chỉnh câu, menu tốc độ, popup dịch),
  // rồi tới chế độ sửa, cuối cùng mới thoát ghi chú về danh sách. Luôn trả true để không thoát app.
  const backRef = useRef<() => boolean>(() => false);
  backRef.current = () => {
    if (editOpen) {
      setEditOpen(false);
      return true;
    }
    if (rateOpen) {
      setRateOpen(false);
      return true;
    }
    if (tr !== null) {
      setTr(null);
      return true;
    }
    if (mode === 'edit') {
      cancelEdit();
      return true;
    }
    onClose();
    return true;
  };
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => backRef.current());
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!editOpen || activeSent < 0) return;
    const y = editYs.current[activeSent];
    if (y !== undefined) followTo(editScrollRef, editBox.current, y, editHs.current[activeSent] ?? 80);
  }, [editOpen, activeSent]);

  // Giọng máy (khi không có key): đọc từng dòng và tô sáng
  const [devPlaying, setDevPlaying] = useState(false);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const stopDevice = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    setDevPlaying(false);
    setActiveLine(null);
  }, []);

  const releasePlayer = useCallback(() => {
    tokenRef.current++;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const p = playerRef.current;
    playerRef.current = null;
    if (p) {
      try {
        p.pause();
        p.remove();
      } catch {
        // đã giải phóng rồi
      }
    }
    loopRef.current = null;
    loopSentRef.current = null;
    endRef.current = null;
    marksRef.current = null;
    rawMarksRef.current = null;
    rawEndsRef.current = null;
    endsRef.current = null;
    setLoopLine(null);
    setLoopSent(null);
    setGemLoaded(false);
    setTimingBusy(false);
    setGemPlaying(false);
    setGemPos(0);
    setGemDur(0);
    setActiveSent(-1);
  }, []);

  // Khoảng thời gian của một dòng: từ câu đầu đến câu đầu của dòng kế tiếp (hoặc hết audio)
  const endOf = (n: number, dur: number): number => {
    const e = endsRef.current?.[n];
    return e !== undefined && Number.isFinite(e) ? e : dur > 0 ? dur : Infinity;
  };

  const lineRange = (i: number, m: number[], dur: number): { start: number; end: number } | null => {
    const n0 = base[i];
    const cnt = partsByLine[i]?.length ?? 0;
    if (!cnt || n0 === undefined || n0 >= m.length) return null;
    return { start: m[n0], end: endOf(n0 + cnt - 1, dur) };
  };

  // Dựng lại mốc đầu / cuối: mốc tự động + các mốc người dùng đã chỉnh
  const rebuildTiming = () => {
    const raw = rawMarksRef.current;
    if (!raw) {
      marksRef.current = null;
      endsRef.current = null;
      return;
    }
    const m = raw.slice();
    const e = rawEndsRef.current
      ? rawEndsRef.current.slice()
      : raw.map((_, n) => (n + 1 < raw.length ? raw[n + 1] : Infinity));
    sentList.forEach((x, n) => {
      const o = ovrRef.current[`${x.line}-${x.part}`];
      if (!o || o.text !== x.text || n >= m.length) return;
      if (o.start !== undefined && o.start > 0 && (n === 0 || o.start > m[n - 1] + 0.1)) {
        m[n] = o.start;
        if (n > 0 && e[n - 1] > o.start - 0.02) e[n - 1] = Math.max(o.start - 0.02, m[n - 1] + 0.05);
      }
      if (o.end !== undefined && o.end > m[n] + 0.1) e[n] = o.end;
    });
    marksRef.current = m;
    endsRef.current = e;
  };

  const startTimer = (p: AudioPlayer) => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      const cur = p.currentTime;
      const dur = p.duration;
      setGemPos(cur);
      setGemDur(dur);
      setGemPlaying(p.playing);
      const m = marksRef.current;
      if (m) setActiveSent(sentenceAt(m, cur));
      if (m && loopRef.current !== null && p.playing) {
        const r = lineRange(loopRef.current, m, dur);
        if (r && cur >= r.end - 0.05) p.seekTo(r.start).catch(() => {});
      }
      if (m && loopSentRef.current !== null && p.playing) {
        const n = loopSentRef.current;
        const end = endOf(n, dur);
        if (cur >= end - 0.05) p.seekTo(m[n]).catch(() => {});
      }
      if (endRef.current !== null && cur >= endRef.current) {
        endRef.current = null;
        p.pause();
        setGemPlaying(false);
      }
    }, 200);
  };

  // Tạo (hoặc lấy lại) trình phát của ghi chú
  const loadPlayer = async (): Promise<AudioPlayer | null> => {
    if (playerRef.current) return playerRef.current;
    if (loadingRef.current) return null;
    loadingRef.current = true;
    setTtsBusy(true);
    setTtsError(null);
    const token = tokenRef.current;
    try {
      const synth = await synthesizeNote(saved.content, saved.id ?? 'new', (r) => {
        // Mốc chính xác về sau: cập nhật lại nếu vẫn đang mở ghi chú này
        if (token !== tokenRef.current) return;
        if (r.marks) {
          rawMarksRef.current = r.marks;
          rawEndsRef.current = r.ends;
          rebuildTiming();
        }
        setTimingBusy(false);
      });
      const { uri, marks, ends } = synth;
      setTimingBusy(synth.refining);
      if (token !== tokenRef.current) return null; // đã chuyển chế độ / đóng trong lúc chờ
      await setAudioModeAsync({ playsInSilentMode: true });
      const p = createAudioPlayer(uri);
      p.setPlaybackRate(rateRef.current);
      playerRef.current = p;
      rawMarksRef.current = marks;
      rawEndsRef.current = ends;
      rebuildTiming();
      setGemLoaded(true);
      startTimer(p);
      return p;
    } catch (e) {
      setTtsError(e instanceof Error ? e.message : 'Không đọc được.');
      return null;
    } finally {
      loadingRef.current = false;
      setTtsBusy(false);
    }
  };

  // Đọc bằng giọng máy (không có key)
  const startDevice = () => {
    stopDevice();
    setDevPlaying(true);
    stopRef.current = readLines(lines, {
      onLine: (i) => setActiveLine(i),
      onDone: () => {
        stopRef.current = null;
        setDevPlaying(false);
        setActiveLine(null);
      },
    });
  };

  // Nút ▶ / ❚❚ ở thanh điều khiển
  const togglePlay = async () => {
    const p = playerRef.current ?? (await loadPlayer());
    if (!p) return;
    if (p.playing) {
      p.pause();
      setGemPlaying(false);
      return;
    }
    if (p.duration > 0 && p.currentTime >= p.duration - 0.2) await p.seekTo(0).catch(() => {});
    endRef.current = null;
    p.play();
    setGemPlaying(true);
  };

  // Nút ⏮ ⏭: chuyển đến câu trước / sau
  const stepSentence = async (dir: number) => {
    const p = playerRef.current;
    const m = marksRef.current;
    if (!p || !m) return;
    const idx = sentenceAt(m, p.currentTime);
    const back = dir < 0 && p.currentTime - m[idx] > 1 ? idx : idx + dir;
    const target = Math.max(0, Math.min(m.length - 1, back));
    endRef.current = null;
    await p.seekTo(m[target]).catch(() => {});
    setGemPos(m[target]);
  };

  // Tua theo tỉ lệ 0..1 của thanh
  // Tua trên thanh audio. Kéo ra ngoài vùng đang lặp thì tắt lặp và phát tiếp từ điểm thả tay
  const seekFrac = (f: number) => {
    const p = playerRef.current;
    if (!p || !(p.duration > 0)) return;
    const t = Math.max(0, Math.min(1, f)) * p.duration;
    const m = marksRef.current;
    let region: { start: number; end: number } | null = null;
    if (m && loopSentRef.current !== null) {
      const s = m[loopSentRef.current];
      if (s !== undefined) region = { start: s, end: endOf(loopSentRef.current, p.duration) };
    } else if (m && loopRef.current !== null) {
      region = lineRange(loopRef.current, m, p.duration);
    }
    const leftLoop = region !== null && (t < region.start || t > region.end);
    if (leftLoop) {
      loopRef.current = null;
      loopSentRef.current = null;
      setLoopLine(null);
      setLoopSent(null);
    }
    p.seekTo(t).catch(() => {});
    setGemPos(t);
    if (leftLoop) {
      endRef.current = null;
      p.play();
      setGemPlaying(true);
    }
  };

  // Nút đọc cả dòng: đọc từ đầu dòng đến hết dòng rồi dừng
  const playLine = async (i: number) => {
    const p = await loadPlayer();
    const m = marksRef.current;
    if (!p || !m) return;
    const r = lineRange(i, m, p.duration);
    if (!r) return;
    loopRef.current = null;
    setLoopLine(null);
    loopSentRef.current = null;
    setLoopSent(null);
    endRef.current = r.end;
    await p.seekTo(r.start).catch(() => {});
    p.play();
    setGemPlaying(true);
  };

  // Nút lặp lại dòng: bật / tắt. Bật thì nhảy về đầu dòng và lặp cho đến khi tắt.
  const repeatLine = async (i: number) => {
    if (loopRef.current === i) {
      loopRef.current = null;
      setLoopLine(null);
      return;
    }
    const p = await loadPlayer();
    const m = marksRef.current;
    if (!p || !m) return;
    const r = lineRange(i, m, p.duration);
    if (!r) return;
    endRef.current = null;
    loopSentRef.current = null;
    setLoopSent(null);
    loopRef.current = i;
    setLoopLine(i);
    await p.seekTo(r.start).catch(() => {});
    p.play();
    setGemPlaying(true);
  };

  // Nút ⇄ sau mỗi câu: lặp lại câu đó; bấm lại để tắt
  const repeatSentence = async (n: number) => {
    if (loopSentRef.current === n) {
      loopSentRef.current = null;
      setLoopSent(null);
      return;
    }
    const p = await loadPlayer();
    const m = marksRef.current;
    if (!p || !m || n >= m.length) return;
    loopRef.current = null;
    setLoopLine(null);
    endRef.current = null;
    loopSentRef.current = n;
    setLoopSent(n);
    await p.seekTo(m[n]).catch(() => {});
    p.play();
    setGemPlaying(true);
  };

  // Phát từ đầu câu n đến hết (không lặp, không dừng ở cuối câu)
  const playFrom = async (n: number) => {
    const p = await loadPlayer();
    const m = marksRef.current;
    if (!p || !m || n >= m.length) return;
    loopRef.current = null;
    loopSentRef.current = null;
    setLoopLine(null);
    setLoopSent(null);
    endRef.current = null;
    await p.seekTo(m[n]).catch(() => {});
    p.play();
    setGemPlaying(true);
  };

  // Chạm một từ: 1 lần = phát từ câu đó; nhấp đúp = bật/tắt lặp câu đó.
  // Đang lặp câu n mà chạm 1 lần vào câu n thì phát lại từ đầu câu, vẫn giữ lặp.
  const tapRef = useRef<{ n: number; t: number } | null>(null);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const DOUBLE_TAP_MS = 300;

  const onSentenceTap = (n: number) => {
    const now = Date.now();
    const last = tapRef.current;
    if (last && last.n === n && now - last.t < DOUBLE_TAP_MS) {
      // nhấp đúp: bật lặp câu, hoặc tắt lặp nếu đang lặp đúng câu này
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      tapRef.current = null;
      void repeatSentence(n);
      return;
    }
    tapRef.current = { n, t: now };
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    tapTimerRef.current = setTimeout(() => {
      tapTimerRef.current = null;
      tapRef.current = null;
      if (loopSentRef.current === n) {
        // đang lặp đúng câu này: phát lại từ đầu câu, giữ trạng thái lặp
        void (async () => {
          const p = await loadPlayer();
          const m = marksRef.current;
          if (!p || !m || n >= m.length) return;
          await p.seekTo(m[n]).catch(() => {});
          p.play();
          setGemPlaying(true);
        })();
      } else {
        void playFrom(n);
      }
    }, DOUBLE_TAP_MS);
  };

  // Nghe một câu từ đầu đến cuối câu đó
  const playSentence = async (n: number) => {
    const p = await loadPlayer();
    const m = marksRef.current;
    if (!p || !m) return;
    loopRef.current = null;
    loopSentRef.current = null;
    setLoopLine(null);
    setLoopSent(null);
    const end = endOf(n, p.duration);
    endRef.current = Number.isFinite(end) ? end : null;
    await p.seekTo(m[n]).catch(() => {});
    p.play();
    setGemPlaying(true);
  };

  type Sent = { line: number; part: number; text: string };

  // Ghi lại mốc chỉnh cho câu (null = bỏ chỉnh) rồi áp lại lên mốc phát
  const saveOverride = (x: Sent, patch: { start?: number; end?: number } | null) => {
    const k = `${x.line}-${x.part}`;
    const next: OvrMap = { ...ovrRef.current };
    if (patch === null) {
      delete next[k];
    } else {
      const prev = next[k];
      const baseO: Ovr = prev && prev.text === x.text ? prev : { text: x.text };
      next[k] = { ...baseO, ...patch, text: x.text };
    }
    ovrRef.current = next;
    setOvr(next);
    rebuildTiming();
    if (saved.id) saveOverrides(saved.id, levelRef.current, next);
  };

  // Đặt đầu câu tại vị trí đang nghe (phải sau câu trước, trước cuối câu)
  const setStartHere = async (n: number, x: Sent) => {
    const p = await loadPlayer();
    const m = marksRef.current;
    if (!p || !m) return;
    const cur = p.currentTime;
    if (cur >= endOf(n, p.duration) - 0.1 || (n > 0 && cur <= m[n - 1] + 0.1)) {
      setTtsError('Đầu câu phải nằm trong câu này, sau câu trước.');
      return;
    }
    setTtsError(null);
    saveOverride(x, { start: cur });
  };

  // Đặt cuối câu tại vị trí đang nghe (phải sau đầu câu)
  const setEndHere = async (n: number, x: Sent) => {
    const p = await loadPlayer();
    const m = marksRef.current;
    if (!p || !m) return;
    const cur = p.currentTime;
    if (cur <= m[n] + 0.1) {
      setTtsError('Vị trí đang nghe phải nằm sau đầu câu này.');
      return;
    }
    setTtsError(null);
    saveOverride(x, { end: cur });
  };

  // Tốc độ phát đã chọn, nhớ lại cho lần sau
  const applyRate = (next: number) => {
    setRate(next);
    rateRef.current = next;
    playerRef.current?.setPlaybackRate(next);
    AsyncStorage.setItem(RATE_STORE, String(next)).catch(() => {});
  };

  // Đọc tốc độ đã lưu khi mở
  useEffect(() => {
    AsyncStorage.getItem(RATE_STORE).then((v) => {
      const n = Number(v);
      if (RATES.includes(n)) {
        setRate(n);
        rateRef.current = n;
      }
    });
  }, []);

  // Đổi chế độ, nội dung đổi, hoặc đóng editor: dừng mọi thứ đang đọc
  useEffect(() => {
    if (mode !== 'view') {
      stopDevice();
      releasePlayer();
    }
  }, [mode, stopDevice, releasePlayer]);

  useEffect(() => {
    releasePlayer();
  }, [saved.content, releasePlayer]);

  useEffect(
    () => () => {
      stopDevice();
      releasePlayer();
      stopSpeak();
    },
    [stopDevice, releasePlayer],
  );

  // Chuyển chế độ thì đóng hộp thông tin từ
  useEffect(() => {
    setTr(null);
  }, [mode]);

  // Mốc chỉnh của ghi chú theo trình độ hiện tại
  useEffect(() => {
    const noteId = saved.id;
    if (mode !== 'view' || !noteId) return;
    let alive = true;
    getLevel().then(async (lv) => {
      const map = await loadOverrides(noteId, lv);
      if (!alive) return;
      levelRef.current = lv;
      ovrRef.current = map;
      setOvr(map);
    });
    return () => {
      alive = false;
    };
  }, [mode, saved.id]);

  useEffect(() => {
    rebuildTiming();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ovr, sentList]);

  // Đọc lại danh sách key mỗi khi quay về chế độ xem (có thể vừa thêm key trong Cài đặt)
  useEffect(() => {
    if (mode !== 'view') return;
    getKeys().then((k) => setHasKeys(k.length > 0));
  }, [mode]);

  const update = (patch: Partial<NoteDraft>) => {
    setForm((f) => ({ ...f, ...patch }));
    setFormError(null);
  };

  const startEdit = () => {
    setForm(saved);
    setFormError(null);
    setMode('edit');
  };

  const cancelEdit = () => {
    if (isNew) return onClose();
    setForm(saved);
    setFormError(null);
    setMode('view');
  };

  const submit = async () => {
    const title = form.title.trim();
    if (!title) {
      setFormError('Hãy nhập tiêu đề.');
      return;
    }
    const payload: NoteDraft = { ...form, title, group: form.group.trim() };
    setSaving(true);
    try {
      await onSave(payload);
      if (isNew) {
        onClose();
      } else {
        setSaved(payload);
        setMode('view');
      }
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    const id = form.id;
    if (!id) return;
    Alert.alert('Xóa ghi chú', `Xóa "${form.title}"?`, [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Xóa',
        style: 'destructive',
        onPress: async () => {
          await onDelete(id);
          onClose();
        },
      },
    ]);
  };

  const groupChoices = [{ name: '', label: NO_GROUP }, ...groups.map((g) => ({ name: g, label: g }))];
  const inputStyle = [styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }];
  const title = mode === 'view' ? 'Ghi chú' : isNew ? 'Ghi chú mới' : 'Sửa ghi chú';

  // Vùng đang lặp (giây): lặp dòng hoặc lặp câu
  const loopSeg = (() => {
    const m = marksRef.current;
    if (!m || gemDur <= 0) return null;
    if (loopSent !== null) {
      const start = m[loopSent];
      return start === undefined ? null : { start, end: endOf(loopSent, gemDur) };
    }
    if (loopLine !== null) return lineRange(loopLine, m, gemDur);
    return null;
  })();

  const curLine = (() => {
    if (gemLoaded && activeSent >= 0) {
      for (let i = 0; i < lines.length; i++) {
        const cnt = partsByLine[i].length;
        if (cnt && activeSent >= base[i] && activeSent < base[i] + cnt) return i;
      }
      return -1;
    }
    if (!gemLoaded && activeLine !== null) return activeLine;
    return -1;
  })();

  // Khi chuyển sang dòng khác thì cuộn để dòng đó nằm gần đầu màn hình
  useEffect(() => {
    if (curLine < 0) return;
    const y = lineYs.current[curLine];
    if (y === undefined) return;
    followTo(scrollRef, mainBox.current, y, lineHs.current[curLine] ?? 60);
  }, [curLine]);

  const renderLines = () => (
    <>
      {lines.map((line, i) => {
        const empty = partsByLine[i].length === 0;
        const parts = empty ? [' '] : partsByLine[i];
        const cmp = (compareLines[i] ?? '').trim() ? compareLines[i] : null;
        const items: DragItem[] = [];
        if (empty) {
          items.push({ kind: 'text', text: ' ' });
        } else {
          parts.forEach((part, k) => {
            const n = base[i] + k;
            const on = (gemLoaded && activeSent === n) || (!gemLoaded && activeLine === i);
            const curStyle = on ? styles.cur : undefined;
            let off = partStarts[i][k] ?? 0; // vị trí ký tự của câu trong dòng
            for (const seg of segmentLine(part, matcher)) {
              const segStart = off;
              off += seg.text.length;
              if (seg.word) {
                items.push({ kind: 'word', abs: segStart, sent: n, text: seg.text, style: [styles.saved, curStyle ?? {}] });
                continue;
              }
              let p = segStart;
              for (const tk of splitWords(seg.text)) {
                if (tk.word) items.push({ kind: 'word', abs: p, sent: n, text: tk.text, style: curStyle });
                else items.push({ kind: 'text', text: tk.text, style: curStyle });
                p += tk.text.length;
              }
            }
          });
        }
        return (
          <View key={i} style={styles.lineBlock} onLayout={(e) => {
              lineYs.current[i] = e.nativeEvent.layout.y;
              lineHs.current[i] = e.nativeEvent.layout.height;
            }}>
            <DragSelectText
              items={items}
              lineText={line}
              color={theme.text}
              textStyle={styles.text}
              pickedStyle={styles.picked}
              onTranslate={openTranslate}
              onTapSentence={(sent) => onSentenceTap(sent)}
              onSelectingChange={setLockScroll}
            />
            {cmp ? (
              <ThemedText type="default" style={styles.cmp}>
                {cmp}
              </ThemedText>
            ) : null}
            {!empty && hasKeys ? (
              <View style={styles.lineActions}>
                <Pressable onPress={() => playLine(i)} hitSlop={8} style={styles.lineBtn}>
                  <Ionicons name="play" size={18} color="#1976d2" />
                </Pressable>
                <Pressable onPress={() => repeatLine(i)} hitSlop={8} style={styles.lineBtn}>
                  <Ionicons name="repeat" size={18} color={loopLine === i ? '#e5c07b' : '#1976d2'} />
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: theme.background, paddingTop: insets.top }, // đáy không cần inset: thanh tab đã chiếm vùng này
      ]}>
      <View style={styles.header}>
        {mode === 'view' ? (
          <Pressable onPress={onClose} hitSlop={10}>
            <ThemedText type="small" themeColor="textSecondary">
              Đóng
            </ThemedText>
          </Pressable>
        ) : (
          <Pressable onPress={cancelEdit} hitSlop={10}>
            <ThemedText type="small" themeColor="textSecondary">
              Hủy
            </ThemedText>
          </Pressable>
        )}

        <ThemedText type="smallBold">{title}</ThemedText>

        {mode === 'view' ? (
          <Pressable onPress={startEdit} hitSlop={10}>
            <ThemedText type="smallBold" style={styles.link}>
              Sửa
            </ThemedText>
          </Pressable>
        ) : (
          <Pressable onPress={submit} disabled={saving} hitSlop={10}>
            <ThemedText type="smallBold" style={styles.link}>
              {saving ? 'Đang lưu…' : 'Lưu'}
            </ThemedText>
          </Pressable>
        )}
      </View>

      {mode === 'view' ? (
        <>
          <ScrollView
            ref={scrollRef}
            style={styles.flex}
            scrollEnabled={!lockScroll}
            contentContainerStyle={styles.body}
            scrollEventThrottle={32}
            onScrollBeginDrag={() => cancelFollow(mainBox.current)}
            onScroll={(e) => (mainBox.current.y = e.nativeEvent.contentOffset.y)}
            onLayout={(e) => (mainBox.current.h = e.nativeEvent.layout.height)}>
            <ThemedText type="subtitle">{saved.title}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Nhóm: {groupOf(saved) || NO_GROUP}
            </ThemedText>

            {saved.content.trim() ? (
              <View style={styles.actionRow}>
                {gemLoaded ? (
                  <Pressable
                    onPress={releasePlayer}
                    className="active:opacity-70"
                    style={[styles.playButton]}>
                    <View style={styles.row}>
                      <Ionicons name="stop" size={18} color="#1976d2" />
                      <ThemedText type="smallBold" style={styles.link}>
                        Dừng
                      </ThemedText>
                    </View>
                  </Pressable>
                ) : (
                  hasKeys ? (
                <Pressable
                  onPress={togglePlay}
                  disabled={ttsBusy}
                  className="active:opacity-70"
                    style={[styles.playButton, ttsBusy && styles.disabled]}>
                  <View style={styles.row}>
                    <Ionicons name={ttsBusy ? 'hourglass-outline' : 'play'} size={18} color="#1976d2" />
                    <ThemedText type="smallBold" style={styles.link}>
                      {ttsBusy ? 'Đang tạo giọng đọc…' : 'Đọc'}
                    </ThemedText>
                  </View>
                </Pressable>
              ) : (
                <Pressable
                  onPress={devPlaying ? stopDevice : startDevice}
                  className="active:opacity-70"
                    style={[styles.playButton]}>
                  <View style={styles.row}>
                    <Ionicons name={devPlaying ? 'stop' : 'play'} size={18} color="#1976d2" />
                    <ThemedText type="smallBold" style={styles.link}>
                      {devPlaying ? 'Dừng' : 'Đọc (giọng máy)'}
                    </ThemedText>
                  </View>
                </Pressable>
              )
                )}
                {hasKeys ? (
                  <Pressable
                    onPress={() => setEditOpen(true)}
                    className="active:opacity-70"
                    style={[styles.playButton]}>
                    <View style={styles.row}>
                      <Ionicons name="options-outline" size={18} color="#1976d2" />
                      <ThemedText type="smallBold" style={styles.link}>
                        Chỉnh câu
                      </ThemedText>
                    </View>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {timingBusy ? (
              <ThemedText type="small" themeColor="textSecondary" style={{ marginTop: 4 }}>
                Đang lấy mốc thời gian…
              </ThemedText>
            ) : null}
            {ttsError ? (
              <ThemedText type="small" style={styles.error}>
                {ttsError}
              </ThemedText>
            ) : null}

            {renderLines()}
          </ScrollView>

          {gemLoaded ? (
            <PlayerBar
              pos={gemPos}
              dur={gemDur}
              playing={gemPlaying}
              rate={rate}
              onToggle={togglePlay}
              onStep={stepSentence}
              onSeek={seekFrac}
              onRate={() => setRateOpen(true)}
              bg={theme.backgroundElement}
              text={theme.text}
              loop={loopSeg}
            />
          ) : null}
        </>
      ) : (
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <ThemedText type="small" themeColor="textSecondary">
              Tiêu đề *
            </ThemedText>
            <TextInput
              value={form.title}
              onChangeText={(t) => update({ title: t })}
              placeholderTextColor={theme.textSecondary}
              style={inputStyle}
            />

            <ThemedText type="small" themeColor="textSecondary">
              Nhóm
            </ThemedText>
            <View style={styles.chips}>
              {groupChoices.map((c) => {
                const on = groupOf(form) === c.name;
                return (
                  <Pressable
                    key={c.name || '_none'}
                    onPress={() => update({ group: c.name })}
                    style={[styles.chip, { borderColor: theme.backgroundSelected }, on && { backgroundColor: theme.backgroundSelected }]}>
                    <ThemedText type="small">{c.label}</ThemedText>
                  </Pressable>
                );
              })}
            </View>
            <TextInput
              value={form.group}
              onChangeText={(g) => update({ group: g })}
              placeholder="Hoặc gõ tên nhóm mới"
              placeholderTextColor={theme.textSecondary}
              style={inputStyle}
            />

            <ThemedText type="small" themeColor="textSecondary">
              Nội dung
            </ThemedText>
            <TextInput
              value={form.content}
              onChangeText={(c) => update({ content: c })}
              multiline
              textAlignVertical="top"
              placeholderTextColor={theme.textSecondary}
              style={[...inputStyle, styles.area]}
            />

            <ThemedText type="small" themeColor="textSecondary">
              Đối chiếu (mỗi dòng tương ứng một dòng nội dung)
            </ThemedText>
            <TextInput
              value={form.compare}
              onChangeText={(c) => update({ compare: c })}
              multiline
              textAlignVertical="top"
              placeholderTextColor={theme.textSecondary}
              style={[...inputStyle, styles.area]}
            />

            {formError ? (
              <ThemedText type="small" style={styles.error}>
                {formError}
              </ThemedText>
            ) : null}

            {form.id ? (
              <Pressable onPress={confirmDelete} style={styles.delete}>
                <ThemedText type="smallBold" style={styles.error}>
                  Xóa ghi chú
                </ThemedText>
              </Pressable>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      {editOpen ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.background, paddingTop: insets.top }, // đáy không cần inset: thanh tab đã chiếm vùng này
          ]}>
          <View style={styles.header}>
            <View style={styles.headerSide} />
            <ThemedText type="smallBold">Chỉnh câu · {sentList.length} câu</ThemedText>
            <Pressable onPress={() => setEditOpen(false)} hitSlop={10}>
              <ThemedText type="smallBold" style={styles.link}>
                Xong
              </ThemedText>
            </Pressable>
          </View>
          <ScrollView
            ref={editScrollRef}
            style={styles.flex}
            contentContainerStyle={styles.editBody}
            scrollEventThrottle={32}
            onScrollBeginDrag={() => cancelFollow(editBox.current)}
            onScroll={(e) => (editBox.current.y = e.nativeEvent.contentOffset.y)}
            onLayout={(e) => (editBox.current.h = e.nativeEvent.layout.height)}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled">
            {partsByLine.map((parts, li) =>
              parts.length === 0 ? null : (
                <Fragment key={li}>
                  <ThemedText type="small" themeColor="textSecondary" style={styles.editLineLabel}>
                    Dòng {li + 1}
                  </ThemedText>
                  {parts.map((text, k) => {
                    const n = base[li] + k;
                    const x: Sent = { line: li, part: k, text };
                    const m = marksRef.current;
                    const e = endsRef.current;
                    const s0 = m?.[n];
                    const e0 = e?.[n];
                    const edited = ovr[`${li}-${k}`] !== undefined;
                    const on = gemLoaded && activeSent === n; // câu đang đọc
                    return (
                      <View
                        key={k}
                        onLayout={(ev) => {
                          editYs.current[n] = ev.nativeEvent.layout.y;
                          editHs.current[n] = ev.nativeEvent.layout.height;
                        }}
                        style={[styles.sentRow, on && styles.sentRowOn]}>
                        <ThemedText type="default" style={on ? { color: Highlight.text } : undefined}>
                          {text}
                        </ThemedText>
                        <ThemedText type="small" themeColor="textSecondary">
                          <ThemedText
                            type="small"
                            style={ovr[`${li}-${k}`]?.start !== undefined ? { color: '#e5c07b' } : undefined}>
                            {s0 !== undefined ? fmtMs(s0) : '—'}
                          </ThemedText>
                          {' → '}
                          <ThemedText
                            type="small"
                            style={ovr[`${li}-${k}`]?.end !== undefined ? { color: '#e5c07b' } : undefined}>
                            {e0 !== undefined && Number.isFinite(e0) ? fmtMs(e0) : '—'}
                          </ThemedText>
                          {edited ? '  · đã chỉnh' : ''}
                        </ThemedText>
                        <View style={styles.sentActions}>
                          <Pressable onPress={() => playSentence(n)} style={styles.sentBtn}>
                            <Ionicons name="play" size={16} color="#1976d2" />
                            <ThemedText type="small" style={styles.link}>Nghe</ThemedText>
                          </Pressable>
                          <Pressable onPress={() => setStartHere(n, x)} style={styles.sentBtn}>
                            <Ionicons name="log-in-outline" size={16} color="#1976d2" />
                            <ThemedText type="small" style={styles.link}>Đặt đầu</ThemedText>
                          </Pressable>
                          <Pressable onPress={() => setEndHere(n, x)} style={styles.sentBtn}>
                            <Ionicons name="log-out-outline" size={16} color="#1976d2" />
                            <ThemedText type="small" style={styles.link}>Đặt cuối</ThemedText>
                          </Pressable>
                          {edited ? (
                            <Pressable onPress={() => saveOverride(x, null)} style={styles.sentBtn}>
                              <Ionicons name="refresh" size={16} color="#c62828" />
                              <ThemedText type="small" style={styles.error}>Bỏ chỉnh</ThemedText>
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </Fragment>
              ),
            )}
          </ScrollView>
          {gemLoaded ? (
            <PlayerBar
              pos={gemPos}
              dur={gemDur}
              playing={gemPlaying}
              rate={rate}
              onToggle={togglePlay}
              onStep={stepSentence}
              onSeek={seekFrac}
              onRate={() => setRateOpen(true)}
              bg={theme.backgroundElement}
              text={theme.text}
              loop={loopSeg}
            />
          ) : (
            <Pressable onPress={() => loadPlayer()} style={[styles.sentBtn, styles.editLoad]}>
              <Ionicons name="musical-notes-outline" size={16} color="#1976d2" />
              <ThemedText type="small" style={styles.link}>
                Tải audio để chỉnh
              </ThemedText>
            </Pressable>
          )}
        </View>
      ) : null}
      <Modal visible={!!tr} transparent animationType="fade" onRequestClose={closeTr}>
        <Pressable style={styles.popupBackdrop} onPress={closeTr}>
          <Pressable style={[styles.trCard, { backgroundColor: theme.backgroundElement }]}>
            <View style={styles.trHeader}>
              <ThemedText type="small" themeColor="textSecondary">
                {trRes && trRes.ok ? `${trRes.from} → ${trRes.to}` : 'Dịch'}
              </ThemedText>
              <View style={styles.row}>
                <Pressable onPress={toggleSave} hitSlop={8} style={styles.row}>
                  <Ionicons name={trSaved ? 'star' : 'star-outline'} size={18} color="#e5c07b" />
                  <ThemedText type="small">{trSaved ? 'Đã lưu' : 'Lưu'}</ThemedText>
                </Pressable>
                <Pressable onPress={closeTr} hitSlop={8}>
                  <Ionicons name="close" size={22} color={theme.textSecondary} />
                </Pressable>
              </View>
            </View>

            <View style={styles.trSource}>
              <ThemedText type="subtitle" style={[styles.flex, { fontSize: 24, lineHeight: 32 }]}>
                {tr}
              </ThemedText>
              <Pressable onPress={() => speakText(tr ?? '')} hitSlop={8}>
                <Ionicons name="volume-high" size={24} color="#1976d2" />
              </Pressable>
            </View>
            {trRes && trRes.ok && trRes.ipa ? (
              <ThemedText type="default" themeColor="textSecondary">
                /{trRes.ipa}/
              </ThemedText>
            ) : null}

            <View style={styles.trBody}>
              {trSaved ? (
                <>
                  <ThemedText type="default">{trSaved.meaning}</ThemedText>
                  {trSaved.detail ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      {trSaved.detail}
                    </ThemedText>
                  ) : null}
                </>
              ) : trLoading ? (
                <ThemedText type="small" themeColor="textSecondary">
                  Đang dịch…
                </ThemedText>
              ) : trRes && !trRes.ok ? (
                <ThemedText type="small" style={styles.error}>
                  {trRes.error}
                </ThemedText>
              ) : trRes && trRes.ok ? (
                <>
                  <ThemedText type="default">{trRes.text}</ThemedText>
                  {trRes.dict.map((g, i) => (
                    <ThemedText key={i} type="small" themeColor="textSecondary">
                      <ThemedText type="smallBold">{g.pos}: </ThemedText>
                      {g.terms.join(', ')}
                    </ThemedText>
                  ))}
                </>
              ) : null}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
      <Modal visible={rateOpen} transparent animationType="fade" onRequestClose={() => setRateOpen(false)}>
        <Pressable style={styles.popupBackdrop} onPress={() => setRateOpen(false)}>
          <Pressable style={[styles.popup, { backgroundColor: theme.backgroundElement }]}>
            <ThemedText type="smallBold">Tốc độ phát</ThemedText>
            {RATES.map((r) => {
              const on = r === rate;
              return (
                <Pressable
                  key={r}
                  onPress={() => {
                    applyRate(r);
                    setRateOpen(false);
                  }}
                  className="active:opacity-70"
                  style={[
                    styles.rateRow,
                    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
                    on && { backgroundColor: theme.backgroundSelected },
                  ]}>
                  <ThemedText type="default">{r}×</ThemedText>
                  <View style={{ width: 20, alignItems: 'center' }}>
                    {on ? <Ionicons name="checkmark" size={20} color="#e5c07b" /> : null}
                  </View>
                </Pressable>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#9aa0a6',
  },
  link: { color: '#1976d2' },
  loopOn: { color: '#e5c07b' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
  actionRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: Spacing.three },
  playButton: { alignSelf: 'flex-start', paddingVertical: Spacing.one, paddingHorizontal: Spacing.two, marginTop: Spacing.one },
  body: { padding: Spacing.three, gap: Spacing.two, paddingBottom: Spacing.six },
  lineBlock: { marginBottom: Spacing.two },
  text: { fontSize: 18, lineHeight: 28, borderRadius: 3 },
  cmp: { color: '#87ceeb', fontSize: 15, lineHeight: 22, marginTop: 2 },
  lineActions: { flexDirection: 'row', gap: Spacing.three, marginTop: 2 },
  // Nằm trong dòng chữ: không đệm dọc, hạ xuống để tâm icon trùng với giữa chữ; vùng chạm mở rộng bằng hitSlop
  sndBtn: { marginHorizontal: 4, paddingHorizontal: 8, paddingVertical: 0, marginBottom: -4 },
  lineBtn: { paddingVertical: 2, paddingHorizontal: 4 },
  saved: { color: '#4fc3f7', textDecorationLine: 'underline' },
  cur: { backgroundColor: Highlight.background, color: Highlight.text, borderRadius: 3 },
  error: { color: '#c62828' },
  player: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: LINE_COLOR,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    gap: Spacing.one,
  },
  seekRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  seekBar: { height: 44, justifyContent: 'center' },
  seekTrack: { height: 8, borderRadius: 4, backgroundColor: LINE_COLOR, overflow: 'hidden' },
  seekFill: { height: 8, backgroundColor: '#61afef' },
  // Vùng đang lặp: vạch vàng ngay dưới thanh tiến trình
  loopBand: { position: 'absolute', top: 34, height: 4, borderRadius: 2, backgroundColor: '#e5c07b' },
  thumb: { position: 'absolute', top: 10, width: 24, height: 24, borderRadius: 12, marginLeft: -12, backgroundColor: '#61afef' },
  ctrlRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  ctrl: { width: 52, height: 52, borderWidth: 1, borderColor: LINE_COLOR, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one },
  time: { fontSize: 14, fontVariant: ['tabular-nums'] },
  rate: { height: 52, paddingHorizontal: 12, justifyContent: 'center', borderWidth: 1, borderColor: LINE_COLOR, borderRadius: 12 },
  rateText: { fontSize: 16, fontVariant: ['tabular-nums'] },
  rateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.two,
    borderRadius: Spacing.two,
  },
  spacer: { flex: 1 },
  input: { borderRadius: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two, fontSize: 15 },
  area: { minHeight: 140 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { borderWidth: 1, borderRadius: Spacing.three, paddingHorizontal: Spacing.two + Spacing.half, paddingVertical: Spacing.half + 1 },
  delete: { marginTop: Spacing.four, padding: Spacing.three, alignItems: 'center' },
  popupBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.three,
  },
  picked: { backgroundColor: 'rgba(229,192,123,0.35)', borderRadius: 3 },
  editBody: { padding: Spacing.three, paddingBottom: Spacing.five },
  editLineLabel: { marginTop: Spacing.three },
  editLoad: { alignSelf: 'center', marginVertical: Spacing.two },
  headerSide: { width: 40 },
  sentRowOn: { backgroundColor: Highlight.background, borderRadius: Spacing.two, paddingHorizontal: Spacing.two },
  sentRow: { gap: Spacing.one, paddingVertical: Spacing.two, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: LINE_COLOR },
  sentActions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, marginTop: Spacing.one },
  sentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: LINE_COLOR,
    borderRadius: 10,
  },
  selBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.two,
    backgroundColor: '#3a4150',
  },
  trCard: { width: '100%', maxWidth: 420, borderRadius: Spacing.three, padding: Spacing.three, gap: Spacing.two },
  trHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  trSource: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  trBody: { gap: Spacing.one },
  popup: {
    width: '100%',
    maxWidth: 420,
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
  },
});

import { useRef, useState } from 'react';
import { StyleSheet, Text, TextStyle, View } from 'react-native';

// sent: số thứ tự câu chứa từ này (dùng khi chạm để lặp câu)
export type DragItem =
  | { kind: 'word'; abs: number; sent: number; text: string; style?: TextStyle | TextStyle[] | false }
  | { kind: 'text'; text: string; style?: TextStyle | TextStyle[] | false };

type Props = {
  items: DragItem[];
  lineText: string;
  color: string;
  textStyle: TextStyle;
  pickedStyle: TextStyle;
  onTranslate: (text: string) => void; // kéo chọn xong
  onTapSentence: (sent: number) => void; // chạm một từ
  onSelectingChange?: (selecting: boolean) => void; // báo cho màn hình khóa cuộn khi đang chọn chữ
};

const HOLD_MS = 200; // giữ bao lâu thì bắt đầu chọn chữ
const SLOP = 8; // di chuyển quá mức này thì coi là cuộn, không phải chọn

// Không dùng PanResponder: nếu dòng chữ giữ quyền điều khiển cảm ứng thì màn hình không cuộn được.
// Thay vào đó nghe sự kiện chạm thô; chỉ khi giữ đủ lâu mới khóa cuộn và bắt đầu chọn chữ.
export function DragSelectText({
  items,
  lineText,
  color,
  textStyle,
  pickedStyle,
  onTranslate,
  onTapSentence,
  onSelectingChange,
}: Props) {
  const wrapRef = useRef<View>(null);
  const origin = useRef({ x: 0, y: 0 });
  const boxes = useRef<Record<number, { x: number; y: number; width: number; height: number }>>({});
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const lineRef = useRef(lineText);
  lineRef.current = lineText;
  const callbacks = useRef({ onTranslate, onTapSentence, onSelectingChange });
  callbacks.current = { onTranslate, onTapSentence, onSelectingChange };

  const [range, setRange] = useState<{ a: number; b: number } | null>(null);
  const rangeRef = useRef<{ a: number; b: number } | null>(null);
  const anchorRef = useRef(-1);
  const selectingRef = useRef(false);
  const movedRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0 });
  const lastRef = useRef({ x: 0, y: 0 });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyRange = (r: { a: number; b: number } | null) => {
    rangeRef.current = r;
    setRange(r);
  };

  // Tìm từ dưới ngón tay (toạ độ trang); nếu chạm vào khoảng trắng thì lấy từ gần nhất
  const hitWord = (px: number, py: number): number => {
    const x = px - origin.current.x;
    const y = py - origin.current.y;
    let best = -1;
    let bestD = Infinity;
    for (const k of Object.keys(boxes.current)) {
      const idx = Number(k);
      if (itemsRef.current[idx]?.kind !== 'word') continue;
      const b = boxes.current[idx];
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      const inside = x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;
      const d = inside ? 0 : Math.hypot(x - cx, (y - cy) * 2);
      if (d < bestD) {
        bestD = d;
        best = idx;
      }
    }
    return best;
  };

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const setSelecting = (on: boolean) => {
    selectingRef.current = on;
    callbacks.current.onSelectingChange?.(on);
  };

  const onTouchStart = (e: { nativeEvent: { pageX: number; pageY: number } }) => {
    const { pageX, pageY } = e.nativeEvent;
    movedRef.current = false;
    startRef.current = { x: pageX, y: pageY };
    lastRef.current = { x: pageX, y: pageY };
    wrapRef.current?.measure((_x, _y, _w, _h, px, py) => {
      origin.current = { x: px, y: py };
    });
    clearTimer();
    timerRef.current = setTimeout(() => {
      if (movedRef.current) return;
      const idx = hitWord(startRef.current.x, startRef.current.y);
      if (idx < 0) return;
      anchorRef.current = idx;
      setSelecting(true);
      applyRange({ a: idx, b: idx });
    }, HOLD_MS);
  };

  const onTouchMove = (e: { nativeEvent: { pageX: number; pageY: number } }) => {
    const { pageX, pageY } = e.nativeEvent;
    lastRef.current = { x: pageX, y: pageY };
    if (!selectingRef.current) {
      if (Math.hypot(pageX - startRef.current.x, pageY - startRef.current.y) > SLOP) {
        movedRef.current = true;
        clearTimer();
      }
      return;
    }
    const idx = hitWord(pageX, pageY);
    if (idx >= 0 && idx !== rangeRef.current?.b) {
      applyRange({ a: anchorRef.current, b: idx });
    }
  };

  const finish = (cancelled: boolean) => {
    clearTimer();
    const wasSelecting = selectingRef.current;
    const r = rangeRef.current;
    if (!cancelled) {
      if (wasSelecting && r) {
        const list = itemsRef.current;
        const lo = Math.min(r.a, r.b);
        const hi = Math.max(r.a, r.b);
        const first = list[lo];
        const last = list[hi];
        if (first?.kind === 'word' && last?.kind === 'word') {
          const text = lineRef.current.slice(first.abs, last.abs + last.text.length).trim();
          if (text) callbacks.current.onTranslate(text);
        }
      } else if (!movedRef.current) {
        const idx = hitWord(startRef.current.x, startRef.current.y);
        const it = itemsRef.current[idx];
        if (it?.kind === 'word') callbacks.current.onTapSentence(it.sent);
      }
    }
    if (wasSelecting) setSelecting(false);
    applyRange(null);
    movedRef.current = true; // chặn xử lý lặp khi sự kiện chạm kết thúc
  };

  const lo = range ? Math.min(range.a, range.b) : -1;
  const hi = range ? Math.max(range.a, range.b) : -1;

  return (
    <View
      ref={wrapRef}
      collapsable={false}
      style={styles.wrap}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={() => finish(false)}
      onTouchCancel={() => finish(true)}>
      {items.map((it, idx) => {
        const picked = idx >= lo && idx <= hi;
        return (
          <Text
            key={idx}
            onLayout={(e) => {
              boxes.current[idx] = e.nativeEvent.layout;
            }}
            style={[textStyle, { color }, it.style, picked && pickedStyle]}>
            {it.text}
          </Text>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start' },
});

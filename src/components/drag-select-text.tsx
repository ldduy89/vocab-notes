import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, TextStyle, View } from 'react-native';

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
};

const HOLD_MS = 200; // giữ bao lâu thì bắt đầu chọn chữ
const SLOP = 8; // di chuyển quá mức này thì coi là cuộn, không phải chọn

// Một dòng chữ: chạm một từ để dịch; giữ rồi kéo để chọn nhiều từ, thả tay thì dịch đoạn đã chọn
export function DragSelectText({ items, lineText, color, textStyle, pickedStyle, onTranslate, onTapSentence }: Props) {
  const containerRef = useRef<View>(null);
  const origin = useRef({ x: 0, y: 0 });
  const boxes = useRef<Record<number, { x: number; y: number; width: number; height: number }>>({});
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const lineRef = useRef(lineText);
  lineRef.current = lineText;
  const onTranslateRef = useRef(onTranslate);
  onTranslateRef.current = onTranslate;
  const onTapRef = useRef(onTapSentence);
  onTapRef.current = onTapSentence;

  const [range, setRange] = useState<{ a: number; b: number } | null>(null);
  const rangeRef = useRef<{ a: number; b: number } | null>(null);
  const anchorRef = useRef(-1);
  const selectingRef = useRef(false);
  const movedRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0 });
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

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => false,
        // Đang chọn chữ thì giữ quyền kéo; chưa chọn thì nhường cho cuộn màn hình
        onPanResponderTerminationRequest: () => !selectingRef.current,
        onPanResponderTerminate: () => {
          clearTimer();
          selectingRef.current = false;
          movedRef.current = true;
          applyRange(null);
        },
        onPanResponderGrant: (e) => {
          movedRef.current = false;
          selectingRef.current = false;
          startRef.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
          containerRef.current?.measure((_x, _y, _w, _h, px, py) => {
            origin.current = { x: px, y: py };
          });
          clearTimer();
          timerRef.current = setTimeout(() => {
            if (movedRef.current) return;
            const idx = hitWord(startRef.current.x, startRef.current.y);
            if (idx < 0) return;
            selectingRef.current = true;
            anchorRef.current = idx;
            applyRange({ a: idx, b: idx });
          }, HOLD_MS);
        },
        onPanResponderMove: (e, g) => {
          if (!selectingRef.current) {
            if (Math.hypot(g.dx, g.dy) > SLOP) {
              movedRef.current = true;
              clearTimer();
            }
            return;
          }
          const idx = hitWord(g.moveX, g.moveY);
          if (idx >= 0 && idx !== rangeRef.current?.b) {
            applyRange({ a: anchorRef.current, b: idx });
          }
        },
        onPanResponderRelease: () => {
          clearTimer();
          const r = rangeRef.current;
          if (selectingRef.current && r) {
            const list = itemsRef.current;
            const lo = Math.min(r.a, r.b);
            const hi = Math.max(r.a, r.b);
            const first = list[lo];
            const last = list[hi];
            if (first?.kind === 'word' && last?.kind === 'word') {
              const text = lineRef.current.slice(first.abs, last.abs + last.text.length).trim();
              if (text) onTranslateRef.current(text);
            }
          } else if (!movedRef.current) {
            const idx = hitWord(startRef.current.x, startRef.current.y);
            const it = itemsRef.current[idx];
            if (it?.kind === 'word') onTapRef.current(it.sent);
          }
          selectingRef.current = false;
          applyRange(null);
        },
      }),
    [],
  );

  const lo = range ? Math.min(range.a, range.b) : -1;
  const hi = range ? Math.max(range.a, range.b) : -1;

  return (
    <View ref={containerRef} collapsable={false} style={styles.wrap} {...pan.panHandlers}>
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

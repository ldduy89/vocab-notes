// Xử lý PCM 16-bit mono (cùng thuật toán với trimTailBurst trong server bản web)

// Cắt "tiếng rè" cuối đoạn của model TTS mới: sau khoảng lặng thật xuất hiện một chuỗi xung ngắn (< 0.5s), chạm sát biên độ tối đa
// và/hoặc đổi dấu liên tục, đôi khi có khoảng mất tín hiệu (toàn số 0) xen giữa. Giọng nói thật peak thấp hơn nhiều và đổi dấu thưa.
// Từ cuối lùi về, gặp khoảng lặng (>= 30ms) mà phần sau nó là nhiễu thì cắt tại khoảng lặng đó, lặp lại đến khi phần sau khoảng lặng gần nhất là giọng nói thật.
export function trimTailBurst(samples: Int16Array, rate: number): Int16Array {
  const w = Math.floor(rate / 100); // cửa sổ 10ms
  const nw = Math.floor(samples.length / w);
  if (nw < 20) return samples;
  const rms = new Array<number>(nw);
  const zc = new Array<number>(nw);
  const peak = new Array<number>(nw);
  for (let j = 0; j < nw; j++) {
    let e = 0;
    let z = 0;
    let p = 0;
    for (let k = j * w; k < j * w + w; k++) {
      const v = samples[k];
      e += v * v;
      const a = v < 0 ? -v : v;
      if (a > p) p = a;
      if (k > j * w && samples[k - 1] < 0 !== v < 0) z++;
    }
    rms[j] = Math.sqrt(e / w);
    zc[j] = z / w;
    peak[j] = p;
  }
  const SIL = 250; // dưới mức này coi là lặng
  const MAX_LOOK = 100; // chỉ xét 1 giây cuối
  const MAX_REGION = 50; // phần nhiễu dài tối đa 0.5s
  let end = nw; // cửa sổ cuối (không gồm) của phần được giữ
  const lowest = Math.max(0, nw - MAX_LOOK);
  for (;;) {
    // khoảng lặng gần nhất trước `end`: tìm cửa sổ lặng cuối cùng, rồi lùi qua cả dãy lặng liền nhau
    let g = end - 1;
    while (g >= lowest && rms[g] >= SIL) g--;
    if (g < lowest) break;
    let gs = g;
    while (gs > lowest && rms[gs - 1] < SIL) gs--;
    const region = end - (g + 1); // số cửa sổ phía sau khoảng lặng
    if (region < 1 || region > MAX_REGION) break;
    let clip = 0;
    let noisy = 0;
    for (let j = g + 1; j < end; j++) {
      if (peak[j] >= 32000) clip++;
      if (rms[j] > 3000 && zc[j] > 0.15) noisy++;
    }
    if (clip < 3 && noisy < 3) break; // giọng nói thật: dừng
    end = gs; // cắt tại đầu khoảng lặng, rồi xét tiếp khoảng lặng trước đó
    if (end <= lowest) break;
  }
  if (end === nw) return samples;
  // Lùi tiếp qua đoạn rất nhỏ ngay trước điểm cắt (tiếng click nhỏ báo hiệu nhiễu sắp tới), rồi giữ 60ms đuôi tự nhiên, không lấn qua điểm cắt
  let e2 = end;
  while (e2 > lowest && rms[e2 - 1] < 1500) e2--;
  const keep = Math.min(e2 * w + Math.floor(rate * 0.06), end * w);
  const out = samples.slice(0, keep);
  // Làm mờ 30ms cuối để chỗ cắt không bị click
  const fade = Math.min(Math.floor(rate * 0.03), out.length);
  for (let k = 0; k < fade; k++) out[out.length - 1 - k] = Math.round((out[out.length - 1 - k] * k) / fade);
  return out;
}

// Mẫu có dấu -> PCM 16-bit little-endian
export function samplesToPcm(samples: Int16Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) dv.setInt16(i * 2, samples[i], true);
  return out;
}

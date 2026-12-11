// Tách câu và ước lượng thời điểm bắt đầu từng câu trong audio (cùng cách làm với bản web)

// Nhãn người nói đầu dòng: "Tên: lời thoại"
const LABEL_RE = /^\s*([A-Za-z][A-Za-z0-9_.'-]*(?: [A-Za-z0-9_.'-]+)?):\s+\S/;
export const labelOf = (line: string): string | null => LABEL_RE.exec(line)?.[1] ?? null;

// Đúng 2 nhãn khác nhau thì là hội thoại 2 người
export function detectSpeakers(content: string): [string, string] | null {
  const seen: string[] = [];
  for (const line of content.split('\n')) {
    const l = labelOf(line);
    if (l && !seen.includes(l)) seen.push(l);
    if (seen.length > 2) return null;
  }
  return seen.length === 2 ? [seen[0], seen[1]] : null;
}

// Tách một dòng thành câu; mỗi câu kết thúc bằng . ! ? … đứng trước khoảng trắng hoặc cuối dòng
export function splitSentences(line: string): string[] {
  const out: string[] = [];
  const re = /[.!?…]+(?=\s|$)/g;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const end = m.index + m[0].length;
    out.push(line.slice(start, end));
    start = end;
  }
  if (start < line.length) out.push(line.slice(start));
  return out.filter((p) => p.trim());
}

export type SentenceWeight = { w: number };

// Danh sách câu của cả ghi chú, cùng thứ tự với khi hiển thị. w = độ dài đọc (dùng để chia thời lượng)
export function flatSentences(content: string, speakers: [string, string] | null): SentenceWeight[] {
  const out: SentenceWeight[] = [];
  for (const line of content.split('\n')) {
    for (const part of splitSentences(line)) {
      let spoken = part.trim();
      const l = speakers ? labelOf(spoken) : null;
      if (l && speakers && speakers.includes(l)) spoken = spoken.slice(spoken.indexOf(':') + 1).trim(); // nhãn không được đọc
      out.push({ w: spoken.length + 12 }); // +12: thời gian nghỉ cuối câu
    }
  }
  return out;
}

export type Pause = { a: number; b: number; dur: number };

// Các quãng lặng >= 0.18s trong một đoạn PCM 16-bit mono; offset = thời điểm bắt đầu đoạn trong audio
export function findPauses(samples: Int16Array, rate: number, offset: number): Pause[] {
  const w = Math.max(1, Math.floor(rate * 0.02));
  const nw = Math.floor(samples.length / w);
  const out: Pause[] = [];
  let run = -1;
  for (let j = 0; j < nw; j++) {
    let e = 0;
    for (let k = j * w; k < j * w + w; k++) {
      const v = samples[k] / 32768;
      e += v * v;
    }
    if (Math.sqrt(e / w) < 0.01) {
      if (run < 0) run = j;
    } else if (run >= 0) {
      const dur = (j - run) * 0.02;
      if (dur >= 0.18) out.push({ a: offset + run * 0.02, b: offset + j * 0.02, dur });
      run = -1;
    }
  }
  return out;
}

// Thời điểm bắt đầu của từng câu (marks). Ước lượng theo độ dài chữ, rồi bắt vào quãng lặng gần nhất.
export function computeMarks(sents: SentenceWeight[], pauses: Pause[], D: number): number[] | null {
  const n = sents.length;
  const W = sents.reduce((a, x) => a + x.w, 0);
  if (!n || !(D > 0) || !(W > 0)) return null;
  const marks = [0];
  let cum = 0;
  for (let i = 1; i < n; i++) {
    cum += sents[i - 1].w;
    const est = (D * cum) / W;
    const prev = marks[i - 1];
    let best: Pause | null = null;
    let bestScore = -Infinity;
    for (const p of pauses) {
      const d = Math.abs(p.b - est);
      if (d > 1.5 || p.b <= prev + 0.4) continue;
      const score = Math.min(p.dur, 0.8) - 0.25 * d;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    const start = Math.min(best ? best.b : Math.max(est, prev + 0.4), Math.max(D - 0.1, prev + 0.01));
    marks.push(start);
  }
  return marks;
}

// Chỉ số câu đang đọc tại thời điểm t (giây)
export function sentenceAt(marks: number[], t: number): number {
  let i = 0;
  while (i + 1 < marks.length && marks[i + 1] <= t + 0.05) i++;
  return i;
}

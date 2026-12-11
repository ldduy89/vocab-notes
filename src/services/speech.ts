// Đọc nội dung bằng giọng đọc có sẵn trên máy (expo-speech), không cần server
import * as Speech from 'expo-speech';

// Ký tự tiếng Việt có dấu: dùng giọng vi-VN, còn lại dùng en-US
const VI_CHARS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
export const languageOf = (text: string): string => (VI_CHARS.test(text) ? 'vi-VN' : 'en-US');

type ReadHandlers = {
  onLine: (index: number) => void; // dòng đang đọc
  onDone: () => void; // đọc xong hết (không gọi khi bị dừng)
};

// Đọc lần lượt từng dòng (bỏ dòng trống). Trả về hàm dừng.
export function readLines(lines: string[], handlers: ReadHandlers): () => void {
  let stopped = false;
  let i = 0;

  const next = () => {
    if (stopped) return;
    while (i < lines.length && !lines[i].trim()) i++;
    if (i >= lines.length) {
      handlers.onDone();
      return;
    }
    const index = i;
    const text = lines[index];
    handlers.onLine(index);
    Speech.speak(text, {
      language: languageOf(text),
      rate: 0.9,
      onDone: () => {
        i = index + 1;
        next();
      },
      onError: () => {
        if (!stopped) handlers.onDone();
      },
    });
  };

  next();

  return () => {
    stopped = true;
    Speech.stop();
  };
}

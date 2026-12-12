// Căn thời gian từng câu bằng dịch vụ faster-whisper (xem align-server/).
// Không cấu hình ALIGN_URL thì không gọi; khi đó app dùng cách căn theo khoảng nghỉ.
import { ALIGN_URL } from '@/config';

export type Aligned = { marks: number[]; ends: number[] };

export async function alignSentences(wavUri: string, sentences: string[], language: string): Promise<Aligned> {
  if (!ALIGN_URL) throw new Error('Chưa cấu hình dịch vụ căn thời gian.');
  const form = new FormData();
  // React Native nhận file theo dạng {uri, name, type}
  form.append('audio', { uri: wavUri, name: 'note.wav', type: 'audio/wav' } as unknown as Blob);
  form.append('sentences', JSON.stringify(sentences));
  form.append('language', language);

  const res = await fetch(`${ALIGN_URL.replace(/\/$/, '')}/align`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`align-${res.status}`);
  const j = (await res.json()) as { marks?: unknown; ends?: unknown };
  if (!Array.isArray(j.marks) || !Array.isArray(j.ends) || j.marks.length !== sentences.length) {
    throw new Error('Kết quả căn thời gian không hợp lệ.');
  }
  return { marks: j.marks.map(Number), ends: j.ends.map(Number) };
}

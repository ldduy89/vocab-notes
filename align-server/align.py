"""Ghép câu đã biết vào mốc thời gian từ Whisper.

Chữ trong câu đã biết (văn bản gốc gửi cho Gemini), nên chỉ cần tìm xem mỗi câu nằm ở
đoạn nào của audio. Các từ được khớp theo thứ tự; từ Whisper nghe sai hoặc thiếu vẫn
không làm lệch các câu khác. Câu không khớp chữ nào thì nội suy giữa hai câu kế cận.
"""
from __future__ import annotations

import difflib
import re
import unicodedata
from dataclasses import dataclass


@dataclass
class Word:
    text: str
    start: float
    end: float


def norm(token: str) -> str:
    """Chuẩn hoá một từ: chữ thường, bỏ dấu câu, giữ dấu tiếng Việt."""
    t = unicodedata.normalize("NFC", token).lower()
    return re.sub(r"[\W_]+", "", t)


def tokens_of(sentence: str) -> list[str]:
    return [n for n in (norm(w) for w in sentence.split()) if n]


def align(sentences: list[str], words: list[Word], duration: float) -> tuple[list[float], list[float]]:
    """Trả về (bắt đầu, kết thúc) của từng câu, theo giây."""
    n = len(sentences)

    # 1. Dãy token của văn bản gốc, nhớ câu của từng token
    ref: list[str] = []
    owner: list[int] = []
    for i, s in enumerate(sentences):
        for t in tokens_of(s):
            ref.append(t)
            owner.append(i)

    # 2. Dãy từ Whisper (bỏ từ rỗng sau khi chuẩn hoá)
    hyp = [(norm(w.text), w) for w in words]
    hyp = [(t, w) for t, w in hyp if t]
    hyp_tokens = [t for t, _ in hyp]

    # 3. Khớp hai dãy: ghép các đoạn giống nhau nhất, cho phép thiếu hoặc thừa từ
    matches: dict[int, int] = {}
    sm = difflib.SequenceMatcher(None, ref, hyp_tokens, autojunk=False)
    for a, b, size in sm.get_matching_blocks():
        for k in range(size):
            matches[a + k] = b + k

    # 4. Mỗi câu lấy từ khớp đầu tiên và cuối cùng của nó
    starts: list[float | None] = [None] * n
    ends: list[float | None] = [None] * n
    for ri, hi in matches.items():
        i = owner[ri]
        w = hyp[hi][1]
        if starts[i] is None or w.start < starts[i]:
            starts[i] = w.start
        if ends[i] is None or w.end > ends[i]:
            ends[i] = w.end

    # 5. Câu không khớp chữ nào: chia khoảng giữa hai câu kế cận theo số từ
    i = 0
    while i < n:
        if starts[i] is not None:
            i += 1
            continue
        j = i
        while j < n and starts[j] is None:
            j += 1
        lo = ends[i - 1] if i > 0 else 0.0
        hi_t = starts[j] if j < n else duration
        weights = [max(1, len(tokens_of(sentences[k]))) for k in range(i, j)]
        total = sum(weights)
        t = lo
        for k, wgt in zip(range(i, j), weights):
            span = (hi_t - lo) * wgt / total
            starts[k] = t
            ends[k] = t + span
            t += span
        i = j

    # 6. Các mốc không lùi lại và không đảo đầu / cuối
    out_s: list[float] = []
    out_e: list[float] = []
    for k in range(n):
        s = float(starts[k])  # type: ignore[arg-type]
        e = float(ends[k])  # type: ignore[arg-type]
        if out_e and s < out_e[-1]:
            s = out_e[-1]
        if e < s:
            e = s
        out_s.append(round(s, 3))
        out_e.append(round(e, 3))
    return out_s, out_e

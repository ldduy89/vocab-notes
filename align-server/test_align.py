"""Kiểm tra logic ghép câu bằng dữ liệu giả (không cần mô hình)."""
from align import Word, align


def w(text: str, start: float, end: float) -> Word:
    return Word(text, start, end)


def test_exact_match() -> None:
    sents = ["Hi Lan!", "You usually leave.", "Why are you here?"]
    words = [
        w("Hi", 0.0, 0.3), w("Lan!", 0.3, 0.7),
        w("You", 1.0, 1.2), w("usually", 1.2, 1.6), w("leave.", 1.6, 2.0),
        w("Why", 2.5, 2.7), w("are", 2.7, 2.9), w("you", 2.9, 3.1), w("here?", 3.1, 3.5),
    ]
    s, e = align(sents, words, 4.0)
    assert s == [0.0, 1.0, 2.5], s
    assert e == [0.7, 2.0, 3.5], e


def test_missing_and_extra_words() -> None:
    # Whisper bỏ "usually" và thêm "uh" ở đầu câu 2
    sents = ["Hi Lan!", "You usually leave.", "Why are you here?"]
    words = [
        w("Hi", 0.0, 0.3), w("Lan", 0.3, 0.7),
        w("uh", 0.9, 1.0), w("You", 1.0, 1.2), w("leave", 1.6, 2.0),
        w("Why", 2.5, 2.7), w("are", 2.7, 2.9), w("you", 2.9, 3.1), w("here", 3.1, 3.5),
    ]
    s, e = align(sents, words, 4.0)
    assert abs(s[1] - 1.0) < 1e-6 and abs(e[1] - 2.0) < 1e-6, (s, e)
    assert abs(s[2] - 2.5) < 1e-6, s


def test_unmatched_sentence_is_interpolated() -> None:
    sents = ["One two.", "Zzz qqq.", "Three four."]
    words = [w("One", 0.0, 0.5), w("two", 0.5, 1.0), w("Three", 3.0, 3.5), w("four", 3.5, 4.0)]
    s, e = align(sents, words, 5.0)
    assert s[0] == 0.0 and e[0] == 1.0
    assert s[2] == 3.0 and e[2] == 4.0
    assert 1.0 <= s[1] < e[1] <= 3.0, (s, e)  # nằm giữa hai câu kế cận


def test_monotonic() -> None:
    sents = ["a b", "c d"]
    words = [w("a", 2.0, 2.2), w("b", 2.2, 2.4), w("c", 1.0, 1.2), w("d", 1.2, 1.4)]
    s, e = align(sents, words, 3.0)
    assert s[1] >= e[0], (s, e)
    assert all(e[k] >= s[k] for k in range(len(s))), (s, e)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("ok", name)

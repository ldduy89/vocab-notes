"""Dịch vụ căn thời gian câu bằng faster-whisper.

POST /align  (multipart)
  audio      : file WAV (audio Gemini đã tạo)
  sentences  : JSON mảng chuỗi, mỗi phần tử là một câu (đúng thứ tự hiển thị)
  language   : 'en' hoặc 'vi'
Trả về: {"marks": [...], "ends": [...], "duration": s}
"""
from __future__ import annotations

import json
import os
import tempfile

from fastapi import FastAPI, File, Form, HTTPException, UploadFile

from align import Word, align

MODEL_NAME = os.environ.get("WHISPER_MODEL", "small")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")
COMPUTE = os.environ.get("WHISPER_COMPUTE", "int8")

app = FastAPI(title="note-align")
_model = None


def get_model():
    global _model
    if _model is None:
        from faster_whisper import WhisperModel  # nạp khi dùng lần đầu

        _model = WhisperModel(MODEL_NAME, device=DEVICE, compute_type=COMPUTE)
    return _model


@app.get("/health")
def health() -> dict:
    return {"ok": True, "model": MODEL_NAME}


@app.post("/align")
async def align_audio(
    audio: UploadFile = File(...),
    sentences: str = Form(...),
    language: str = Form("en"),
) -> dict:
    try:
        sents = json.loads(sentences)
    except json.JSONDecodeError:
        raise HTTPException(400, "sentences phải là JSON mảng chuỗi")
    if not isinstance(sents, list) or not all(isinstance(x, str) for x in sents):
        raise HTTPException(400, "sentences phải là JSON mảng chuỗi")
    if not sents:
        raise HTTPException(400, "không có câu nào")

    with tempfile.NamedTemporaryFile(suffix=".wav") as f:
        f.write(await audio.read())
        f.flush()
        segments, info = get_model().transcribe(
            f.name,
            language=language,
            word_timestamps=True,
            vad_filter=False,  # giữ nguyên các quãng im, để mốc đúng với audio
            condition_on_previous_text=False,
        )
        words = [Word(w.word, w.start, w.end) for seg in segments for w in (seg.words or [])]
        duration = float(info.duration)

    starts, ends = align(sents, words, duration)
    return {"marks": starts, "ends": ends, "duration": duration}

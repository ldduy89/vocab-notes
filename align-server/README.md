# note-align: căn thời gian câu bằng faster-whisper

Ứng dụng không chạy được faster-whisper (đây là thư viện Python). Dịch vụ này chạy trên máy
tính của bạn hoặc một máy chủ, nhận audio Gemini đã tạo và trả về thời điểm từng câu.

## Chạy

```bash
cd align-server
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python test_align.py          # kiểm tra logic ghép câu (không cần mô hình)
uvicorn app:app --host 0.0.0.0 --port 8000
```

Lần đầu gọi, faster-whisper tải model (`small` khoảng 500MB) về máy.

Biến môi trường (tuỳ chọn):
- `WHISPER_MODEL`: `tiny`, `base`, `small` (mặc định), `medium`, `large-v3`. Model lớn hơn chính xác hơn nhưng chậm hơn.
- `WHISPER_DEVICE`: `cpu` (mặc định) hoặc `cuda` nếu có GPU NVIDIA.
- `WHISPER_COMPUTE`: `int8` (mặc định, nhanh trên CPU) hoặc `float16` với GPU.

## Nối với app

Trong `src/config.ts`, đặt `ALIGN_URL` thành địa chỉ máy chạy dịch vụ, ví dụ
`http://192.168.1.20:8000`. Điện thoại phải truy cập được địa chỉ này (cùng mạng Wi-Fi,
hoặc đưa lên máy chủ có địa chỉ công khai). Để trống thì app dùng cách căn theo khoảng nghỉ như trước.

## Cách hoạt động

1. Dịch vụ nhận audio và danh sách câu.
2. faster-whisper nhận diện audio và cho thời điểm từng từ.
3. `align.py` khớp các từ đã nhận diện với chữ trong câu gốc, rồi lấy từ đầu và từ cuối của mỗi câu làm mốc.
4. Câu không khớp chữ nào được nội suy giữa hai câu kế cận.

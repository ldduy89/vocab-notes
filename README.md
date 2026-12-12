# Vocab Notes

Ứng dụng Expo / React Native gồm hai tab:

- **Ghi chú**: ghi chú theo nhóm, lưu trên Google Sheet (tab Notes), có bản sao trên máy.
- **Từ vựng**: tra cứu từ vựng từ Google Sheet (tab Words).

## Cài đặt

```bash
npm install
npx expo start
```

## Cấu hình

`src/config.ts`:
- `SHEET_SCRIPT_URL`: Apps Script Web App (địa chỉ kết thúc `/exec`).
- `SHEET_SECRET`: mã bí mật trùng với `SECRET` trong Apps Script.

Apps Script cần có tab **Words** và **Notes** (cột Nhóm là cột thứ 8 của tab Notes) và đã triển khai phiên bản mới.

## Cấu trúc

- `src/app/`: route (Expo Router). Mỗi file là một tab.
- `src/components/`: giao diện dùng chung (tab bar, hộp thoại sửa ghi chú).
- `src/hooks/`: logic dữ liệu (`use-notes`, `use-words`).
- `src/services/`: gọi Apps Script và lưu cache.
- `src/types/`, `src/utils/`: kiểu dữ liệu và hàm tiện ích.

## Căn thời gian câu bằng faster-whisper (tuỳ chọn)

Mốc đầu / cuối câu có thể lấy từ faster-whisper thay vì khoảng nghỉ (chính xác hơn khi
audio nhanh hoặc có quãng im). Xem `align-server/README.md` để chạy dịch vụ, rồi đặt
`ALIGN_URL` trong `src/config.ts`. Đổi `ALIGN_URL` thì các ghi chú đã đọc sẽ được căn lại
từ audio đã lưu, không gọi Gemini lại.

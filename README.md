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

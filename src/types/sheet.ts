// Dữ liệu từ Google Sheet (Apps Script): tab Words và Notes

export type Word = {
  id: string;
  src: string;
  meaning: string;
  detail: string;
  lang: string;
  savedAt: string | number;
  manual: boolean;
};

export type Note = {
  id: string;
  title: string;
  content: string;
  compare: string;
  group: string; // '' = không có nhóm
  pos: number;
  createdAt: number;
  updatedAt: number;
};

// Dữ liệu đang sửa trong hộp thoại ghi chú (chưa có id nếu là ghi chú mới)
export type NoteDraft = {
  id?: string;
  title: string;
  content: string;
  compare: string;
  group: string;
};

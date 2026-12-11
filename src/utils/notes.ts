import type { Note } from '@/types/sheet';

export const NO_GROUP = 'Không có nhóm';

export type GroupBlock<T> = { name: string; items: T[] };

export const groupOf = (n: { group?: string }): string => (n.group ?? '').trim();

// Sắp theo vị trí do người dùng chọn
export const sortByPos = (list: Note[]): Note[] => [...list].sort((a, b) => a.pos - b.pos);

// Gom theo nhóm, thứ tự theo lần xuất hiện đầu tiên; ghi chú không có nhóm xếp cuối
export const groupBlocks = <T extends { group?: string }>(list: T[]): GroupBlock<T>[] => {
  const names: string[] = [];
  list.forEach((n) => {
    const g = groupOf(n);
    if (!names.includes(g)) names.push(g);
  });
  names.sort((a, b) => Number(a === '') - Number(b === ''));
  return names.map((name) => ({ name, items: list.filter((n) => groupOf(n) === name) }));
};

export const fmtDate = (ts: number | undefined): string =>
  ts ? new Date(ts).toLocaleDateString('vi-VN') : '';

// Chuẩn hoá để tìm không phân biệt hoa thường và dấu
export const norm = (s: string): string =>
  s
    .toLocaleLowerCase('vi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');

export const newId = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

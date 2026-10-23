import { describe, expect, it } from 'vitest';
import { buildStorageKey, safeExtension } from './storageKey';

describe('storageKey', () => {
  it('한글 파일명도 영문·숫자만 있는 키가 된다', () => {
    const key = buildStorageKey('85c8f06c', 'files', '457f1f06', '작업기록_20261023_단위테스트개선.zip');
    expect(key).toBe('85c8f06c/files/457f1f06.zip');
    expect(key).toMatch(/^[A-Za-z0-9._\-/]+$/);
  });

  it('공백·특수문자가 있어도 확장자만 남긴다', () => {
    expect(buildStorageKey('u', 'memo', 'id', 'my photo (1).PNG')).toBe('u/memo/id.png');
  });

  it('확장자가 없거나 안전하지 않으면 확장자를 붙이지 않는다', () => {
    expect(safeExtension('README')).toBe('');
    expect(safeExtension('.gitignore')).toBe('');
    expect(safeExtension('파일.')).toBe('');
    expect(safeExtension('보고서.한글')).toBe('');
    expect(safeExtension('a.thisisverylongextension')).toBe('');
  });

  it('마지막 점 뒤를 확장자로 본다', () => {
    expect(safeExtension('archive.tar.gz')).toBe('.gz');
  });
});

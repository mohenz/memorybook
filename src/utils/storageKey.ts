// Supabase Storage 객체 키 생성 — 키에는 영문·숫자·`.`·`-`·`_`만 쓴다.
// 한글·공백 같은 비ASCII 문자가 키에 들어가면 `Invalid key` 오류로 업로드가 거부된다(2026-10-23).
// 원본 파일명은 키에 넣지 않는다 — 화면 표시·다운로드 이름은 DB(`archive_files.filename`)에 따로 저장한다.

const MAX_EXTENSION_LENGTH = 10;

/** 파일명에서 확장자(영문·숫자만, 소문자)를 뽑는다. 없거나 안전하지 않으면 빈 문자열. */
export function safeExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return '';
  const ext = fileName.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]+$/.test(ext) && ext.length <= MAX_EXTENSION_LENGTH ? `.${ext}` : '';
}

/** `{userId}/{folder}/{id}{.ext}` — id는 고유 값(uuid)이므로 이름이 겹치지 않는다. */
export function buildStorageKey(userId: string, folder: string, id: string, fileName: string): string {
  return `${userId}/${folder}/${id}${safeExtension(fileName)}`;
}

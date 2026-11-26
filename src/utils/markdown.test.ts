import { describe, expect, it } from 'vitest';
import { isHtmlContent, noteContentToHtml, stripMarkdown } from './markdown';

describe('note content format', () => {
  it('treats editor HTML as HTML and everything else as legacy markdown', () => {
    expect(isHtmlContent('<p>hello</p>')).toBe(true);
    expect(isHtmlContent('<h1>title</h1><p>x</p>')).toBe(true);
    expect(isHtmlContent('<ul data-type="taskList"><li>x</li></ul>')).toBe(true);
    expect(isHtmlContent('# title\n**bold**')).toBe(false);
    expect(isHtmlContent('a < b')).toBe(false);
    expect(isHtmlContent('')).toBe(false);
  });

  it('converts legacy markdown to HTML and passes editor HTML through', () => {
    expect(noteContentToHtml('**굵게**')).toContain('<strong>굵게</strong>');
    expect(noteContentToHtml('<p>그대로</p>')).toBe('<p>그대로</p>');
  });

  it('strips tags and entities from HTML for previews and search', () => {
    expect(stripMarkdown('<h1>제목</h1><p>A &amp; <strong>B</strong></p>')).toBe('제목\nA & B');
    expect(stripMarkdown('<p>strong</p>').includes('<')).toBe(false);
    expect(stripMarkdown('# 제목\n**굵게**')).toBe('제목\n굵게');
  });
});

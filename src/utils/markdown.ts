import { marked } from 'marked';
import createDOMPurify from 'dompurify';

marked.setOptions({ breaks: true });

type Sanitizer = { sanitize: (html: string, config?: { ADD_ATTR?: string[] }) => string };
let purifier: Sanitizer | null = null;

// dompurify's ESM entry sometimes resolves to the un-instantiated factory rather
// than the ready-to-use sanitizer depending on the bundler/runtime (observed under
// Vitest) — call it with `window` in that case instead of assuming either shape.
// Built lazily so importing this module in a non-DOM test environment (no `window`
// at all) doesn't fail as long as that environment never calls renderNoteContentHtml.
function getPurifier(): Sanitizer {
  if (purifier) return purifier;
  const factory = createDOMPurify as unknown as Sanitizer & ((win: Window) => Sanitizer);
  purifier = typeof factory.sanitize === 'function' ? factory : factory(window);
  return purifier;
}

// Notes written with the rich text editor are stored as HTML; older notes are
// markdown. Every editor-produced document starts with a block-level tag.
const HTML_BLOCK_START = /^\s*<(p|h[1-6]|ul|ol|blockquote|pre|hr|div)[\s>/]/i;

export function isHtmlContent(text: string): boolean {
  return HTML_BLOCK_START.test(text || '');
}

// Unsanitized HTML for loading into the editor, whose schema drops anything it
// doesn't model (scripts, event handlers). Legacy markdown is converted on the fly.
export function noteContentToHtml(text: string): string {
  return isHtmlContent(text) ? text : (marked.parse(text || '', { async: false }) as string);
}

export function renderNoteContentHtml(text: string): string {
  const html = noteContentToHtml(text);
  // This app only ever renders in a real browser (no SSR) — `window` is only ever
  // absent here under Vitest's react-dom/server-based component tests, where
  // sanitization can't run anyway and isn't the thing under test.
  if (typeof window === 'undefined') return html;
  // Keep the editor's target="_blank" (it also adds rel="noopener noreferrer") so links don't navigate away from the app.
  return getPurifier().sanitize(html, { ADD_ATTR: ['target'] });
}

const HTML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

// Best-effort plain-text rendering for previews/search snippets, where markdown
// syntax characters or HTML tags would otherwise clutter a truncated line.
export function stripMarkdown(text: string): string {
  if (isHtmlContent(text)) {
    return text
      .replace(/<br\s*\/?>|<\/(p|h[1-6]|li|blockquote|pre|div)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => HTML_ENTITIES[name])
      .replace(/\n{2,}/g, '\n')
      .trim();
  }
  return (text || '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^(?:-\s?\[[ xX]\]|[-*+])\s+/gm, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
}

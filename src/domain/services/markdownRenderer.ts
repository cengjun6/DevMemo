import { Marked } from 'marked';
import DOMPurify from 'dompurify';

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
});

function escapeHtmlBasic(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Strip dangerous tags/attributes in non-DOM environments (e.g., Node HTML export / unit tests).
 * In browser/renderer environments, full DOMPurify sanitization is always applied.
 */
function sanitizeHtmlFallback(rawHtml: string): string {
  return rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, '$1=$2#$2');
}

export function renderMarkdownSafe(markdown: string): string {
  if (!markdown || markdown.trim() === '') {
    return '';
  }

  const parsed = markedInstance.parse(markdown, { async: false }) as string;

  if (typeof window !== 'undefined' && DOMPurify && DOMPurify.isSupported) {
    return DOMPurify.sanitize(parsed, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
      FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick', 'onmouseover'],
    });
  }

  return sanitizeHtmlFallback(parsed);
}

export { escapeHtmlBasic };

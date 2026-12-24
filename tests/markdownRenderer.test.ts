import { describe, expect, it } from 'vitest';
import { escapeHtmlBasic, renderMarkdownSafe } from '../src/utils/markdownRenderer';

describe('markdownRenderer', () => {
  it('returns empty string for empty or whitespace-only input', () => {
    expect(renderMarkdownSafe('')).toBe('');
    expect(renderMarkdownSafe('   \n\t  ')).toBe('');
  });

  it('renders GFM elements including headings, emphasis, strikethrough, tables, lists, code, and line breaks', () => {
    const md = [
      '# 标题一',
      '',
      '**加粗** 与 *斜体* 以及 ~~删除线~~',
      '第一行',
      '第二行',
      '',
      '- [x] 已完成任务',
      '- [ ] 未完成任务',
      '',
      '| 名称 | 值 |',
      '| --- | --- |',
      '| DevMemo | v1.1.0-a |',
      '',
      '```ts',
      'const x = 1;',
      '```',
    ].join('\n');

    const html = renderMarkdownSafe(md);
    expect(html).toContain('<h1>标题一</h1>');
    expect(html).toContain('<strong>加粗</strong>');
    expect(html).toContain('<em>斜体</em>');
    expect(html).toContain('<del>删除线</del>');
    expect(html).toContain('<br>');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('<table>');
    expect(html).toContain('<td>DevMemo</td>');
    expect(html).toContain('<td>v1.1.0-a</td>');
    expect(html).toContain('<code class="language-ts">');
  });

  it('strips dangerous script, style, iframe, object, and embed tags', () => {
    const dirty = [
      '正常文本',
      '<script>alert("xss")</script>',
      '<style>body{display:none}</style>',
      '<iframe src="https://evil.example"></iframe>',
      '<object data="evil.swf"></object>',
      '<embed src="evil.swf">',
    ].join('\n');

    const html = renderMarkdownSafe(dirty);
    expect(html).toContain('正常文本');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('alert("xss")');
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toMatch(/<object/i);
    expect(html).not.toMatch(/<embed/i);
  });

  it('removes inline event handlers such as onerror and onclick', () => {
    const dirty = [
      '<img src="https://example.com/a.png" onerror="alert(1)" alt="pic">',
      '<a href="https://example.com" onclick=\'steal()\'>点我</a>',
      '<div onmouseover=evil()>hover</div>',
    ].join('\n');

    const html = renderMarkdownSafe(dirty);
    expect(html).not.toMatch(/\sonerror\s*=/i);
    expect(html).not.toMatch(/\sonclick\s*=/i);
    expect(html).not.toMatch(/\sonmouseover\s*=/i);
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('steal()');
    expect(html).not.toContain('evil()');
  });

  it('neutralizes javascript: URLs in href and src attributes', () => {
    const dirty = [
      '[恶意链接](javascript:alert(1))',
      '<a href="javascript:void(0)">raw</a>',
      '<img src="javascript:alert(2)" alt="x">',
    ].join('\n');

    const html = renderMarkdownSafe(dirty);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).toContain('href="#"');
    expect(html).toContain('src="#"');
  });

  it('escapes basic HTML special characters', () => {
    expect(escapeHtmlBasic(`<div class="a">'&'</div>`)).toBe(
      '&lt;div class=&quot;a&quot;&gt;&#39;&amp;&#39;&lt;/div&gt;',
    );
  });
});

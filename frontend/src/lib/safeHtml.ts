import DOMPurify from 'dompurify';

/* HTML made from a file somebody else may have written (Markdown, Word). It runs on our own origin, next to
 * the login token, so only plain document markup gets through: no scripts, handlers, styles, classes, ids,
 * forms or frames, and only web and mail links. Pictures must be inside the file: a remote one would tell
 * its server who opened the document. */
const purify = DOMPurify(window);
const TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'sup', 'sub', 'mark', 'kbd',
  'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a', 'img', 'input', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'details', 'summary', 'div', 'span'];
const ATTRS = ['href', 'title', 'alt', 'src', 'align', 'colspan', 'rowspan', 'start', 'type', 'checked', 'disabled', 'open', 'target', 'rel'];

purify.addHook('afterSanitizeAttributes', (el) => {
  if (el.tagName === 'A') {
    if (!/^(https?:|mailto:)/i.test(el.getAttribute('href') ?? '')) el.removeAttribute('href');
    el.setAttribute('target', '_blank');
    el.setAttribute('rel', 'noopener noreferrer');
  } else if (el.tagName === 'IMG' && !/^data:image\/(png|jpe?g|gif|webp);/i.test(el.getAttribute('src') ?? '')) {
    el.replaceWith(el.getAttribute('alt') || '');
  } else if (el.tagName === 'INPUT') {
    // Only the read-only ticks of a task list.
    if (el.getAttribute('type') !== 'checkbox') el.remove();
    else el.setAttribute('disabled', '');
  }
});

export const safeHtml = (html: string) =>
  purify.sanitize(html, { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });

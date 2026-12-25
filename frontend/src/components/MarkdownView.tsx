import { useMemo } from 'react';
import { marked } from 'marked';
import { safeHtml } from '../lib/safeHtml';

/** Rendered Markdown (GitHub flavour: tables, task lists). Loaded only when such a file is opened. `breaks`: a new line stays one, as in a note. */
export default function MarkdownView({ source, breaks = false, className = '' }: { source: string; breaks?: boolean; className?: string }) {
  const html = useMemo(() => safeHtml(marked.parse(source, { gfm: true, breaks, async: false })), [source, breaks]);
  return <div className={`markdown-body ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

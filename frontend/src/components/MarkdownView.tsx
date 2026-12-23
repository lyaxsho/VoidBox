import { useMemo } from 'react';
import { marked } from 'marked';
import { safeHtml } from '../lib/safeHtml';

/** Rendered Markdown (GitHub flavour: tables, task lists). Loaded only when such a file is opened. */
export default function MarkdownView({ source, className = '' }: { source: string; className?: string }) {
  const html = useMemo(() => safeHtml(marked.parse(source, { gfm: true, async: false })), [source]);
  return <div className={`markdown-body ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

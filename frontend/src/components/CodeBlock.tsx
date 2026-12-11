// Syntax-highlighted source view. Loaded on demand (only when a code file is opened), with just the
// grammars VoidBox maps file extensions to, instead of all ~300 Prism languages.
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import markup from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import scss from 'react-syntax-highlighter/dist/esm/languages/prism/scss';
import less from 'react-syntax-highlighter/dist/esm/languages/prism/less';
import sass from 'react-syntax-highlighter/dist/esm/languages/prism/sass';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import ruby from 'react-syntax-highlighter/dist/esm/languages/prism/ruby';
import go from 'react-syntax-highlighter/dist/esm/languages/prism/go';
import rust from 'react-syntax-highlighter/dist/esm/languages/prism/rust';
import java from 'react-syntax-highlighter/dist/esm/languages/prism/java';
import kotlin from 'react-syntax-highlighter/dist/esm/languages/prism/kotlin';
import swift from 'react-syntax-highlighter/dist/esm/languages/prism/swift';
import c from 'react-syntax-highlighter/dist/esm/languages/prism/c';
import cpp from 'react-syntax-highlighter/dist/esm/languages/prism/cpp';
import csharp from 'react-syntax-highlighter/dist/esm/languages/prism/csharp';
import objectivec from 'react-syntax-highlighter/dist/esm/languages/prism/objectivec';
import php from 'react-syntax-highlighter/dist/esm/languages/prism/php';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import sql from 'react-syntax-highlighter/dist/esm/languages/prism/sql';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import yaml from 'react-syntax-highlighter/dist/esm/languages/prism/yaml';
import toml from 'react-syntax-highlighter/dist/esm/languages/prism/toml';
import ini from 'react-syntax-highlighter/dist/esm/languages/prism/ini';
import r from 'react-syntax-highlighter/dist/esm/languages/prism/r';
import lua from 'react-syntax-highlighter/dist/esm/languages/prism/lua';
import perl from 'react-syntax-highlighter/dist/esm/languages/prism/perl';
import docker from 'react-syntax-highlighter/dist/esm/languages/prism/docker';
import makefile from 'react-syntax-highlighter/dist/esm/languages/prism/makefile';

const LANGS: Record<string, unknown> = {
  markup, css, scss, less, sass, javascript, jsx, typescript, tsx, python, ruby, go, rust, java, kotlin,
  swift, c, cpp, csharp, objectivec, php, bash, sql, json, yaml, toml, ini, r, lua, perl, docker, makefile,
};
for (const [name, grammar] of Object.entries(LANGS)) SyntaxHighlighter.registerLanguage(name, grammar);

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

/** wrap: phones wrap long lines instead of scrolling sideways. */
export default function CodeBlock({ code, language, theme, wrap = false }: { code: string; language: string; theme: 'dark' | 'light'; wrap?: boolean }) {
  return (
    <SyntaxHighlighter
      language={language}
      style={theme === 'dark' ? oneDark : oneLight}
      showLineNumbers
      wrapLongLines={wrap}
      customStyle={{ margin: 0, padding: '12px 0', background: 'transparent', fontSize: '13px', lineHeight: '1.55', fontFamily: MONO, whiteSpace: wrap ? 'pre-wrap' : 'pre', overflowWrap: wrap ? 'anywhere' : undefined }}
      codeTagProps={{ style: { fontFamily: MONO, whiteSpace: wrap ? 'pre-wrap' : 'pre' } }}
      lineNumberStyle={{
        minWidth: '3em',
        paddingRight: '1em',
        textAlign: 'right',
        color: theme === 'dark' ? '#525252' : '#a3a3a3',
        userSelect: 'none',
        borderRight: theme === 'dark' ? '1px solid rgba(255,255,255,0.08)' : '1px solid #e5e5e5',
        marginRight: '0.75em',
      }}
    >
      {code}
    </SyntaxHighlighter>
  );
}

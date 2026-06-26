function unescapeJsString(s) {
  return String(s)
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

/**
 * 油猴/UserScript 里 css += [ "...", ... ].join 转为纯 CSS；
 * 已是纯 CSS 则原样返回。
 */
function userscriptToPureCss(raw) {
  const text = String(raw ?? '');
  const trimmed = text.trim();
  if (!trimmed) return '';

  const looksLikeUserscript =
    /==UserScript==/i.test(trimmed) ||
    /css\s*\+=\s*\[/i.test(trimmed) ||
    /\bGM_addStyle\b/.test(trimmed) ||
    /@match\s+https?:/i.test(trimmed);

  if (!looksLikeUserscript) {
    return trimmed;
  }

  const arrayMatch = trimmed.match(/css\s*\+=\s*\[([\s\S]*?)\]\s*\.join\s*\(/m);
  if (arrayMatch) {
    const body = arrayMatch[1];
    const parts = [];
    const re = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`/g;
    let m;
    while ((m = re.exec(body)) !== null) {
      parts.push(unescapeJsString(m[1] || m[2] || m[3] || ''));
    }
    const css = parts.join('\n').trim();
    if (css) return css;
  }

  const styleMatch = trimmed.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  if (styleMatch) {
    return styleMatch[1].trim();
  }

  return trimmed;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { userscriptToPureCss };
}
if (typeof window !== 'undefined') {
  window.userscriptToPureCss = userscriptToPureCss;
}

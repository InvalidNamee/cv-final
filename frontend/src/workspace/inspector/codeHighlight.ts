import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'

hljs.registerLanguage('javascript', javascript)
hljs.registerAliases(['js'], { languageName: 'javascript' })

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function highlightCode(source: string, language = 'javascript'): string {
  const normalized = language.trim().toLowerCase()
  if (normalized && hljs.getLanguage(normalized)) {
    return hljs.highlight(source, { language: normalized, ignoreIllegals: true }).value
  }
  return escapeHtml(source)
}

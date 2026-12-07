// Share a text result: native share sheet on touch devices, clipboard elsewhere.
// Resolves to 'shared' | 'copied' | 'cancelled' | 'failed'.
export async function shareResult({ title, text, url }) {
  const full = url ? `${text}\n${url}` : text;
  const touch = window.matchMedia?.('(pointer: coarse)').matches;

  if (touch && navigator.share) {
    try {
      // URL goes inside text: some share targets drop `text` when `url` is set.
      await navigator.share({ title, text: full });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      // Fall through to the clipboard.
    }
  }
  return (await copyText(full)) ? 'copied' : 'failed';
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers / insecure contexts.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

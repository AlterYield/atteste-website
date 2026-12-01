/**
 * Server-side tidy for typed replies. The prompt asks Kami for plain text with
 * no markdown and no dashes; models drift anyway, and the panel renders text,
 * not markdown, so a stray "**" or "- " shows up as litter. This runs on every
 * typed answer after the ledger guard. Voice is spoken and needs none of it.
 */

export function tidy(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/\r\n/g, "\n")
    // headings and bullet/number markers at line start
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    // bold/italic markers, inline code ticks
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/(^|[\s(])\*(\S[^*\n]*?)\*(?=[\s).,!?;:]|$)/g, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1")
    // markdown links [text](url) -> text (url)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)")
    // em/en dashes between words -> comma; a range like 5–10 -> "5 to 10"
    .replace(/(\d)\s*[–—]\s*(\d)/g, "$1 to $2")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/,\s*,/g, ",")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

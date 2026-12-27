// Text that people type (a post, a comment, a message, a name) is stored as
// they typed it and shown as text: React never reads it as HTML, so there is
// nothing to strip. This used to run the text through an HTML sanitizer, which
// returns HTML: "Q&A" was stored as "Q&amp;A", "a < b" as "a &lt; b", and
// "if a<b and c>d" lost its middle.
//
// What is removed: characters that cannot be shown and only cause trouble
// (control characters other than tab and line breaks; the Unicode marks that
// reverse the direction of the text around them, used to disguise words).
const UNSHOWABLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

export function sanitizeText(input: string): string {
  return (input ?? '').replace(UNSHOWABLE, '').trim();
}

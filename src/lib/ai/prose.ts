/**
 * The program in a coach reply is data, not prose.
 *
 * The chat pane renders plain text, and a six-exercise json block in a bubble is
 * unreadable — the diff card under the reply is where that program belongs. So the
 * fenced block is cut from what the user sees, and the reply keeps the sentences
 * before and after it.
 *
 * An unterminated fence means the block is still streaming: everything from it is
 * hidden, and the prose already on screen stays as it was.
 */
export function withoutProgramBlock(text: string): string {
  const start = text.indexOf('```');
  if (start === -1) return text;

  const end = text.indexOf('```', start + 3);
  if (end === -1) return text.slice(0, start).trimEnd();

  return `${text.slice(0, start)} ${text.slice(end + 3)}`
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

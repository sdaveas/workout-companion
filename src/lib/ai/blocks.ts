/**
 * A coach reply is prose plus fenced blocks.
 *
 * The chat pane renders plain text, so a six-exercise json block, or a list of
 * choices, is unreadable inside a bubble. Each fenced block is cut out and handed to
 * whatever draws it — the json to the diff card, the choices to the chip row — and the
 * bubble keeps the sentences around them.
 *
 * An unterminated fence means the reply is still streaming: everything from it is
 * hidden, so the user never watches json type itself out.
 */
export interface ReplyBlocks {
  /** What the bubble shows. */
  prose: string;
  /** Fence bodies, language tag stripped and trimmed, in the order they appeared. */
  blocks: string[];
}

export function splitBlocks(text: string): ReplyBlocks {
  const blocks: string[] = [];
  let prose = '';
  let rest = text;

  for (;;) {
    const open = rest.indexOf('```');
    if (open === -1) {
      prose += rest;
      break;
    }
    const close = rest.indexOf('```', open + 3);
    if (close === -1) {
      // Still streaming. Cut at the fence and keep what was already readable.
      prose += rest.slice(0, open);
      break;
    }
    blocks.push(body(rest.slice(open + 3, close)));
    prose += `${rest.slice(0, open)} `;
    rest = rest.slice(close + 3);
  }

  return { prose: tidy(prose), blocks };
}

/** The reply without its blocks: what the bubble shows. */
export const withoutBlocks = (text: string): string => splitBlocks(text).prose;

/**
 * The labels of a choices block, or nothing.
 *
 * A reply that only asks questions carries `["Two days", "Three days"]`; the chip row
 * sends whichever one is tapped as the next user turn. A half-streamed array throws,
 * which is not a failure — it just is not ready yet.
 */
export function parseOptions(text: string): string[] {
  for (const block of splitBlocks(text).blocks) {
    if (!block.startsWith('[')) continue;
    let value: unknown;
    try {
      value = JSON.parse(block);
    } catch {
      continue;
    }
    if (!Array.isArray(value)) continue;
    const labels = value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    if (labels.length > 0) return labels.slice(0, 8);
  }
  return [];
}

/** The choices as a written list, for when the buttons are turned off. */
export function numberedOptions(labels: string[]): string {
  return labels.map((label, index) => `${index + 1}. ${label}`).join('\n');
}

/**
 * What the bubble shows.
 *
 * With buttons on, the choices are drawn under the reply and only the prose is left.
 * With them off the choices are written out, because a reply that asks a question has
 * to stay answerable by typing. A program block is data either way and never appears.
 */
export function replyText(text: string, buttons: boolean): string {
  const prose = withoutBlocks(text);
  if (buttons) return prose;
  const labels = parseOptions(text);
  return labels.length > 0 ? `${prose}\n\n${numberedOptions(labels)}`.trim() : prose;
}

/** ```json\n{…} → {…}, and ```json {…} → {…}. */
function body(raw: string): string {
  return raw
    .replace(/^[ \t]*[a-zA-Z0-9_+-]*[ \t]*\r?\n/, '')
    .replace(/^(json|options|text)[ \t]+/i, '')
    .trim();
}

/** The gaps the cut leaves behind are not what the sentence meant. */
function tidy(prose: string): string {
  return prose
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

import { describe, expect, it } from 'vitest';
import { parseOptions, replyText, splitBlocks, withoutBlocks } from './blocks';

describe('withoutBlocks', () => {
  it('leaves a reply with no blocks alone', () => {
    expect(withoutBlocks('How many days a week?\n1. Two')).toBe('How many days a week?\n1. Two');
  });

  it('cuts a fenced block and keeps the prose on both sides', () => {
    const text = 'That is six exercises.\n```json\n{"id":"core"}\n```\nThe app shows the diff now.';
    expect(withoutBlocks(text)).toBe('That is six exercises.\n\nThe app shows the diff now.');
  });

  it('hides an unterminated block, which is a reply still streaming', () => {
    expect(withoutBlocks('Core day, six exercises.\n{"id":"core","exercises"')).toBe(
      'Core day, six exercises.\n{"id":"core","exercises"',
    );
    expect(withoutBlocks('Core day.\n```json\n{"id":"core"')).toBe('Core day.');
  });

  it('handles the fence opening and closing on the prose line', () => {
    expect(withoutBlocks('Core day: ```json {"id":"core"} ``` Apply it.')).toBe('Core day: Apply it.');
  });

  it('returns nothing for a reply that is only a program', () => {
    expect(withoutBlocks('```json\n{"id":"core"}\n```')).toBe('');
  });
});

describe('a program without its fence', () => {
  const bare =
    '{"schema_version":1,"id":"core","name":"Core Day","exercises":[{"id":"plank","name":"Plank"}]}';

  it('is cut, and the sentence after it survives', () => {
    expect(withoutBlocks(`Six exercises, about 45 minutes.\n${bare}\nKeep it if it fits.`)).toBe(
      'Six exercises, about 45 minutes.\n\nKeep it if it fits.',
    );
  });

  it('is dropped to the end of a reply that is still streaming', () => {
    expect(withoutBlocks(`Six exercises.\n{"schema_version":1,"id":"core","exercises":[{"id":"pl`)).toBe(
      'Six exercises.',
    );
  });

  it('leaves a brace in ordinary prose alone', () => {
    expect(withoutBlocks('Press the {"enter"} key.')).toBe('Press the {"enter"} key.');
  });

  it('does not mistake a brace inside a string for the end of the object', () => {
    const sneaky = '{"schema_version":1,"id":"x","name":"a } b","exercises":[]}';
    expect(withoutBlocks(`Here.\n${sneaky}\nDone.`)).toBe('Here.\n\nDone.');
  });
});

describe('splitBlocks', () => {
  it('keeps every block, language tag stripped', () => {
    const text = 'Two things.\n```options\n["Yes"]\n```\nand\n```json\n{"id":"x"}\n```\nDone.';
    expect(splitBlocks(text)).toEqual({ prose: 'Two things.\n\nand\n\nDone.', blocks: ['["Yes"]', '{"id":"x"}'] });
  });

  it('strips an inline language tag too', () => {
    expect(splitBlocks('```json {"id":"x"} ```').blocks).toEqual(['{"id":"x"}']);
  });
});

describe('replyText', () => {
  const asking = 'How many days a week?\n```options\n["Two days","Three days"]\n```';

  it('shows only the prose when the buttons are drawn under the reply', () => {
    expect(replyText(asking, true)).toBe('How many days a week?');
  });

  it('writes the choices out when the buttons are off', () => {
    expect(replyText(asking, false)).toBe('How many days a week?\n\n1. Two days\n2. Three days');
  });

  it('still hides a program, which is never something to read', () => {
    expect(replyText('Here.\n```json\n{"id":"x"}\n```', false)).toBe('Here.');
  });
});

describe('parseOptions', () => {
  it('reads the labels of a choices block', () => {
    expect(parseOptions('How many days?\n```options\n["Two days","Three days"]\n```')).toEqual([
      'Two days',
      'Three days',
    ]);
  });

  it('says nothing when the reply has no choices', () => {
    expect(parseOptions('How many days a week?\n1. Two\n2. Three')).toEqual([]);
  });

  it('ignores a program block, which is not a list of choices', () => {
    expect(parseOptions('```json\n{"id":"core","name":"Core"}\n```')).toEqual([]);
  });

  it('drops anything that is not a label', () => {
    expect(parseOptions('```options\n["Two",3,null,"",  "Three"]\n```')).toEqual(['Two', 'Three']);
  });

  it('is quiet about a half-streamed array', () => {
    expect(parseOptions('```options\n["Two","Thr')).toEqual([]);
  });

  it('caps a runaway list so the row stays a row', () => {
    const many = JSON.stringify(Array.from({ length: 20 }, (_, i) => `Choice ${i}`));
    expect(parseOptions(`\`\`\`options\n${many}\n\`\`\``)).toHaveLength(8);
  });
});

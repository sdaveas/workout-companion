import { describe, expect, it } from 'vitest';
import { withoutProgramBlock } from './prose';

describe('withoutProgramBlock', () => {
  it('leaves a reply with no program alone', () => {
    expect(withoutProgramBlock('How many days a week?\n1. Two')).toBe('How many days a week?\n1. Two');
  });

  it('cuts a fenced block and keeps the prose on both sides', () => {
    const text = 'That is six exercises.\n```json\n{"id":"core"}\n```\nThe app shows the diff now.';
    expect(withoutProgramBlock(text)).toBe('That is six exercises.\n\nThe app shows the diff now.');
  });

  it('hides an unterminated block, which is a reply still streaming', () => {
    expect(withoutProgramBlock('Core day, six exercises.\n{"id":"core","exercises"')).toBe(
      'Core day, six exercises.\n{"id":"core","exercises"',
    );
    expect(withoutProgramBlock('Core day.\n```json\n{"id":"core"')).toBe('Core day.');
  });

  it('handles the fence opening and closing on the prose line', () => {
    expect(withoutProgramBlock('Core day: ```json {"id":"core"} ``` Apply it.')).toBe(
      'Core day: Apply it.',
    );
  });

  it('returns nothing for a reply that is only a program', () => {
    expect(withoutProgramBlock('```json\n{"id":"core"}\n```')).toBe('');
  });
});

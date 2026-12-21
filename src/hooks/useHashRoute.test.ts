import { describe, expect, it } from 'vitest';
import { parseHash } from './useHashRoute';

describe('hash routes', () => {
  it('reads a screen name and one param', () => {
    expect(parseHash('#/program/workout-a')).toEqual({ name: 'program', param: 'workout-a', rest: [] });
    expect(parseHash('#/programs/build')).toEqual({ name: 'programs', param: 'build', rest: [] });
    expect(parseHash('')).toEqual({ name: 'home', param: null, rest: [] });
  });

  it('keeps what follows the param, so an edit target survives a reload', () => {
    expect(parseHash('#/programs/build/workout-a')).toEqual({
      name: 'programs',
      param: 'build',
      rest: ['workout-a'],
    });
  });

  it('keeps a pasted program whole, slashes and all', () => {
    const json = '{"name":"Day","exercises":[]}';
    expect(parseHash(`#/p/${json}`)).toEqual({ name: 'p', param: json, rest: [] });
  });

  it('reads a /share/<payload> path onto the same screen as the hash form', () => {
    const share = { name: 'share', param: 'abc123', rest: [] };
    expect(parseHash('', '/share/abc123')).toEqual(share);
    expect(parseHash('', '/workout/share/abc123/')).toEqual(share);
    expect(parseHash('#/share/abc123')).toEqual(share);
    // Older links kept `/add` in the hash; they open the same screen.
    expect(parseHash('#/add/abc123')).toEqual(share);
    expect(parseHash('', '/add/abc123')).toEqual(share);
  });

  it('sends an unknown path home', () => {
    expect(parseHash('', '/nope/abc123')).toEqual({ name: 'home', param: null, rest: [] });
  });
});

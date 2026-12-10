import { describe, expect, it } from 'vitest';
import { avatarUrl } from './avatar';

const picture = 'https://lh3.googleusercontent.com/a/photo.jpg';
const avatar = 'https://example.com/avatar.png';
const identityPhoto = 'https://example.com/identity.jpg';

describe('avatarUrl', () => {
  it('prefers user_metadata.picture', () => {
    expect(
      avatarUrl({
        user_metadata: { picture, avatar_url: avatar },
        identities: [{ identity_data: { picture: identityPhoto } }],
      }),
    ).toBe(picture);
  });

  it('falls back to user_metadata.avatar_url', () => {
    expect(avatarUrl({ user_metadata: { avatar_url: avatar } })).toBe(avatar);
  });

  it('falls back to identity_data picture, then avatar_url', () => {
    expect(
      avatarUrl({ user_metadata: {}, identities: [{ identity_data: { picture: identityPhoto } }] }),
    ).toBe(identityPhoto);
    expect(
      avatarUrl({ user_metadata: {}, identities: [{ identity_data: { avatar_url: avatar } }] }),
    ).toBe(avatar);
  });

  it('skips unusable values and keeps looking', () => {
    expect(avatarUrl({ user_metadata: { picture: 'not a url', avatar_url: avatar } })).toBe(avatar);
    expect(
      avatarUrl({
        user_metadata: { picture: 'http://example.com/insecure.jpg' },
        identities: [{ identity_data: { picture: identityPhoto } }],
      }),
    ).toBe(identityPhoto);
  });

  it('returns null for non-string, http, garbage, and missing values', () => {
    expect(avatarUrl({ user_metadata: { picture: 42, avatar_url: {} } })).toBeNull();
    expect(avatarUrl({ user_metadata: { picture: 'http://example.com/a.jpg' } })).toBeNull();
    expect(avatarUrl({ user_metadata: { picture: '::garbage::' } })).toBeNull();
    expect(avatarUrl({ user_metadata: {} })).toBeNull();
    expect(avatarUrl({})).toBeNull();
    expect(avatarUrl(null)).toBeNull();
    expect(avatarUrl(undefined)).toBeNull();
  });
});

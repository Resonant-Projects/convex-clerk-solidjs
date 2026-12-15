import { expect, test } from 'bun:test';
import { releaseChannel } from '../scripts/release-channel.ts';

test('release tags keep stable, prerelease, and Solid 1 maintenance on their channels', () => {
  expect(releaseChannel('v1.0.0', '1.0.0')).toEqual({
    distTag: 'latest',
    prerelease: false,
    makeLatest: true,
  });
  expect(releaseChannel('v1.0.1', '1.0.1')).toEqual({
    distTag: 'v1-latest',
    prerelease: false,
    makeLatest: false,
  });
  expect(releaseChannel('v2.0.0-rc.1', '2.0.0-rc.1')).toEqual({
    distTag: 'next',
    prerelease: true,
    makeLatest: false,
  });
  expect(releaseChannel('v2.0.0', '2.0.0')).toEqual({
    distTag: 'latest',
    prerelease: false,
    makeLatest: true,
  });
});

test('a tag must match the package version', () => {
  expect(() => releaseChannel('v2.0.0', '2.0.0-rc.1')).toThrow(
    'does not match',
  );
});

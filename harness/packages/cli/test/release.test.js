import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeVersion, distTagFor, parseVersion, renderChangelog } from '../../../../scripts/release.mjs';

test('computeVersion handles patch/minor/major and explicit versions', () => {
  assert.equal(computeVersion('1.2.3', 'patch'), '1.2.4');
  assert.equal(computeVersion('1.2.3', 'minor'), '1.3.0');
  assert.equal(computeVersion('1.2.3', 'major'), '2.0.0');
  assert.equal(computeVersion('1.2.3', '0.5.0'), '0.5.0');
});

test('computeVersion builds prereleases', () => {
  assert.equal(computeVersion('1.2.3', 'prerelease', 'beta'), '1.2.4-beta.0');
  assert.equal(computeVersion('1.2.4-beta.0', 'prerelease', 'beta'), '1.2.4-beta.1');
});

test('distTagFor picks beta for prereleases and latest otherwise', () => {
  assert.equal(distTagFor('1.2.4-beta.0'), 'beta');
  assert.equal(distTagFor('1.2.4'), 'latest');
  assert.equal(distTagFor('1.2.4', 'next'), 'next');
});

test('parseVersion rejects invalid input', () => {
  assert.equal(parseVersion('nope'), null);
});

test('renderChangelog promotes the Unreleased section', () => {
  const cl = '# Changelog\n\n## [Unreleased]\n\n### Agregado\n\n- algo\n\n## [1.0.0] - 2026-01-01\n\n- viejo\n';
  const out = renderChangelog(cl, '1.1.0', '- nota', '2026-02-02');
  assert.match(out, /## \[1\.1\.0\] - 2026-02-02/);
  assert.match(out, /- algo/);
  assert.doesNotMatch(out, /## \[Unreleased\]/);
  assert.match(out, /## \[1\.0\.0\]/);
});

test('renderChangelog promotes the [No publicado] section', () => {
  const cl = '# Changelog\n\n## [No publicado]\n\n### Agregado\n\n- algo\n\n## [1.0.0] - 2026-01-01\n\n- viejo\n';
  const out = renderChangelog(cl, '1.1.0', '- nota', '2026-02-02');
  assert.match(out, /## \[1\.1\.0\] - 2026-02-02/);
  assert.match(out, /- algo/);
  assert.doesNotMatch(out, /## \[No publicado\]/);
  assert.match(out, /## \[1\.0\.0\]/);
});

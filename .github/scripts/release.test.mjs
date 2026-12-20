import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const validator = fileURLToPath(new URL('./validate-release.mjs', import.meta.url));
function validate(mode, input) {
  return spawnSync(process.execPath, [validator, mode], { input, encoding: 'utf8' });
}

test('only canonical stable and numbered prerelease tag refs produce a Docker tag', () => {
  for (const tag of ['v0.1.0', 'v1.0.0-beta.1', 'v1.2.3-rc.10', 'v2.12.30']) {
    const result = validate('tag', `refs/tags/${tag}`);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${tag}\n`);
  }
  for (const ref of ['refs/heads/v1.2.3', 'refs/tags/latest', 'refs/tags/v1.2',
    'refs/tags/v01.2.3', 'refs/tags/v1.2.3-beta.01', 'refs/tags/v1.2.3/other',
    'refs/tags/v1.2.3\n', 'refs/tags/v1.2.3+build', `refs/tags/v1.2.${'3'.repeat(100)}`]) {
    const result = validate('tag', ref);
    assert.equal(result.status, 1, ref);
    assert.equal(result.stdout, '');
  }
});

test('a signing target must be one lowercase sha256 digest', () => {
  const digest = `sha256:${'a0'.repeat(32)}`;
  assert.equal(validate('digest', digest).status, 0);
  for (const value of ['', 'latest', digest.slice(1), digest.slice(0, -1), digest.toUpperCase(), `${digest}\n`]) {
    assert.equal(validate('digest', value).status, 1);
  }
});

test('SPDX sanity check accepts real lockfile inventories, not empty or malformed data', () => {
  for (const cwd of ['server', 'client', 'loadtest']) {
    const sbom = spawnSync('npm', ['sbom', '--offline', '--package-lock-only', '--sbom-format=spdx'],
      { cwd, encoding: 'utf8' });
    assert.equal(sbom.status, 0, sbom.stderr);
    assert.equal(validate('spdx', sbom.stdout).status, 0, cwd);
    const doc = JSON.parse(sbom.stdout);
    for (const broken of [{ ...doc, packages: [] }, { ...doc, spdxVersion: null }, { ...doc, packages: [{}] }]) {
      assert.equal(validate('spdx', JSON.stringify(broken)).status, 1);
    }
  }
  for (const invalid of ['', 'null', 'not json', '{}']) assert.equal(validate('spdx', invalid).status, 1);
});

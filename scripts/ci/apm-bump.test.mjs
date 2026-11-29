// node --test scripts/ci/ で実行する。
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { bumpManifest, latestTag } from './apm-bump.mjs';

const KIT = 'HyuuNyackman/agent-dev-kit';
const SCRIPT = fileURLToPath(new URL('./apm-bump.mjs', import.meta.url));

const manifest = (deps) =>
  ['name: my-project', 'version: 0.1.0', 'dependencies:', '  apm:', ...deps.map((d) => `    - ${d}`), ''].join('\n');

test('latestTag: vX.Y.Z の中で一番新しいものを返す (動くタグと pre-release は見ない)', () => {
  const lsRemote = [
    'aaa\trefs/tags/v1',
    'bbb\trefs/tags/v1.2.0',
    'ccc\trefs/tags/v1.10.0',
    'ddd\trefs/tags/v1.9.3',
    'eee\trefs/tags/v2.0.0-rc.1',
    'fff\trefs/tags/release-3',
  ].join('\n');
  assert.equal(latestTag(lsRemote), 'v1.10.0');
});

test('latestTag: vX.Y.Z のタグがなければ null', () => {
  assert.equal(latestTag(''), null);
  assert.equal(latestTag('aaa\trefs/tags/v1\nbbb\trefs/tags/main'), null);
});

test('bumpManifest: 古い版は上がる', () => {
  const text = manifest([
    `${KIT}/skills/manager#v1.2.0`,
    `${KIT}/skills/pr-rules#v1.3.0 # コメント`,
    `'${KIT}/skills/commit-rules#v0.9.9'`,
  ]);
  const result = bumpManifest(text, { kitRepo: KIT, latest: 'v1.4.0' });
  assert.equal(
    result.text,
    manifest([
      `${KIT}/skills/manager#v1.4.0`,
      `${KIT}/skills/pr-rules#v1.4.0 # コメント`,
      `'${KIT}/skills/commit-rules#v1.4.0'`,
    ]),
  );
  assert.deepEqual(result.changes, [
    { name: 'manager', from: 'v1.2.0', to: 'v1.4.0' },
    { name: 'pr-rules', from: 'v1.3.0', to: 'v1.4.0' },
    { name: 'commit-rules', from: 'v0.9.9', to: 'v1.4.0' },
  ]);
});

test('bumpManifest: 同じ版と新しい版は変わらない', () => {
  const text = manifest([`${KIT}/skills/manager#v1.4.0`, `${KIT}/skills/pr-rules#v1.5.0`]);
  const result = bumpManifest(text, { kitRepo: KIT, latest: 'v1.4.0' });
  assert.equal(result.text, text);
  assert.deepEqual(result.changes, []);
});

test('bumpManifest: kit 以外の依存は変わらない', () => {
  const text = manifest([
    'other-owner/agent-dev-kit/skills/manager#v1.0.0',
    `${KIT}-fork/skills/manager#v1.0.0`,
    'microsoft/apm-sample-package#v1.0.0',
    `${KIT}/other/manager#v1.0.0`,
  ]);
  const result = bumpManifest(text, { kitRepo: KIT, latest: 'v1.4.0' });
  assert.equal(result.text, text);
  assert.deepEqual(result.changes, []);
});

test('bumpManifest: 版のない書き方 (#main、#v1、# なし、SHA) は変えない', () => {
  const text = manifest([
    `${KIT}/skills/manager#main`,
    `${KIT}/skills/pr-rules#v1`,
    `${KIT}/skills/commit-rules`,
    `${KIT}/skills/ci-code-review#96a0991137d532c35c8221d26798d0c74be5ab5a`,
  ]);
  const result = bumpManifest(text, { kitRepo: KIT, latest: 'v1.4.0' });
  assert.equal(result.text, text);
  assert.deepEqual(result.changes, []);
});

test('bumpManifest: 持ち主とリポジトリの名前の大文字・小文字は区別しない', () => {
  const text = manifest(['hyuunyackman/Agent-Dev-Kit/skills/manager#v1.0.0']);
  const result = bumpManifest(text, { kitRepo: KIT, latest: 'v1.4.0' });
  assert.equal(result.text, manifest(['hyuunyackman/Agent-Dev-Kit/skills/manager#v1.4.0']));
});

test('bumpManifest: latest が vX.Y.Z でなければ例外', () => {
  assert.throws(() => bumpManifest('', { kitRepo: KIT, latest: 'main' }));
});

test('CLI: 最新のタグが取れないときは、何もせずに失敗で終わる', () => {
  const dir = mkdtempSync(join(tmpdir(), 'apm-bump-'));
  const file = join(dir, 'apm.yml');
  const text = manifest([`${KIT}/skills/manager#v1.2.0`]);
  writeFileSync(file, text);

  const latest = spawnSync('node', [SCRIPT, 'latest'], { input: 'aaa\trefs/tags/v1\n', encoding: 'utf8' });
  assert.equal(latest.status, 1);
  assert.equal(latest.stdout, '');

  const bump = spawnSync('node', [SCRIPT, 'bump', KIT, '', file], { encoding: 'utf8' });
  assert.equal(bump.status, 1);
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('CLI: bump は apm.yml を書き換え、変更を GITHUB_OUTPUT の形で出す', () => {
  const dir = mkdtempSync(join(tmpdir(), 'apm-bump-'));
  const file = join(dir, 'apm.yml');
  writeFileSync(file, manifest([`${KIT}/skills/manager#v1.2.0`]));

  const out = execFileSync('node', [SCRIPT, 'bump', KIT, 'v1.4.0', file], { encoding: 'utf8' });
  assert.equal(readFileSync(file, 'utf8'), manifest([`${KIT}/skills/manager#v1.4.0`]));
  assert.match(out, /^changed=true$/m);
  assert.match(out, /manager: v1\.2\.0 → v1\.4\.0/);

  const again = execFileSync('node', [SCRIPT, 'bump', KIT, 'v1.4.0', file], { encoding: 'utf8' });
  assert.match(again, /^changed=false$/m);
});

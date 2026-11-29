// 利用側の apm.yml の、kit のスキルの版 (<kit>/skills/<name>#vX.Y.Z) を上げる。
//
//   git ls-remote --tags --refs <kit の URL> | node scripts/ci/apm-bump.mjs latest   # 一番新しい vX.Y.Z を出す
//   node scripts/ci/apm-bump.mjs bump <kit の owner/repo> <vX.Y.Z> [apm.yml]        # apm.yml を書き換える
//
// latest: vX.Y.Z のタグがなければ、何も出さずに exit 1。動くタグ (v1) と pre-release (v2.0.0-rc.1) は見ない。
// bump: vX.Y.Z で固定した kit のスキルのうち、それより古いものだけを上げる。#main・#v1・# なし・SHA と、
//   kit 以外の依存は変えない。出力は GITHUB_OUTPUT に追記する形 (changed=true|false と、複数行の summary)。
//   版が vX.Y.Z でなければ、apm.yml に触れずに exit 1。
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SEMVER = /^v(\d+)\.(\d+)\.(\d+)$/;

function parse(tag) {
  const m = SEMVER.exec(tag);
  return m ? m.slice(1).map(Number) : null;
}

function compare(a, b) {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `git ls-remote --tags` の出力から、一番新しい vX.Y.Z を返す。なければ null。 */
export function latestTag(lsRemote) {
  const tags = lsRemote
    .split('\n')
    .map((line) => line.split('\t')[1]?.trim().replace(/^refs\/tags\//, '').replace(/\^\{\}$/, ''))
    .filter((tag) => tag && SEMVER.test(tag));
  return tags.length ? tags.sort(compare).at(-1) : null;
}

/**
 * apm.yml の本文の、kit のスキルの版を上げる。
 * @param {string} text apm.yml の本文
 * @param {{ kitRepo: string, latest: string }} options kitRepo は owner/repo、latest は vX.Y.Z
 * @returns {{ text: string, changes: { name: string, from: string, to: string }[] }}
 */
export function bumpManifest(text, { kitRepo, latest }) {
  if (!SEMVER.test(latest ?? '')) throw new Error(`版が vX.Y.Z ではありません: ${latest}`);
  // 前は行頭・空白・引用符、後ろは行末・空白・引用符・コメント。kit-fork/... や v1.2.3-rc は当たらない。
  const pattern = new RegExp(
    `(^|[\\s'"])((?:github\\.com/)?${escape(kitRepo)}/skills/([A-Za-z0-9._-]+))#(v\\d+\\.\\d+\\.\\d+)(?=$|[\\s'"#,\\]}])`,
    'gim',
  );
  const changes = [];
  const bumped = text.replace(pattern, (whole, before, path, name, current) => {
    if (compare(current, latest) >= 0) return whole;
    changes.push({ name, from: current, to: latest });
    return `${before}${path}#${latest}`;
  });
  return { text: bumped, changes };
}

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function main() {
  const [command, ...args] = process.argv.slice(2);

  if (command === 'latest') {
    const tag = latestTag(readFileSync(0, 'utf8'));
    if (!tag) fail('kit の vX.Y.Z のタグが取れません。');
    console.log(tag);
    return;
  }

  if (command === 'bump') {
    const [kitRepo, latest, file = 'apm.yml'] = args;
    if (!/^[\w.-]+\/[\w.-]+$/.test(kitRepo ?? '')) fail(`kit のリポジトリが owner/repo ではありません: ${kitRepo}`);
    if (!SEMVER.test(latest ?? '')) fail(`kit の最新の版が vX.Y.Z ではありません: ${latest}`);
    const result = bumpManifest(readFileSync(file, 'utf8'), { kitRepo, latest });
    if (result.changes.length) writeFileSync(file, result.text);
    console.log(`changed=${result.changes.length > 0}`);
    console.log('summary<<APM_BUMP_EOF');
    for (const c of result.changes) console.log(`- ${c.name}: ${c.from} → ${c.to}`);
    console.log('APM_BUMP_EOF');
    return;
  }

  fail('使い方: apm-bump.mjs latest < ls-remote の出力 | apm-bump.mjs bump <owner/repo> <vX.Y.Z> [apm.yml]');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

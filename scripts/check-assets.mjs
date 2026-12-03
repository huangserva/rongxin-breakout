/**
 * 素材清单校验：npm run check:assets
 *
 * 检查项（任何一项不通过，都以非零退出码结束）：
 *   1. public/assets 下每个文件都在 manifest.json 里（manifest.json 自身除外）；
 *   2. 清单里每个文件都真实存在，且大小大于 0；
 *   3. 每个 .glb 的文件头是 "glTF"；
 *   4. 清单里出现的每个「包」在 licenses/ 下都有对应的许可文件；
 *   5. CREDITS.md 里提到了每个包；
 *   6. public/assets 总大小不超过上限（80MB）。
 *
 * 清单里每条记录的 license 字段必须是 CC0（这是项目的素材纪律）。
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ASSETS = join(ROOT, 'public', 'assets');
const MANIFEST = join(ASSETS, 'manifest.json');
const CREDITS = join(ROOT, 'CREDITS.md');
const MAX_BYTES = 80 * 1024 * 1024;

/** 包名 → 许可文件（licenses/ 下） */
const LICENSE_FILE = {
  'three.js RobotExpressive': 'threejs-robotexpressive.txt',
  'Quaternius 模型（poly.pizza 分发）': 'quaternius-polypizza.txt',
  'Kenney Space Station Kit': 'kenney-space-station-kit.txt',
  'Kenney Space Kit': 'kenney-space-kit.txt',
  'Kenney Particle Pack': 'kenney-particle-pack.txt',
  'Kenney Blaster Kit': 'kenney-blaster-kit.txt',
  'Kenney Sci-Fi Sounds': 'kenney-sci-fi-sounds.txt',
  'Kenney Impact Sounds': 'kenney-impact-sounds.txt',
  'ambientCG PBR 贴图': 'ambientcg.txt',
  'Poly Haven HDRI': 'polyhaven.txt',
};

const problems = [];
const notes = [];
function fail(msg) {
  problems.push(msg);
}

/**
 * 递归列出 public/assets 下的所有文件（相对路径）。
 * 跳过 macOS Finder 生成的 .DS_Store：它是目录元数据、不是素材，且已在 .gitignore 里，
 * 不会进仓库；但只要用 Finder 打开过目录它就会重新出现，不跳过会让校验莫名其妙地失败。
 */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === '.DS_Store') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(relative(ASSETS, full));
  }
  return out;
}

if (!existsSync(MANIFEST)) {
  console.error('✗ 找不到 public/assets/manifest.json');
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const files = Array.isArray(manifest.files) ? manifest.files : [];
if (files.length === 0) fail('manifest.json 里没有任何文件条目');

// ── 1 / 2：清单与磁盘互相核对 ──
const listed = new Map();
for (const entry of files) {
  if (!entry.path) {
    fail('清单里有条目缺少 path');
    continue;
  }
  if (listed.has(entry.path)) fail(`清单里 path 重复：${entry.path}`);
  listed.set(entry.path, entry);
}

const onDisk = walk(ASSETS).filter((p) => p !== 'manifest.json');
for (const p of onDisk) {
  if (!listed.has(p)) fail(`磁盘上有、清单里没有：${p}`);
}
for (const [p, entry] of listed) {
  const full = join(ASSETS, p);
  if (!existsSync(full)) {
    fail(`清单里有、磁盘上没有：${p}`);
    continue;
  }
  const size = statSync(full).size;
  if (size <= 0) fail(`文件大小为 0：${p}`);
  if (typeof entry.size === 'number' && entry.size !== size) {
    fail(`清单记录的大小与磁盘不符：${p}（清单 ${entry.size}，实际 ${size}）`);
  }
}

// ── 3：glb 文件头 ──
let glbCount = 0;
for (const p of onDisk) {
  if (extname(p).toLowerCase() !== '.glb') continue;
  glbCount++;
  const fd = readFileSync(join(ASSETS, p));
  if (fd.length < 12 || fd.readUInt32LE(0) !== 0x46546c67) {
    fail(`不是合法的 glb（文件头不是 "glTF"）：${p}`);
  }
}

// ── 许可字段必须是 CC0 ──
for (const [p, entry] of listed) {
  if (typeof entry.license !== 'string' || !/^CC0\b/.test(entry.license)) {
    fail(`许可不是 CC0：${p}（${entry.license}）`);
  }
  for (const field of ['pack', 'author', 'source']) {
    if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
      fail(`清单条目缺少 ${field}：${p}`);
    }
  }
  if (typeof entry.source === 'string' && !/^https?:\/\//.test(entry.source)) {
    fail(`来源不是网址：${p}（${entry.source}）`);
  }
}

// ── 4 / 5：每个包都要有许可文件，且 CREDITS.md 提到它 ──
const packs = new Set([...listed.values()].map((e) => e.pack));
const credits = existsSync(CREDITS) ? readFileSync(CREDITS, 'utf8') : '';
if (!existsSync(CREDITS)) fail('找不到 CREDITS.md');

for (const pack of packs) {
  const licenseFile = LICENSE_FILE[pack];
  if (!licenseFile) {
    fail(`清单里的包「${pack}」没有登记对应的许可文件（请在 scripts/check-assets.mjs 的 LICENSE_FILE 里补上）`);
  } else if (!existsSync(join(ASSETS, 'licenses', licenseFile))) {
    fail(`包「${pack}」缺少许可文件 licenses/${licenseFile}`);
  }
  if (credits && !credits.includes(pack)) {
    fail(`CREDITS.md 没有提到包「${pack}」`);
  }
}

// ── 6：总大小 ──
let total = 0;
for (const p of onDisk) total += statSync(join(ASSETS, p)).size;
if (total > MAX_BYTES) {
  fail(`public/assets 总大小 ${(total / 1048576).toFixed(1)}MB 超过上限 ${MAX_BYTES / 1048576}MB`);
}

notes.push(`文件 ${onDisk.length} 个（其中 glb ${glbCount} 个），清单条目 ${files.length} 条`);
notes.push(`包 ${packs.size} 个：${[...packs].join('、')}`);
notes.push(`总大小 ${(total / 1048576).toFixed(2)}MB / 上限 ${MAX_BYTES / 1048576}MB`);

for (const n of notes) console.log(`· ${n}`);
if (problems.length > 0) {
  console.error(`\n✗ 素材校验失败（${problems.length} 项）：`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('\n✓ 素材校验通过');

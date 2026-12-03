import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const android = join(root, 'android');
const buildHome = join(root, '.tmp', 'android-build');
const javaHome = process.env.RONGXIN_JAVA_HOME || '/usr/local/opt/openjdk@17';
const sdk = resolve(process.env.ANDROID_HOME || join(homedir(), 'Library/Android/sdk'));
const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  ANDROID_USER_HOME: join(buildHome, '.android'),
  GRADLE_USER_HOME: join(buildHome, 'gradle'),
  TMPDIR: join(buildHome, 'tmp'),
  PATH: `${javaHome}/bin:${process.env.PATH}`,
};

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { env, cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

for (const component of [
  join(javaHome, 'bin/java'),
  join(sdk, 'platforms/android-34/android.jar'),
  join(sdk, 'build-tools/34.0.0/aapt'),
]) {
  if (!existsSync(component)) throw new Error(`找不到安卓构建组件 ${component}`);
}
for (const directory of [env.ANDROID_USER_HOME, env.GRADLE_USER_HOME, env.TMPDIR]) {
  mkdirSync(directory, { recursive: true });
}

// 优先沿用本机已有的调试签名，便于 adb install -r 更新之前的调试包。
const existingDebugKey = join(process.env.ANDROID_USER_HOME || join(homedir(), '.android'), 'debug.keystore');
const localDebugKey = join(env.ANDROID_USER_HOME, 'debug.keystore');
if (existsSync(existingDebugKey) && !existsSync(localDebugKey)) {
  copyFileSync(existingDebugKey, localDebugKey);
}
writeFileSync(join(android, 'local.properties'), `sdk.dir=${sdk.replaceAll('\\', '\\\\')}\n`);

run('npm', ['run', 'android:sync']);
run('./gradlew', ['--no-daemon', '--max-workers=2', '-Dorg.gradle.vfs.watch=false', 'assembleDebug'], android);

const release = join(root, 'release');
const apk = join(release, '熔芯突围-debug.apk');
mkdirSync(release, { recursive: true });
copyFileSync(join(android, 'app/build/outputs/apk/debug/app-debug.apk'), apk);
console.log(`${apk}（${statSync(apk).size} 字节）`);

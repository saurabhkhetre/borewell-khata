// Runs the Gradle wrapper in android/ on Windows, macOS and Linux: node scripts/gradle.js assembleDebug
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const win = process.platform === 'win32';
const r = spawnSync(win ? '.\\gradlew.bat' : './gradlew', process.argv.slice(2), {cwd: path.join(__dirname, '..', 'android'), stdio: 'inherit', shell: win});
process.exit(r.status ?? 1);

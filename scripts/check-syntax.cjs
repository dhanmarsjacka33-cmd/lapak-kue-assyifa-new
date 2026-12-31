const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const roots = [path.join(root, 'gas'), path.join(root, 'frontend', 'js'), path.join(root, 'frontend', 'sw.js')];
const files = [];
function walk(target) {
  if (!fs.existsSync(target)) return;
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (target.endsWith('.gs') || target.endsWith('.js')) files.push(target);
    return;
  }
  for (const entry of fs.readdirSync(target)) walk(path.join(target, entry));
}
roots.forEach(walk);
let failed = false;
for (const file of files) {
  try { new vm.Script(fs.readFileSync(file, 'utf8'), { filename: path.relative(root, file) }); }
  catch (error) { failed = true; process.stderr.write(`SYNTAX ERROR ${path.relative(root, file)}\n${error.stack}\n`); }
}
if (failed) process.exit(1);
console.log(`Syntax OK: ${files.length} JS/GAS files.`);

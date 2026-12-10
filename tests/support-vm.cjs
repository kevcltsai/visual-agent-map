// Reuse compiled code, never an evaluated module or a VM context. The esbuild
// cache returns the same output file object for the same build options.
const vm = require('node:vm');
const MAX_SCRIPTS = 16;
const scripts = new Map();

function runBundle(file, sandbox) {
  if (process.env.VAM_TEST_BUILD_CACHE === '0' || process.env.VAM_TEST_VM_CACHE === '0') {
    return vm.runInNewContext(file.text, sandbox);
  }
  let script = scripts.get(file);
  if (script) scripts.delete(file);
  else script = new vm.Script(file.text);
  scripts.set(file, script);
  if (scripts.size > MAX_SCRIPTS) scripts.delete(scripts.keys().next().value);
  return script.runInNewContext(sandbox);
}

module.exports = { runBundle };

// Keeps the install to what System loads.
//
// `@deepseek-ai/dsh` is DSH's launcher, and it also depends on the whole DSH application (web UI, LLM clients, a
// LibreOffice kit) so that DSH's own profiles can mount them. System's Profile mounts none of that, so only the packages
// the launcher's own code imports are kept. The boot tests in packages/host fail if this list drops one that is needed.
const LAUNCHER_KEEPS = new Set([
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-app-boot',
  '@deepseek-ai/dsh-atomic-write',
  '@deepseek-ai/dsh-cmdline',
  '@deepseek-ai/dsh-home-paths',
  '@deepseek-ai/dsh-http-proxy',
  '@deepseek-ai/dsh-launch-environment',
  '@deepseek-ai/dsh-official-bundles',
  '@deepseek-ai/schemastery',
  'commander',
  'js-yaml',
  'node-addon-require-builtin',
])

function readPackage(pkg) {
  if (pkg.name === '@deepseek-ai/dsh') {
    for (const name of Object.keys(pkg.dependencies ?? {})) if (!LAUNCHER_KEEPS.has(name)) delete pkg.dependencies[name]
  }
  // Installed only for the documentation skill it ships (.agents/skills/dsh-doc); its code, and the agent stack its
  // peers would bring, are never loaded.
  if (pkg.name === '@deepseek-ai/dsh-agent-preset') {
    pkg.dependencies = {}
    pkg.peerDependencies = {}
  }
  return pkg
}

module.exports = { hooks: { readPackage } }

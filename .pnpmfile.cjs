// Keeps the install to what System loads.
//
// `@deepseek-ai/dsh-agent-preset` is installed only for the documentation skill it ships (linked into .agents/skills and
// .claude/skills). Its code is never loaded, so the agent stack it depends on is left out.
function readPackage(pkg) {
  if (pkg.name === '@deepseek-ai/dsh-agent-preset') {
    pkg.dependencies = {}
    pkg.peerDependencies = {}
  }
  return pkg
}

module.exports = { hooks: { readPackage } }

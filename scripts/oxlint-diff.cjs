const { execSync } = require('child_process');

// 1. Determine the base commit using your exact fallback logic
let baseCommit;

if (process.env.EVENT_NAME === 'pull_request') {
  baseCommit = process.env.PR_BASE_SHA;
} else {
  const beforeCommit = process.env.PUSH_BEFORE_SHA;

  if (beforeCommit === '0000000000000000000000000000000000000000') {
    // Pushing a brand new branch
    baseCommit = 'HEAD~1';
  } else {
    // Verify if the 'before' commit actually exists in the local checkout
    try {
      execSync(`git rev-parse --verify --quiet "${beforeCommit}"`, {
        stdio: 'ignore',
      });
      baseCommit = beforeCommit;
    } catch (e) {
      // Fallback for force pushes or rebases where the old commit is gone
      console.log(
        `Warning: Commit ${beforeCommit} not found locally. Falling back to HEAD~1`
      );
      baseCommit = 'HEAD~1';
    }
  }
}

console.log(`🔍 Analyzing diff against ${baseCommit}...`);

// 2. Parse the git diff
let diff;
try {
  diff = execSync(`git diff -U0 ${baseCommit}...HEAD`).toString();
} catch (e) {
  console.error('❌ Failed to run git diff.', e.message);
  process.exit(1);
}

const changedLines = {};
let currentFile = '';

diff.split('\n').forEach((line) => {
  if (line.startsWith('+++ b/')) {
    currentFile = line.substring(6);
    changedLines[currentFile] = new Set();
  } else if (line.startsWith('@@') && currentFile) {
    const match = line.match(/\+([0-9]+)(?:,([0-9]+))?/);
    if (match) {
      const start = parseInt(match[1], 10);
      const count = match[2] ? parseInt(match[2], 10) : 1;
      for (let i = 0; i < count; i++) {
        changedLines[currentFile].add(start + i);
      }
    }
  }
});

if (Object.keys(changedLines).length === 0) {
  console.log('✅ No modified files to check.');
  process.exit(0);
}

// 3. Run Oxlint using bunx
let oxlintOutput = '';
try {
  // Using unix format to get easily parsable file:line:col outputs
  oxlintOutput = execSync('bunx oxlint --format unix', {
    stdio: 'pipe',
  }).toString();
} catch (error) {
  oxlintOutput = error.stdout ? error.stdout.toString() : '';
}

let hasErrors = false;

// 4. Filter and create GitHub Annotations
oxlintOutput.split('\n').forEach((line) => {
  const match = line.match(/^(.+?):(\d+):(\d+):\s(.+)$/);
  if (match) {
    const file = match[1];
    const lineNum = parseInt(match[2], 10);
    const colNum = parseInt(match[3], 10);
    const message = match[4];

    // Check if the error falls within the lines modified in the diff
    if (changedLines[file] && changedLines[file].has(lineNum)) {
      // Output GitHub Action annotation syntax
      console.log(
        `::error file=${file},line=${lineNum},col=${colNum}::${message}`
      );
      hasErrors = true;
    }
  }
});

if (hasErrors) {
  console.error('\n🚨 Oxlint found errors on the lines you modified.');
  process.exit(1);
} else {
  console.log('\n✅ No Oxlint errors on modified lines!');
}

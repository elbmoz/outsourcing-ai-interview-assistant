const fs = require('node:fs');
const path = require('node:path');

const DATA_DIRECTORY_NAME = 'WaibaoAIInterviewAssistant';

function prepareDataDirectory(appData, override) {
  if (override) {
    const directory = path.resolve(override);
    fs.mkdirSync(directory, { recursive: true });
    return directory;
  }
  const base = path.resolve(appData);
  const directory = path.join(base, DATA_DIRECTORY_NAME);
  if (fs.existsSync(directory)) return directory;
  const legacy = path.join(base, 'InterviewStudio');
  fs.mkdirSync(base, { recursive: true });
  if (!fs.existsSync(legacy)) {
    fs.mkdirSync(directory);
    return directory;
  }
  const stage = fs.mkdtempSync(path.join(base, '.waibao-profile-'));
  try {
    // Local State holds the Windows encryption key used by existing credentials.
    for (const name of ['settings.json', 'history', 'mobile-pairing.json', 'Local State']) {
      const source = path.join(legacy, name);
      if (fs.existsSync(source)) fs.cpSync(source, path.join(stage, name), { recursive: true });
    }
    fs.renameSync(stage, directory);
  } finally {
    if (path.dirname(stage) !== base) throw new Error('数据迁移临时目录超出预期范围。');
    fs.rmSync(stage, { recursive: true, force: true });
  }
  return directory;
}

module.exports = { DATA_DIRECTORY_NAME, prepareDataDirectory };

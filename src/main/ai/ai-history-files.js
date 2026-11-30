// 对话正文按工作区落盘。键仅参与哈希，不作为文件路径使用。
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

function access(directory, op, key, value) {
  if (typeof key !== 'string' || !/^myide-ai-sessions(?:$|:)/.test(key))
    throw Error('无效的会话键');
  const name = createHash('sha256').update(key).digest('hex');
  const target = path.join(directory, name + '.json');
  if (op === 'read') return fs.readFileSync(target, 'utf8');
  if (op !== 'write' || typeof value !== 'string') throw Error('无效的会话写入');
  fs.mkdirSync(directory, { recursive: true });
  const temporary = path.join(directory, name + '.' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temporary, value, { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(temporary, target);
  } finally { fs.rmSync(temporary, { force: true }); }
  return randomUUID();
}

module.exports = { access };

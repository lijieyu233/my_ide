const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const perms = require('../src/main/antigravity/antigravity-permissions');

async function withTemp(t, fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-perms-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return fn(root);
}

test('档位校验、排序与 skipPermissions 行为正确', () => {
  assert.equal(perms.defaultMode, 'ask');
  assert.equal(perms.valid('ask'), true);
  assert.equal(perms.valid('workspace-auto'), true);
  assert.equal(perms.valid('full-access'), true);
  assert.equal(perms.valid('invalid'), false);
  assert.equal(perms.rank('ask'), 0);
  assert.equal(perms.rank('workspace-auto'), 1);
  assert.equal(perms.rank('full-access'), 2);
  assert.equal(perms.skipPermissions('full-access'), true);
  assert.equal(perms.skipPermissions('workspace-auto'), false);
  assert.deepEqual(perms.describe('invalid'), { mode: 'ask', label: '按操作确认' });
  assert.deepEqual(perms.describe('workspace-auto'), { mode: 'workspace-auto', label: '工作区自动' });
});

test('workspace-auto 仅放行项目内非敏感文件操作，拦截命令、外部路径、符号链接、.git 与受保护文件', async t => {
  await withTemp(t, async root => {
    const project = path.join(root, 'project');
    const outside = path.join(root, 'outside');
    const protectedFile = path.join(project, 'ai-permissions.json');
    await fs.mkdir(path.join(project, 'src'), { recursive: true });
    await fs.mkdir(path.join(project, '.git'), { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(project, 'src', 'a.js'), 'ok', 'utf8');
    await fs.writeFile(path.join(outside, 'secret.txt'), 'secret', 'utf8');

    const linkedDir = path.join(project, 'linked-outside');
    await fs.symlink(outside, linkedDir, process.platform === 'win32' ? 'junction' : 'dir');

    const base = { mode: 'workspace-auto', cwd: project, protectedFiles: [protectedFile] };

    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'edit', rawInput: { path: 'src/a.js' } } }), true);
    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'edit', rawInput: { filePath: path.join(project, 'src', 'new-file.js') } } }), true);
    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { content: [{ type: 'diff', path: 'src/b.js', newText: 'hi' }] } }), true);

    assert.equal(perms.shouldAutoAllow({ ...base, mode: 'ask', toolCall: { kind: 'edit', rawInput: { path: 'src/a.js' } } }), false);
    assert.equal(perms.shouldAutoAllow({ ...base, projectTree: true, toolCall: { kind: 'read', rawInput: { path: 'src/a.js' } } }), false);

    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'execute', rawInput: { CommandLine: 'git status', path: 'src/a.js' } } }), false);
    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'fetch', rawInput: { url: 'https://example.com', path: 'src/a.js' } } }), false);
    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'edit', rawInput: { command: 'rm -rf .', path: 'src/a.js' } } }), false);

    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'edit', rawInput: { path: '../outside/secret.txt' } } }), false);
    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'edit', rawInput: { path: path.join(linkedDir, 'secret.txt') } } }), false);
    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'edit', rawInput: { path: '.git/config' } } }), false);
    assert.equal(perms.shouldAutoAllow({ ...base, toolCall: { kind: 'edit', rawInput: { path: protectedFile } } }), false);
  });
});

test('CLI settings.json 支持安全读写、首次备份、保留无关字段与升权检测', async t => {
  await withTemp(t, async root => {
    const settingsPath = path.join(root, '.gemini', 'antigravity-cli', 'settings.json');
    const missing = await perms.readCliSettings({ settingsPath });
    assert.equal(missing.exists, false);
    assert.deepEqual(missing.permissions, { allow: [], ask: [], deny: [] });

    await fs.mkdir(path.dirname(settingsPath), { recursive: true });
    await fs.writeFile(settingsPath, JSON.stringify({
      colorScheme: 'tokyo night',
      gcp: { project: 'secret-project' },
      toolPermission: 'request-review',
      permissions: { allow: ['command(git)'], ask: ['command(*)'], deny: ['command(rm -rf)'] },
    }), 'utf8');

    const loaded = await perms.readCliSettings({ settingsPath });
    assert.equal(loaded.exists, true);
    assert.equal(loaded.toolPermission, 'request-review');
    assert.equal(Object.hasOwn(loaded, 'gcp'), false);
    assert.deepEqual(loaded.permissions, {
      allow: ['command(git)'],
      ask: ['command(*)'],
      deny: ['command(rm -rf)'],
    });

    assert.equal(perms.isCliSettingsEscalation(loaded, { permissions: { allow: ['command(git)'], ask: ['command(*)'], deny: ['command(rm -rf)'] } }), false);
    assert.equal(perms.isCliSettingsEscalation(loaded, { permissions: { allow: ['command(git)', 'command(npm test)'], ask: ['command(*)'], deny: ['command(rm -rf)'] } }), true);
    assert.equal(perms.isCliSettingsEscalation(loaded, { permissions: { allow: ['command(git)'], ask: ['command(*)'], deny: [] } }), true);
    assert.equal(perms.isCliSettingsEscalation(loaded, { permissions: { allow: ['command(git)'], ask: ['command(*)'], deny: ['command(rm -rf)'] }, toolPermission: 'always-proceed' }), true);

    await assert.rejects(() => perms.updateCliSettings({ permissions: { allow: ['bad_rule'] } }, { settingsPath }), { code: 'AGY_CLI_SETTINGS_INVALID' });

    const updated = await perms.updateCliSettings({
      permissions: { allow: ['command(git)', 'write_file(src/)'], ask: ['command(*)'], deny: ['command(rm -rf)'] },
    }, { settingsPath });
    assert.deepEqual(updated.permissions.allow, ['command(git)', 'write_file(src/)']);

    const rawOnDisk = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
    assert.equal(rawOnDisk.colorScheme, 'tokyo night');
    assert.deepEqual(rawOnDisk.gcp, { project: 'secret-project' });
    const backupOnDisk = JSON.parse(await fs.readFile(settingsPath + '.myide-backup', 'utf8'));
    assert.deepEqual(backupOnDisk.permissions.allow, ['command(git)']);
  });
});

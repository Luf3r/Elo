import { test } from 'node:test';
import assert from 'node:assert/strict';
import { origin, validateMcpTarget } from '../scripts/lib/oauth-session.ts';
import { loginFiles, loginScope } from '../scripts/oauth-login.ts';
test('credentials cannot be sent to another remote MCP host or a URL carrying query credentials', () => {
  for (const target of [
    'https://other.workers.dev/mcp',
    'https://evil.example/mcp',
    `https://user:secret@${new URL(origin).host}/mcp`,
    `${origin}/mcp?token=x`,
  ])
    assert.throws(() => validateMcpTarget(target));
  assert.equal(validateMcpTarget(`${origin}/mcp`).pathname, '/mcp');
});

test('oauth:login keeps read-only scopes by default and adds only preview automation scopes on request', () => {
  assert.equal(loginScope([]), 'crm:read chat:read offline_access');
  const automation = loginScope(['--automation']).split(' ');
  assert.deepEqual(automation, ['crm:read', 'chat:read', 'automation:read', 'automation:process', 'offline_access']);
  for (const write of ['crm:write', 'crm:create', 'crm:enrich', 'automation:manage'])
    assert.ok(!automation.includes(write));
  assert.throws(() => loginScope(['--scope', 'crm:write']));
});

test('oauth:login --manage asks for policy scopes without offline_access and keeps its own session file', () => {
  const manage = loginScope(['--manage']);
  assert.deepEqual(manage.split(' '), [
    'crm:read',
    'chat:read',
    'crm:create',
    'crm:enrich',
    'crm:write',
    'automation:read',
    'automation:process',
    'automation:manage',
  ]);
  assert.deepEqual(loginFiles(manage), {
    session: '.tooling/oauth-session-manage.json',
    loginUrl: '.tooling/oauth-login-url-manage.txt',
  });
  for (const scope of [loginScope([]), loginScope(['--automation'])])
    assert.deepEqual(loginFiles(scope), {
      session: '.tooling/oauth-session.json',
      loginUrl: '.tooling/oauth-login-url.txt',
    });
  assert.throws(() => loginScope(['--automation', '--manage']));
});

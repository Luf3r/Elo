import { test } from 'node:test';
import assert from 'node:assert/strict';
import { origin, validateMcpTarget } from '../scripts/lib/oauth-session.ts';
import { loginScope } from '../scripts/oauth-login.ts';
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

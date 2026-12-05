import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accessToken } from '../../supabase/functions/_shared/tokens.ts';
import { encrypt, decrypt } from '../../supabase/functions/_shared/crypto.ts';

const connectionId = 'synthetic-connection';
const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const originalRefresh = 'placeholder-old-refresh';
const newAccess = 'placeholder-new-access';
const rotatedRefresh = 'placeholder-rotated-refresh';
const sensitiveDetail = `${originalRefresh} ${newAccess} ${rotatedRefresh}`;
const missing = () => new Error('Reconnect the account: no refresh token.');

async function fixture(options = {}) {
  const row = {
    access_token: await encrypt(key, 'placeholder-old-access'),
    refresh_token: await encrypt(key, originalRefresh),
    expires_at: new Date(0).toISOString(),
    ...options.row,
  };
  const state = { refreshes: 0, updates: 0, patch: null, row };
  const admin = {
    from(table) {
      assert.equal(table, 'integration_secrets');
      return {
        select(columns) {
          assert.equal(columns, 'access_token,refresh_token,expires_at');
          return { eq: checkFilter(() => ({ single: () => thenable(async () => {
            if (options.readThrows) throw new Error(sensitiveDetail);
            return { data: row, error: options.readError ? { message: sensitiveDetail } : null };
          }) })) };
        },
        update(patch) {
          state.updates++;
          state.patch = patch;
          return { eq: checkFilter(() => {
            const result = async () => {
              if (options.updateThrows) throw new Error(sensitiveDetail);
              return {
                data: options.noMatch ? null : { connection_id: connectionId },
                error: options.updateError ? { message: sensitiveDetail } : null,
              };
            };
            return {
              then: (resolve, reject) => result().then(resolve, reject),
              select(columns) {
                assert.equal(columns, 'connection_id');
                return { single: () => thenable(result) };
              },
            };
          }) };
        },
      };
    },
  };
  function checkFilter(next) {
    return (column, value) => {
      assert.equal(column, 'connection_id');
      assert.equal(value, connectionId);
      return next();
    };
  }
  // PostgREST builders are PromiseLike, not native promises with .catch().
  function thenable(result) {
    return { then: (resolve, reject) => result().then(resolve, reject) };
  }
  const run = () => accessToken(admin, key, connectionId, async refreshToken => {
    state.refreshes++;
    assert.equal(refreshToken, originalRefresh);
    return { access_token: newAccess, expires_in: 3600, ...options.response };
  }, missing);
  return { state, run };
}

test('valid token is decrypted and reused without refresh or update', async () => {
  const { state, run } = await fixture({ row: { expires_at: new Date(Date.now() + 86_400_000).toISOString() } });
  assert.equal(await run(), 'placeholder-old-access');
  assert.equal(state.refreshes, 0);
  assert.equal(state.updates, 0);
});

test('expired token rotates and saves both tokens encrypted before returning', async () => {
  const { state, run } = await fixture({ response: { refresh_token: rotatedRefresh } });
  const start = Date.now();
  assert.equal(await run(), newAccess);
  assert.equal(state.refreshes, 1);
  assert.equal(state.updates, 1);
  assert.equal(await decrypt(key, state.patch.access_token), newAccess);
  assert.equal(await decrypt(key, state.patch.refresh_token), rotatedRefresh);
  assert.ok(!JSON.stringify(state.patch).includes('placeholder-'));
  assert.ok(Date.parse(state.patch.expires_at) >= start + 3540_000);
  assert.ok(Date.parse(state.patch.expires_at) <= Date.now() + 3540_000);
  assert.ok(Date.parse(state.patch.updated_at) >= start);
});

test('provider omitting refresh token preserves stored refresh token', async () => {
  const { state, run } = await fixture();
  assert.equal(await run(), newAccess);
  assert.equal(Object.hasOwn(state.patch, 'refresh_token'), false);
  assert.equal(await decrypt(key, state.row.refresh_token), originalRefresh);
});

test('missing refresh token requests reconnect without provider call', async () => {
  const { state, run } = await fixture({ row: { refresh_token: null } });
  await assert.rejects(run, { message: missing().message });
  assert.equal(state.refreshes, 0);
  assert.equal(state.updates, 0);
});

for (const failure of ['readError', 'readThrows', 'updateError', 'updateThrows', 'noMatch']) {
  test(`${failure} rejects without exposing database details or returning a token`, async () => {
    const { state, run } = await fixture({ [failure]: true });
    await assert.rejects(run, error => {
      assert.match(error.message, /token.*(load|save)|(?:load|save).*token/i);
      assert.match(error.message, /retry|reconnect/i);
      assert.ok(!String(error.stack).includes('placeholder-'));
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.equal(state.refreshes, failure.startsWith('read') ? 0 : 1);
    assert.equal(state.updates, failure.startsWith('read') ? 0 : 1);
  });
}

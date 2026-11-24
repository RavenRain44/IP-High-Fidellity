import { expect, test } from '@playwright/test';
import { mockSupabase, type Backend } from './mock';

let be: Backend;
test.beforeEach(async ({ page }) => {
  be = await mockSupabase(page, { signedIn: true });
  be.functions['accounts-sync'] = () => ({ body: { results: [{ provider: 'google', email: 'alex@acme.test', messages: 4 }] } });
});
const syncCalls = () => be.calls.filter(c => c.kind === 'function' && c.name === 'accounts-sync').length;

test('adding an email address to a contact checks past email right away', async ({ page }) => {
  await page.goto('/app/contacts?c=c1&edit=1');
  await page.getByLabel('Email addresses').fill('sarah@riverside.test');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Email checked for Sarah Mitchell: 4 emails added to timelines.' })).toBeVisible();
  expect(syncCalls()).toBe(1);
  const inserted = be.calls.find(c => c.kind === 'rest' && c.name === 'contact_identities' && c.method === 'POST');
  expect(inserted?.body).toEqual([{ kind: 'email', value: 'sarah@riverside.test', contact_id: 'c1', verified: true }]);
});

test('saving a contact without new addresses keeps its addresses and doesn\'t re-check', async ({ page }) => {
  await page.goto('/app/contacts?c=c3&edit=1');
  await expect(page.getByLabel('Email addresses')).toHaveValue('priya@shah.test');
  await page.getByLabel('Title').fill('Estimator');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(/c=c3$/);
  await page.waitForTimeout(300);
  expect(syncCalls()).toBe(0);
  expect(be.calls.some(c => c.name === 'contact_identities' && (c.method === 'POST' || c.method === 'DELETE'))).toBe(false);
});

test('when nothing is found, it says so', async ({ page }) => {
  be.functions['accounts-sync'] = () => ({ body: { results: [{ provider: 'google', email: 'alex@acme.test', messages: 0 }] } });
  await page.goto('/app/contacts?c=c1&edit=1');
  await page.getByLabel('Email addresses').fill('sarah@riverside.test');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Email checked: no emails with Sarah Mitchell in the last 90 days.')).toBeVisible();
});

import { expect, test } from '@playwright/test';
import {
  expectPerson,
  lanArgs,
  launchApp,
  randomPort,
  tempDataRoot,
  type RunningApp,
} from './app.ts';

const USER_ID = /^[a-z2-7]{32}$/;
const SHOTS = 'test-results/screens';

/** Two apps on a private loopback LAN; both are this PC, so both read this PC's real hardware. */
async function pair() {
  const roots = [tempDataRoot(), tempDataRoot()];
  const port = randomPort();
  const apps = await Promise.all(
    ['alice', 'bob'].map((n, i) => launchApp(n, roots[i]!.path, [...lanArgs(port)])),
  );
  const ids: string[] = [];
  for (const app of apps) {
    await expect(app.window.getByTestId('user-id')).toHaveText(USER_ID);
    ids.push((await app.window.getByTestId('user-id').textContent())!);
  }
  for (const [i, app] of apps.entries())
    await expectPerson(app.window, ids[1 - i]).toHaveAttribute('data-online', 'true', {
      timeout: 20_000,
    });
  const close = async () => {
    await Promise.allSettled(apps.map((a) => a.close()));
    roots.forEach((r) => r.dispose());
  };
  return { apps: apps as [RunningApp, RunningApp], ids, close };
}

test.describe('M6.32 "Show more" on the Computer card', () => {
  test("this PC's and a colleague's hardware in detail", async () => {
    test.setTimeout(150_000);
    const { apps, ids, close } = await pair();
    const [alice] = apps;
    const a = alice.window;
    try {
      // This PC, from the welcome page.
      await expect(a.getByTestId('own-page')).toBeVisible();
      await a.getByTestId('own-left').getByTestId('machine-show-more').click();
      const dialog = a.getByTestId('hardware-dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('This PC: hardware');
      // Read a few seconds after start: the tiles come once it is there.
      await expect(a.getByTestId('hardware-tile-cpu')).toBeVisible({ timeout: 60_000 });
      await expect(a.getByTestId('hardware-tile-memory')).toContainText(/GB/);
      await expect(a.getByTestId('hardware-read-at')).toContainText('Read from the PC');
      await expect(a.getByTestId('hardware-panel-cpu')).toContainText('Cores');
      await a.screenshot({ path: `${SHOTS}/e2e-hardware-own-cpu.png` });
      for (const tab of ['board', 'memory', 'graphics', 'storage', 'devices', 'system']) {
        const button = a.getByTestId(`hardware-tab-${tab}`);
        if ((await button.count()) === 0) continue;
        await button.click();
        await expect(a.getByTestId(`hardware-panel-${tab}`)).toBeVisible();
        await a.screenshot({ path: `${SHOTS}/e2e-hardware-own-${tab}.png` });
      }
      await a.getByTestId('hardware-close').click();
      await expect(dialog).toBeHidden();

      // A colleague's PC: told in the handshake, so it may come a moment after the page.
      await a.getByTestId('rail-people').click();
      await a.getByTestId(`person-${ids[1]}`).click();
      await expect(a.getByTestId('person-page')).toBeVisible();
      await a.getByTestId('person-machine').getByTestId('machine-show-more').click();
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(': hardware');
      await expect(a.getByTestId('hardware-tile-cpu')).toBeVisible({ timeout: 60_000 });
      await expect(a.getByTestId('hardware-offline')).toHaveCount(0);
      await a.getByTestId('hardware-tab-memory').click();
      await a.screenshot({ path: `${SHOTS}/e2e-hardware-colleague-memory.png` });

      // Copy as text puts the whole report on the clipboard.
      await a.getByTestId('hardware-copy').click();
      await expect(a.getByTestId('hardware-copy')).toContainText('Copied');
      const text = await alice.app.evaluate(({ clipboard }) => clipboard.readText());
      // Windows keeps text on the clipboard with CRLF line ends.
      expect(text).toMatch(/: hardware\r?\n/);
      expect(text).toContain('== Processor ==');
      expect(text).toContain('== Memory ==');
    } finally {
      await close();
    }
  });
});

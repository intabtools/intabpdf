import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

const main = resolve(__dirname, '../../electron/main.cjs');
const load = createRequire(main);

it('rejects the AppRun sandbox fallback before starting a packaged Linux instance', () => {
  const app = {
    isPackaged: true,
    commandLine: { hasSwitch: (name: string) => name === 'no-sandbox' },
    exit: (code: number) => { throw new Error(`exit ${code}`); },
    requestSingleInstanceLock: () => { throw new Error('started'); },
  };
  expect(() => runInNewContext(readFileSync(main, 'utf8'), {
    require: (id: string) => id === 'electron' ? { app } : load(id),
    process: { platform: 'linux', env: { APPIMAGE: '/test.AppImage' }, argv: [] },
    __dirname: resolve(__dirname, '../../electron'),
  })).toThrow('exit 1');
});

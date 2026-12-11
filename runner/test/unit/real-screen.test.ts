// Compile the live guard without running it, then exercise its decision with
// made-up windows and injected AX answers. No windows or input events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('the real-screen guard requires AX proof for a pass-through Dock window', { skip: process.platform !== 'darwin' }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-screen-guard-'));
  try {
    const source = path.join(root, 'features/tools/window-at.swift');
    // Match windowAt's production build so #if !TESTING is checked too.
    execFileSync('swiftc', ['-O', source, '-o', path.join(folder, 'window-at')], { timeout: 60_000 });
    const main = path.join(folder, 'main.swift');
    fs.writeFileSync(main, fs.readFileSync(source, 'utf8')
      + '\n' + fs.readFileSync(path.join(root, 'runner/test/fixtures/window-at.swift'), 'utf8'));
    const binary = path.join(folder, 'window-at-test');
    execFileSync('swiftc', ['-D', 'TESTING', main, '-o', binary], { timeout: 60_000 });
    assert.match(execFileSync(binary, { encoding: 'utf8', timeout: 10_000 }), /screen guard checks passed/);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('the real-screen guards post only when this login has the screen, unlocked', async () => {
  const { sessionProblem, assertOwnScreen } = await import('../../../features/tools/real-screen.ts');
  const me = { user: 'mikeysee', onConsole: true, locked: false };
  assert.equal(sessionProblem([me], 'mikeysee'), '');
  // 19 Nov: ademark's locked session had the screen after a fast switch.
  assert.match(sessionProblem([{ user: 'ademark', onConsole: true, locked: true }, { ...me, onConsole: false }], 'mikeysee'), /ademark's login has the screen \(locked\), not mikeysee's/);
  assert.match(sessionProblem([{ ...me, locked: true }], 'mikeysee'), /screen is locked/);
  assert.match(sessionProblem([{ ...me, onConsole: false }], 'mikeysee'), /login window/);
  assert.throws(() => assertOwnScreen(() => [{ user: 'someone-else', onConsole: true, locked: false }]), /No events were posted/);
});

test('real-screen entry points refuse without THREADBEAR_ALLOW_REAL_SCREEN=1 and print the Tinker Desk command', async () => {
  const { assertInFront, assertOwnScreen, assertRealScreenAllowed, gestureGuard, guardInput, movePointer } = await import('../../../features/tools/real-screen.ts');
  const prev = process.env.THREADBEAR_ALLOW_REAL_SCREEN;
  delete process.env.THREADBEAR_ALLOW_REAL_SCREEN;
  try {
    assert.throws(() => assertRealScreenAllowed({}), /THREADBEAR_ALLOW_REAL_SCREEN=1.*ssh tinker-desk.*No events were posted/);
    assert.throws(() => assertRealScreenAllowed({ THREADBEAR_ALLOW_REAL_SCREEN: '0' }), /ssh tinker-desk/);
    assert.doesNotThrow(() => assertRealScreenAllowed({ THREADBEAR_ALLOW_REAL_SCREEN: '1' }));
    assert.throws(() => assertInFront(100, [[400, 400]]), /THREADBEAR_ALLOW_REAL_SCREEN=1.*ssh tinker-desk/);
    assert.throws(() => assertOwnScreen(), /THREADBEAR_ALLOW_REAL_SCREEN=1.*ssh tinker-desk/);
    assert.throws(() => guardInput(100, [[400, 400]]), /THREADBEAR_ALLOW_REAL_SCREEN=1.*ssh tinker-desk/);
    assert.throws(() => gestureGuard(100), /THREADBEAR_ALLOW_REAL_SCREEN=1.*ssh tinker-desk/);
    assert.throws(() => movePointer([400, 400]), /THREADBEAR_ALLOW_REAL_SCREEN=1.*ssh tinker-desk/);
  } finally {
    if (prev === undefined) delete process.env.THREADBEAR_ALLOW_REAL_SCREEN;
    else process.env.THREADBEAR_ALLOW_REAL_SCREEN = prev;
  }
});

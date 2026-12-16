import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputConf, shortcutAction } from './shortcuts.ts';

test('page shortcuts distinguish modifiers and normalize browser key names', () => {
  const press = (key: string, ctrlKey = false, shiftKey = false) =>
    shortcutAction({ key, ctrlKey, shiftKey });
  assert.equal(press(' '), 'toggle');
  assert.equal(press('ArrowLeft'), 'seekb');
  assert.equal(press('ArrowLeft', true), 'subprev');
  assert.equal(press('Z'), 'subearly');
  assert.equal(press('Z', false, true), 'sublate');
  assert.equal(press('A', false, true), 'audmenu');
  assert.equal(press('O', true), 'open');
  assert.equal(press('O', true, true), undefined);
  assert.equal(press('F10'), undefined);
});

test('mpv bindings are unique and include keyboard and mouse actions', () => {
  assert.ok(inputConf.endsWith('\n'));
  const entries = inputConf.trimEnd().split('\n').map(line => {
    assert.match(line, /^\S+ script-message act \w+$/);
    const [key, action] = line.split(' script-message act ');
    return [key, action] as const;
  });
  const actions = new Map(entries);
  assert.equal(actions.size, entries.length);
  assert.equal(actions.get('Ctrl+LEFT'), 'subprev');
  assert.equal(actions.get('Z'), 'sublate');
  assert.equal(actions.get('z'), 'subearly');
  assert.equal(actions.get('MBTN_LEFT_DBL'), 'fs');
  assert.equal(actions.get('WHEEL_UP'), 'volup');
  assert.equal(actions.get('WHEEL_DOWN'), 'voldn');
});

import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { menuGroups } from './menuGroups';

type Item = { label: string; destructive?: boolean };

describe('menu groups', () => {
  it('keeps the ordinary choices in order and moves deleting apart, last', () => {
    const items: Item[] = [
      { label: 'Rename' },
      { label: 'Delete album', destructive: true },
      { label: 'Share' },
      { label: 'Leave', destructive: true },
    ];
    assert.deepEqual(
      menuGroups(items).map((group) => group.map((item) => item.label)),
      [
        ['Rename', 'Share'],
        ['Delete album', 'Leave'],
      ],
    );
  });

  it('makes no empty cards', () => {
    assert.deepEqual(menuGroups<Item>([{ label: 'Share' }]).length, 1);
    assert.deepEqual(menuGroups<Item>([{ label: 'Delete', destructive: true }]).length, 1);
    assert.deepEqual(menuGroups<Item>([]), []);
  });
});

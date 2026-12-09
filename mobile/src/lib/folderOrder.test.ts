import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { orderFolders } from './folderOrder';

const folder = (title: string, count: number, smart = false) => ({ title, count, smart });
const titles = (list: { title: string }[]) => list.map((f) => f.title);

describe('orderFolders', () => {
  it('puts Camera and Screenshots first, then the biggest', () => {
    const ordered = orderFolders([folder('WhatsApp Images', 900), folder('Screenshots', 40), folder('Camera', 5000), folder('Trip', 120)]);
    assert.deepEqual(titles(ordered), ['Camera', 'Screenshots', 'WhatsApp Images', 'Trip']);
  });

  it('shows an iPhone’s own albums before its built-in ones, however big', () => {
    const ordered = orderFolders([
      folder('Recents', 30000, true),
      folder('Holiday', 200),
      folder('Videos', 800, true),
      folder('Screenshots', 50, true),
      folder('Birthday', 90),
    ]);
    assert.deepEqual(titles(ordered), ['Screenshots', 'Holiday', 'Birthday', 'Recents', 'Videos']);
  });
});

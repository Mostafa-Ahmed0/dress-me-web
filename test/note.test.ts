import { describe, expect, it } from 'vitest';
import { noteParts } from '../src/ui/note';

describe('notes', () => {
  it('finds web addresses and shows them short', () => {
    expect(noteParts('See https://www.shop.example/a/b?x=1, size M')).toEqual([
      { text: 'See ' },
      { text: 'shop.example/a/b', href: 'https://www.shop.example/a/b?x=1' },
      { text: ', size M' },
    ]);
  });
  it('leaves the full stop or bracket after an address out of it', () => {
    expect(noteParts('(https://a.example/x).')).toEqual([{ text: '(' }, { text: 'a.example/x', href: 'https://a.example/x' }, { text: ').' }]);
  });
  it('shortens a long address', () => {
    expect(noteParts('https://a.example/' + 'x'.repeat(80))[0].text.length).toBeLessThanOrEqual(40);
  });
  it('makes no link of anything but web pages', () => {
    for (const t of ['javascript:alert(1)', 'file:///etc/passwd', 'just words', 'https://']) expect(noteParts(t), t).toEqual([{ text: t }]);
  });
});

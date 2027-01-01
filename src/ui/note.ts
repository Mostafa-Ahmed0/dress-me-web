// What the user writes down about a piece. Web addresses in it can be opened.

export type NotePart = { text: string; href?: string };

const LONGEST = 40;

/** "https://www.shop.example/jeans?c=1" as "shop.example/jeans". */
function short(url: URL): string {
  const t = url.host.replace(/^www\./, '') + url.pathname.replace(/\/$/, '');
  return t.length > LONGEST ? `${t.slice(0, LONGEST - 1)}…` : t;
}

/** [note] cut where a web address begins and ends. Only https: a note may come from a backup or another device. */
export function noteParts(note: string): NotePart[] {
  const parts: NotePart[] = [];
  let at = 0;
  for (const m of note.matchAll(/https:\/\/[^\s<>"]+/gi)) {
    const href = m[0].replace(/[.,;:!?)\]'’]+$/, ''); // what ends the sentence is not part of it
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (m.index > at) parts.push({ text: note.slice(at, m.index) });
    parts.push({ text: short(url), href });
    at = m.index + href.length;
  }
  if (at < note.length) parts.push({ text: note.slice(at) });
  return parts;
}

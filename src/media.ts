// An item's media as the item forms edit it: blocks of text and images, each
// image in its own box. It's stored as one text with the images inline as
// ![<alt>](<url>). Images next to each other on one line share a row in the
// student app (media_view.dart); a line break or text starts a new row.

export type MediaText = { id: number; type: 'text'; text: string };
export type MediaImage = {
  id: number;
  type: 'image';
  url: string; // '' while the box is still empty
  // Holds the image's display size in the student app, e.g. "50%": that share
  // of the item's width. Anything else means the default size.
  alt: string;
  sameRow: boolean; // beside the image before it, if there is one
};
export type MediaBlock = MediaText | MediaImage;

const MEDIA_IMAGE = /!\[([^\]]*)\]\((\S+?)\)/g;

let nextId = 1; // only for telling blocks apart while editing

export function newText(text = ''): MediaText {
  return { id: nextId++, type: 'text', text };
}

export function newImage(url = '', alt = '', sameRow = true): MediaImage {
  return { id: nextId++, type: 'image', url, alt, sameRow };
}

// The stored media as blocks, always starting with a (maybe empty) text.
export function parseMedia(media: string): MediaBlock[] {
  const blocks: MediaBlock[] = [];
  let end = 0; // where the previous image ended
  for (const m of media.matchAll(MEDIA_IMAGE)) {
    const between = media.slice(end, m.index);
    if (blocks.length === 0 || between.trim()) blocks.push(newText(between.trim()));
    const sameRow = blocks[blocks.length - 1].type === 'image' && !between.includes('\n');
    blocks.push(newImage(m[2], m[1], sameRow));
    end = m.index + m[0].length;
  }
  const rest = media.slice(end).trim();
  if (blocks.length === 0 || rest) blocks.push(newText(rest));
  return blocks;
}

// The blocks as the text to store, or null if there's nothing in them. Empty
// boxes are left out.
export function serializeMedia(blocks: MediaBlock[]): string | null {
  let media = '';
  let newRow = true; // whether the next image has to start a new row
  for (const block of blocks) {
    if (block.type === 'text') {
      const text = block.text.trim();
      if (text) media += (media && '\n') + text;
      newRow = true;
      continue;
    }
    if (!block.sameRow) newRow = true;
    // A space or ")" would end the URL early.
    const url = block.url.trim().replace(/\s/g, '%20').replace(/\)/g, '%29');
    if (!url) continue;
    media += (media && newRow ? '\n' : '') + `![${block.alt}](${url})`;
    newRow = false;
  }
  return media || null;
}

// Put image URLs into boxes: the first into the target box if that's an image
// (replacing what it had), the others into the new boxes given, after it. With
// a text as the target they go after the images below it; without one, last.
export function placeImages(blocks: MediaBlock[], images: MediaImage[], targetId: number | null): MediaBlock[] {
  let at = blocks.findIndex((b) => b.id === targetId);
  if (at < 0) return [...blocks, ...images];
  const target = blocks[at];
  if (target.type === 'image') {
    const [first, ...others] = images;
    return [...blocks.slice(0, at), { ...target, url: first.url }, ...others, ...blocks.slice(at + 1)];
  }
  while (blocks[at + 1]?.type === 'image') at++;
  return [...blocks.slice(0, at + 1), ...images, ...blocks.slice(at + 1)];
}

// Without this box. If it started a row, the next image now does.
export function removeBlock(blocks: MediaBlock[], id: number): MediaBlock[] {
  const at = blocks.findIndex((b) => b.id === id);
  const removed = blocks[at];
  return blocks
    .map((b, i) =>
      i === at + 1 && b.type === 'image' && removed?.type === 'image' && !removed.sameRow ? { ...b, sameRow: false } : b,
    )
    .filter((b) => b.id !== id);
}

// The URLs in pasted or dropped text if it's nothing but images: ![](<url>)
// or web addresses (only ones ending like an image file, unless `anyUrl`).
// Otherwise none, so that ordinary text stays text.
export function imageUrlsIn(text: string, anyUrl: boolean): string[] {
  const urls: string[] = [];
  const rest = text.replace(MEDIA_IMAGE, (_whole, _alt, url: string) => ` ${url} `);
  const isMarkdown = rest !== text;
  for (const word of rest.split(/\s+/).filter(Boolean)) {
    if (!/^https?:\/\//i.test(word)) return [];
    if (!anyUrl && !isMarkdown && !/\.(png|jpe?g|gif|webp)([?#]|$)/i.test(word)) return [];
    urls.push(word);
  }
  return urls;
}

// "50%" → 50; null for anything else (no size, or out of 1–100).
export function imageSize(alt: string): number | null {
  const match = /^\s*(\d{1,3})\s*%\s*$/.exec(alt);
  const size = match ? Number(match[1]) : NaN;
  return size >= 1 && size <= 100 ? size : null;
}

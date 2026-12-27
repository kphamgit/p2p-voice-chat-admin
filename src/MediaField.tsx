import { type ClipboardEvent, type Dispatch, type DragEvent, type SetStateAction } from 'react';
import { apiFetch } from './api';
import { imageSize, imageUrlsIn, newImage, newText, placeImages, removeBlock, type MediaBlock, type MediaImage } from './media';

// The Media field of the item forms (question items and text items): a box for
// text, then one box per image with its URL, a preview and its display size in
// the student app. Pasting or dropping an image uploads it to S3 and puts its
// URL in a box. See media.ts for how it's stored.
export function MediaField({
  media,
  setMedia,
  uploadPath,
  token,
  uploading,
  setUploading,
  setError,
  labelClass,
  inputClass,
}: {
  media: MediaBlock[];
  setMedia: Dispatch<SetStateAction<MediaBlock[]>>;
  // Where pasted images are POSTed, e.g. /text-items/4/images, or
  // /text-items/images for an item not saved yet.
  uploadPath: string;
  token: string | null;
  uploading: number; // images being uploaded right now (the form disables Save meanwhile)
  setUploading: Dispatch<SetStateAction<number>>;
  setError: (message: string | null) => void;
  labelClass: string;
  inputClass: string;
}) {
  const place = (urls: string[], targetId: number | null) => {
    if (urls.length === 0) return;
    const images = urls.map((url) => newImage(url));
    setMedia((blocks) => placeImages(blocks, images, targetId));
  };

  // A new item has no id yet, so its images go to a pending folder; the server
  // moves them to the item's own folder when the item is saved (and deletes
  // them after a day if it isn't).
  const upload = async (files: File[], targetId: number | null) => {
    setUploading((n) => n + 1);
    setError(null);
    const urls: string[] = [];
    try {
      for (const file of files) {
        const form = new FormData();
        form.append('image', file);
        const { url } = await apiFetch<{ url: string }>(uploadPath, token, {
          method: 'POST',
          body: form,
        });
        urls.push(url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      place(urls, targetId); // also the ones uploaded before one failed
      setUploading((n) => n - 1);
    }
  };

  // Image files are uploaded; image URLs go straight into boxes. Anything else
  // is left to the browser, e.g. pasting ordinary text.
  const onPaste = (e: ClipboardEvent, target: MediaBlock) => {
    const files = imageFiles(e.clipboardData);
    if (files.length > 0) {
      e.preventDefault();
      upload(files, target.id);
      return;
    }
    const text = e.clipboardData.getData('text/plain');
    const urls = imageUrlsIn(text, target.type === 'image');
    // One plain URL pasted into an image's box is just typing it there.
    if (urls.length === 0 || (target.type === 'image' && urls[0] === text.trim())) return;
    e.preventDefault();
    place(urls, target.id);
  };

  const onDrop = (e: DragEvent, target: MediaBlock | null) => {
    e.stopPropagation(); // a drop on a box isn't also one on the whole field
    const files = imageFiles(e.dataTransfer);
    if (files.length > 0) {
      e.preventDefault();
      upload(files, target?.id ?? null);
      return;
    }
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault(); // or the browser would open the file, losing the form
      setError('Only images can be dropped here.');
      return;
    }
    const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    const urls = imageUrlsIn(text, target?.type !== 'text');
    if (urls.length === 0) return;
    e.preventDefault();
    place(urls, target?.id ?? null);
  };

  const updateImage = (id: number, change: Partial<Pick<MediaImage, 'url' | 'alt' | 'sameRow'>>) =>
    setMedia((blocks) => blocks.map((b) => (b.id === id && b.type === 'image' ? { ...b, ...change } : b)));

  const updateText = (id: number, text: string) =>
    setMedia((blocks) => blocks.map((b) => (b.id === id && b.type === 'text' ? { ...b, text } : b)));

  const images = media.filter((b) => b.type === 'image');

  return (
    <div className="flex flex-col gap-3" onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, null)}>
      {media.map((block, i) => {
        if (block.type === 'text') {
          return (
            <label key={block.id} className={labelClass}>
              {i === 0 ? 'Media (optional)' : 'Text below the images above'}
              <textarea
                value={block.text}
                onChange={(e) => updateText(block.id, e.target.value)}
                onPaste={(e) => onPaste(e, block)}
                onDrop={(e) => onDrop(e, block)}
                placeholder={i === 0 ? 'Text. Paste or drop images here too: each gets its own box below.' : undefined}
                rows={2}
                className={`${inputClass} resize-y font-[inherit] leading-normal`}
              />
            </label>
          );
        }
        const number = images.indexOf(block) + 1;
        const size = imageSize(block.alt);
        return (
          <div key={block.id} className="flex items-start gap-3" onDrop={(e) => onDrop(e, block)}>
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded border border-gray-300 text-sm text-gray-500">
              {block.url.trim() ? (
                <img
                  src={block.url.trim()}
                  // Load with CORS, like the Flutter web app does. Otherwise the
                  // browser caches a copy without CORS headers (for a year) and
                  // then refuses it to the Flutter app on the same localhost.
                  crossOrigin="anonymous"
                  alt={`Media image ${number}`}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                'No image'
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <input
                type="text"
                value={block.url}
                onChange={(e) => updateImage(block.id, { url: e.target.value })}
                onPaste={(e) => onPaste(e, block)}
                placeholder="Image URL, or paste or drop an image"
                aria-label={`URL of media image ${number}`}
                className={inputClass}
              />
              <div className="flex flex-wrap items-center gap-3 text-sm">
                {/* How wide the student app shows it, as a share of the item's width. */}
                <select
                  value={size ?? ''}
                  onChange={(e) => updateImage(block.id, { alt: e.target.value && `${e.target.value}%` })}
                  aria-label={`Display size of media image ${number}`}
                  className="rounded border border-gray-300 p-1 text-sm"
                >
                  <option value="">Default size</option>
                  {/* A stored size that isn't in the list still shows. */}
                  {size !== null && !IMAGE_SIZES.includes(size) && <option value={size}>{size}% width</option>}
                  {IMAGE_SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s}% width
                    </option>
                  ))}
                </select>
                {media[i - 1]?.type === 'image' && (
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={block.sameRow}
                      onChange={(e) => updateImage(block.id, { sameRow: e.target.checked })}
                    />
                    Same row as previous image
                  </label>
                )}
                <button
                  type="button"
                  onClick={() => setMedia((blocks) => removeBlock(blocks, block.id))}
                  aria-label={`Remove media image ${number}`}
                  className="cursor-pointer text-red-600"
                >
                  Remove
                </button>
              </div>
            </div>
          </div>
        );
      })}
      {uploading > 0 && <p className="m-0 text-sm">Uploading image…</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setMedia((blocks) => [...blocks, newImage()])} className={addButtonClass}>
          Add image
        </button>
        {/* Text can also go below the images. */}
        {media[media.length - 1]?.type === 'image' && (
          <button type="button" onClick={() => setMedia((blocks) => [...blocks, newText()])} className={addButtonClass}>
            Add text below
          </button>
        )}
      </div>
    </div>
  );
}

const addButtonClass = 'cursor-pointer rounded border border-gray-300 px-3 py-1 text-sm';

// The sizes offered in each image's size picker, in % of the item's width.
const IMAGE_SIZES = [25, 50, 75, 100];

// The image files in what was pasted or dropped.
function imageFiles(data: DataTransfer): File[] {
  return Array.from(data.files).filter((file) => file.type.startsWith('image/'));
}

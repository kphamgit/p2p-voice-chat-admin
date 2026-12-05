import { plainText } from './item';

// Shown right under a Shadowing question's audio while the question text no longer says what the
// audio says (e.g. the text was edited after the voice was made). Saving is refused until they
// match (the item form's save check, by the same measure); this says so as soon as it happens.
// Mirrors the phuyenenglish.net teacher app's AudioMismatchWarning.
export function AudioMismatchWarning({ questionText, audio }: { questionText: string; audio: { text: string } | null }) {
  if (!audio || !questionText.trim() || plainText(questionText) === audio.text) return null;
  return (
    <div role="alert" className="rounded border border-amber-400 bg-amber-50 px-3 py-2 text-sm font-normal text-gray-800">
      ⚠️ The question text doesn't match the audio, which says “<strong>{audio.text}</strong>”. Generate the voice
      again (with <strong>Use question text</strong> ticked), pick another audio, or change the question text back. The
      question can't be saved until they match.
    </div>
  );
}

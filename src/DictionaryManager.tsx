import { useState } from 'react';
import { useAuth } from './auth-context';
import { apiFetch } from './api';

// Look up shows a word's entry in the Vietnamese (Hồ Ngọc Đức) dictionary
// (GET /dictionary/entries, which reads it from VietDictionary: the dictionary
// is there, edited through the Django app; this server keeps no copy).

// A word's entry as GET /dictionary/entries returns it (one per source).
interface Example {
  id: number;
  exampleNumber: number;
  sentence: string | null;
  translation: string | null;
  grammarPoint: string | null;
}
interface Sense {
  id: number;
  senseNumber: number;
  definition: string | null;
  defTranslation: string | null;
  crossReference: string | null;
  grammar: string | null;
  relatedWords: string | null;
  examples: Example[];
}
interface PartOfSpeech {
  id: number;
  name: string;
  pronCode: string | null;
  amevarPron: string | null;
  vietPronCode: string | null;
  frequency: string | null;
  grammar: string | null;
  senses: Sense[];
  idioms: { id: number; phrase: string | null; translation: string | null }[];
}
interface DictEntry {
  id: number | null; // null for an entry without parts of speech
  headWord: string;
  hyphenated: string;
  source: string | null;
  partOfSpeeches: PartOfSpeech[];
}

// Look up only searches this source: the Vietnamese dictionary.
const VIET_SOURCE = 'ho-ngoc-duc-stardict';

export function DictionaryManager() {
  const { token } = useAuth();
  const [word, setWord] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  // The word looked up and its entries (null before the first look-up).
  const [found, setFound] = useState<{ word: string; entries: DictEntry[] } | null>(null);

  const lookUp = async () => {
    const w = word.trim();
    setLookingUp(true);
    setLookupError(null);
    try {
      const entries = await apiFetch<DictEntry[]>(`/dictionary/entries?word=${encodeURIComponent(w)}&source=${VIET_SOURCE}`, token);
      setFound({ word: w, entries });
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Look-up failed.');
    } finally {
      setLookingUp(false);
    }
  };

  return (
    <div className="flex max-w-2xl flex-col gap-4 p-5 text-left">
      <h2 className="text-2xl">Manage Viet Dictionary</h2>
      <p className="m-0">
        The dictionary lives in VietDictionary and is edited through the Django app. This server reads it from there.
      </p>

      <h3 className="mt-4 mb-0 text-xl">Look up</h3>
      <p className="m-0 text-sm text-gray-500">Searches the Vietnamese dictionary (Hồ Ngọc Đức) only.</p>
      <div className="flex items-center gap-2">
        <input
          value={word}
          onChange={(e) => setWord(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && word.trim() && !lookingUp) lookUp();
          }}
          placeholder="A word, e.g. record"
          aria-label="Word to look up"
          className="flex-1 rounded border border-gray-300 p-2"
        />
        <button onClick={lookUp} disabled={!word.trim() || lookingUp} className={buttonClass}>
          {lookingUp ? 'Looking up…' : 'Look up'}
        </button>
      </div>

      {lookupError && (
        <p className="m-0 text-red-600" role="alert">
          ⚠️ {lookupError}
        </p>
      )}

      {found &&
        (found.entries.length === 0 ? (
          <p className="m-0">
            No entry for <strong>{found.word}</strong> in the Vietnamese dictionary.
          </p>
        ) : (
          found.entries.map((entry, i) => <EntryView key={entry.id ?? `none-${i}`} entry={entry} />)
        ))}
    </div>
  );
}

// One entry: its parts of speech, each with numbered senses (and their
// examples) and idioms.
function EntryView({ entry }: { entry: DictEntry }) {
  return (
    <section className="rounded border border-gray-300 p-3">
      <h4 className="m-0 text-lg">
        {entry.headWord}
        {entry.hyphenated && entry.hyphenated !== entry.headWord && (
          <span className="font-normal text-gray-500"> ({entry.hyphenated})</span>
        )}
      </h4>
      <p className="m-0 text-sm text-gray-500">
        Source: {entry.source ?? 'none'}{entry.id !== null && <> · entry id {entry.id}</>}
      </p>
      {entry.partOfSpeeches.map((pos) => (
        <div key={pos.id} className="mt-3">
          <p className="m-0">
            <strong className="italic">{pos.name}</strong>
            {pos.pronCode && <span> /{pos.pronCode}/</span>}
            {pos.amevarPron && <span className="text-gray-500"> (US /{pos.amevarPron}/)</span>}
            {pos.grammar && <span className="text-gray-500"> [{pos.grammar}]</span>}
            {pos.frequency && <span className="text-gray-500"> · {pos.frequency}</span>}
          </p>
          {pos.vietPronCode && <p className="m-0 text-sm text-gray-500">Vietnamese pronunciation: {pos.vietPronCode}</p>}
          <ol className="m-0 mt-1 flex list-none flex-col gap-2 p-0">
            {pos.senses.map((sense, i) => (
              <li key={sense.id}>
                <span className="font-semibold">{sense.senseNumber || i + 1}.</span>{' '}
                {sense.grammar && <span className="text-gray-500">[{sense.grammar}] </span>}
                {sense.definition}
                {sense.defTranslation && <div className="ml-5 text-gray-600">{sense.defTranslation}</div>}
                {sense.crossReference && <div className="ml-5 text-sm text-gray-500">See: {sense.crossReference}</div>}
                {sense.relatedWords && <div className="ml-5 text-sm text-gray-500">Related: {sense.relatedWords}</div>}
                {sense.examples.length > 0 && (
                  <ul className="ml-5 mb-0 mt-1 pl-4">
                    {sense.examples.map((ex) => (
                      <li key={ex.id}>
                        <span className="italic">{ex.sentence}</span>
                        {ex.translation && <span className="text-gray-600"> — {ex.translation}</span>}
                        {ex.grammarPoint && <span className="text-sm text-gray-500"> ({ex.grammarPoint})</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          {pos.idioms.length > 0 && (
            <div className="mt-2">
              <p className="m-0 font-semibold">Idioms</p>
              <ul className="m-0 pl-5">
                {pos.idioms.map((idiom) => (
                  <li key={idiom.id}>
                    <strong>{idiom.phrase}</strong>
                    {idiom.translation && <span className="text-gray-600"> — {idiom.translation}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

const buttonClass = 'rounded border border-gray-300 px-4 py-2 hover:opacity-90 disabled:opacity-50';

export default DictionaryManager;

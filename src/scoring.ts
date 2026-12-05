import {
  DEFAULT_FALL_MATCH_RATIO,
  DEFAULT_MELODY_MIN_SIMILARITY,
  DEFAULT_RISE_MATCH_RATIO,
  DEFAULT_STRESS_CONTRAST_RATIO,
  DEFAULT_STRESS_SOURCE,
  LEGACY_STRESS_ENABLED,
  RISING_TONE_ENABLED,
  type ScoringOptions,
} from './item';

// A Shadowing question's Scoring options while the item form edits them (see
// ShadowingScoringOptions). Stress words are one field each; they're saved
// joined as "accept, apology". Each word's IPA (optional, display only) is
// kept by the lower-cased word and saved as stress_words_ipa, JSON text; its
// Vietnamese pronunciation code (optional, display only, syllables separated by
// hyphens: "ơ-pô-lơ-di") likewise, as stress_words_viet.
export interface ScoringForm {
  targetedWords: string;
  helperWords: Record<string, string>; // lower-cased targeted word → its helper word (kept for removed words, in case they come back)
  strictConnectedSpeech: boolean;
  stressWordList: string[];
  stressIpa: Record<string, string>; // lower-cased stress word → its American IPA
  stressViet: Record<string, string>; // lower-cased stress word → its Vietnamese pronunciation code
  stressContrastRatio: number;
  melodyMinSimilarity: number;
  referenceStressWords: string[]; // lower-cased stress words ticked "Use reference voice"
  // "Show Vietnamese code" ticks that differ from the default (stress words and both words of a
  // picked linking pair are ticked; other words aren't): lower-cased word → ticked.
  vietChoice: Record<string, boolean>;
  fallMatchRatio: number;
  riseMatchRatio: number;
}

// The form's starting values: the item's saved options, or the defaults. `questionText` turns its
// saved viet_words back into ticks.
export function scoringFormFrom(saved: ScoringOptions | null | undefined, questionText = ''): ScoringForm {
  const words = (saved?.stress_words ?? '')
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean);
  const form: ScoringForm = {
    targetedWords: saved?.targeted_words ?? '',
    helperWords: { ...(saved?.helper_words ?? {}) },
    strictConnectedSpeech: saved?.strict_connected_speech ?? false,
    stressWordList: words.length ? words : [''],
    stressIpa: parseStressIpa(saved?.stress_words_ipa),
    stressViet: parseStressIpa(saved?.stress_words_viet),
    stressContrastRatio: saved?.stress_contrast_ratio ?? DEFAULT_STRESS_CONTRAST_RATIO,
    melodyMinSimilarity: saved?.melody_min_similarity ?? DEFAULT_MELODY_MIN_SIMILARITY,
    // An older question saved with stress_source 'reference' had every word checked against the
    // reference audio: shown as every stress word ticked.
    referenceStressWords:
      saved?.stress_source === 'reference' && !saved?.reference_stress_words
        ? words.map((w) => w.toLowerCase())
        : (saved?.reference_stress_words ?? '')
            .split(',')
            .map((w) => w.trim().toLowerCase())
            .filter(Boolean),
    vietChoice: {},
    fallMatchRatio: saved?.fall_match_ratio ?? DEFAULT_FALL_MATCH_RATIO,
    riseMatchRatio: saved?.rise_match_ratio ?? DEFAULT_RISE_MATCH_RATIO,
  };
  // Saved viet_words: a tick wherever it differs from the default, so the rest still follows the
  // stress words and pairs.
  if (saved?.viet_words != null) {
    const listed = new Set(
      saved.viet_words
        .split(',')
        .map((w) => w.trim().toLowerCase())
        .filter(Boolean),
    );
    for (const w of sentenceWordsOf(questionText)) {
      const key = w.toLowerCase();
      if (listed.has(key) !== defaultShowsViet(form, questionText, key)) form.vietChoice[key] = listed.has(key);
    }
  }
  return form;
}

// The sentence's words, each once ("I'm", "well-known" kept whole), as the word buttons show them.
export function sentenceWordsOf(text: string): string[] {
  return Array.from(
    new Map((text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? []).map((w) => [w.toLowerCase(), w] as const)).values(),
  );
}

// Every pair of neighbouring words in the sentence, as typed, with its first word in lower case
// (a pair is picked by its first word, as the analyzer matches targeted words).
export function sentencePairsOf(text: string): { first: string; second: string; key: string }[] {
  const words = (text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? []).map((w) => w.replace(/’/g, "'"));
  return words.slice(0, -1).map((w, i) => ({ first: w, second: words[i + 1]!, key: w.toLowerCase() }));
}

// A word's "Show Vietnamese code" default: ticked for a stress word and both words of a picked pair.
function defaultShowsViet(form: ScoringForm, text: string, key: string): boolean {
  if (form.stressWordList.some((w) => w.trim().toLowerCase() === key)) return true;
  const targeted = targetedWordListOf(form);
  return sentencePairsOf(text).some(
    (p) => targeted.includes(p.key) && (p.first.toLowerCase() === key || p.second.toLowerCase() === key),
  );
}

// Whether the student sees `word`'s Vietnamese code: the teacher's tick, else the default.
export function showsVietOf(form: ScoringForm, text: string, word: string): boolean {
  const key = word.toLowerCase();
  return form.vietChoice[key] ?? defaultShowsViet(form, text, key);
}

// The ticked words of the sentence, as saved ("family, have, a").
export function vietWordsOf(form: ScoringForm, text: string): string {
  return sentenceWordsOf(text)
    .filter((w) => showsVietOf(form, text, w))
    .join(', ');
}

// The ticked "Use reference voice" stress words, as saved ("record, present"): only those still
// among the stress words.
export function referenceStressWordsOf(form: ScoringForm): string {
  const ticked = new Set(form.referenceStressWords);
  return form.stressWordList
    .map((w) => w.trim())
    .filter((w) => w !== '' && ticked.has(w.toLowerCase()))
    .join(', ');
}

// Saved stress_words_ipa (or stress_words_viet) → { word: ipa }: JSON text, or the older
// "accept: əkˈsɛpt, apology: əˈpɑlədʒi" pairs (as VoiceAnalyzer reads both).
export function parseStressIpa(text: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = (text ?? '').trim();
  if (!raw) return out;
  let pairs: [string, unknown][] = [];
  if (raw.startsWith('{')) {
    try {
      const obj: unknown = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) pairs = Object.entries(obj);
    } catch {
      pairs = [];
    }
  } else {
    pairs = raw
      .split(/[,;\n]+/)
      .map((part) => part.match(/^\s*([^:=]+?)\s*[:=]\s*(.+?)\s*$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => [m[1], m[2]]);
  }
  for (const [word, ipa] of pairs) {
    const key = word.trim().toLowerCase();
    const value = String(ipa).trim();
    if (key && value) out[key] = value;
  }
  return out;
}

// The stress words' IPA as saved: JSON text of { word: ipa } for the current
// stress words that have one; '' when none do.
export function stressIpaOf(form: ScoringForm): string {
  return wordPairsOf(form, form.stressIpa);
}

// The stress words' Vietnamese pronunciation code as saved, the same way.
export function stressVietOf(form: ScoringForm): string {
  return wordPairsOf(form, form.stressViet);
}

function wordPairsOf(form: ScoringForm, values: Record<string, string>): string {
  const entries = form.stressWordList
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => [w.toLowerCase(), unwrap(values[w.toLowerCase()] ?? '')] as const)
    .filter(([, v]) => v !== '');
  return entries.length ? JSON.stringify(Object.fromEntries(entries)) : '';
}

// A pronunciation without the slashes or brackets around it, as VoiceAnalyzer
// reads it: "/fá-mờ-lì/" → "fá-mờ-lì", "[əˈpɑlədʒi]" → "əˈpɑlədʒi".
export function unwrap(text: string): string {
  return text.trim().replace(/^[/[\]\s]+|[/[\]\s]+$/g, '');
}

// "ơ-pô-lơ-di" → ["ơ", "pô", "lơ", "di"], split as VoiceAnalyzer does (after
// unwrap).
export function vietParts(code: string): string[] {
  return unwrap(code)
    .split(/[-‐‑–—]/)
    .map((p) => p.trim())
    .filter(Boolean);
}

// "accept, apology" from the stress word fields.
export function stressWordsOf(form: ScoringForm): string {
  return form.stressWordList
    .map((w) => w.trim())
    .filter(Boolean)
    .join(', ');
}

// The targeted words, lower case, each once, split as VoiceAnalyzer does (letters and apostrophes).
export function targetedWordListOf(form: ScoringForm): string[] {
  return [...new Set(form.targetedWords.toLowerCase().match(/[a-z']+/g) ?? [])];
}

// The helper words as saved: { word: helper word } for the current targeted words that have one.
export function helperWordsOf(form: ScoringForm): Record<string, string> {
  return Object.fromEntries(
    targetedWordListOf(form).flatMap((w) => {
      const helper = form.helperWords[w]?.trim();
      return helper ? [[w, helper]] : [];
    }),
  );
}

// Linking is always checked when targeted words are given.
export function isStrict(form: ScoringForm): boolean {
  return form.strictConnectedSpeech || form.targetedWords.trim() !== '';
}

// Connected Speech only: targeted words and no stress words. Linking is
// checked in the student's recording alone, so such a question may have no
// audio; word stress needs the audio (the reference). The same rule as the
// teacher panel, the server and VoiceAnalyzer.
export function isConnectedSpeechOnly(form: ScoringForm): boolean {
  return targetedWordListOf(form).length > 0 && stressWordsOf(form) === '';
}

// The options as saved, exactly as the teacher panel sends them: a hidden
// (paused or not applicable) slider saves its default.
export function scoringOptionsFrom(form: ScoringForm, questionText: string): ScoringOptions {
  const strict = isStrict(form);
  const words = stressWordsOf(form);
  return {
    targeted_words: form.targetedWords.trim(),
    helper_words: helperWordsOf(form),
    strict_connected_speech: strict,
    stress_words: words,
    stress_words_ipa: stressIpaOf(form),
    stress_words_viet: stressVietOf(form),
    stress_contrast_ratio: words ? form.stressContrastRatio : DEFAULT_STRESS_CONTRAST_RATIO,
    melody_min_similarity: words ? form.melodyMinSimilarity : DEFAULT_MELODY_MIN_SIMILARITY,
    stress_source: DEFAULT_STRESS_SOURCE,
    reference_stress_words: words ? referenceStressWordsOf(form) : '',
    viet_words: vietWordsOf(form, questionText),
    fall_match_ratio: LEGACY_STRESS_ENABLED ? form.fallMatchRatio : DEFAULT_FALL_MATCH_RATIO,
    rise_match_ratio: RISING_TONE_ENABLED ? form.riseMatchRatio : DEFAULT_RISE_MATCH_RATIO,
  };
}

import { useEffect, useRef, useState } from 'react';
import SimpleEditor, { type EditorRef } from './components/tiptap_editor/SimpleEditor';
import { useAuth } from './auth-context';
import { apiFetch } from './api';
import { MediaField } from './MediaField';
import { parseMedia, serializeMedia } from './media';
import { AudioField } from './AudioField';
import { plainText, QUESTION_FORMATS, type Audio, type QuestionItem } from './item';
import { ShadowingScoringOptions } from './ShadowingScoringOptions';
import { scoringFormFrom, scoringOptionsFrom, isConnectedSpeechOnly } from './scoring';
import { VoiceField, type VoiceValue } from './VoiceField';

// Modal for authoring an item in an item group. Without an `item` it creates one
// (POST /question-items, from the items page's "Add Item" button in a "question"
// group); with an `item` it is prefilled and saves changes (PUT
// /question-items/:id, from a question row's "Edit" button).
// The parent item group's item type decides what is created: the question fields
// only appear (and are only sent) when the group holds "question" items.
// A "text" group's items, and items of a group with no type set, have just a number.

interface Props {
  itemGroupId: string;
  itemType: string; // the parent item group's item type ('' when unset)
  item?: QuestionItem; // the item to edit; omit to create a new one
  defaultItemNumber: number; // prefilled number for a new item
  defaultFormat?: number; // prefilled format for a new item (default 1)
  onSaved: () => void;
  onClose: () => void;
}

export function ItemFormModal({ itemGroupId, itemType, item, defaultItemNumber, defaultFormat = 1, onSaved, onClose }: Props) {
  const { token } = useAuth();
  const isEdit = item !== undefined;
  // Kept as a string so the input can be cleared while typing; parsed on save.
  const [itemNumber, setItemNumber] = useState(String(item?.itemNumber ?? defaultItemNumber));
  const [questionText, setQuestionText] = useState(item?.questionText ?? '');
  const [questionPrompt, setQuestionPrompt] = useState(item?.questionPrompt ?? '');
  const [answerKey, setAnswerKey] = useState(item?.answerKey ?? '');
  // A Voice Answer (format 7) edits its accepted answers one per row instead
  // (they can be long); they're saved joined with slashes like any answer key.
  const [answerRows, setAnswerRows] = useState(() => {
    const rows = choiceList(item?.answerKey ?? '');
    return rows.length ? rows : [''];
  });
  const [choices, setChoices] = useState(item?.choices ?? '');
  // A Button Cloze (format 2) edits its choices one box per blank instead;
  // they're saved with a "|" between the blanks ("am/is/are|a/an/the"). A
  // question saved with one list for every blank starts with it in each box.
  const [blankChoices, setBlankChoices] = useState(() => {
    const saved = item?.choices ?? '';
    if (saved.includes('|')) return saved.split('|').map((c) => c.trim());
    return Array.from({ length: Math.max(1, bracketedAnswers(item?.questionText ?? '').length) }, () => saved);
  });
  // A Button Select (format 3) edits its choices one per row instead, at
  // least two; they're saved joined with slashes like any other choices.
  const [choiceRows, setChoiceRows] = useState(() => {
    const rows = choiceList(item?.choices ?? '');
    while (rows.length < 2) rows.push('');
    return rows;
  });
  // String for the same reason as itemNumber. New items start at defaultFormat.
  const [format, setFormat] = useState(String(item?.format ?? defaultFormat));
  const [media, setMedia] = useState(() => parseMedia(item?.media ?? ''));
  // The question's audio and its trailing audio (see AudioField). Their "same
  // as question text" boxes (see SAME_AS_QUESTION_FORMATS) start checked when
  // the saved audio says the question text.
  const [mainVoice, setMainVoice] = useState<VoiceValue>(() =>
    savedVoice(item?.audio ?? null, item, SAME_AS_QUESTION_FORMATS.audio),
  );
  const [trailingVoice, setTrailingVoice] = useState<VoiceValue>(() =>
    savedVoice(item?.trailingAudio ?? null, item, SAME_AS_QUESTION_FORMATS.trailing),
  );
  const [generating, setGenerating] = useState(0); // voices being generated right now
  const onGeneratingChange = (g: boolean) => setGenerating((n) => n + (g ? 1 : -1));
  // Explanation is rich text (HTML) from the Tiptap editor, read via its ref on save.
  const explanationEditor = useRef<EditorRef>(null);
  const [showExplanationWhenCorrect, setShowExplanationWhenCorrect] = useState(
    item?.showExplanationWhenCorrect ?? false,
  );
  // Only applies to format 8 (Words Select).
  const [checkOrder, setCheckOrder] = useState(item?.checkOrder ?? false);
  // Only applies to format 7 (Voice Answer).
  const [halfHandsFree, setHalfHandsFree] = useState(item?.halfHandsFree ?? false);
  const [overStop, setOverStop] = useState(item?.overStop ?? false);
  // Only applies to format 9 (Shadowing).
  const [hideText, setHideText] = useState(item?.hideText ?? false);
  // Only applies to format 9 (Shadowing): its Scoring options (the saved ones, or the defaults).
  const [scoring, setScoring] = useState(() => scoringFormFrom(item?.scoringOptions, item?.questionText ?? ''));
  const [uploading, setUploading] = useState(0); // images being uploaded right now
  const [saving, setSaving] = useState(false);
  const [targetedMissing, setTargetedMissing] = useState(false); // outline Targeted words after a Save without one
  const [error, setError] = useState<string | null>(null);

  // Escape closes the modal (but not mid-save, so a pending request isn't orphaned).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saving, onClose]);

  const isQuestion = itemType === 'question';
  // Which question fields apply depends on the format (see QUESTION_FORMATS).
  // A Cloze (1), Words Scramble (6), Voice Answer (7), Words Select (8) or Shadowing (9) question has no choices.
  const showChoices = ![1, 6, 7, 8, 9].includes(Number(format));
  // A Button Select question (format 3) is plain text: the student picks the
  // answer from the choices, so there are no [blanks] in the question.
  const isButtonSelect = Number(format) === 3;
  // Words Scramble (6) and Words Select (8) questions are written with
  // slashes between the words.
  const isSlashSeparated = [6, 8].includes(Number(format));
  // A Words Scramble (6) has no answer key: its question text is the sentence
  // in the right order, which the student app shuffles and checks against.
  // Nor does a Shadowing (9): its question text is the sentence to repeat.
  const hasAnswerKey = ![6, 9].includes(Number(format));
  // A Cloze (1) or Button Cloze (2) marks its blanks with their answers in
  // brackets, "I [am] a student.", so Get Answer can fill the key from them.
  const isCloze = [1, 2].includes(Number(format));
  const bracketAnswers = isCloze ? bracketedAnswers(questionText) : [];
  // What's wrong with its brackets (e.g. "[am [is]"), if anything: shown under
  // the question text, and it blocks Get Answer and Save.
  const bracketError = isCloze ? bracketProblem(questionText) : null;
  const isButtonCloze = Number(format) === 2;
  // The choices as saved. A Button Cloze has one list per blank (boxes left
  // over from removed blanks aren't saved).
  const choicesValue = isButtonSelect
    ? choiceRows.map((c) => c.trim()).join('/')
    : isButtonCloze
      ? bracketAnswers.map((_, i) => choiceList(blankChoices[i] ?? '').join('/')).join('|')
      : choices;
  // A Button Select's answer key names the correct choice by position,
  // "choice1" for the first; the student app checks the tapped button's index.
  const keyedChoice = isButtonSelect ? choiceForKey(answerKey, choicesValue) : null;
  const isWordsSelect = Number(format) === 8;
  // A Voice Answer (7) is plain text the student answers by speaking; its
  // answer key lists the accepted answers, separated by slashes.
  const isVoiceAnswer = Number(format) === 7;
  // The answer key as saved: a Voice Answer's rows joined with slashes.
  const answerKeyValue = isVoiceAnswer ? answerRows.map((a) => a.trim()).join('/') : answerKey;
  // A Shadowing (9) is a plain-text sentence the student repeats after its
  // audio; the server scores the recording against it (Azure).
  const isShadowing = Number(format) === 9;
  // A Shadowing question needs audio unless it checks Connected Speech only
  // (targeted words, no stress words): linking is checked in the student's recording alone.
  const audioRequired = isShadowing && !isConnectedSpeechOnly(scoring);
  // Whether the Audio and Trailing audio sections offer "same as question text" for this format.
  const audioSameAsOffered = SAME_AS_QUESTION_FORMATS.audio.includes(Number(format));
  const trailingSameAsOffered = SAME_AS_QUESTION_FORMATS.trailing.includes(Number(format));
  // The text a section's voice is generated from: the question text while its
  // "same as question text" is offered and checked, otherwise its own text.
  const voiceText = (v: VoiceValue, offered: boolean) => (offered && v.sameAsQuestion ? questionText : v.text).trim() || null;

  // The question's Audio section. A Shadowing's is required and always says
  // the question text, so it sits after the question text.
  const audioField = (
    <AudioField
      title={
        audioRequired ? (
          <>
            Audio <span className="text-red-600">(required for Stress/Melody check)</span>
          </>
        ) : (
          'Audio (optional)'
        )
      }
      hint={
        audioRequired
          ? "The student repeats after this audio, so a Shadowing question can't be saved without it (it's optional only when the question checks Connected Speech only: targeted words and no stress words)."
          : isShadowing
            ? "Optional: this question checks Connected Speech only (targeted words, no stress words). With audio, the student hears it as a model to repeat, and it helps the pronunciation score; links are checked in the student's recording alone. Without audio, the student just says the sentence."
            : undefined
      }
      noun="audio"
      value={mainVoice}
      setValue={setMainVoice}
      questionText={questionText}
      mustSayQuestion={isShadowing}
      setQuestionText={setQuestionText}
      token={token}
      inputClass={inputClass}
      buttonClass={buttonClass}
    >
      <VoiceField
        title="Generate a voice"
        noun="audio"
        placeholder="e.g. I am a student."
        value={mainVoice}
        setValue={setMainVoice}
        savedAudioId={item?.audio?.id ?? null}
        isEdit={isEdit}
        initialVoice={item?.audio?.voice}
        questionText={audioSameAsOffered || isShadowing ? questionText : undefined}
        required={audioRequired}
        textIsQuestion={isShadowing}
        token={token}
        setError={setError}
        onGeneratingChange={onGeneratingChange}
        labelClass={labelClass}
        inputClass={inputClass}
        buttonClass={buttonClass}
      />
    </AudioField>
  );

  const save = async () => {
    const number = Number(itemNumber);
    if (!Number.isInteger(number) || number < 1) {
      setError('Item number must be a whole number of 1 or more.');
      return;
    }
    if (isQuestion && !questionText.trim()) {
      setError('A question needs question text.');
      return;
    }
    const formatNumber = Number(format);
    if (isQuestion && (format.trim() === '' || !Number.isInteger(formatNumber))) {
      setError('Format must be a whole number.');
      return;
    }
    if (isQuestion && bracketError) {
      setError(bracketError);
      return;
    }
    if (isQuestion && isShadowing && /[[\]/]/.test(questionText)) {
      setError('A Shadowing sentence is plain text: no brackets or slashes.');
      return;
    }
    // Evaluate Connected Speech checks the targeted words' links, so it needs one.
    if (isQuestion && isShadowing && scoring.strictConnectedSpeech && !scoring.targetedWords.trim()) {
      setTargetedMissing(true);
      setError('Evaluate Connected Speech is on: pick at least one connected word pair (Connected Speech), or uncheck it.');
      return;
    }
    // A Shadowing is repeated after its audio, so it can't be saved without one,
    // unless it checks Connected Speech only (targeted words, no stress words).
    if (isQuestion && audioRequired && !mainVoice.audio) {
      setError(
        'A Shadowing question needs audio: generate a voice, or pick one from the library (it can be left out only when the question checks Connected Speech only: targeted words and no stress words).',
      );
      return;
    }
    // Hide the text means the student repeats from the audio alone.
    if (isQuestion && isShadowing && !mainVoice.audio && hideText) {
      setError('Hide the text needs audio: the student would have nothing to repeat. Uncheck it, or add audio.');
      return;
    }
    if (isQuestion && isShadowing && mainVoice.audio && plainText(questionText) !== mainVoice.audio.text) {
      setError(
        `A Shadowing question's audio must say its question text, but the audio says “${mainVoice.audio.text}”. Generate the voice again, or pick another audio.`,
      );
      return;
    }
    if (isQuestion && isButtonSelect && /[[\]]/.test(questionText)) {
      setError('A Button Select question has no brackets: write it as plain text.');
      return;
    }
    if (isQuestion && isButtonSelect) {
      if (choiceRows.some((c) => !c.trim())) {
        setError('Fill in every choice, or remove the empty rows. A Button Select needs at least two choices.');
        return;
      }
      if (choiceRows.some((c) => c.includes('/'))) {
        setError('A choice can\'t contain a slash (/).');
        return;
      }
    }
    // Every format but Words Scramble and Shadowing needs an answer key (formats added later included).
    if (isQuestion && hasAnswerKey && !answerKeyValue.trim()) {
      setError(
        isButtonSelect
          ? 'A question needs an answer key: pick the correct choice\'s radio button, or type e.g. choice1.'
          : 'A question needs an answer key.',
      );
      return;
    }
    // A Cloze (1) or Button Cloze (2) checks each blank against its own answer:
    // one per blank, in order, separated by slashes.
    if (isQuestion && isCloze) {
      const keys = answerKey.split('/').map((k) => k.trim());
      const blanks = bracketAnswers.length;
      if (blanks === 0) {
        setError('A Cloze or Button Cloze question needs at least one blank: put its answer in [brackets] in the question text.');
        return;
      }
      if (keys.length !== blanks) {
        setError(
          `This question has ${blanks} blank${blanks === 1 ? '' : 's'} but its answer key has ${keys.length} answer${keys.length === 1 ? '' : 's'}. ` +
            'Give one answer per blank, in order, separated by slashes (e.g. am/student), or click Get Answer.',
        );
        return;
      }
      if (keys.some((k) => !k)) {
        setError('An answer in the answer key is empty (e.g. "am//student"): give one answer per blank.');
        return;
      }
      // A Button Cloze's blanks each need choices that include their answer,
      // or the student could never get past them.
      if (isButtonCloze) {
        for (const [i, key] of keys.entries()) {
          const blank = `Blank ${i + 1} [${bracketAnswers[i]}]`;
          const text = blankChoices[i] ?? '';
          const list = choiceList(text);
          if (text.includes('|')) {
            setError(`${blank}: separate its choices with slashes (/), not |.`);
            return;
          }
          if (list.length < 2) {
            setError(`${blank} needs at least two choices, separated by slashes (e.g. am/is/are).`);
            return;
          }
          if (!list.some((c) => normalAnswer(c) === normalAnswer(key))) {
            setError(`${blank}: its answer "${key}" isn't one of its choices (${list.join(', ')}).`);
            return;
          }
        }
      }
    }
    if (isQuestion && isVoiceAnswer) {
      if (answerRows.some((a) => !a.trim())) {
        setError('Fill in every answer, or remove the empty rows.');
        return;
      }
      if (answerRows.some((a) => a.includes('/'))) {
        setError('An answer can\'t contain a slash (/): slashes separate the alternative answers.');
        return;
      }
    }
    if (isQuestion && isButtonSelect && answerKey.trim() && !keyedChoice) {
      const count = choiceList(choicesValue).length;
      setError(
        count
          ? `A Button Select answer key is choice1 to choice${count}, the position of the correct choice.`
          : 'A Button Select answer key names one of the choices (choice1 for the first), so add the choices first.',
      );
      return;
    }
    // Text typed for a voice that was never generated would be saved without
    // any audio, so ask for Generate voice first (or the text cleared). Not a
    // Shadowing's audio: its text is always the question text (not typed), and
    // whether it may be left out was checked above (audioRequired).
    if (isQuestion) {
      const ungenerated = [
        ...(isShadowing ? [] : [{ name: 'Audio', value: mainVoice, offered: audioSameAsOffered }]),
        { name: 'Trailing audio', value: trailingVoice, offered: trailingSameAsOffered },
      ].find(({ value, offered }) => voiceText(value, offered) && !value.audio);
      if (ungenerated) {
        setError(
          `${ungenerated.name} has text but no voice yet. Click Generate voice in the ${ungenerated.name} section, or clear its text.`,
        );
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(isEdit ? `/question-items/${item.id}` : '/question-items', token, {
        method: isEdit ? 'PUT' : 'POST',
        // Empty question fields are stored as null. Non-question groups leave the
        // question fields out, so any existing values are kept rather than cleared.
        body: {
          itemGroupId: Number(itemGroupId),
          itemNumber: number,
          ...(isQuestion && {
            questionText: questionText.trim() || null,
            questionPrompt: questionPrompt.trim() || null,
            media: serializeMedia(media),
            audioId: mainVoice.audio?.id ?? null,
            trailingAudioId: trailingVoice.audio?.id ?? null,
            explanation: explanationHtml(explanationEditor.current),
            showExplanationWhenCorrect,
            // A Words Scramble's or Shadowing's is cleared, so an old key can't be checked instead of the question text.
            answerKey: !hasAnswerKey ? null : keyedChoice ? `choice${keyedChoice.number}` : answerKeyValue.trim() || null,
            // Hidden fields are left out, so an existing value survives a format switch.
            ...(showChoices && { choices: choicesValue.trim() || null }),
            ...(isWordsSelect && { checkOrder }),
            ...(isVoiceAnswer && { halfHandsFree, overStop }),
            ...(isShadowing && { hideText, scoringOptions: scoringOptionsFrom(scoring, questionText) }),
            // Format is only set on create; edits never change it.
            ...(!isEdit && { format: formatNumber }),
          }),
        },
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
      setSaving(false);
    }
  };

  return (
    // Backdrop: clicking outside the panel closes the modal (unless saving).
    <div
      onClick={() => !saving && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="item-form-heading"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col gap-3 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg)] p-5 text-left md:px-[100px] shadow-[var(--shadow)]"
      >
        <h3 id="item-form-heading" className="m-0 text-xl font-semibold text-[var(--text-h)]">
          {isEdit ? `Edit item ${item.id}` : 'Add Question Item'}
        </h3>

        <label className={labelClass}>
          Item number
          <input
            type="number"
            min={1}
            step={1}
            value={itemNumber}
            onChange={(e) => setItemNumber(e.target.value)}
            className={`${inputClass} w-30`}
          />
        </label>

        <p className="m-0">
          Item type: <strong>{itemType || 'not set'}</strong>
          {!itemType && ' (set it on the item group to get the question fields)'}
        </p>

        {isQuestion && (
          <>
            {/* Format comes first: it decides which of the fields below are shown. */}
            {/* An existing item's format is fixed; it can only be chosen when adding. */}
            {isEdit ? (
              <p className="m-0">
                Format: <strong>{formatName(item.format)}</strong>
              </p>
            ) : (
              <label className={labelClass}>
                Format
                <input
                  type="number"
                  step={1}
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                  className={`${inputClass} w-30`}
                />
              </label>
            )}

            <MediaField
              media={media}
              setMedia={setMedia}
              uploadPath={isEdit ? `/question-items/${item.id}/images` : '/question-items/images'}
              token={token}
              uploading={uploading}
              setUploading={setUploading}
              setError={setError}
              labelClass={labelClass}
              inputClass={inputClass}
            />

            {/* A Shadowing's (9) audio comes after the question text instead: it's that sentence, spoken. */}
            {!isShadowing && audioField}

            <label className={labelClass}>
              Question prompt (optional)
              <textarea
                value={questionPrompt}
                onChange={(e) => setQuestionPrompt(e.target.value)}
                placeholder="e.g. Choose the correct answer."
                rows={3}
                className={`${inputClass} resize-y font-[inherit] leading-normal`}
              />
            </label>

            <label className={labelClass}>
              Question text
              {isSlashSeparated && (
                <span className="text-sm font-normal text-gray-500">
                  Separate words with slashes (/)
                  {!hasAnswerKey && ', in the correct order: the student app shuffles them, and this order is the answer'}
                </span>
              )}
              <div className="flex gap-2">
                <textarea
                  value={questionText}
                  onChange={(e) => setQuestionText(e.target.value)}
                  placeholder={
                    isButtonSelect
                      ? 'Plain text, no brackets, e.g. Which word is a verb?'
                      : isVoiceAnswer
                        ? 'Plain text, e.g. What do you do?'
                      : isShadowing
                        ? 'The sentence to repeat, e.g. I am a student.'
                        : isSlashSeparated
                        ? 'e.g. I/am/a/student/.'
                        : 'e.g. I [am] a student.'
                  }
                  rows={3}
                  className={`${inputClass} flex-1 resize-y font-[inherit] leading-normal`}
                />
                {/* Words Scramble (6) and Words Select (8). */}
                {isSlashSeparated && (
                  <button
                    type="button"
                    onClick={() => setQuestionText(insertSlashes(questionText))}
                    disabled={!questionText.trim()}
                    className="shrink-0 self-start rounded border border-gray-300 px-3 py-2 text-sm font-normal hover:opacity-90 disabled:opacity-50"
                  >
                    Insert slashes
                  </button>
                )}
              </div>
              {bracketError && <span className="text-sm font-normal text-red-600">⚠️ {bracketError}</span>}
            </label>

            {isShadowing && audioField}

            {/* Not for a Words Scramble (6): its question text is the answer. */}
            {/* Voice Answer (7): one row per accepted answer. A div, not a <label>: it holds several inputs and buttons. */}
            {isVoiceAnswer && (
              <div className={labelClass}>
                Answer key
                <span className="text-sm font-normal text-gray-500">
                  The spoken answer is right if it matches any of these. Case, punctuation and contractions (I'm =
                  I am) don't matter.
                </span>
                {answerRows.map((answer, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="w-24 shrink-0 text-sm font-normal text-gray-500">
                      {i === 0 ? 'Answer' : `Alternative ${i}`}
                    </span>
                    <input
                      value={answer}
                      onChange={(e) => setAnswerRows((rows) => rows.map((a, j) => (j === i ? e.target.value : a)))}
                      placeholder={i === 0 ? 'e.g. I am a student.' : "e.g. I'm a student."}
                      aria-label={i === 0 ? 'Answer' : `Alternative answer ${i}`}
                      className={`${inputClass} flex-1`}
                    />
                  </div>
                ))}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setAnswerRows((rows) => [...rows, ''])} className={buttonClass}>
                    Add Alternative Answer
                  </button>
                  {/* Removes the last row; the first one stays. */}
                  {answerRows.length > 1 && (
                    <button type="button" onClick={() => setAnswerRows((rows) => rows.slice(0, -1))} className={buttonClass}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            )}

            {hasAnswerKey && !isVoiceAnswer && (
              <label className={labelClass}>
                Answer key
                <div className="flex gap-2">
                  <input
                    value={answerKey}
                    onChange={(e) => setAnswerKey(e.target.value)}
                    placeholder={
                      isButtonSelect
                        ? 'The correct choice by position, e.g. choice1 for the first'
                        : isCloze
                          ? 'One answer per blank, separated by slashes, e.g. am/is'
                          : undefined
                    }
                    className={`${inputClass} flex-1`}
                  />
                  {/* Cloze (1) and Button Cloze (2): the bracketed words of the question text, in order. */}
                  {isCloze && (
                    <button
                      type="button"
                      onClick={() => {
                        if (bracketError) {
                          setError(bracketError);
                          return;
                        }
                        setError(null);
                        setAnswerKey(bracketAnswers.join('/'));
                      }}
                      disabled={bracketAnswers.length === 0}
                      title={bracketAnswers.length ? undefined : 'Put each blank\'s answer in [brackets] in the question text first'}
                      className="shrink-0 rounded border border-gray-300 px-3 py-2 text-sm font-normal hover:opacity-90 disabled:opacity-50"
                    >
                      Get Answer
                    </button>
                  )}
                </div>
                {keyedChoice && (
                  <span className="text-sm font-normal text-gray-500">
                    = choice {keyedChoice.number}: <strong>{keyedChoice.word}</strong>
                  </span>
                )}
              </label>
            )}

            {/* Voice Answer (7) only. */}
            {isVoiceAnswer && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={halfHandsFree} onChange={(e) => setHalfHandsFree(e.target.checked)} />
                Half hands-free
                <span className="text-sm font-normal text-gray-500">
                  (the mic starts by itself when the question's audio ends; the student taps to stop)
                </span>
              </label>
            )}
            {isVoiceAnswer && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={overStop} onChange={(e) => setOverStop(e.target.checked)} />
                "Over" stop
                <span className="text-sm font-normal text-gray-500">
                  (the student can say "over" at the end of the answer to stop recording, instead of tapping stop)
                </span>
              </label>
            )}

            {/* Shadowing (9) only. */}
            {isShadowing && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={hideText} onChange={(e) => setHideText(e.target.checked)} />
                Hide the text
                <span className="text-sm font-normal text-gray-500">
                  (the student repeats from the audio alone; the sentence appears after their first try)
                </span>
              </label>
            )}

            {/* Shadowing (9) only: how the student's recording is scored. */}
            {isShadowing && (
              <ShadowingScoringOptions
                value={scoring}
                setValue={setScoring}
                questionText={questionText}
                audio={mainVoice.audio}
                token={token}
                inputClass={inputClass}
                targetedMissing={targetedMissing}
              />
            )}

            {/* Words Select (8) only. */}
            {isWordsSelect && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={checkOrder} onChange={(e) => setCheckOrder(e.target.checked)} />
                Check order
                <span className="text-sm font-normal text-gray-500">(the selected words must match the answer key's order)</span>
              </label>
            )}

            {isButtonSelect && (
              // A div, not a <label>: it holds several inputs and buttons.
              <div className={labelClass}>
                Choices
                {choiceRows.map((choice, i) => (
                  <div key={i} className="flex items-center gap-2">
                    {/* Picking a row's radio makes it the answer key ("choice2" for the second);
                        the radio follows the key when it's typed in instead. */}
                    <input
                      type="radio"
                      name="answer-choice"
                      checked={keyedChoiceNumber(answerKey) === i + 1}
                      onChange={() => setAnswerKey(`choice${i + 1}`)}
                      aria-label={`Make choice ${i + 1} the answer`}
                    />
                    {/* Numbered as the answer key names them: choice1, choice2, … */}
                    <span className="w-16 shrink-0 text-sm font-normal text-gray-500">choice{i + 1}</span>
                    <input
                      value={choice}
                      onChange={(e) =>
                        setChoiceRows((rows) => rows.map((c, j) => (j === i ? e.target.value : c)))
                      }
                      aria-label={`Choice ${i + 1}`}
                      className={`${inputClass} flex-1`}
                    />
                  </div>
                ))}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setChoiceRows((rows) => [...rows, ''])} className={buttonClass}>
                    Add Row
                  </button>
                  {/* Removes the last row; the first two stay, since a Button Select needs at least two choices. */}
                  {choiceRows.length > 2 && (
                    <button type="button" onClick={() => setChoiceRows((rows) => rows.slice(0, -1))} className={buttonClass}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            )}

            {isButtonCloze && (
              // A div, not a <label>: it holds several inputs and a button.
              <div className={labelClass}>
                Choices
                {bracketAnswers.length === 0 && (
                  <span className="text-sm font-normal text-gray-500">
                    Put each blank's answer in [brackets] in the question text; a box for its choices appears here.
                  </span>
                )}
                {bracketAnswers.map((answer, i) => (
                  <label key={i} className={labelClass}>
                    <span className="text-sm font-normal text-gray-500">
                      Blank {i + 1} [{answer}]
                    </span>
                    <input
                      value={blankChoices[i] ?? ''}
                      onChange={(e) =>
                        setBlankChoices((boxes) => {
                          const next = [...boxes];
                          while (next.length <= i) next.push('');
                          next[i] = e.target.value;
                          return next;
                        })
                      }
                      placeholder="Separated by forward slashes, e.g. am/is/are"
                      className={inputClass}
                    />
                  </label>
                ))}
                {bracketAnswers.length > 1 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setBlankChoices((boxes) => bracketAnswers.map(() => boxes[0] ?? ''))}
                      disabled={!blankChoices[0]?.trim()}
                      className={buttonClass}
                    >
                      Copy blank 1 to all blanks
                    </button>
                  </div>
                )}
              </div>
            )}

            {showChoices && !isButtonSelect && !isButtonCloze && (
              <label className={labelClass}>
                Choices
                <input
                  value={choices}
                  onChange={(e) => setChoices(e.target.value)}
                  placeholder="Separated by forward slashes, e.g. run/table/happy"
                  className={inputClass}
                />
              </label>
            )}

            {/* A div, not a <label>: clicks on the editor's toolbar shouldn't be redirected. */}
            <div className={labelClass}>
              Explanation (optional)
              <SimpleEditor initialContent={item?.explanation ?? ''} ref={explanationEditor} />
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={showExplanationWhenCorrect}
                onChange={(e) => setShowExplanationWhenCorrect(e.target.checked)}
              />
              Show the explanation even when the answer is correct
            </label>

            <AudioField
              title="Trailing audio (optional)"
              noun="trailing audio"
              value={trailingVoice}
              setValue={setTrailingVoice}
              questionText={questionText}
              setQuestionText={setQuestionText}
              token={token}
              inputClass={inputClass}
              buttonClass={buttonClass}
            >
              <VoiceField
                title="Generate a voice"
                noun="trailing audio"
                placeholder="e.g. I am a student."
                value={trailingVoice}
                setValue={setTrailingVoice}
                savedAudioId={item?.trailingAudio?.id ?? null}
                isEdit={isEdit}
                initialVoice={item?.trailingAudio?.voice ?? item?.audio?.voice}
                questionText={trailingSameAsOffered ? questionText : undefined}
                token={token}
                setError={setError}
                onGeneratingChange={onGeneratingChange}
                labelClass={labelClass}
                inputClass={inputClass}
                buttonClass={buttonClass}
              />
            </AudioField>
          </>
        )}

        {error && (
          <p className="m-0 text-red-600" role="alert">
            ⚠️ {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button onClick={save} disabled={saving || uploading > 0 || generating > 0} className={`${buttonClass} bg-green-600 text-white`}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button onClick={onClose} disabled={saving} className={buttonClass}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export default ItemFormModal;

// The formats whose Audio / Trailing audio sections offer "same as question
// text": Button Select (3) for both, and Voice Answer (7) for its audio (its
// trailing audio is more likely the answer than the question). A Shadowing's
// (9) audio always says the question text, with no box.
const SAME_AS_QUESTION_FORMATS: { audio: number[]; trailing: number[] } = { audio: [3, 7], trailing: [3] };

// The starting value of an audio section, from an item's saved audio (null
// for a new item or none). "Same as question text" starts checked when
// `formats` offers it for the item's format and the audio says its question text.
function savedVoice(audio: Audio | null, item: QuestionItem | undefined, formats: number[]): VoiceValue {
  const sameAsQuestion =
    item !== undefined &&
    audio !== null &&
    formats.includes(item.format) &&
    audio.text === plainText(item.questionText ?? '');
  return { audio, text: audio?.text ?? '', sameAsQuestion };
}

// The explanation editor's HTML, or null when it's empty (Tiptap reports an
// empty editor as "<p></p>", which shouldn't be saved as an explanation).
function explanationHtml(editor: EditorRef | null): string | null {
  const html = editor?.get_content() ?? '';
  const hasText = (editor?.get_text() ?? '').trim() !== '';
  return hasText || html.includes('<img') ? html : null;
}

// The choices string's options, as the student app splits them ("am/is/are").
function choiceList(choices: string): string[] {
  return choices
    .split('/')
    .map((c) => c.trim())
    .filter(Boolean);
}

// An answer as the student app compares it: trimmed, single spaces, straight
// quotes, lower case.
function normalAnswer(text: string): string {
  return text.trim().replace(/\s+/g, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').toLowerCase();
}

// The choice a Button Select answer key ("choice2", any case) points at, or
// null if it isn't of that form or is past the last choice.
function choiceForKey(answerKey: string, choices: string): { number: number; word: string } | null {
  const number = keyedChoiceNumber(answerKey);
  if (number === null) return null;
  const word = choiceList(choices)[number - 1];
  return word ? { number, word } : null;
}

// The number in a "choiceN" answer key (any case), or null if it isn't one.
function keyedChoiceNumber(answerKey: string): number | null {
  const match = /^choice\s*(\d+)$/i.exec(answerKey.trim());
  return match ? Number(match[1]) : null;
}

// "I am a student." → "I/am/a/student/." for a Words Scramble (6) or Words
// Select (8) question: one
// slash between words, and trailing punctuation (. , ! ? ; :) split off as its
// own piece. Existing slashes count as separators, so clicking twice is harmless.
function insertSlashes(text: string): string {
  return text
    .split(/[\s/]+/)
    .flatMap((word) => {
      const m = /^(.*?)([.,!?;:]+)$/.exec(word);
      return m ? [m[1], m[2]] : [word];
    })
    .filter(Boolean)
    .join('/');
}

// The bracketed answers of a cloze's question text, in order:
// "I [am] a [student]." → ["am", "student"]. (The student app finds its
// blanks with the same pattern.)
function bracketedAnswers(questionText: string): string[] {
  return [...questionText.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1].trim());
}

// What's wrong with a cloze's brackets, or null if they're fine. Each blank
// is one [answer]: a "[" must be closed by a "]" before the next "[", a "]"
// needs a "[" before it, and the answer inside can't be empty. The message
// quotes the spot, e.g. "…I [am [is]…".
function bracketProblem(text: string): string | null {
  const near = (i: number) => {
    const from = Math.max(0, i - 15);
    const to = Math.min(text.length, i + 16);
    return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`;
  };
  let open = -1; // index of the "[" not yet closed
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '[') {
      if (open >= 0) return `Two [ in a row: the first one isn't closed with ] (near "${near(i)}").`;
      open = i;
    } else if (text[i] === ']') {
      if (open < 0) return `A ] has no [ before it (near "${near(i)}").`;
      if (!text.slice(open + 1, i).trim()) return `Empty brackets: put the blank's answer inside them (near "${near(i)}").`;
      open = -1;
    }
  }
  return open >= 0 ? `A [ is never closed with ] (near "${near(open)}").` : null;
}

// "Cloze (1)", or just the number for a format with no name.
function formatName(format: number): string {
  const label = QUESTION_FORMATS.find((f) => f.value === format)?.label;
  return label ? `${label} (${format})` : String(format);
}

const labelClass = 'flex flex-col gap-1';

const inputClass = 'rounded border border-gray-300 p-2';

const buttonClass = 'rounded border border-gray-300 px-4 py-2 hover:opacity-90 disabled:opacity-50';

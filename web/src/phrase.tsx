import { useMemo } from 'react';

/** 助詞・送り仮名・記号など、前の語につなげるもの */
const JOINS_PREVIOUS = /^([ぁ-んー、。…！？）」\s.]+|[化的性室])$/;
const OPENS_BRACKET = /[（「]$/;

function splitIntoPhrases(text: string): string[] {
  if (!('Segmenter' in Intl)) return [text];
  const phrases: string[] = [];
  for (const { segment } of new Intl.Segmenter('ja', { granularity: 'word' }).segment(text)) {
    const previous = phrases.at(-1);
    if (previous !== undefined && (JOINS_PREVIOUS.test(segment) || OPENS_BRACKET.test(previous))) {
      phrases[phrases.length - 1] = previous + segment;
    } else {
      phrases.push(segment);
    }
  }
  return phrases;
}

/** 単語の途中で改行しない日本語 */
export function Phrase({ children }: { children: string }) {
  const phrases = useMemo(() => splitIntoPhrases(children), [children]);
  return phrases.map((phrase, i) => (
    <span key={i}>
      <span className="phrase">{phrase}</span>
      {/\s$/.test(phrase) && ' '}
    </span>
  ));
}

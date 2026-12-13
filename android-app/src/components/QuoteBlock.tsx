import { useEffect, useState } from 'react';
import { QUOTES, pickQuoteIndex } from '../lib/quotes';

const ROTATE_MS = 30_000;

/** 今日一句：无边框、手写体、直接铺在背景上；30 秒随机换一句，点一下也能换 */
export function QuoteBlock() {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * QUOTES.length));

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      setIndex((current) => pickQuoteIndex(current));
    }, ROTATE_MS);
    return () => window.clearInterval(timer);
  }, []);

  const quote = QUOTES[index];

  return (
    <figure className="quote-block">
      <p
        key={index}
        className="quote-text"
        data-lang={quote.lang ?? 'zh'}
        title="换一句"
        onClick={() => setIndex((current) => pickQuoteIndex(current))}
      >
        {quote.text}
      </p>
      <figcaption className="quote-source">
        {quote.lang === 'en' ? '— ' : '—— '}
        {quote.source}
      </figcaption>
    </figure>
  );
}

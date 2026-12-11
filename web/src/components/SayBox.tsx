import { useLayoutEffect, useRef, useState } from 'react';
import { IconArrowUp, IconSpinner } from './Icons';
import './SayBox.css';

/**
 * A line to say something in, growing as it fills. `quick` emoji sit in it
 * until something is written, each sent with one tap.
 */
export function SayBox({
  placeholder,
  label,
  quick = [],
  onSend,
}: {
  placeholder: string;
  /** For screen readers: what it is for. */
  label: string;
  quick?: readonly string[];
  /** Resolves once sent; the box empties then. */
  onSend: (text: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const written = draft.trim().length > 0;

  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = '';
    if (element.scrollHeight > element.clientHeight) element.style.height = `${element.scrollHeight}px`;
  }, [draft]);

  const send = async (text: string) => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      await onSend(body);
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send that.');
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      style={{ flex: 1, minWidth: 0 }}
      onSubmit={(event) => {
        event.preventDefault();
        void send(draft);
      }}
    >
      <div className="say-box">
        <textarea
          ref={input}
          rows={1}
          value={draft}
          maxLength={2000}
          placeholder={placeholder}
          aria-label={label}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // With a real keyboard Enter sends; on a touch screen it is a new line.
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            if (window.matchMedia('(pointer: coarse)').matches) return;
            event.preventDefault();
            void send(draft);
          }}
        />
        {written || sending || quick.length === 0 ? (
          <button type="submit" className="say-send" disabled={sending || !written} aria-label="Send">
            {sending ? <IconSpinner size={17} /> : <IconArrowUp size={18} />}
          </button>
        ) : (
          quick.map((emoji) => (
            <button key={emoji} type="button" className="say-quick" onClick={() => void send(emoji)} aria-label={`Say ${emoji}`}>
              {emoji}
            </button>
          ))
        )}
      </div>
      {error && (
        <p className="say-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

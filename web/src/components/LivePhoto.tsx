import { useRef, useState, type RefObject } from 'react';

/**
 * The moving half of a Live Photo (or a Samsung or Pixel motion photo): a
 * "Live" button over the still. Pointing at it or pressing it plays the clip
 * once, in the still's place, and then the still comes back.
 */
export function LivePhoto({ url, still }: { url: string; still: RefObject<HTMLImageElement | null> }) {
  const video = useRef<HTMLVideoElement>(null);
  // Not fetched until asked for: most photos are only glanced at.
  const [frame, setFrame] = useState<React.CSSProperties | null>(null);
  const [playing, setPlaying] = useState(false);

  const play = () => {
    const image = still.current;
    if (!image || playing) return;
    setFrame({
      left: image.offsetLeft,
      top: image.offsetTop,
      width: image.offsetWidth,
      height: image.offsetHeight,
    });
    if (video.current) {
      video.current.currentTime = 0;
      void video.current.play().catch(() => {});
    }
  };

  const stop = () => {
    video.current?.pause();
    setPlaying(false);
  };

  return (
    <>
      {frame && (
        <video
          ref={video}
          className={`live-photo-clip${playing ? ' is-playing' : ''}`}
          style={frame}
          src={url}
          autoPlay
          muted
          playsInline
          onPlaying={() => setPlaying(true)}
          onEnded={() => setPlaying(false)}
        />
      )}
      <button
        type="button"
        className={`live-photo-button${playing ? ' is-playing' : ''}`}
        aria-label="Play Live Photo"
        // The photo under it pans, zooms and swipes on these.
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onPointerEnter={(event) => event.pointerType === 'mouse' && play()}
        onPointerLeave={(event) => event.pointerType === 'mouse' && stop()}
        onClick={(event) => {
          event.stopPropagation();
          play();
        }}
      >
        <span className="live-photo-mark" aria-hidden="true" />
        Live
      </button>
    </>
  );
}

import { useRef, useState } from 'react';

// The audio a PlayButton is playing now, so starting another one stops it.
let playingAudio: HTMLAudioElement | null = null;

// A round play button for an audio (the library list, a Shadowing question's audio); a second
// click stops it.
export function PlayButton({ src, label }: { src: string; label: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const toggle = (e: React.MouseEvent) => {
    e.preventDefault(); // the button sits inside the row's label: don't tick the checkbox
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    if (playingAudio && playingAudio !== audio) playingAudio.pause();
    playingAudio = audio;
    audio.currentTime = 0;
    void audio.play().catch((err) => console.error("Library: can't play the audio:", err));
  };
  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-label={`${playing ? 'Stop' : 'Play'} “${label}”`}
        title={playing ? 'Stop' : 'Play'}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-blue-600 p-0 text-blue-600 hover:bg-blue-50"
      >
        {playing ? (
          <svg viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor" aria-hidden="true">
            <rect x="2" y="1.5" width="3" height="9" />
            <rect x="7" y="1.5" width="3" height="9" />
          </svg>
        ) : (
          <svg viewBox="0 0 12 12" className="ml-0.5 h-3 w-3" fill="currentColor" aria-hidden="true">
            <path d="M2.5 1.2v9.6L10.5 6z" />
          </svg>
        )}
      </button>
      <audio
        ref={audioRef}
        src={src}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
    </>
  );
}

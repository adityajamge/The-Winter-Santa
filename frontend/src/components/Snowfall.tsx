import type { CSSProperties } from 'react';
import './snowfall.css';

const snowflakes = Array.from({ length: 52 }, (_, index) => {
  const foreground = index % 3 === 0;
  const duration = (foreground ? 7 : 12) + (index % 7);
  const phase = ((index * 17) % 47) / 47;

  return {
    left: `${1 + (index * 29) % 97}%`,
    opacity: foreground ? .9 : .65,
    animationDuration: `${duration}s`,
    animationDelay: `${-phase * duration}s`,
    '--snow-size': `${(foreground ? 3.5 : 1.5) + (index % 5) * .45}px`,
    '--snow-drift': `${(index % 7 - 3) * 8}px`,
    '--snow-sway': `${3 + (index % 4) * 2}px`,
    '--snow-sway-duration': `${2.7 + (index % 5) * .6}s`,
    '--snow-sway-delay': `${-(index % 11) * .4}s`,
  } as CSSProperties;
});

export function Snowfall({ count = 45, className = '' }: { count?: number; className?: string }) {
  return (
    <div className={['winter-snow', className].filter(Boolean).join(' ')} aria-hidden="true">
      {snowflakes.slice(0, count).map((flake) => <span className="winter-snowflake" key={flake.left} style={flake} />)}
    </div>
  );
}

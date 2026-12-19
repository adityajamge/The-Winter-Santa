import { useEffect, useState, type ReactNode } from 'react';
import './santa-thinking.css';

type Palette = Record<string, string>;
type Rect = { x: number; y: number; width: number; fill: string };

// Sprites are drawn as text so they can be edited like pixel art. "." is transparent.
const santaRows = [
  '........WW........',
  '.......WWWW.......',
  '......RRRRRR......',
  '.....RRRRRRRD.....',
  '....RRRRRRRRRD....',
  '...RRRRRRRRRRRD...',
  '..WWWWWWWWWWWWWW..',
  '..WWWWWWWWWWWWWW..',
  '...SSSSSSSSSSSS...',
  '...SSSSSSSSSSSS...',
  '...SPSSSKKSSSPS...',
  '..WWWSSSSSSSSWWW..',
  '..WWWWWWWWWWWWWW..',
  '..WWWWWWWWWWWWWW..',
  '...GWWWWWWWWWWG...',
  '...GWWWWWWWWWWG...',
  '....GWWWWWWWWG....',
  '.....GWWWWWWG.....',
  '......GWWWWG......',
];
const santaPalette: Palette = { R: '#d4152f', D: '#96101f', W: '#ffffff', G: '#cfd9ec', S: '#f7c9a3', P: '#f29a96', K: '#e29a74' };

const giftRows = ['..YY.YY..', '.Y..Y..Y.', '..YYYYY..', 'DDDDYDDDD', 'DDDDYDDDD', '.RRRYRRR.', '.RRRYRRR.', '.RRRYRRR.', '.DDDYDDD.'];
const giftPalette: Palette = { Y: '#ffcf3d', R: '#e5253b', D: '#a8132a' };
const starRows = ['....Y....', '....Y....', '...YYY...', 'YYYYYYYYY', '.YYYYYYY.', '..YYYYY..', '..YY.YY..', '.YY...YY.', '.Y.....Y.'];
const starPalette: Palette = { Y: '#ffd23f' };
const treeRows = ['....Y....', '...GGG...', '..GGRGG..', '...GGG...', '..GGGGG..', '.GGGRGGG.', 'GGGGGGGGG', '....T....', '....T....'];
const treePalette: Palette = { G: '#2e9b57', T: '#8a5a2b', R: '#e5253b', Y: '#ffd23f' };
const heartRows = ['.RRR.RRR.', 'RWRRRRRRR', 'RRRRRRRRR', 'RRRRRRRRR', '.RRRRRRR.', '..RRRRR..', '...RRR...', '....R....', '.........'];
const heartPalette: Palette = { R: '#ff4d6d', W: '#ffffff' };

function toRects(rows: string[], palette: Palette): Rect[] {
  const rects: Rect[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const color = row[x];
      let end = x;
      while (end + 1 < row.length && row[end + 1] === color) end++;
      if (palette[color]) rects.push({ x, y, width: end - x + 1, fill: palette[color] });
      x = end + 1;
    }
  });
  return rects;
}

const sprites = {
  santa: toRects(santaRows, santaPalette), gift: toRects(giftRows, giftPalette), star: toRects(starRows, starPalette),
  tree: toRects(treeRows, treePalette), heart: toRects(heartRows, heartPalette),
};

function PixelSprite({ rows, rects, size, className, children }: { rows: string[]; rects: Rect[]; size: number; className?: string; children?: ReactNode }) {
  const width = rows[0].length;
  return <svg className={className} viewBox={`0 0 ${width} ${rows.length}`} width={width * size} height={rows.length * size} shapeRendering="crispEdges" aria-hidden="true" focusable="false">
    {rects.map(({ x, y, width: runWidth, fill }) => <rect key={`${x}:${y}`} x={x} y={y} width={runWidth} height={1} fill={fill} />)}
    {children}
  </svg>;
}

const tips = [
  'Checking the nice list…',
  'Asking the elves for ideas…',
  'Keeping it within your budget…',
  'Wrapping up the best picks…',
];
const snow = Array.from({ length: 14 }, (_, index) => ({ left: `${(index * 37 + 6) % 97}%`, delay: `${-((index * 0.53) % 3.2).toFixed(2)}s`, duration: `${(2.6 + (index % 4) * 0.5).toFixed(1)}s` }));
const stars = [[8, 14], [22, 36], [38, 10], [55, 26], [68, 12], [82, 32], [92, 16], [14, 52], [76, 56]];

export function SantaThinking() {
  const [tip, setTip] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTip((current) => (current + 1) % tips.length), 2400);
    return () => window.clearInterval(timer);
  }, []);

  return <section className="workspace-card santa-thinking" aria-labelledby="santa-thinking-title">
    <div className="santa-stage" aria-hidden="true">
      {stars.map(([left, top]) => <i key={`${left}:${top}`} className="santa-star" style={{ left: `${left}%`, top: `${top}px`, animationDelay: `${-(left % 5) * 0.4}s` }} />)}
      {snow.map(({ left, delay, duration }, index) => <i key={index} className="santa-flake" style={{ left, animationDelay: delay, animationDuration: duration }} />)}
      <PixelSprite className="santa-tree santa-tree-left" rows={treeRows} rects={sprites.tree} size={6} />
      <PixelSprite className="santa-tree santa-tree-right" rows={treeRows} rects={sprites.tree} size={5} />
      <div className="santa-figure">
        <PixelSprite rows={santaRows} rects={sprites.santa} size={6}>
          <g className="santa-brow santa-brow-left"><rect x="6" y="8" width="2" height="1" fill="#ffffff" /></g>
          <g className="santa-brow santa-brow-right"><rect x="10" y="8" width="2" height="1" fill="#ffffff" /></g>
          <g className="santa-eyes"><rect x="6" y="9" width="2" height="2" fill="#1b2340" /><rect x="10" y="9" width="2" height="2" fill="#1b2340" /></g>
          <rect className="santa-mouth-a" x="8" y="13" width="2" height="1" fill="#b3243b" />
          <rect className="santa-mouth-b" x="8" y="13" width="2" height="2" fill="#b3243b" />
        </PixelSprite>
      </div>
      <div className="santa-bubble">
        <i className="santa-bubble-dot santa-bubble-dot-1" />
        <i className="santa-bubble-dot santa-bubble-dot-2" />
        <div className="santa-bubble-body">
          <PixelSprite className="santa-idea" rows={giftRows} rects={sprites.gift} size={4} />
          <PixelSprite className="santa-idea" rows={starRows} rects={sprites.star} size={4} />
          <PixelSprite className="santa-idea" rows={treeRows} rects={sprites.tree} size={4} />
          <PixelSprite className="santa-idea" rows={heartRows} rects={sprites.heart} size={4} />
        </div>
      </div>
      <div className="santa-ground" />
    </div>
    <div className="santa-copy">
      <h2 id="santa-thinking-title">Santa is thinking<span className="santa-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></h2>
      <p className="santa-tip" aria-hidden="true" key={tip}>{tips[tip]}</p>
      <div className="santa-progress" aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <i key={index} style={{ ['--i' as string]: index }} />)}</div>
      <span className="visually-hidden" role="status">Santa is thinking of gift ideas. This can take a few seconds.</span>
    </div>
  </section>;
}

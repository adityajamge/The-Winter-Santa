import { StrictMode, useEffect, useRef, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Heart, MessageSquare, Shuffle, SlidersHorizontal, Sparkles } from 'lucide-react';
import { ButtonLink } from '../components/Button';
import santaCap from '../assets/santa-cap.png';
import wrappedGift from '../assets/concierge-gift.jpg';
import mountains from '../assets/landing-depth-mountains.jpg';
import santaSleigh from '../assets/landing-santa-sleigh.webp';
import chalet from '../assets/landing-depth-chalet.webp';
import fir from '../assets/landing-depth-fir.webp';
import berries from '../assets/landing-depth-berries.webp';
import './landing.css';

const steps = [
  { title: 'Set the rules', detail: 'Create an exchange, set a gift budget and mark any pairs that should be kept apart.', icon: SlidersHorizontal },
  { title: 'Share a private wishlist', detail: 'Give your Santa a few hints about what you love and what you’d prefer to skip.', icon: Heart },
  { title: 'Draw in secret', detail: 'Each Santa sees their own recipient. If someone drops out, only the affected participants need an update.', icon: Shuffle },
];

const snowflakes = Array.from({ length: 45 }, (_, index) => {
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
  } as CSSProperties;
});

function LandingPage() {
  const hero = useRef<HTMLElement>(null);

  useEffect(() => {
    const scene = hero.current;
    if (!scene) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    let pointer: PointerEvent | undefined;
    let frame = 0;

    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

    const scheduleMotion = () => {
      if (frame || reducedMotion.matches) return;

      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const { left, top, bottom, width, height } = scene.getBoundingClientRect();
        if (bottom <= 0 || !width || !height) return;

        const x = pointer && finePointer.matches ? clamp(2 * (pointer.clientX - left) / width - 1, -1, 1) : 0;
        const y = pointer && finePointer.matches ? clamp(2 * (pointer.clientY - top) / height - 1, -1, 1) : 0;
        scene.style.setProperty('--scene-x', x.toFixed(3));
        scene.style.setProperty('--scene-y', y.toFixed(3));
        scene.style.setProperty('--scene-scroll', clamp(-top / height, 0, 1).toFixed(3));
      });
    };

    const movePointer = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      pointer = event;
      scheduleMotion();
    };
    const leaveScene = () => {
      pointer = undefined;
      scheduleMotion();
    };

    scene.addEventListener('pointermove', movePointer, { passive: true });
    scene.addEventListener('pointerleave', leaveScene);
    window.addEventListener('scroll', scheduleMotion, { passive: true });
    window.addEventListener('resize', scheduleMotion);
    reducedMotion.addEventListener('change', scheduleMotion);
    scheduleMotion();

    return () => {
      window.cancelAnimationFrame(frame);
      scene.removeEventListener('pointermove', movePointer);
      scene.removeEventListener('pointerleave', leaveScene);
      window.removeEventListener('scroll', scheduleMotion);
      window.removeEventListener('resize', scheduleMotion);
      reducedMotion.removeEventListener('change', scheduleMotion);
    };
  }, []);

  return (
    <>
      <a className="landing-skip" href="#main-content">Skip to content</a>
      <header className="landing-header">
        <div className="landing-container landing-header-inner">
          <a className="landing-brand" href="/" aria-label="The Winter Santa home">
            <img src={santaCap} alt="" width="53" height="42" />
            <span>The Winter Santa</span>
          </a>
          <nav className="landing-nav" aria-label="Main navigation">
            <a className="landing-nav-link" href="#how-it-works">How it works</a>
            <ButtonLink className="landing-button landing-button-outline" href="/dashboard">Dashboard <ArrowRight size={16} /></ButtonLink>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="landing-hero" ref={hero} aria-labelledby="landing-title">
          <div className="winter-scene" aria-hidden="true">
            <img className="winter-layer winter-mountains" src={mountains} alt="" width="1920" height="640" decoding="async" />
            <div className="winter-santa-flight">
              <img src={santaSleigh} alt="" width="840" height="280" decoding="async" />
            </div>
            <div className="winter-layer winter-chalet">
              <div className="winter-chimney-smoke">
                {Array.from({ length: 10 }, (_, index) => (
                  <span className="winter-smoke-wisp" key={index} style={{ animationDelay: `${(-index * 0.8).toFixed(1)}s` }} />
                ))}
              </div>
              <img className="winter-chalet-art" src={chalet} alt="" width="1100" height="733" fetchPriority="high" />
            </div>
            <img className="winter-layer winter-fir" src={fir} alt="" width="500" height="750" decoding="async" />
            <img className="winter-layer winter-berries" src={berries} alt="" width="650" height="217" decoding="async" />
            <div className="winter-snow">
              {snowflakes.map((flake) => <span className="winter-snowflake" key={flake.left} style={flake} />)}
            </div>
          </div>
          <div className="landing-container landing-intro">
            <h1 id="landing-title">Secret Santa,<span>sorted.</span></h1>
            <p>Bring friends in different cities together for a gift exchange. Set a budget, share private wishlists, and keep the draw a surprise.</p>
            <div className="landing-hero-actions">
              <ButtonLink className="landing-button landing-button-primary" href="/dashboard">Open the dashboard <ArrowRight size={20} /></ButtonLink>
              <ButtonLink className="landing-button landing-button-outline" href="#how-it-works">How it works</ButtonLink>
            </div>
            <p className="landing-preview-note">Sign in to create and manage your gift exchanges.</p>
          </div>
        </section>

        <section className="landing-container landing-steps" id="how-it-works" aria-labelledby="steps-title">
          <h2 id="steps-title">How it works</h2>
          <div className="landing-steps-grid">
            {steps.map(({ title, detail, icon: Icon }) => (
              <article className="landing-step" key={title}>
                <span className="landing-step-icon"><Icon size={23} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{detail}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-container landing-extra" aria-labelledby="gifts-title">
          <div className="landing-gift-card">
            <div className="landing-gift-copy">
              <h2 id="gifts-title">Find a gift that feels personal</h2>
              <ul>
                <li><Sparkles size={19} aria-hidden="true" /><span><strong>AI Gift Concierge</strong> suggests ideas based on the recipient’s interests and the exchange budget.</span></li>
                <li><MessageSquare size={19} aria-hidden="true" /><span><strong>Anonymous Santa Chat</strong> gives you a way to ask for a hint while keeping your identity secret.</span></li>
              </ul>
              <ButtonLink className="landing-text-link" href="/dashboard#concierge-title">Explore the gift tools <ArrowRight size={17} /></ButtonLink>
            </div>
            <img src={wrappedGift} width="580" height="580" alt="" loading="lazy" />
          </div>
        </section>
      </main>

      <footer className="landing-container landing-footer">
        <a className="landing-brand" href="/" aria-label="The Winter Santa home"><img src={santaCap} alt="" width="44" height="35" /><span>The Winter Santa</span></a>
        <ButtonLink className="landing-text-link" href="/dashboard">Dashboard <ArrowRight size={16} /></ButtonLink>
      </footer>
    </>
  );
}

const root = document.getElementById('root');

if (!root) throw new Error('The landing page root element is missing.');

createRoot(root).render(<StrictMode><LandingPage /></StrictMode>);

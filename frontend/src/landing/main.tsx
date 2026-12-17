import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Heart, MessageSquare, Shuffle, SlidersHorizontal, Sparkles } from 'lucide-react';
import santaCap from '../assets/santa-cap.png';
import wrappedGift from '../assets/concierge-gift.jpg';
import './landing.css';

const steps = [
  { title: 'Set the rules', detail: 'Create an exchange, set a gift budget and mark any pairs that should be kept apart.', icon: SlidersHorizontal },
  { title: 'Share a private wishlist', detail: 'Give your Santa a few hints about what you love and what you’d prefer to skip.', icon: Heart },
  { title: 'Draw in secret', detail: 'Each Santa sees their own recipient. If someone drops out, only the affected participants need an update.', icon: Shuffle },
];

function LandingPage() {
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
            <a className="landing-button landing-button-outline" href="/dashboard">Dashboard <ArrowRight size={16} /></a>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-container landing-intro">
            <h1 id="landing-title">Secret Santa,<span>sorted.</span></h1>
            <p>Bring friends in different cities together for a gift exchange. Set a budget, share private wishlists, and keep the draw a surprise.</p>
            <div className="landing-hero-actions">
              <a className="landing-button landing-button-primary" href="/dashboard">Open the dashboard <ArrowRight size={20} /></a>
              <a className="landing-button landing-button-outline" href="#how-it-works">How it works</a>
            </div>
            <p className="landing-preview-note">Explore the dashboard with sample exchanges.</p>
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
              <a className="landing-text-link" href="/dashboard#concierge-title">Explore the gift tools <ArrowRight size={17} /></a>
            </div>
            <img src={wrappedGift} width="580" height="580" alt="" loading="lazy" />
          </div>
        </section>
      </main>

      <footer className="landing-container landing-footer">
        <a className="landing-brand" href="/" aria-label="The Winter Santa home"><img src={santaCap} alt="" width="44" height="35" /><span>The Winter Santa</span></a>
        <a className="landing-text-link" href="/dashboard">Dashboard <ArrowRight size={16} /></a>
      </footer>
    </>
  );
}

const root = document.getElementById('root');

if (!root) throw new Error('The landing page root element is missing.');

createRoot(root).render(<StrictMode><LandingPage /></StrictMode>);

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, Coins, Gift, Heart, LayoutGrid, Sparkles, SquarePen, Target } from 'lucide-react';
import { wishlistLimits } from '../../../backend/src/exchanges-contract';
import { giftConciergeLimits, giftInterests, type GiftIdea, type GiftResponse } from '../../../backend/src/concierge-contract';
import { Button } from '../components/Button';
import { EventsApiError, loadRecipient, loadWishlist, requestGiftIdeas, saveWishlist } from './events-api';
import { formatBudget, giftIdeas, type Exchange } from './model';
import { SantaThinking } from './SantaThinking';
import robot from '../assets/concierge-robot.jpg';
import './concierge.css';

const contextLimit = giftConciergeLimits.context;
// Even instant (cached) answers show Santa for a moment, so the page never seems to ignore a tap.
const minimumThinkingMs = 1800;
const steps = [
  { icon: Target, title: 'Share details', description: 'Choose interests, set a budget, and add some context.' },
  { icon: Sparkles, title: 'Get gift suggestions', description: 'Explore thoughtful gift ideas for your recipient.' },
  { icon: Heart, title: 'Save to wishlist', description: 'Add your favourite ideas to your own exchange wishlist.' },
];

function findSampleIdeas(category: string, budget: number, context: string) {
  const terms = [...new Set(context.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])];
  const relevance = (idea: typeof giftIdeas[number]) => {
    const words = new Set(`${idea.name} ${idea.category} ${idea.detail}`.toLowerCase().match(/[a-z0-9]{3,}/g));
    return terms.filter((term) => words.has(term)).length;
  };
  return giftIdeas.filter((idea) => idea.price <= budget && (!category || idea.category === category))
    .sort((a, b) => relevance(b) - relevance(a)).slice(0, giftConciergeLimits.ideas);
}

export type RecipientGiftContext = { eventId: string; assignmentVersion: number; budget: number; interests: string; preferences: string; avoid: string };
type ConciergeProps = { budget: number; events: Exchange[]; eventsLoading: boolean; signedIn: boolean; recipientContext?: RecipientGiftContext; onRecipientUnavailable?: () => void };

export function ConciergePage({ budget, events, eventsLoading, signedIn, recipientContext, onRecipientUnavailable }: ConciergeProps) {
  const [context, setContext] = useState(() => recipientContext ? [
    recipientContext.interests && `Interests: ${recipientContext.interests}`,
    recipientContext.avoid && `Avoid: ${recipientContext.avoid}`,
    recipientContext.preferences && `Preferences: ${recipientContext.preferences}`,
  ].filter(Boolean).join('. ').slice(0, contextLimit) : '');
  const [results, setResults] = useState<GiftIdea[]>();
  const [source, setSource] = useState<GiftResponse['source'] | 'sample'>('sample');
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState('');
  const [eventId, setEventId] = useState('');
  const [saving, setSaving] = useState<string>();
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Record<string, string[]>>({});
  const pending = useRef(false);
  const output = useRef<HTMLDivElement>(null);
  const eligibleEvents = events.filter((event) => event.status === 'active' || event.status === 'scheduled');
  const selectedEvent = eligibleEvents.find((event) => event.id === eventId) ?? eligibleEvents[0];

  useEffect(() => {
    // The form is tall on phones, so bring Santa (and then the results) into view.
    if (!generating) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    output.current?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }, [generating]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    const input = { category: String(fields.get('category')), budget: Number(fields.get('budget')), context };
    setGenerationError('');
    setFeedback('');
    setError('');
    const started = Date.now();
    const finishThinking = () => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, minimumThinkingMs - (Date.now() - started))));

    pending.current = true;
    setGenerating(true);
    setResults(undefined);
    if (!signedIn) {
      await finishThinking();
      setSource('sample');
      setResults(findSampleIdeas(input.category, input.budget, input.context));
      pending.current = false;
      setGenerating(false);
      return;
    }
    try {
      if (recipientContext) {
        try {
          const current = await loadRecipient(recipientContext.eventId, new AbortController().signal);
          if ((current.recipientChange?.version ?? 0) > recipientContext.assignmentVersion) { onRecipientUnavailable?.(); return; }
        } catch (failure) {
          if (failure instanceof EventsApiError && (failure.status === 404 || failure.status === 409)) onRecipientUnavailable?.();
          else setError('Could not verify your current assignment. Try again.');
          return;
        }
      }
      const response = await requestGiftIdeas(input);
      await finishThinking();
      setResults(response.ideas);
      setSource(response.source);
    } catch (failure) {
      await finishThinking();
      setGenerationError(failure instanceof Error ? failure.message : 'AI gift ideas are temporarily unavailable.');
      setSource('sample');
      setResults(findSampleIdeas(input.category, input.budget, input.context));
    } finally {
      pending.current = false;
      setGenerating(false);
    }
  }

  async function addToWishlist(idea: GiftIdea) {
    if (!selectedEvent || pending.current) return;
    const id = selectedEvent.id;
    pending.current = true;
    setSaving(idea.name);
    setError('');
    setFeedback('');
    try {
      const wishlist = await loadWishlist(id, new AbortController().signal);
      if (!wishlist.canEdit) throw new Error('This wishlist is read-only. Choose another event.');
      const alreadyAdded = wishlist.items.some((item) => item.name.toLowerCase() === idea.name.toLowerCase());
      if (!alreadyAdded) {
        if (wishlist.items.length >= wishlistLimits.items) throw new Error('Your selected wishlist is full.');
        await saveWishlist(id, wishlist.revision, {
          preferences: wishlist.preferences,
          interests: wishlist.interests,
          avoid: wishlist.avoid,
          items: [...wishlist.items, { id: crypto.randomUUID(), name: idea.name, description: idea.detail, estimatedPrice: idea.price, preference: 'medium' }],
        });
      }
      setSaved((current) => ({ ...current, [id]: [...(current[id] ?? []), idea.name] }));
      setFeedback(alreadyAdded ? `${idea.name} is already in your wishlist.` : `${idea.name} was added to your wishlist.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save this gift idea. Try again.');
    } finally {
      pending.current = false;
      setSaving(undefined);
    }
  }

  return (
    <section className="workspace-page concierge-page content-width" aria-labelledby="concierge-heading">
      <header className="workspace-header concierge-page-header">
        <div>
          <h1 id="concierge-heading"><Sparkles aria-hidden="true" /> AI Gift Concierge</h1>
          <p>Get personalized gift ideas based on your recipient’s interests, occasion, and budget.</p>
        </div>
      </header>

      <div className="concierge-layout">
        <section className="workspace-card concierge-form-card" aria-labelledby="gift-form-heading">
          <header className="concierge-form-heading">
            <span className="concierge-feature-icon"><Gift aria-hidden="true" /></span>
            <div><h2 id="gift-form-heading">Find the Perfect Gift</h2><p>Tell us a bit about the recipient and we’ll suggest thoughtful gift ideas for your exchange.</p></div>
          </header>
          <form className="concierge-form" onSubmit={submit} aria-busy={generating}>
            <div className="concierge-field-grid">
              <label className="concierge-field">Recipient’s interests
                <span className="concierge-input-shell">
                  <span className="concierge-input-icon"><LayoutGrid size={23} aria-hidden="true" /></span>
                  <select name="category" defaultValue="" disabled={generating}><option value="">All interests</option>{giftInterests.map((category) => <option key={category}>{category}</option>)}</select>
                  <ChevronDown className="concierge-select-arrow" size={20} aria-hidden="true" />
                </span>
              </label>
              <label className="concierge-field">Maximum budget (₹)
                <span className="concierge-input-shell">
                  <span className="concierge-input-icon"><Coins size={23} aria-hidden="true" /></span>
                  <input name="budget" type="number" min={1} max={giftConciergeLimits.budget} step={1} defaultValue={Math.min(recipientContext?.budget ?? budget, giftConciergeLimits.budget)} disabled={generating} required />
                </span>
              </label>
            </div>
            <label className="concierge-field">
              <span className="concierge-context-label"><SquarePen size={19} aria-hidden="true" /> Additional context <span>(optional)</span></span>
              <span className="concierge-textarea-shell">
                <textarea name="context" rows={3} maxLength={contextLimit} value={context} disabled={generating} onChange={(event) => setContext(event.target.value)} placeholder="e.g. College friend, loves gaming and tech, something useful..." aria-describedby="concierge-character-count" />
                <span className="concierge-character-count" id="concierge-character-count">{context.length} / {contextLimit}</span>
              </span>
            </label>
            <div className="concierge-generate-area">
              {recipientContext && <p className="concierge-usage-hint">Review the selected recipient preferences before sharing this context with the AI provider.</p>}
              <Button type="submit" className="button button-primary concierge-generate" disabled={Boolean(saving)} loading={generating} loadingLabel="Generating gift ideas"><Sparkles aria-hidden="true" /> Get Gift Ideas</Button>
              {signedIn && <p className="concierge-usage-hint">Up to {giftConciergeLimits.perUserPerDay} new AI requests daily · Repeat requests reuse saved ideas</p>}
              {generating && <span className="visually-hidden" role="status">Finding gift ideas…</span>}
            </div>
          </form>
        </section>

        <aside className="workspace-card concierge-guide" aria-labelledby="concierge-guide-title">
          <img className="concierge-mascot" src={robot} alt="A cheerful Santa robot holding a Christmas gift" width={1200} height={533} />
          <h2 id="concierge-guide-title">How It Works</h2>
          <ol className="concierge-steps">
            {steps.map(({ icon: Icon, title, description }) => <li key={title}><span className="concierge-feature-icon"><Icon aria-hidden="true" /></span><div><h3>{title}</h3><p>{description}</p></div></li>)}
          </ol>
        </aside>
      </div>

 {(generating || results) && <div className="concierge-output" ref={output}>
      {generating && <SantaThinking />}
      {!generating && results && <section className="workspace-card concierge-results data-reveal" aria-labelledby="concierge-results-heading" aria-live="polite">
        <header><h2 id="concierge-results-heading"><Gift aria-hidden="true" /> Your Gift Ideas</h2><p>{source === 'sample' ? 'Sample recommendations from our gift catalog.' : source === 'cache' ? 'Previously generated with Groq. No new AI request was used.' : 'Generated by GPT-OSS 20B on Groq. Prices are estimates.'}</p></header>
        {generationError && <p role="alert" className="form-error">{generationError}</p>}
        {results.length === 0 ? <p className="concierge-no-results">No gift ideas match these filters. Try a different interest or increase your budget.</p> : <>
          {signedIn && <div className="concierge-save-target">
            {selectedEvent ? <label className="concierge-field">Save to my wishlist for<select value={selectedEvent.id} disabled={Boolean(saving)} onChange={(event) => { setEventId(event.target.value); setFeedback(''); setError(''); }}>{eligibleEvents.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}</select></label> : <p>{eventsLoading ? 'Loading your exchanges…' : 'Join or create an exchange to save gifts to your wishlist.'}</p>}
          </div>}
          <ul className="concierge-results-list">
            {results.map((idea) => {
              const added = selectedEvent && saved[selectedEvent.id]?.includes(idea.name);
              return <li key={idea.name}>
                <span className="concierge-feature-icon"><Gift aria-hidden="true" /></span>
                <div className="concierge-result-copy"><h3>{idea.name}</h3><p>{idea.detail}</p><strong>≈ {formatBudget(idea.price)}</strong></div>
                {signedIn && selectedEvent && <Button className="button button-secondary concierge-save" loading={saving === idea.name} loadingLabel="Saving gift to wishlist" disabled={Boolean(added) || Boolean(saving)} onClick={() => void addToWishlist(idea)}>{added ? <Check size={18} aria-hidden="true" /> : <Heart size={18} aria-hidden="true" />}{added ? 'Saved' : 'Save to wishlist'}</Button>}
              </li>;
            })}
          </ul>
        </>}
        {feedback && <p role="status" className="concierge-save-feedback">{feedback}</p>}
        {error && <p role="alert" className="form-error">{error}</p>}
      </section>}
      </div>}
    </section>
  );
}

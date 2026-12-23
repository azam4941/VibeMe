import React, { useEffect, useRef } from 'react';
import { Lock } from 'lucide-react';
import './WelcomeCelebration.css';

/*
 * The full-screen welcome shown once, right after a brand-new account saves its profile.
 *   variant "queen": women use Vibloom for free. A gold crown shines in the middle of the screen and its light
 *                    floods the whole page.
 *   variant "subscribe": everyone else has to subscribe to see every detail (see utils/subscription.js). The wording
 *                    is gender-neutral on purpose: it is shown to men and to non-binary people alike.
 * Which one a person gets is decided by `welcomeKind` in utils/subscription.js, not here.
 */

// Sparkles around the crown: [x px, y px from the crown's centre, size px, delay s].
// They stay within about 170px sideways and 80px below, so they never reach the text card or leave a phone screen.
const SPARKS = [
  [-150, -95, 11, 0.0], [140, -110, 13, 0.6], [-95, -60, 8, 1.1], [100, -50, 9, 0.3],
  [-165, -10, 7, 1.7], [165, 0, 8, 0.9], [-120, 40, 11, 1.4], [125, 45, 7, 0.2],
  [-20, -125, 8, 1.9], [45, -85, 6, 0.5], [-55, -95, 6, 2.2], [160, 65, 10, 1.2],
  [-150, 75, 8, 0.8], [85, 78, 9, 1.6],
];

/** A hand-drawn gold crown. `shine` adds a light streak that sweeps across it. */
function Crown({ shine }) {
  return (
    <svg className="wc-crown-svg" viewBox="0 0 120 100" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="wc-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFF6C2" />
          <stop offset="0.35" stopColor="#FFD84F" />
          <stop offset="0.75" stopColor="#F2A21E" />
          <stop offset="1" stopColor="#C9780F" />
        </linearGradient>
        <linearGradient id="wc-gold-band" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFD84F" />
          <stop offset="1" stopColor="#B86A0C" />
        </linearGradient>
        <radialGradient id="wc-gem" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#FFC2D4" />
          <stop offset="0.45" stopColor="#E23D6D" />
          <stop offset="1" stopColor="#7E0F3A" />
        </radialGradient>
        <linearGradient id="wc-streak" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.95" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id="wc-crown-clip">
          <path d="M16 80 L10 32 L36 56 L60 14 L84 56 L110 32 L104 80 Z" />
          <rect x="14" y="78" width="92" height="16" rx="4" />
          <circle cx="10" cy="30" r="6" />
          <circle cx="60" cy="11" r="6" />
          <circle cx="110" cy="30" r="6" />
        </clipPath>
      </defs>

      <path d="M16 80 L10 32 L36 56 L60 14 L84 56 L110 32 L104 80 Z" fill="url(#wc-gold)" stroke="#FFF1A8" strokeWidth="1.2" strokeLinejoin="round" />
      <rect x="14" y="78" width="92" height="16" rx="4" fill="url(#wc-gold-band)" stroke="#FFF1A8" strokeWidth="1" />
      <circle cx="10" cy="30" r="6" fill="url(#wc-gold)" />
      <circle cx="60" cy="11" r="6" fill="url(#wc-gold)" />
      <circle cx="110" cy="30" r="6" fill="url(#wc-gold)" />
      <circle cx="60" cy="64" r="7" fill="url(#wc-gem)" stroke="#FFE9A0" strokeWidth="1" />
      <circle cx="34" cy="66" r="4.2" fill="url(#wc-gem)" stroke="#FFE9A0" strokeWidth="0.8" />
      <circle cx="86" cy="66" r="4.2" fill="url(#wc-gem)" stroke="#FFE9A0" strokeWidth="0.8" />
      <circle cx="30" cy="86" r="2.2" fill="#FFF6C2" />
      <circle cx="60" cy="86" r="2.2" fill="#FFF6C2" />
      <circle cx="90" cy="86" r="2.2" fill="#FFF6C2" />

      {shine && (
        <g clipPath="url(#wc-crown-clip)">
          <rect className="wc-streak" x="-30" y="-10" width="26" height="120" fill="url(#wc-streak)" />
        </g>
      )}
    </svg>
  );
}

export default function WelcomeCelebration({ variant, name, onContinue, onSubscribe }) {
  const isQueen = variant === 'queen';
  const primaryRef = useRef(null);

  // Keyboard users land on the main button...
  useEffect(() => { primaryRef.current?.focus(); }, []);

  // ...and Escape dismisses the screen, the same as the secondary choice.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onContinue(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onContinue]);

  return (
    <div
      className={`wc-overlay ${isQueen ? 'wc-queen' : 'wc-subscribe'}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="wc-title"
      aria-describedby="wc-text"
    >
      {/* One soft flash of light across the whole screen as the crown appears. */}
      {isQueen && <div className="wc-flash" aria-hidden="true" />}

      <div className="wc-content">
        <div className="wc-stage">
          {isQueen && (
            <>
              {/* All of this light is centred on the crown, so it follows the crown on any screen size. */}
              <div className="wc-floodlight" aria-hidden="true" />
              <div className="wc-rays" aria-hidden="true" />
              <div className="wc-halo" aria-hidden="true" />
            </>
          )}
          <div className="wc-crown">
            <Crown shine={isQueen} />
            {!isQueen && <span className="wc-lock" aria-hidden="true"><Lock size={16} /></span>}
          </div>
          {isQueen && SPARKS.map(([x, y, size, delay], i) => (
            <span
              key={i}
              className="wc-spark"
              aria-hidden="true"
              style={{ left: `calc(50% + ${x}px)`, top: `calc(50% + ${y}px)`, width: size, height: size, animationDelay: `${delay}s` }}
            />
          ))}
        </div>

        <div className="wc-card">
          <p className="wc-eyebrow">{name ? `Welcome, ${name}` : 'Welcome to Vibloom'}</p>
          <h1 id="wc-title" className="wc-title">{isQueen ? 'You are the Queen' : 'Your crown is waiting'}</h1>
          {isQueen ? (
            <p id="wc-text" className="wc-text">
              Vibloom is free for you. Log in whenever you like and see every profile, like, match and chat without buying a subscription.
            </p>
          ) : (
            <p id="wc-text" className="wc-text">
              Subscribe to unlock clear photos, names, who likes you, matches and chat. Until then, profiles stay blurred.
            </p>
          )}

          {isQueen ? (
            <button ref={primaryRef} type="button" className="btn btn-block btn-lg wc-btn-gold" onClick={onContinue}>
              Start exploring
            </button>
          ) : (
            <>
              <button ref={primaryRef} type="button" className="btn btn-primary btn-block btn-lg" onClick={onSubscribe}>
                Unlock Vibloom
              </button>
              <button type="button" className="btn btn-outline btn-block wc-btn-later" onClick={onContinue}>
                Browse for now
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

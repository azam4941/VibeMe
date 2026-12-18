import React from 'react';
import { Check } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import './ThemePicker.css';

/**
 * Lets the user pick one of the colour themes.
 *  - variant="dots": three tiny swatches, for tight spots (the welcome screen corner)
 *  - variant="cards": full cards with a name and a one-line description (profile page)
 */
const ThemePicker = ({ variant = 'cards' }) => {
  const { themeId, setTheme, themes } = useTheme();

  if (variant === 'dots') {
    return (
      <div className="tp-dots" role="radiogroup" aria-label="Choose a colour theme">
        {themes.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={themeId === t.id}
            aria-label={t.name}
            title={t.name}
            className={`tp-dot ${themeId === t.id ? 'on' : ''}`}
            style={{ background: `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[1]})` }}
            onClick={() => setTheme(t.id)}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="tp-cards" role="radiogroup" aria-label="Choose a colour theme">
      {themes.map((t) => (
        <button
          key={t.id}
          type="button"
          role="radio"
          aria-checked={themeId === t.id}
          className={`tp-card ${themeId === t.id ? 'on' : ''}`}
          onClick={() => setTheme(t.id)}
        >
          <span className="tp-preview" style={{ background: t.swatch[2] }}>
            <span className="tp-preview-bar" style={{ background: `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[1]})` }} />
            <span className="tp-preview-chip" style={{ background: t.swatch[1] }} />
          </span>
          <span className="tp-name">{t.name}</span>
          <span className="tp-blurb">{t.blurb}</span>
          {themeId === t.id && <span className="tp-check"><Check size={14} /></span>}
        </button>
      ))}
    </div>
  );
};

export default ThemePicker;

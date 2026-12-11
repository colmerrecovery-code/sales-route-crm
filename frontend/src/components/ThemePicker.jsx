import { useState } from 'react';

/**
 * Screen colours: dark, light, or match the phone. The choice is kept on this
 * phone or computer (public/theme.js applies it before the page draws).
 */
export const THEMES = [
  ['light', 'Light', 'Dark text on white. Easiest to read in daylight.'],
  ['dark', 'Dark', 'Light text on navy. Gentler at night.'],
  ['auto', 'Match my phone', 'Light by day, dark at night, if your phone’s Appearance is set to Automatic.'],
];

const current = () => (window.gmTheme ? window.gmTheme.get() : 'dark');

export function useTheme() {
  const [theme, setTheme] = useState(current);
  const choose = (t) => { window.gmTheme?.set(t); setTheme(t); };
  return [theme, choose];
}

export default function ThemePicker() {
  const [theme, choose] = useTheme();
  return (
    <div className="theme-pick" role="radiogroup" aria-label="Screen colours">
      {THEMES.map(([id, label, hint]) => (
        <button key={id} type="button" role="radio" aria-checked={theme === id}
          className={theme === id ? 'on' : ''} onClick={() => choose(id)}>
          <span className={`swatch ${id}`} />
          <span>{label}<small>{hint}</small></span>
        </button>
      ))}
    </div>
  );
}

/** A compact version for the side menu on a computer. */
export function ThemeSelect() {
  const [theme, choose] = useTheme();
  return (
    <label style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
      Screen colours{' '}
      <select value={theme} onChange={(e) => choose(e.target.value)} style={{ fontSize: 12, padding: '2px 4px' }}>
        {THEMES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  );
}

/**
 * The look-and-feel options. The actual colours live in src/theme.css, keyed by data-theme.
 * `swatch` is only used by the picker to draw a preview; `chrome` is the browser/status-bar colour.
 */
export const THEMES = [
  {
    id: 'rose',
    name: 'Rose Petal',
    blurb: 'Warm plum and rose pink',
    swatch: ['#D9275F', '#F4527F', '#35192F'],
    chrome: '#1A0A17',
  },
  {
    id: 'sunset',
    name: 'Sunset Glow',
    blurb: 'Coral, peach and golden hour',
    swatch: ['#D8472A', '#EA6A35', '#3B1E16'],
    chrome: '#1C0D0A',
  },
  {
    id: 'dusk',
    name: 'Lavender Dusk',
    blurb: 'Soft violet drifting into pink',
    swatch: ['#7C4DE8', '#E75FB0', '#2B1B5A'],
    chrome: '#130B2B',
  },
];

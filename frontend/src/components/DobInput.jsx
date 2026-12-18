import React, { useRef, useState } from 'react';
import { evaluateDob } from '../utils/profile';
import './DobInput.css';

/** Split a stored YYYY-MM-DD value into the three text boxes. */
function splitValue(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  return m ? { d: m[3], m: m[2], y: m[1] } : { d: '', m: '', y: '' };
}

/**
 * Date-of-birth entry without a calendar popup: three number boxes (DD / MM / YYYY)
 * that jump to the next box on their own. Calls onChange(isoDate | '', status) on every edit.
 */
const DobInput = ({ value, onChange, hasError, labelledBy }) => {
  const [parts, setParts] = useState(() => splitValue(value));
  const dayRef = useRef(null);
  const monthRef = useRef(null);
  const yearRef = useRef(null);

  const update = (key, raw, advanceTo) => {
    let digits = raw.replace(/\D/g, '');
    const max = key === 'y' ? 4 : 2;
    digits = digits.slice(0, max);

    // A lone "5" can only be 05 for a day, and a lone "3" only 03 for a month, so fill it in and move on.
    if (key === 'd' && digits.length === 1 && Number(digits) > 3) digits = `0${digits}`;
    if (key === 'm' && digits.length === 1 && Number(digits) > 1) digits = `0${digits}`;

    const next = { ...parts, [key]: digits };
    setParts(next);
    const { status, iso } = evaluateDob(next);
    onChange(iso, status);

    if (digits.length === max && advanceTo) advanceTo.current?.focus();
  };

  const onKeyDown = (e, key, backTo) => {
    if (e.key === 'Backspace' && !parts[key] && backTo) {
      e.preventDefault();
      backTo.current?.focus();
    }
  };

  const boxProps = {
    type: 'text',
    inputMode: 'numeric',
    pattern: '[0-9]*',
    onFocus: (e) => e.target.select(),
  };

  return (
    <div className="dob-row" role="group" aria-labelledby={labelledBy}>
      <label className="dob-field">
        <span className="dob-cap">Day</span>
        <input
          {...boxProps}
          ref={dayRef}
          className={`dob-box ${hasError ? 'dob-error' : ''}`}
          placeholder="DD"
          autoComplete="bday-day"
          value={parts.d}
          onChange={(e) => update('d', e.target.value, monthRef)}
          onKeyDown={(e) => onKeyDown(e, 'd', null)}
        />
      </label>
      <label className="dob-field">
        <span className="dob-cap">Month</span>
        <input
          {...boxProps}
          ref={monthRef}
          className={`dob-box ${hasError ? 'dob-error' : ''}`}
          placeholder="MM"
          autoComplete="bday-month"
          value={parts.m}
          onChange={(e) => update('m', e.target.value, yearRef)}
          onKeyDown={(e) => onKeyDown(e, 'm', dayRef)}
        />
      </label>
      <label className="dob-field dob-field-year">
        <span className="dob-cap">Year</span>
        <input
          {...boxProps}
          ref={yearRef}
          className={`dob-box ${hasError ? 'dob-error' : ''}`}
          placeholder="YYYY"
          autoComplete="bday-year"
          value={parts.y}
          onChange={(e) => update('y', e.target.value, null)}
          onKeyDown={(e) => onKeyDown(e, 'y', monthRef)}
        />
      </label>
    </div>
  );
};

export default DobInput;

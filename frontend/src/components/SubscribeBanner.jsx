import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock } from 'lucide-react';
import './SubscribeBanner.css';

/** The strip shown on the locked screens (Discover, Matches): says what is locked and takes the person to the paywall. */
const SubscribeBanner = ({ title, text }) => {
  const navigate = useNavigate();
  return (
    <div className="lock-banner" role="status">
      <div className="lock-banner-icon"><Lock size={18} /></div>
      <div className="lock-banner-text">
        <b>{title}</b>
        {text && <span>{text}</span>}
      </div>
      <button className="btn btn-primary btn-sm" onClick={() => navigate('/subscribe')}>Subscribe</button>
    </div>
  );
};

export default SubscribeBanner;

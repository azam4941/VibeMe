import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { Bell, SlidersHorizontal, X, Heart, RefreshCw, MessageCircle, Lock, MapPin } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAlert } from '../context/AlertContext';
import SwipeCard from '../components/SwipeCard';
import SubscribeBanner from '../components/SubscribeBanner';
import api from '../services/api';
import {
  getApproxPosition, locationPermission, isLocationOptedOut, setLocationOptOut,
  isLocationPromptDismissed, dismissLocationPrompt,
} from '../services/location';
import { GOAL_OPTIONS, MIN_AGE, MAX_AGE, getInitials } from '../utils/profile';
import { hasFullAccess } from '../utils/subscription';
import './DiscoverDeck.css';

const DEFAULT_FILTERS = { minAge: MIN_AGE, maxAge: MAX_AGE, city: '', lookingFor: '' };

const DiscoverPage = () => {
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();
  const { showAlert } = useAlert();

  const [deck, setDeck] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exhausted, setExhausted] = useState(false);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [draft, setDraft] = useState(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [match, setMatch] = useState(null);
  const [exitDir, setExitDir] = useState(0);
  const [canAskLocation, setCanAskLocation] = useState(false); // the phone can still show its location permission prompt
  const [nearby, setNearby] = useState(true); // the server sorted this deck nearest-first (it knows where we are)
  const [locating, setLocating] = useState(false);

  const seenRef = useRef(new Set()); // ids already put in the deck this session
  const fetchingRef = useRef(false);
  const requestSeq = useRef(0);
  const filtersRef = useRef(DEFAULT_FILTERS);
  const nearbyRef = useRef(false);
  const refreshUserRef = useRef(refreshUser);
  const userId = user?._id;

  useEffect(() => { refreshUserRef.current = refreshUser; });

  const fetchDeck = useCallback(async (activeFilters, { reset = false } = {}) => {
    if (fetchingRef.current && !reset) return;
    fetchingRef.current = true;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError('');
    try {
      const data = await api.discover({ ...activeFilters, limit: 15 });
      if (seq !== requestSeq.current) return; // a newer request superseded this one
      nearbyRef.current = !!data.nearby;
      setNearby(!!data.nearby);
      const fresh = (data.users || []).filter((u) => !seenRef.current.has(u._id));
      fresh.forEach((u) => seenRef.current.add(u._id));
      setDeck((prev) => (reset ? fresh : [...prev, ...fresh]));
      setExhausted(fresh.length === 0);
    } catch (err) {
      if (seq === requestSeq.current) setError(err.message || 'Could not load profiles');
    } finally {
      if (seq === requestSeq.current) {
        fetchingRef.current = false;
        setLoading(false);
      }
    }
  }, []);

  // (Re)load the deck whenever the filters change.
  useEffect(() => {
    filtersRef.current = filters;
    seenRef.current = new Set();
    setDeck([]);
    setExhausted(false);
    fetchDeck(filters, { reset: true });
  }, [filters, fetchDeck]);

  // Start over with the current filters, e.g. after the server learned where we are and can sort by distance.
  const reloadDeck = useCallback(() => {
    seenRef.current = new Set();
    setDeck([]);
    setExhausted(false);
    fetchDeck(filtersRef.current, { reset: true });
  }, [fetchDeck]);

  // Nearby people come first once the server knows roughly where we are.
  // - Permission already granted (and not switched off in Profile): quietly send a fresh position.
  // - Not asked yet: remember that, so the banner below can offer it.
  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    (async () => {
      const permission = await locationPermission();
      if (cancelled) return;
      if (permission === 'prompt' && !isLocationOptedOut(userId) && !isLocationPromptDismissed(userId)) {
        setCanAskLocation(true);
        return;
      }
      if (permission !== 'granted' || isLocationOptedOut(userId)) return;
      const pos = await getApproxPosition({ ask: false });
      if (!pos || cancelled) return;
      try {
        const res = await api.updateLocation(pos.latitude, pos.longitude);
        if (res?.updated) {
          refreshUserRef.current(); // so Profile shows that the location is on
          // The first deck may have been sorted without a position: load it again now that we have one.
          if (!cancelled && !nearbyRef.current) reloadDeck();
        }
      } catch { /* not being able to share a position never blocks Discover */ }
    })();
    return () => { cancelled = true; };
  }, [userId, reloadDeck]);

  const allowLocation = async () => {
    if (locating) return;
    setLocating(true);
    try {
      const pos = await getApproxPosition({ ask: true });
      if (!pos) {
        // Denied, or no fix yet. Stop asking if the phone will not show the prompt again.
        if ((await locationPermission()) !== 'prompt') setCanAskLocation(false);
        showAlert('Could not get your location. You can turn it on later from your phone settings.', 'error');
        return;
      }
      setLocationOptOut(userId, false);
      await api.updateLocation(pos.latitude, pos.longitude);
      setCanAskLocation(false);
      refreshUser(); // so Profile shows that the location is on
      reloadDeck();
    } catch (err) {
      showAlert(err.message || 'Could not save your location. Please try again.', 'error');
    } finally {
      setLocating(false);
    }
  };

  const notNowLocation = () => {
    dismissLocationPrompt(userId);
    setCanAskLocation(false);
  };

  // Top the deck up when it runs low.
  useEffect(() => {
    if (!loading && !exhausted && !error && deck.length > 0 && deck.length <= 3) {
      fetchDeck(filters);
    }
  }, [deck.length, loading, exhausted, error, filters, fetchDeck]);

  const front = deck[0];
  // Without a subscription the server sends blurred, nameless cards (`locked`): they can be looked at but not liked or passed.
  const locked = !!front?.locked || !hasFullAccess(user);

  const handleSwipe = async (target, action) => {
    if (locked) { navigate('/subscribe'); return; } // liking and passing are part of the subscription
    if (action === 'like' && target.isSample) {
      showAlert('This is a sample profile, not a real person. Pass to see the next one.', 'error');
      return;
    }
    setExitDir(action === 'like' ? 1 : -1);
    setDeck((prev) => prev.filter((c) => c._id !== target._id));
    try {
      const res = await api.swipe(target._id, action);
      if (res.matched) setMatch(res.match);
    } catch (err) {
      showAlert(err.message || 'Could not save your choice. Please try again.', 'error');
      setDeck((prev) => [target, ...prev]); // put the card back
    }
  };

  const openFilters = () => { setDraft(filters); setShowFilters(true); };
  const applyFilters = () => {
    const minAge = Math.max(MIN_AGE, Math.min(MAX_AGE, Number(draft.minAge) || MIN_AGE));
    const maxAge = Math.max(minAge, Math.min(MAX_AGE, Number(draft.maxAge) || MAX_AGE));
    setFilters({ ...draft, minAge, maxAge, city: draft.city.trim() });
    setShowFilters(false);
  };
  const filtersActive = filters.minAge !== MIN_AGE || filters.maxAge !== MAX_AGE || !!filters.city || !!filters.lookingFor;

  return (
    <div className="deck-page page">
      <header className="deck-header">
        <div className="deck-logo">Vi<span>bloom</span></div>
        <div className="deck-header-actions">
          <button className={`deck-icon-btn ${filtersActive ? 'active' : ''}`} onClick={openFilters} aria-label="Filters">
            <SlidersHorizontal size={18} />
          </button>
          <button className="deck-icon-btn" onClick={() => navigate('/notifications')} aria-label="Notifications">
            <Bell size={18} />
          </button>
        </div>
      </header>

      {locked && (
        <SubscribeBanner
          title="Subscribe to see who they are"
          text="Profiles stay blurred, and liking and passing are locked, until you subscribe."
        />
      )}

      {canAskLocation && !nearby && (
        <div className="lock-banner" role="status">
          <div className="lock-banner-icon"><MapPin size={18} /></div>
          <div className="lock-banner-text">
            <b>See people near you first</b>
            <span>Uses your approximate location. Others only see a rough distance, never where you are.</span>
          </div>
          <div className="deck-location-actions">
            <button className="btn btn-primary btn-sm" onClick={allowLocation} disabled={locating}>
              {locating ? 'Finding…' : 'Allow'}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={notNowLocation} disabled={locating}>Not now</button>
          </div>
        </div>
      )}

      <div className="deck-stage">
        {loading && deck.length === 0 ? (
          <div className="deck-state"><div className="spinner" /><p>Finding people for you…</p></div>
        ) : error && deck.length === 0 ? (
          <div className="deck-state">
            <p>{error}</p>
            <button className="btn btn-primary btn-sm" onClick={() => fetchDeck(filters, { reset: true })}>Try again</button>
          </div>
        ) : deck.length === 0 ? (
          <div className="deck-state">
            <div className="deck-empty-icon"><Heart size={34} /></div>
            <h3>You're all caught up</h3>
            <p>No new people right now. Widen your filters or check back soon.</p>
            <div className="deck-state-actions">
              <button className="btn btn-secondary btn-sm" onClick={openFilters}>Adjust filters</button>
              <button className="btn btn-primary btn-sm" onClick={() => { setExhausted(false); fetchDeck(filters, { reset: true }); }}>
                <RefreshCw size={14} /> Refresh
              </button>
            </div>
          </div>
        ) : (
          <div className="deck-stack">
            <AnimatePresence custom={exitDir}>
              {deck.slice(0, 3).map((u, i, arr) => (
                <SwipeCard
                  key={u._id}
                  user={u}
                  index={i}
                  totalCards={arr.length}
                  onSwipe={handleSwipe}
                  onClick={() => navigate(u.locked ? '/subscribe' : `/user/${u._id}`)}
                />
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      {front && (
        <div className="deck-actions">
          <button
            className={`deck-action pass ${locked ? 'locked' : ''}`}
            onClick={() => handleSwipe(front, 'pass')}
            aria-label={locked ? 'Pass (subscription required)' : 'Pass'}
          >
            <X size={30} />
            {locked && <span className="deck-action-lock"><Lock size={13} /></span>}
          </button>
          <button
            className={`deck-action like ${locked ? 'locked' : ''}`}
            onClick={() => handleSwipe(front, 'like')}
            aria-label={locked ? 'Like (subscription required)' : 'Like'}
          >
            <Heart size={30} />
            {locked && <span className="deck-action-lock"><Lock size={13} /></span>}
          </button>
        </div>
      )}

      {/* Filters */}
      {showFilters && (
        <div className="deck-modal-backdrop" onClick={() => setShowFilters(false)}>
          <div className="deck-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="deck-sheet-head">
              <h3>Filters</h3>
              <button className="deck-icon-btn" onClick={() => setShowFilters(false)} aria-label="Close"><X size={18} /></button>
            </div>

            <label className="ig-label">Age range</label>
            <div className="deck-age-row">
              <input className="ig-input" type="number" min={MIN_AGE} max={MAX_AGE} value={draft.minAge}
                onChange={(e) => setDraft({ ...draft, minAge: e.target.value })} />
              <span>to</span>
              <input className="ig-input" type="number" min={MIN_AGE} max={MAX_AGE} value={draft.maxAge}
                onChange={(e) => setDraft({ ...draft, maxAge: e.target.value })} />
            </div>

            <label className="ig-label">City</label>
            <input className="ig-input" placeholder="Anywhere" value={draft.city} maxLength={100}
              onChange={(e) => setDraft({ ...draft, city: e.target.value })} />

            <label className="ig-label">Looking for</label>
            <div className="interest-grid">
              <div className={`int-chip ${draft.lookingFor === '' ? 'sel' : ''}`} onClick={() => setDraft({ ...draft, lookingFor: '' })}>Any</div>
              {GOAL_OPTIONS.map((g) => (
                <div key={g.value} className={`int-chip ${draft.lookingFor === g.value ? 'sel' : ''}`}
                  onClick={() => setDraft({ ...draft, lookingFor: g.value })}>{g.label}</div>
              ))}
            </div>

            <div className="deck-sheet-actions">
              <button className="btn btn-secondary flex-1" onClick={() => setDraft(DEFAULT_FILTERS)}>Reset</button>
              <button className="btn btn-primary flex-2" onClick={applyFilters}>Apply</button>
            </div>
          </div>
        </div>
      )}

      {/* It's a match! */}
      {match && (
        <div className="deck-modal-backdrop match-backdrop">
          <div className="match-card">
            <div className="match-title">It's a match!</div>
            <p className="match-sub">You and {match.user?.name} liked each other.</p>
            <div className="match-photos">
              <div className="match-photo" style={{ backgroundImage: user?.profilePhoto ? `url(${user.profilePhoto})` : 'none' }}>
                {!user?.profilePhoto && getInitials(user?.name)}
              </div>
              <div className="match-heart"><Heart size={22} fill="currentColor" /></div>
              <div className="match-photo" style={{ backgroundImage: match.user?.profilePhoto ? `url(${match.user.profilePhoto})` : 'none' }}>
                {!match.user?.profilePhoto && getInitials(match.user?.name)}
              </div>
            </div>
            <button
              className="btn btn-primary btn-block"
              onClick={() => { const rid = match.roomId; setMatch(null); navigate(rid ? `/chat/${rid}` : '/matches'); }}
            >
              <MessageCircle size={16} /> Send a message
            </button>
            <button className="btn btn-secondary btn-block" onClick={() => setMatch(null)}>Keep swiping</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default DiscoverPage;

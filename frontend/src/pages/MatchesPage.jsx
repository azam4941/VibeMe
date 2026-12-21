import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Heart, UserX, MessageCircle, X, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAlert } from '../context/AlertContext';
import SubscribeBanner from '../components/SubscribeBanner';
import api from '../services/api';
import socketService from '../services/socket';
import { getInitials } from '../utils/profile';
import { hasFullAccess } from '../utils/subscription';
import './MatchesPage.css';

const MatchesPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showAlert } = useAlert();
  const [matches, setMatches] = useState([]);
  const [likes, setLikes] = useState([]); // people who liked you and are waiting for your answer
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [answering, setAnswering] = useState(null); // likeId being answered

  // `quiet` refreshes the lists in the background (no spinner) when a like or match arrives while the page is open.
  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const [matchList, likeList] = await Promise.all([
        api.getMatches(),
        // The likes list is a bonus: if it cannot load, the matches must still show.
        api.getLikes().catch(() => []),
      ]);
      setMatches(matchList);
      setLikes(Array.isArray(likeList) ? likeList : []);
    } catch (err) {
      if (!quiet) setError(err.message || 'Could not load your matches');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // A new like / match arrives while this page is open, or the app comes back to the front: refresh.
  useEffect(() => {
    const onNotification = (n) => {
      if (n?.type === 'like' || n?.type === 'match') load({ quiet: true });
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') load({ quiet: true });
    };
    socketService._on('new-notification', onNotification);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      socketService._off('new-notification', onNotification);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const handleUnmatch = async (e, m) => {
    e.stopPropagation();
    if (!window.confirm(`Unmatch with ${m.user.name}? You won't be able to message each other.`)) return;
    try {
      await api.unmatch(m.matchId);
      setMatches((prev) => prev.filter((x) => x.matchId !== m.matchId));
    } catch (err) {
      showAlert(err.message || 'Could not unmatch', 'error');
    }
  };

  // Answer someone who liked you: a like back makes a match, a pass removes them from this list.
  const answerLike = async (e, like, action) => {
    e.stopPropagation();
    if (answering) return;
    setAnswering(like.likeId);
    try {
      const res = await api.swipe(like.user._id, action);
      setLikes((prev) => prev.filter((x) => x.likeId !== like.likeId));
      if (res.matched) {
        showAlert(`It's a match with ${like.user.name}! Say hi.`, 'success');
        load({ quiet: true });
      }
    } catch (err) {
      showAlert(err.message || 'Could not save your choice. Please try again.', 'error');
    } finally {
      setAnswering(null);
    }
  };

  // Without a subscription the server sends blurred, nameless people (`user.locked`): counted, but not opened,
  // answered or chatted with until the person subscribes.
  const locked = !hasFullAccess(user) || likes.some((l) => l.user.locked) || matches.some((m) => m.user.locked);

  const summary = [
    likes.length > 0 && `${likes.length} ${likes.length === 1 ? 'person likes' : 'people like'} you`,
    matches.length > 0 && `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`,
  ].filter(Boolean).join(' · ');

  return (
    <div className="matches-page page">
      <header className="matches-header">
        <h1>Matches</h1>
        <p>{summary || 'People who like you appear here'}</p>
      </header>

      {loading ? (
        <div className="matches-state"><div className="spinner" /></div>
      ) : error ? (
        <div className="matches-state">
          <p>{error}</p>
          <button className="btn btn-primary btn-sm" onClick={() => load()}>Try again</button>
        </div>
      ) : (
        <>
          {locked && (
            <SubscribeBanner
              title={likes.length > 0
                ? `${likes.length} ${likes.length === 1 ? 'person likes' : 'people like'} you. Subscribe to see who`
                : 'Subscribe to see who likes you'}
              text="Likes and matches stay blurred, and liking back and chatting are locked, until you subscribe."
            />
          )}

          {likes.length > 0 && (
            <section className="likes-section" aria-label="People who like you">
              <h2 className="section-title">Likes you <span className="section-count">{likes.length}</span></h2>
              <div className="likes-row">
                {likes.map((l) => (l.user.locked ? (
                  <div
                    key={l.likeId}
                    className="like-tile locked"
                    onClick={() => navigate('/subscribe')}
                  >
                    {l.user.profilePhoto
                      ? <img src={l.user.profilePhoto} alt="Locked profile" className="match-tile-photo locked-photo" />
                      : <div className="match-tile-photo locked-photo-fallback"><Lock size={32} /></div>}
                    <div className="match-tile-gradient" />
                    <div className="like-tile-info">
                      <div className="match-tile-name">{l.user.name}{l.user.age ? `, ${l.user.age}` : ''}</div>
                      <div className="match-tile-cta"><Lock size={12} /> Subscribe to see</div>
                    </div>
                  </div>
                ) : (
                  <div
                    key={l.likeId}
                    className="like-tile"
                    onClick={() => navigate(`/user/${l.user._id}`)}
                  >
                    {l.user.profilePhoto
                      ? <img src={l.user.profilePhoto} alt={l.user.name} className="match-tile-photo" />
                      : <div className="match-tile-photo match-tile-fallback">{getInitials(l.user.name)}</div>}
                    <div className="match-tile-gradient" />
                    <div className="like-tile-info">
                      <div className="match-tile-name">{l.user.name}{l.user.age ? `, ${l.user.age}` : ''}</div>
                      <div className="like-tile-actions">
                        <button
                          className="like-btn pass"
                          onClick={(e) => answerLike(e, l, 'pass')}
                          disabled={answering === l.likeId}
                          aria-label={`Pass on ${l.user.name}`}
                        >
                          <X size={18} />
                        </button>
                        <button
                          className="like-btn like"
                          onClick={(e) => answerLike(e, l, 'like')}
                          disabled={answering === l.likeId}
                          aria-label={`Like ${l.user.name} back`}
                        >
                          <Heart size={18} fill="currentColor" />
                        </button>
                      </div>
                    </div>
                  </div>
                )))}
              </div>
            </section>
          )}

          {matches.length === 0 ? (
            likes.length > 0 ? (
              <p className="matches-note">
                {locked ? 'Subscribe to see who likes you and start chatting.' : 'No matches yet. Like someone back above to start chatting.'}
              </p>
            ) : (
              <div className="matches-state">
                <div className="matches-empty-icon"><Heart size={34} /></div>
                <h3>No matches yet</h3>
                <p>
                  {locked
                    ? 'When someone likes you, they show up here. Subscribe to see who they are and like them back.'
                    : 'Like people on the Discover tab. When someone likes you, they show up here, and when you like each other you match and can chat.'}
                </p>
                <button className="btn btn-primary btn-sm" onClick={() => navigate('/discover')}>Start discovering</button>
              </div>
            )
          ) : (
            <>
              {likes.length > 0 && <h2 className="section-title">Your matches <span className="section-count">{matches.length}</span></h2>}
              <div className="matches-grid">
                {matches.map((m) => (m.user.locked ? (
                  <div
                    key={m.matchId}
                    className="match-tile locked"
                    onClick={() => navigate('/subscribe')}
                  >
                    {m.user.profilePhoto
                      ? <img src={m.user.profilePhoto} alt="Locked match" className="match-tile-photo locked-photo" />
                      : <div className="match-tile-photo locked-photo-fallback"><Lock size={32} /></div>}
                    <div className="match-tile-gradient" />
                    <div className="match-tile-info">
                      <div className="match-tile-name">{m.user.name}{m.user.age ? `, ${m.user.age}` : ''}</div>
                      <div className="match-tile-cta"><Lock size={12} /> Subscribe to chat</div>
                    </div>
                  </div>
                ) : (
                  <div
                    key={m.matchId}
                    className="match-tile"
                    onClick={() => navigate(m.roomId ? `/chat/${m.roomId}` : '/chat')}
                  >
                    {m.user.profilePhoto
                      ? <img src={m.user.profilePhoto} alt={m.user.name} className="match-tile-photo" />
                      : <div className="match-tile-photo match-tile-fallback">{getInitials(m.user.name)}</div>}
                    <div className="match-tile-gradient" />
                    <button className="match-tile-menu" onClick={(e) => handleUnmatch(e, m)} aria-label={`Unmatch ${m.user.name}`}>
                      <UserX size={14} />
                    </button>
                    <div className="match-tile-info">
                      <div className="match-tile-name">{m.user.name}{m.user.age ? `, ${m.user.age}` : ''}</div>
                      <div className="match-tile-cta"><MessageCircle size={12} /> Say hi</div>
                    </div>
                  </div>
                )))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default MatchesPage;

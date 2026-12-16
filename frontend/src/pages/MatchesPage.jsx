import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Heart, UserX, MessageCircle } from 'lucide-react';
import { useAlert } from '../context/AlertContext';
import api from '../services/api';
import { getInitials } from '../utils/profile';
import './MatchesPage.css';

const MatchesPage = () => {
  const navigate = useNavigate();
  const { showAlert } = useAlert();
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setMatches(await api.getMatches());
    } catch (err) {
      setError(err.message || 'Could not load your matches');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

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

  return (
    <div className="matches-page page">
      <header className="matches-header">
        <h1>Matches</h1>
        <p>{matches.length > 0 ? `${matches.length} ${matches.length === 1 ? 'person likes' : 'people like'} you back` : 'People who like you back appear here'}</p>
      </header>

      {loading ? (
        <div className="matches-state"><div className="spinner" /></div>
      ) : error ? (
        <div className="matches-state">
          <p>{error}</p>
          <button className="btn btn-primary btn-sm" onClick={load}>Try again</button>
        </div>
      ) : matches.length === 0 ? (
        <div className="matches-state">
          <div className="matches-empty-icon"><Heart size={34} /></div>
          <h3>No matches yet</h3>
          <p>Like people on the Discover tab. When they like you back, you'll match and can start chatting.</p>
          <button className="btn btn-primary btn-sm" onClick={() => navigate('/discover')}>Start discovering</button>
        </div>
      ) : (
        <div className="matches-grid">
          {matches.map((m) => (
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
          ))}
        </div>
      )}
    </div>
  );
};

export default MatchesPage;

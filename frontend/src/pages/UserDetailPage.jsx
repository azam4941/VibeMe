import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  MessageCircle, Video, MapPin, BadgeCheck, Info, ChevronLeft, Flag, Ban, Heart, X, Lock,
} from 'lucide-react';
import './UserDetailPage.css';
import './ProfileView.css';
import '../components/SubscribeBanner.css'; // the shared look of a locked (blurred) photo
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useAlert } from '../context/AlertContext';
import { useCall } from '../context/CallContext';
import { goalLabel, REPORT_REASONS, getInitials } from '../utils/profile';

const UserDetailPage = () => {
  const { userId } = useParams();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const { showAlert } = useAlert();
  const { initiateCall } = useCall();

  const [profile, setProfile] = useState(null);
  const [match, setMatch] = useState(null); // set when the viewer is already matched with this person
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [acting, setActing] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [isReporting, setIsReporting] = useState(false);
  const galleryRef = useRef(null);

  const isSelf = currentUser?._id === userId;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getUserById(userId);
        if (res?.error) throw new Error(res.error);
        if (!cancelled) setProfile(res);
        if (!isSelf) {
          const matches = await api.getMatches().catch(() => []);
          if (!cancelled) setMatch(matches.find((m) => m.user._id === userId) || null);
        }
      } catch (err) {
        if (!cancelled) setError(err.message === 'User not available' ? 'This profile is not available.' : 'Failed to load profile');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, isSelf]);

  const handleSwipe = async (action) => {
    if (acting) return;
    setActing(true);
    try {
      const res = await api.swipe(userId, action);
      if (res.matched) {
        showAlert(`It's a match with ${profile.name}!`, 'success');
        navigate(res.match?.roomId ? `/chat/${res.match.roomId}` : '/matches');
      } else if (action === 'like') {
        showAlert(`You liked ${profile.name}. We'll let you know if they like you back.`, 'success');
        navigate(-1);
      } else {
        navigate(-1);
      }
    } catch (err) {
      showAlert(err.message || 'Something went wrong', 'error');
    } finally {
      setActing(false);
    }
  };

  const handleMessage = () => navigate(match?.roomId ? `/chat/${match.roomId}` : '/matches');

  const handleReportUser = async () => {
    if (!reportReason) return;
    setIsReporting(true);
    try {
      await api.createReport({ reportedUserId: userId, reason: reportReason, details: 'Reported from profile page' });
      showAlert('Report submitted. Our safety team will review it.', 'success');
      setShowReportModal(false);
      setReportReason('');
    } catch (err) {
      showAlert('Failed to submit report: ' + err.message, 'error');
    } finally {
      setIsReporting(false);
    }
  };

  const handleBlockUser = async () => {
    if (!window.confirm('Block this person? You will no longer see each other and any chat will close.')) return;
    try {
      await api.blockUser(userId, 'Blocked from profile page');
      if (match) await api.unmatch(match.matchId).catch(() => {});
      showAlert('User blocked.', 'success');
      navigate('/discover');
    } catch (err) {
      showAlert('Failed to block user: ' + err.message, 'error');
    }
  };

  const onGalleryScroll = (e) => {
    const el = e.currentTarget;
    setPhotoIndex(Math.round(el.scrollLeft / el.clientWidth));
  };

  if (loading) return <div className="loading-page"><div className="spinner" /></div>;
  if (error || !profile) {
    return (
      <div className="pv-error">
        <p>{error || 'User not found'}</p>
        <button className="btn btn-secondary btn-sm" onClick={() => navigate(-1)}>Go back</button>
      </div>
    );
  }

  const photos = profile.photos?.length ? profile.photos : (profile.profilePhoto ? [profile.profilePhoto] : []);
  // Without a subscription the server sends a blurred, nameless profile (`locked`): no details, no liking, no messaging.
  const locked = !!profile.locked;

  return (
    <div className="pv-page">
      <div className="pv-gallery-wrap">
        <button className="pv-back" onClick={() => navigate(-1)} aria-label="Back"><ChevronLeft size={22} /></button>

        {photos.length > 1 && (
          <div className="pv-dots">
            {photos.map((_, i) => <span key={i} className={`pv-dot ${i === photoIndex ? 'on' : ''}`} />)}
          </div>
        )}

        <div className="pv-gallery" ref={galleryRef} onScroll={onGalleryScroll}>
          {photos.length === 0 ? (
            locked
              ? <div className="pv-photo locked-photo-fallback"><Lock size={56} /></div>
              : <div className="pv-photo pv-photo-fallback">{getInitials(profile.name)}</div>
          ) : photos.map((src, i) => (
            <img
              key={i}
              src={src}
              alt={locked ? 'Locked profile' : `${profile.name} ${i + 1}`}
              className={`pv-photo ${locked ? 'locked-photo' : ''}`}
            />
          ))}
        </div>
      </div>

      <div className="pv-body">
        {isSelf && (
          <div className="pv-self-banner"><Info size={15} /> This is how others see your profile</div>
        )}

        <div className="pv-name-row">
          <h1>{profile.name}{profile.age ? `, ${profile.age}` : ''}</h1>
          {profile.isVerified && <BadgeCheck size={24} className="pv-verified" />}
        </div>
        {profile.isSample && (
          <div className="pv-self-banner" role="note"><Info size={15} /> Sample profile: an example, not a real person</div>
        )}
        {locked ? (
          <section className="pv-section">
            <h2><Lock size={14} /> Locked</h2>
            <p>Subscribe to see who this is, and to like or pass on them.</p>
            <button className="btn btn-primary btn-block" style={{ marginTop: 12 }} onClick={() => navigate('/subscribe')}>
              <Lock size={16} /> Subscribe to unlock
            </button>
          </section>
        ) : (
          <>
            {profile.location && <div className="pv-meta"><MapPin size={14} /> {profile.location}</div>}
            {profile.lookingFor && <div className="pv-goal">Looking for: {goalLabel(profile.lookingFor)}</div>}

            <section className="pv-section">
              <h2>About</h2>
              <p>{profile.bio || 'No bio yet.'}</p>
            </section>

            {profile.interests?.length > 0 && (
              <section className="pv-section">
                <h2>Interests</h2>
                <div className="pv-tags">
                  {profile.interests.map((i) => <span key={i} className="pv-tag">{i}</span>)}
                </div>
              </section>
            )}
          </>
        )}

        {!isSelf && !locked && (
          <div className="pv-safety">
            <button className="pv-link" onClick={() => setShowReportModal(true)}><Flag size={15} /> Report</button>
            <button className="pv-link danger" onClick={handleBlockUser}><Ban size={15} /> Block</button>
          </div>
        )}
      </div>

      {/* Sticky action bar */}
      {/* A locked profile has no like/pass/message bar: its Subscribe button sits in the page body above. */}
      {!isSelf && !locked && (
        <div className="pv-actions">
          {match ? (
            <>
              <button className="btn btn-secondary" onClick={() => initiateCall(profile._id, profile.name, 'video')}>
                <Video size={18} />
              </button>
              <button className="btn btn-primary pv-grow" onClick={handleMessage}>
                <MessageCircle size={18} /> Send message
              </button>
            </>
          ) : (
            <>
              <button className="pv-round pass" onClick={() => handleSwipe('pass')} disabled={acting} aria-label="Pass"><X size={28} /></button>
              {!profile.isSample && (
                <button className="pv-round like" onClick={() => handleSwipe('like')} disabled={acting} aria-label="Like"><Heart size={28} /></button>
              )}
            </>
          )}
        </div>
      )}

      {/* Report Modal */}
      {showReportModal && (
        <div className="modal-overlay" onClick={() => setShowReportModal(false)}>
          <div className="modal-content glass" onClick={(e) => e.stopPropagation()}>
            <h3>Report {profile.name}</h3>
            <p className="text-muted text-sm mb-16">Tell us what's wrong. Reports are confidential and help keep Vibloom safe.</p>
            <select className="input mb-12" value={reportReason} onChange={(e) => setReportReason(e.target.value)}>
              <option value="">Select a reason...</option>
              {REPORT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
            <div className="modal-actions mt-16">
              <button className="btn btn-ghost" onClick={() => setShowReportModal(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleReportUser} disabled={isReporting || !reportReason}>
                {isReporting ? 'Submitting...' : 'Submit report'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UserDetailPage;

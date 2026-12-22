import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  User, Shield, Eye, LogOut, ChevronRight, CheckCircle, MapPin, PauseCircle, Trash2, Play, Crown,
} from 'lucide-react';
import api from '../services/api';
import { locationSupported, getApproxPosition, setLocationOptOut } from '../services/location';
import { useAlert } from '../context/AlertContext';
import AccountSettingsModal from '../components/AccountSettingsModal';
import { calculateAge, goalLabel, getInitials } from '../utils/profile';
import { BUILD_ID } from '../services/liveUpdate';
import { needsSubscription, hasActiveSubscription, formatDate } from '../utils/subscription';
import './ProfilePage.css';

const ProfilePage = () => {
  const navigate = useNavigate();
  const { user, logout, refreshUser } = useAuth();
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [accountLoading, setAccountLoading] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const { showAlert } = useAlert();

  const age = calculateAge(user?.dateOfBirth);
  const photos = user?.photos?.length ? user.photos : (user?.profilePhoto ? [user.profilePhoto] : []);

  const handleLogout = () => {
    if (window.confirm('Are you sure you want to sign out?')) {
      logout();
    }
  };

  const handlePauseAccount = async () => {
    setAccountLoading(true);
    try {
      await api.pauseAccount();
      await refreshUser();
      setShowAccountModal(false);
    } catch (err) {
      console.error('Pause failed:', err);
    } finally {
      setAccountLoading(false);
    }
  };

  const handleResumeAccount = async () => {
    setAccountLoading(true);
    try {
      await api.resumeAccount();
      await refreshUser();
      setShowAccountModal(false);
    } catch (err) {
      console.error('Resume failed:', err);
    } finally {
      setAccountLoading(false);
    }
  };

  const handleDeleteAccount = async () => {
    setAccountLoading(true);
    try {
      await api.deleteAccount();
      logout();
    } catch (err) {
      console.error('Delete failed:', err);
    } finally {
      setAccountLoading(false);
    }
  };

  const isPaused = user?.accountStatus === 'paused';

  // Approximate location is optional: it only puts people nearby first in Discover. Turning it off erases the saved position.
  const sharingLocation = !!user?.geoUpdatedAt;
  const toggleLocation = async () => {
    if (locationBusy) return;
    setLocationBusy(true);
    try {
      if (sharingLocation) {
        await api.clearLocation();
        setLocationOptOut(user._id, true); // Discover must not quietly share it again
      } else {
        const pos = await getApproxPosition({ ask: true });
        if (!pos) {
          showAlert('Could not get your location. You can allow it in your phone settings.', 'error');
          return;
        }
        setLocationOptOut(user._id, false);
        await api.updateLocation(pos.latitude, pos.longitude);
      }
      await refreshUser();
    } catch (err) {
      showAlert(err.message || 'Could not update your location setting. Please try again.', 'error');
    } finally {
      setLocationBusy(false);
    }
  };

  const verifySub = user?.isVerified
    ? 'Your profile is verified'
    : user?.verificationStatus === 'pending' ? 'Verification pending' : 'Not verified yet';

  const paysForAccess = needsSubscription(user);
  const subActive = hasActiveSubscription(user);
  const subscriptionItem = paysForAccess
    ? {
        icon: <Crown size={18} />, iconBg: 'rgba(255,215,0,0.15)', iconColor: '#FFD700',
        title: 'Subscription',
        sub: subActive ? `Active until ${formatDate(user.subscriptionExpiresAt)}` : 'Subscribe to start matching',
        route: '/subscribe',
      }
    : {
        icon: <Crown size={18} />, iconBg: 'rgba(255,215,0,0.15)', iconColor: '#FFD700',
        title: 'Free membership', sub: 'Vibloom is free for you',
      };

  const menuItems = [
    subscriptionItem,
    { icon: <User size={18} />, iconBg: 'rgba(var(--primary-rgb),0.15)', iconColor: 'var(--purple-light)', title: 'Edit Profile', sub: 'Photos, bio, interests, preferences', route: '/setup' },
    { icon: <Eye size={18} />, iconBg: 'rgba(0,230,164,0.15)', iconColor: '#00E6A4', title: 'Preview Profile', sub: 'See how others see you', route: `/user/${user?._id}` },
    { icon: <Shield size={18} />, iconBg: 'rgba(var(--primary-rgb),0.15)', iconColor: 'var(--pink)', title: 'Verification', sub: verifySub },
    ...(locationSupported() ? [{
      icon: <MapPin size={18} />, iconBg: 'rgba(0,230,164,0.15)', iconColor: '#00E6A4',
      title: sharingLocation ? 'Stop using my location' : 'Use my location',
      sub: locationBusy
        ? 'One moment…'
        : sharingLocation
          ? 'People near you come first. Tap to turn off and erase it'
          : 'Show people near you first. Only a rough distance is shared',
      action: toggleLocation,
    }] : []),
  ];

  return (
    <div className="myprofile-page page">
      <div className="mp-hero dark-header">
        <div className="mp-top-row">
          <h2 className="mp-title">My Profile</h2>
          <div style={{ display: 'flex', gap: '12px' }}>
            <span className="mp-edit" onClick={() => navigate(`/user/${user._id}`)} style={{ color: 'var(--teal)' }}>Preview</span>
            <span className="mp-edit" onClick={() => navigate('/setup')}>Edit</span>
          </div>
        </div>

        {isPaused && (
          <div className="mp-paused-banner">
            <PauseCircle size={16} />
            <span>Your account is paused — you're hidden from discovery</span>
            <button className="mp-resume-btn" onClick={handleResumeAccount}>Resume</button>
          </div>
        )}

        <div className="mp-card">
          <div className="mp-avatar avatar avatar-lg avatar-purple"
            style={{
              borderRadius: '20px',
              border: '3px solid var(--purple-light)',
              backgroundImage: user?.profilePhoto ? `url(${user.profilePhoto})` : 'none',
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '24px',
              fontWeight: '800',
            }}>
            {!user?.profilePhoto && getInitials(user?.name)}
          </div>
          <div className="mp-meta">
            <div className="mp-name">{user?.name || 'User'}{age ? `, ${age}` : ''}</div>
            <div className="mp-phone">{user?.phoneNumber ? `+91 ${user.phoneNumber}` : (user?.email || '—')}</div>
            {user?.location && (
              <div className="mp-location-row">
                <MapPin size={10} />
                <span>{user.location}</span>
              </div>
            )}
            {user?.isVerified && (
              <div className="mp-verified-badge">
                <CheckCircle size={10} />
                <span>Verified</span>
              </div>
            )}
          </div>
        </div>

        {user?.lookingFor && (
          <div className="mp-interests"><span className="mp-interest-tag">Looking for: {goalLabel(user.lookingFor)}</span></div>
        )}

        {user?.bio && <div className="mp-bio">{user.bio}</div>}

        {user?.interests?.length > 0 && (
          <div className="mp-interests">
            {user.interests.slice(0, 6).map((int) => (
              <span key={int} className="mp-interest-tag">{int}</span>
            ))}
            {user.interests.length > 6 && (
              <span className="mp-interest-tag" style={{ opacity: 0.5 }}>+{user.interests.length - 6}</span>
            )}
          </div>
        )}

        {photos.length > 1 && (
          <div className="mp-photo-strip">
            {photos.map((src, i) => (
              <div key={i} className="mp-photo-thumb" style={{ backgroundImage: `url(${src})` }} />
            ))}
          </div>
        )}
      </div>

      <div className="mp-body">
        <div className="mp-menu card">
          {menuItems.map((item) => (
            <div key={item.title} className="mp-menu-item" onClick={() => (item.action ? item.action() : item.route && navigate(item.route))}>
              <div className="mmi-icon" style={{ background: item.iconBg, color: item.iconColor }}>{item.icon}</div>
              <div className="mmi-text">
                <div className="mmi-title">{item.title}</div>
                <div className="mmi-sub">{item.sub}</div>
              </div>
              {item.route && <ChevronRight size={18} className="mmi-arrow" />}
            </div>
          ))}
        </div>

        {/* Account Management */}
        <div className="mp-account-section card">
          <div className="mp-menu-item" onClick={() => setShowAccountModal(true)}>
            <div className="mmi-icon" style={{ background: 'rgba(var(--primary-rgb),0.12)', color: 'var(--purple-light)' }}>
              {isPaused ? <Play size={18} /> : <PauseCircle size={18} />}
            </div>
            <div className="mmi-text">
              <div className="mmi-title">{isPaused ? 'Resume Account' : 'Pause Account'}</div>
              <div className="mmi-sub">{isPaused ? 'Your profile is currently hidden' : 'Temporarily hide from discovery'}</div>
            </div>
            <ChevronRight size={18} className="mmi-arrow" />
          </div>
          <div className="mp-menu-item" onClick={() => setShowAccountModal(true)}>
            <div className="mmi-icon" style={{ background: 'rgba(255,59,93,0.12)' }}>
              <Trash2 size={18} color="var(--red)" />
            </div>
            <div className="mmi-text">
              <div className="mmi-title" style={{ color: 'var(--red)' }}>Delete Account</div>
              <div className="mmi-sub">Permanently remove your account</div>
            </div>
            <ChevronRight size={18} className="mmi-arrow" />
          </div>
        </div>

        <div className="mp-signout card" onClick={handleLogout}>
          <div className="mmi-icon" style={{ background: 'rgba(255,59,93,0.12)' }}><LogOut size={18} color="var(--red)" /></div>
          <div className="mmi-text"><div className="mmi-title" style={{ color: 'var(--red)' }}>Sign Out</div></div>
        </div>

        <p className="mp-version">Vibloom · version {BUILD_ID}</p>
      </div>

      <AccountSettingsModal
        isOpen={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        onPause={handlePauseAccount}
        onResume={handleResumeAccount}
        onDelete={handleDeleteAccount}
        isPaused={isPaused}
        loading={accountLoading}
      />
    </div>
  );
};

export default ProfilePage;

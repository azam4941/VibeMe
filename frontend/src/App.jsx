import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CallProvider, useCall } from './context/CallContext';
import { AlertProvider } from './context/AlertContext';
import { NotificationProvider } from './context/NotificationContext';
import Layout from './components/Layout';
import NotificationToast from './components/NotificationToast';
import UpdateBanner from './components/UpdateBanner';
import { hideBootSplash } from './services/bootSplash';
import LoginPage from './pages/LoginPage';
import ProfileSetupPage from './pages/ProfileSetupPage';
import DiscoverPage from './pages/DiscoverPage';
import ProfilePage from './pages/ProfilePage';
import ChatPage from './pages/ChatPage';
import UserDetailPage from './pages/UserDetailPage';
import NotificationsPage from './pages/NotificationsPage';
import MatchesPage from './pages/MatchesPage';
import SubscribePage from './pages/SubscribePage';
import { isProfileComplete } from './utils/profile';
import { hasFullAccess } from './utils/subscription';
import AdminPage from './pages/AdminPage';
import VideoCallPage from './pages/VideoCallPage';
import { Phone, PhoneOff, Video } from 'lucide-react';
import { CALLS_ENABLED } from './config/features';
import './App.css';

/* Removes the opening splash (index.html) once the sign-in check is done and the first screen can show. */
function BootSplashGate() {
  const { loading } = useAuth();
  useEffect(() => {
    if (!loading) hideBootSplash();
  }, [loading]);
  return null;
}

function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <div className="loading-page"><div className="spinner" /><span className="logo">Vi<span style={{color:'var(--purple-light)'}}>bloom</span></span></div>;
  return isAuthenticated ? children : <Navigate to="/login" />;
}

/* Redirect to /setup until the dating profile (gender, 18+ date of birth, preferences, photo) is complete */
function ProfileGuard({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!isProfileComplete(user) && location.pathname !== '/setup') {
    return <Navigate to="/setup" replace />;
  }
  return children;
}

/* Men need an active subscription (women are free). Without one they still get a LOCKED view of Discover, Matches,
   Notifications and other people's profiles (blurred, nameless, no liking or passing, see backend `toLockedCard`).
   Chat and calls stay behind the paywall: those routes send them to /subscribe. */
const OPEN_WITHOUT_SUBSCRIPTION = ['/profile', '/discover', '/matches', '/notifications'];
const isOpenWithoutSubscription = (path) => OPEN_WITHOUT_SUBSCRIPTION.includes(path) || path.startsWith('/user/');

function SubscriptionGate({ children }) {
  const { user, updateLocalUser } = useAuth();
  const location = useLocation();

  // The server answered 402 (e.g. the subscription just ran out): trust it over our local copy of the user.
  useEffect(() => {
    const onRequired = () => updateLocalUser({ subscriptionExpiresAt: null });
    window.addEventListener('subscription-required', onRequired);
    return () => window.removeEventListener('subscription-required', onRequired);
  });

  if (!hasFullAccess(user) && !isOpenWithoutSubscription(location.pathname)) {
    return <Navigate to="/subscribe" replace />;
  }
  return children;
}

function AdminRoute({ children }) {
  const { user, isAuthenticated, loading } = useAuth();
  if (loading) return <div className="loading-page"><div className="spinner" /></div>;
  if (!isAuthenticated) return <Navigate to="/login" />;
  if (!user?.isAdmin) return <Navigate to="/discover" />;
  return children;
}

/* Global Incoming Call Overlay — rendered outside Layout so it shows on ALL pages */
function IncomingCallOverlay() {
  const { incomingCall, acceptIncoming, rejectIncoming } = useCall();

  if (!CALLS_ENABLED || !incomingCall) return null;

  const callerInitials = incomingCall?.callerName
    ? incomingCall.callerName.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
    : 'U';

  return (
    <div className="incoming-call-overlay">
      <div className="ic-card">
        <div className="ic-pulse-bg" />
        <div className="ic-avatar">{callerInitials}</div>
        <div className="ic-name">{incomingCall.callerName || 'Unknown Caller'}</div>
        <div className="ic-type">
          {incomingCall.type === 'video' ? <Video size={14} /> : <Phone size={14} />}
          Incoming {incomingCall.type === 'video' ? 'Video' : 'Voice'} Call
        </div>
        <div className="ic-actions">
          <button className="ic-btn ic-reject" onClick={rejectIncoming}>
            <PhoneOff size={24} />
            <span>Decline</span>
          </button>
          <button className="ic-btn ic-accept" onClick={acceptIncoming}>
            <Phone size={24} />
            <span>Accept</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function AppRoutes() {
  const { isAuthenticated } = useAuth();

  return (
    <>
      <Routes>
        <Route path="/login" element={isAuthenticated ? <Navigate to="/discover" /> : <LoginPage />} />
        <Route path="/setup" element={<ProtectedRoute><ProfileSetupPage /></ProtectedRoute>} />

        <Route path="/subscribe" element={<ProtectedRoute><ProfileGuard><SubscribePage /></ProfileGuard></ProtectedRoute>} />

        <Route path="/" element={<ProtectedRoute><ProfileGuard><SubscriptionGate><Layout /></SubscriptionGate></ProfileGuard></ProtectedRoute>}>
          <Route index element={<Navigate to="/discover" />} />
          <Route path="discover" element={<DiscoverPage />} />
          <Route path="matches" element={<MatchesPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="chat" element={<ChatPage />} />
          <Route path="chat/:roomId" element={<ChatPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="user/:userId" element={<UserDetailPage />} />
          <Route path="admin" element={<AdminRoute><AdminPage /></AdminRoute>} />
        </Route>
        {/* Calls are switched off (config/features.js): an old bookmark or link to the call page goes back to the chats. */}
        <Route
          path="/video-call"
          element={CALLS_ENABLED
            ? <ProtectedRoute><SubscriptionGate><VideoCallPage /></SubscriptionGate></ProtectedRoute>
            : <Navigate to="/chat" replace />}
        />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>

      {/* Global incoming call overlay - visible on every page */}
      <IncomingCallOverlay />

      {/* Global toast notifications */}
      <NotificationToast />
    </>
  );
}

function AuthenticatedApp() {
  return (
    <NotificationProvider>
      <CallProvider>
        <AppRoutes />
      </CallProvider>
    </NotificationProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AlertProvider>
        <AuthProvider>
          <AuthenticatedApp />
          <BootSplashGate />
        </AuthProvider>
        <UpdateBanner />
      </AlertProvider>
    </BrowserRouter>
  );
}

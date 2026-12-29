import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAlert } from '../context/AlertContext';
import { ArrowLeft, ShieldCheck, Heart, Smartphone, Mail, Eye, EyeOff } from 'lucide-react';
import { auth } from '../services/firebase';
import { RecaptchaVerifier, signInWithPhoneNumber, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import api from '../services/api';
import './LoginPage.css';

const GoogleLogo = () => (
  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/>
    <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/>
    <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z"/>
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/>
  </svg>
);

// Same artwork as the launch splash (index.html #boot-splash): five petals plus an upright heart.
const PETAL_PATH = 'M0 0 C-46 -38 -64 -108 -32 -148 C-14 -170 14 -170 32 -148 C64 -108 46 -38 0 0 Z';
const HEART_PATH = 'M256 420 C120 330 90 250 90 195 C90 140 132 105 180 105 C214 105 242 124 256 152 C270 124 298 105 332 105 C380 105 422 140 422 195 C422 250 392 330 256 420 Z';
const LEAF_COUNT = 10;
// The server passes on MsGate's code lifetime and resend wait. These are used only when it has none to give
// (Firebase fallback, or a send that could not be confirmed).
const DEFAULT_CODE_SECONDS = 120;
const DEFAULT_RESEND_SECONDS = 30;
const OTP_LENGTH = 6;
const MIN_PASSWORD = 8;

// The flower turns clockwise; loose petals drift out from behind it and spread around it.
const PetalBloom = () => (
  <div className="welcome-bloom" aria-hidden="true">
    {Array.from({ length: LEAF_COUNT }, (_, i) => {
      const start = i * (360 / LEAF_COUNT);
      return (
        <svg
          key={i}
          className="bloom-leaf"
          viewBox="-66 -172 132 174"
          style={{ '--a0': `${start}deg`, '--a1': `${start + 80}deg`, '--delay': `${-i * 0.6}s` }}
        >
          <path d={PETAL_PATH} />
        </svg>
      );
    })}
    <svg className="bloom-mark" viewBox="-170 -170 340 340">
      <defs>
        <linearGradient id="login-petal" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#C72A62" />
          <stop offset="1" stopColor="#FFB3C7" />
        </linearGradient>
      </defs>
      <g className="bloom-petals" fill="url(#login-petal)" fillOpacity=".9">
        {[0, 72, 144, 216, 288].map((deg) => (
          <path key={deg} d={PETAL_PATH} transform={`rotate(${deg})`} />
        ))}
      </g>
      <circle r="40" fill="#2A0F25" fillOpacity=".35" />
      <path transform="scale(.2) translate(-256 -262)" fill="#FFF0F4" d={HEART_PATH} />
    </svg>
  </div>
);

const LoginPage = () => {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [email, setEmail] = useState('');
  const [method, setMethod] = useState('phone'); // which code login: 'phone' | 'email'
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  // 0: Welcome (Google first), 1: Phone number or e-mail (+ password when logging in), 2: OTP, 3: New password
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState('login'); // 'login' | 'signup' | 'reset' (forgot password)
  const [password, setPassword] = useState('');
  const [rePassword, setRePassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // The sign-in a code has just proved, held back until the password is saved.
  const [pending, setPending] = useState(null);
  const [loading, setLoading] = useState(false);
  const [otpTimer, setOtpTimer] = useState(DEFAULT_CODE_SECONDS);
  const [resendWait, setResendWait] = useState(0);
  const [authMode, setAuthMode] = useState(null); // 'firebase' | 'backend'
  const [backendOtp, setBackendOtp] = useState(null); // dev-only: OTP from backend response
  const [googleLoading, setGoogleLoading] = useState(false);
  // True only while we wait for OUR server (not while the person picks a Google account or types a code).
  const [serverCall, setServerCall] = useState(false);
  const [showWakeNote, setShowWakeNote] = useState(false);
  const { startSession, loginWithPassword, loginWithGoogle } = useAuth();
  // Google does not allow its sign-in page inside the Android WebView, so the app signs in through the native
  // plugin (account picker). An APK built before the plugin was added does not have it: it stays phone-only.
  const isNative = Capacitor.isNativePlatform();
  const googleAvailable = !isNative || Capacitor.isPluginAvailable('FirebaseAuthentication');
  const { showAlert } = useAlert();
  const otpRefs = useRef([]);

  useEffect(() => {
    let interval;
    if (step === 2 && (otpTimer > 0 || resendWait > 0)) {
      interval = setInterval(() => {
        setOtpTimer(t => Math.max(t - 1, 0));
        setResendWait(t => Math.max(t - 1, 0));
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [step, otpTimer, resendWait]);

  // If our server is slow to answer (it sleeps when nobody used it for a while), say so instead of looking frozen.
  useEffect(() => {
    if (!serverCall) {
      setShowWakeNote(false);
      return undefined;
    }
    const t = setTimeout(() => setShowWakeNote(true), 5000);
    return () => clearTimeout(t);
  }, [serverCall]);

  // Auto-submit when OTP is complete
  useEffect(() => {
    const otpString = otp.join('');
    if (step === 2 && otpString.length === 6) {
      handleVerifyOtp({ preventDefault: () => {} });
    }
  }, [otp]);

  const setupRecaptcha = () => {
    if (!window.recaptchaVerifier) {
      window.recaptchaVerifier = new RecaptchaVerifier(auth, 'recaptcha-container', {
        size: 'invisible',
      });
    }
  };

  // Throw the current reCAPTCHA away (it is bound to an element of the phone screen) so the next one starts clean.
  const clearRecaptcha = () => {
    const verifier = window.recaptchaVerifier;
    window.recaptchaVerifier = null;
    try { verifier?.clear(); } catch { /* it was already gone */ }
  };

  // Load the (invisible) reCAPTCHA as soon as the phone screen opens, so "Send code" does not have to wait for it.
  useEffect(() => {
    if (step !== 1 || method !== 'phone') return;
    try {
      setupRecaptcha();
      // Could not pre-load it (e.g. blocked): drop it so "Send code" starts from a clean state and can fall back.
      window.recaptchaVerifier.render().catch(clearRecaptcha);
    } catch {
      window.recaptchaVerifier = null;
    }
  }, [step, method]);

  // Going back removes the phone screen's reCAPTCHA element, so start fresh.
  const resetRecaptcha = () => {
    clearRecaptcha();
    window.confirmationResult = null;
  };

  /** The server-side half of a sign-in; shows the "waking up" note if it takes long. */
  const withServerWait = async (fn) => {
    setServerCall(true);
    try {
      return await fn();
    } finally {
      setServerCall(false);
    }
  };

  const openCodeLogin = (next) => {
    setMethod(next);
    openMode('login');
    setStep(1);
  };

  const openMode = (next) => {
    setMode(next);
    setPassword('');
    setRePassword('');
    setShowPassword(false);
  };

  const validIdentifier = () => {
    if (method === 'email' ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) : phoneNumber.length === 10) return true;
    showAlert(method === 'email' ? 'Please enter a valid e-mail address' : 'Please enter a valid phone number', 'warning');
    return false;
  };

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    if (!validIdentifier()) return;
    if (!password) {
      showAlert('Please enter your password', 'warning');
      return;
    }
    setLoading(true);
    try {
      await withServerWait(() => loginWithPassword(method === 'email' ? email.trim() : phoneNumber, password));
      showAlert('Logged in successfully!', 'success');
    } catch (err) {
      showAlert(err.message || 'Could not log in. Please try again.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSavePassword = async (e) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) {
      showAlert(`Password must be at least ${MIN_PASSWORD} characters`, 'warning');
      return;
    }
    if (password !== rePassword) {
      showAlert('The two passwords do not match', 'warning');
      return;
    }
    setLoading(true);
    try {
      await withServerWait(async () => {
        await api.setPassword(pending.passwordToken, password, rePassword);
        await startSession(pending);
      });
      showAlert('Password saved. You are logged in!', 'success');
    } catch (err) {
      showAlert(err.message || 'Could not save the password. Please try again.', 'error');
      if (err.status === 401) { // the 15 minutes ran out: start again with a new code
        setPending(null);
        setOtp(['', '', '', '', '', '']);
        setStep(1);
      }
    } finally {
      setLoading(false);
    }
  };

  // After a correct code: choose a password (sign-up, forgotten, or an account that never had one), otherwise go in.
  const afterCode = async (result) => {
    if (result.passwordToken && (mode === 'reset' || !result.hasPassword)) {
      setPending(result);
      setPassword('');
      setRePassword('');
      setStep(3);
      return;
    }
    await startSession(result);
    showAlert(mode === 'signup' ? 'You already have an account. Logged in!' : 'Logged in successfully!', 'success');
  };

  const showCodeScreen = (sent) => {
    setStep(2);
    setOtpTimer(sent?.expiresIn || DEFAULT_CODE_SECONDS);
    setResendWait(sent?.resendAfter || DEFAULT_RESEND_SECONDS);
  };

  // E-mail sign-in: the code is made, sent and checked by MsGate through our server. There is no fallback.
  const sendEmailCode = async () => {
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      showAlert('Please enter a valid e-mail address', 'warning');
      return;
    }
    setLoading(true);
    try {
      const res = await withServerWait(() => api.sendEmailOtp(address));
      setAuthMode('backend');
      showAlert(res.message || 'Code sent. Check your e-mail.', 'success');
      showCodeScreen(res);
    } catch (err) {
      if (err.code === 'SEND_UNCERTAIN') {
        setAuthMode('backend');
        showCodeScreen();
        showAlert(err.message, 'warning');
        return;
      }
      showAlert(err.message || 'Could not send the code. Please try again.', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Phone sign-in. MsGate first: our server asks MsGate to make the 6-digit code and text it, and MsGate checks it later
  // (this app never makes or sees a code). Firebase phone auth is only the fallback for when our server says it is safe
  // (SMS_FALLBACK: nothing was sent, and no limit refused it). A limit or a refusal is shown as it is, and after an
  // unconfirmed send (SEND_UNCERTAIN) we ask for the code instead of sending a second one.
  const handleSendOtp = async (e) => {
    if (e) e.preventDefault();
    if (method === 'email') {
      await sendEmailCode();
      return;
    }
    if (!phoneNumber || phoneNumber.length < 10) {
      showAlert('Please enter a valid phone number', 'warning');
      return;
    }
    setLoading(true);
    setBackendOtp(null);

    // ─── Attempt 1: MsGate, through our server ───
    try {
      const res = await withServerWait(() => api.sendOtp(phoneNumber));
      setAuthMode('backend');

      // In dev mode, backend may return the OTP for testing
      if (res.otp) {
        setBackendOtp(res.otp);
        console.log('Dev OTP:', res.otp);
      }

      showAlert(res.message || 'OTP sent successfully!', 'success');
      showCodeScreen(res);
      setLoading(false);
      return;
    } catch (backendErr) {
      if (backendErr.code === 'SEND_UNCERTAIN') {
        setAuthMode('backend');
        showCodeScreen();
        showAlert(backendErr.message, 'warning');
        setLoading(false);
        return;
      }
      if (backendErr.code !== 'SMS_FALLBACK') {
        showAlert(backendErr.message || 'Failed to send OTP. Please try again.', 'error');
        setLoading(false);
        return;
      }
      console.warn('MsGate OTP unavailable, falling back to Firebase phone auth:', backendErr.status);
    }

    // ─── Attempt 2 (fallback): Firebase Phone Auth ───
    try {
      setupRecaptcha();
      const formatPhone = phoneNumber.startsWith('+') ? phoneNumber : `+91${phoneNumber}`;
      const appVerifier = window.recaptchaVerifier;
      const confirmationResult = await signInWithPhoneNumber(auth, formatPhone, appVerifier);
      window.confirmationResult = confirmationResult;
      setAuthMode('firebase');

      showAlert('OTP sent successfully!', 'success');
      showCodeScreen();
    } catch (firebaseErr) {
      console.error('Firebase phone auth also failed:', firebaseErr.code || firebaseErr.message);
      // Clean up reCAPTCHA so it doesn't interfere
      if (window.recaptchaVerifier) {
        try { window.recaptchaVerifier.clear(); } catch (_) {}
        window.recaptchaVerifier = null;
      }
      window.confirmationResult = null;
      showAlert('Could not send the code right now. Please try again, or sign in with Google.', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Google sign-in through Firebase Authentication; the backend verifies the resulting Firebase ID token.
  // Website: Firebase popup. Android app: native Google account picker through the Capacitor plugin.
  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    try {
      let idToken;
      if (isNative) {
        await FirebaseAuthentication.signInWithGoogle();
        ({ token: idToken } = await FirebaseAuthentication.getIdToken({ forceRefresh: false }));
      } else {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        const result = await signInWithPopup(auth, provider);
        idToken = await result.user.getIdToken();
      }
      await withServerWait(() => loginWithGoogle(idToken));
      // The app has its own session now; do not leave a Firebase session behind on the device or in the browser.
      if (isNative) FirebaseAuthentication.signOut().catch(() => {});
      else signOut(auth).catch(() => {});
      showAlert('Logged in successfully!', 'success');
    } catch (err) {
      console.error('Google sign-in failed:', err.code || err.message);
      if (isNative) FirebaseAuthentication.signOut().catch(() => {});
      const nativeMessage = String(err?.message || '');
      // Closing the Android account picker rejects with Google status 12501 ("cancelled").
      if (isNative && (/^12501\b/.test(nativeMessage) || /cancel/i.test(nativeMessage))) return;
      // Status 10 = this build's signing key is not registered for Google sign-in in Firebase.
      if (isNative && /^10\b/.test(nativeMessage)) {
        showAlert('Google sign-in is not set up for this version of the app yet. Please use your phone number.', 'error');
        return;
      }
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') return;
      if (err.code === 'auth/popup-blocked') {
        showAlert('Your browser blocked the Google sign-in window. Please allow pop-ups for this site and try again.', 'warning');
      } else if (err.code === 'auth/unauthorized-domain') {
        showAlert('Google sign-in is not enabled for this website address yet.', 'error');
      } else {
        showAlert(err.message || 'Google sign-in failed. Please try again.', 'error');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  // A whole code arrived at once (pasted, or filled in by the keyboard / Android autofill from the SMS): spread it over
  // the six boxes. Filling the sixth box submits it, like typing the last digit does.
  const fillOtp = (digits) => {
    const next = Array.from({ length: OTP_LENGTH }, (_, i) => digits[i] || '');
    setOtp(next);
    otpRefs.current[Math.min(digits.length, OTP_LENGTH) - 1]?.focus();
  };

  const handleOtpChange = (index, value) => {
    const digits = value.replace(/\D/g, '');
    if (digits.length >= 4) {
      fillOtp(digits.slice(0, OTP_LENGTH));
      return;
    }
    if (value && !digits) return; // a letter or symbol
    const newOtp = [...otp];
    newOtp[index] = digits.slice(-1);
    setOtp(newOtp);
    if (digits && index < OTP_LENGTH - 1) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e) => {
    const digits = e.clipboardData.getData('text').replace(/\D/g, '');
    if (digits.length < 2) return; // a single digit pastes like typing
    e.preventDefault();
    fillOtp(digits.slice(0, OTP_LENGTH));
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleVerifyOtp = async (e) => {
    if (e) e.preventDefault();
    const otpString = otp.join('');
    if (otpString.length < 6) {
      showAlert('Please enter the complete 6-digit OTP', 'warning');
      return;
    }
    setLoading(true);
    try {
      let result;
      if (method === 'email') {
        result = await withServerWait(() => api.verifyEmailOtp(email.trim(), otpString));
      } else if (authMode === 'firebase' && window.confirmationResult) {
        const confirmed = await window.confirmationResult.confirm(otpString);
        const idToken = await confirmed.user.getIdToken();
        result = await withServerWait(() => api.verifyFirebaseOtp(idToken));
      } else {
        result = await withServerWait(() => api.verifyOtp(phoneNumber, otpString));
      }
      await afterCode(result);
    } catch (err) {
      console.error(err);
      showAlert(err.message || 'Invalid OTP', 'error');
    } finally {
      setLoading(false);
    }
  };

  const passwordField = (id, label, value, setValue, autoComplete, onEnter) => (
    <>
      <label className="ig-label" htmlFor={id}>{label}</label>
      <div className="phone-input-row">
        <input
          id={id}
          type={showPassword ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          maxLength={72}
          className="phone-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !loading && onEnter) onEnter(e); }}
        />
        <button type="button" className="pw-toggle" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
    </>
  );

  // ===== NEW PASSWORD SCREEN =====
  if (step === 3) {
    return (
      <div className="vibe-login page-dark">
        <div className="login-hero">
          <button type="button" className="login-back" aria-label="Back" onClick={() => { setPending(null); resetRecaptcha(); setOtp(['', '', '', '', '', '']); setStep(1); }}>
            <ArrowLeft size={22} />
          </button>
          <h1 className="login-title">{mode === 'reset' ? 'New password' : 'Create a password'}</h1>
          <p className="login-sub">Next time, log in with your {method === 'email' ? 'email address' : 'mobile number'} and this password.</p>
        </div>
        <div className="login-form-card">
          <form onSubmit={handleSavePassword}>
            {passwordField('new-password', `Password (at least ${MIN_PASSWORD} characters)`, password, setPassword, 'new-password')}
            {passwordField('re-password', 'Re-enter password', rePassword, setRePassword, 'new-password')}
            <button type="submit" className={`btn btn-primary btn-block login-submit ${loading ? 'btn-loading' : ''}`} disabled={loading}>
              {loading ? 'Saving…' : 'Save and continue'}
            </button>
          </form>
          {showWakeNote && (
            <p className="login-wake" role="status">Waking up the server… this can take up to a minute after a quiet spell.</p>
          )}
        </div>
      </div>
    );
  }

  // ===== WELCOME SCREEN: Google first, phone number as the fallback =====
  if (step === 0) {
    return (
      <div className="vibe-login vibe-welcome page-dark">
        <div className="welcome-decor" aria-hidden="true">
          <span className="wd wd1" />
          <span className="wd wd2" />
          <Heart className="wh wh1" size={22} fill="currentColor" />
          <Heart className="wh wh2" size={16} fill="currentColor" />
          <Heart className="wh wh3" size={28} fill="currentColor" />
          <Heart className="wh wh4" size={14} fill="currentColor" />
        </div>

        <div className="welcome-hero">
          <PetalBloom />
          <h1 className="welcome-title">Vi<span>bloom</span></h1>
          <p className="welcome-tag">Meet people who get your vibe</p>
          <p className="welcome-sub">Swipe, match and start a real conversation.</p>
        </div>

        <div className="login-form-card welcome-card">
          {googleAvailable ? (
            <>
              <button
                type="button"
                className={`google-btn ${googleLoading ? 'btn-loading' : ''}`}
                onClick={handleGoogleSignIn}
                disabled={googleLoading}
              >
                <GoogleLogo />
                <span>{googleLoading ? 'Signing in…' : 'Continue with Google'}</span>
              </button>

              <div className="login-divider"><span>or</span></div>

              <button type="button" className="phone-btn" onClick={() => openCodeLogin('phone')}>
                <Smartphone size={18} />
                <span>Use my phone number</span>
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-block login-submit" onClick={() => openCodeLogin('phone')}>
              <Smartphone size={18} />
              <span>Continue with phone number</span>
            </button>
          )}

          <button type="button" className="phone-btn email-btn" onClick={() => openCodeLogin('email')}>
            <Mail size={18} />
            <span>Use my email</span>
          </button>

          {showWakeNote && (
            <p className="login-wake" role="status">Waking up the server… the first sign-in after a quiet spell can take up to a minute.</p>
          )}

          <p className="login-terms">
            Vibloom is for adults aged 18 and over. By continuing you confirm you are 18+ and agree to our <a href="https://vibeme-frontend.onrender.com/terms.html" target="_blank" rel="noreferrer">Terms of Service</a> and <a href="https://vibeme-frontend.onrender.com/privacy.html" target="_blank" rel="noreferrer">Privacy Policy</a>.
          </p>
        </div>
      </div>
    );
  }

  // ===== PHONE NUMBER / EMAIL SCREEN =====
  if (step === 1) {
    return (
      <div className="vibe-login page-dark">
        <div className="login-hero">
          <button type="button" className="login-back" onClick={() => { if (mode !== 'login') { openMode('login'); return; } resetRecaptcha(); setStep(0); }} aria-label="Back">
            <ArrowLeft size={22} />
          </button>
          <h1 className="login-title">{{ login: 'Log in', signup: 'Create account', reset: 'Reset password' }[mode]}</h1>
          <p className="login-sub">
            {mode === 'login'
              ? `Use your ${method === 'email' ? 'email address' : 'mobile number'} and password.`
              : `We'll ${method === 'email' ? 'email' : 'text'} you a 6-digit code, then you choose a password.`}
          </p>
        </div>
        <div className="login-form-card">
          <div id="recaptcha-container"></div>
          <label className="ig-label" htmlFor={`login-${method}`}>{method === 'email' ? 'Email address' : 'Mobile number'}</label>
          {method === 'email' ? (
            <div className="phone-input-row">
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                className="phone-input"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !loading) (mode === 'login' ? handlePasswordLogin : handleSendOtp)(e); }}
              />
            </div>
          ) : (
          <div className="phone-input-row">
            <span className="phone-flag">🇮🇳</span>
            <div className="phone-sep" />
            <span className="phone-code">+91</span>
            <input
              id="login-phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              className="phone-input"
              placeholder="98765 43210"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
              onKeyDown={(e) => { if (e.key === 'Enter' && !loading) (mode === 'login' ? handlePasswordLogin : handleSendOtp)(e); }}
            />
          </div>
          )}

          {mode === 'login' && passwordField('login-password', 'Password', password, setPassword, 'current-password', handlePasswordLogin)}

          <button
            type="button"
            className={`btn btn-primary btn-block login-submit ${loading ? 'btn-loading' : ''}`}
            onClick={mode === 'login' ? handlePasswordLogin : handleSendOtp}
            disabled={loading}
          >
            {mode === 'login' ? (loading ? 'Logging in…' : 'Log in') : (loading ? 'Sending…' : 'Send code')}
          </button>

          {mode === 'login' ? (
            <>
              <button type="button" className="link-btn" onClick={() => openMode('reset')}>Forgot password?</button>
              <button type="button" className="link-btn" onClick={() => openMode('signup')}>New here? Create account</button>
            </>
          ) : (
            <button type="button" className="link-btn" onClick={() => openMode('login')}>Already have an account? Log in</button>
          )}

          {googleAvailable && (
            <button type="button" className="link-btn" onClick={handleGoogleSignIn} disabled={googleLoading || loading}>
              {googleLoading ? 'Signing in…' : 'Use Google instead'}
            </button>
          )}

          {showWakeNote && (
            <p className="login-wake" role="status">Waking up the server… this can take up to a minute after a quiet spell.</p>
          )}

          <p className="login-terms">
            By continuing, you confirm that you are 18 or older and agree to our <a href="https://vibeme-frontend.onrender.com/terms.html" target="_blank" rel="noreferrer">Terms of Service</a> and <a href="https://vibeme-frontend.onrender.com/privacy.html" target="_blank" rel="noreferrer">Privacy Policy</a>.
          </p>

          <div className="login-secure">
            <ShieldCheck size={16} />
            <span>Encrypted &amp; secure login</span>
          </div>
        </div>
      </div>
    );
  }

  // ===== OTP SCREEN =====
  return (
    <div className="vibe-login page-dark">
      <div className="login-hero">
        <button type="button" className="login-back" aria-label="Back" onClick={() => { resetRecaptcha(); setStep(1); setOtp(['', '', '', '', '', '']); setBackendOtp(null); }}>
          <ArrowLeft size={22} />
        </button>
        <h1 className="otp-title">Enter your code</h1>
        <p className="otp-sub">Sent to <span>{method === 'email' ? email.trim() : `+91 ${phoneNumber}`}</span></p>
      </div>
      <div className="login-form-card">
        <label className="ig-label otp-label">6-digit code</label>

        {backendOtp && (
          <div className="dev-otp">Dev OTP: {backendOtp}</div>
        )}

        <form onSubmit={handleVerifyOtp}>
          <div className="otp-boxes">
            {otp.map((digit, i) => (
              <input
                key={i}
                ref={el => otpRefs.current[i] = el}
                type="tel"
                inputMode="numeric"
                // The first box takes a whole code at once (keyboard / Android autofill suggestions from the SMS).
                maxLength={i === 0 ? OTP_LENGTH : 1}
                autoComplete={i === 0 ? 'one-time-code' : 'off'}
                className={`otp-box ${digit ? 'filled' : ''}`}
                value={digit}
                onChange={(e) => handleOtpChange(i, e.target.value)}
                onKeyDown={(e) => handleOtpKeyDown(i, e)}
                onPaste={handleOtpPaste}
                autoFocus={i === 0}
              />
            ))}
          </div>

          <div className="otp-timer">
            {otpTimer > 0
              ? `${Math.floor(otpTimer / 60)}:${String(otpTimer % 60).padStart(2, '0')}`
              : 'Didn’t arrive? Send a new code below'}
          </div>

          <button
            type="submit"
            className={`btn btn-primary btn-block login-submit ${loading ? 'btn-loading' : ''}`}
            disabled={loading}
          >
            {loading ? 'Verifying…' : 'Verify and continue'}
          </button>
        </form>

        {showWakeNote && (
          <p className="login-wake" role="status">Waking up the server… this can take up to a minute after a quiet spell.</p>
        )}

        <p className="otp-resend">
          Didn't get it?{' '}
          <button type="button" className="otp-resend-btn" disabled={loading || resendWait > 0} onClick={() => { setOtp(['', '', '', '', '', '']); handleSendOtp(); }}>
            {resendWait > 0 ? `Send a new code in ${resendWait}s` : 'Send a new code'}
          </button>
        </p>

        <div className="otp-note">
          <div className="otp-note-dot" />
          <p>Your {method === 'email' ? 'email address' : 'number'} is never shown to other members.{method === 'email' && ' Check your spam folder if the code is not there.'}</p>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;

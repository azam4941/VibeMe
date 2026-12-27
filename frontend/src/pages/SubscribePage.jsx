import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Crown, Check, Eye, Flame, Heart, MessageCircle, Video, ShieldCheck, AlertCircle, Loader2, ArrowLeft } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';
import {
  needsSubscription, hasFullAccess, formatINR, formatDate, pricePerWeek, savingsPercent, loadRazorpay,
} from '../utils/subscription';
import { CALLS_ENABLED } from '../config/features';
import './SubscribePage.css';

const BENEFITS = [
  { icon: <Eye size={16} />, text: 'See who likes you, with no blur' },
  { icon: <Flame size={16} />, text: 'Like or pass on anyone, unlimited' },
  { icon: <Heart size={16} />, text: 'Match with people who like you back' },
  { icon: <MessageCircle size={16} />, text: 'Chat with all your matches' },
  // Only advertise calls while they exist (config/features.js).
  ...(CALLS_ENABLED ? [{ icon: <Video size={16} />, text: 'Voice and video calls' }] : []),
];

const BADGES = { monthly: 'Most popular', yearly: 'Best value' };
const DEFAULT_PLAN = 'monthly';

const SubscribePage = () => {
  const navigate = useNavigate();
  const { user, updateLocalUser, logout } = useAuth();

  const [status, setStatus] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState(DEFAULT_PLAN);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  // Money was taken but the confirmation call failed (e.g. dropped connection): keep it so we can retry.
  const [pendingVerification, setPendingVerification] = useState(null);

  const loadStatus = useCallback(async () => {
    setLoadError('');
    try {
      setStatus(await api.getSubscriptionStatus());
    } catch (err) {
      setLoadError(err.message || 'Could not load plans');
    }
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  // Women (and admins) never need to pay.
  if (!needsSubscription(user)) return <Navigate to="/discover" replace />;

  const plans = status?.plans || [];
  const weekly = plans.find((p) => p.id === 'weekly');
  const plan = plans.find((p) => p.id === selected) || plans[0];
  const canLeave = hasFullAccess(user);

  const finishSuccess = (updatedUser) => {
    // Use the user the server just returned, so the gate opens even if a separate refresh would fail.
    if (updatedUser) updateLocalUser(updatedUser);
    setSuccess(true);
    setTimeout(() => navigate('/discover', { replace: true }), 1500);
  };

  const confirmPayment = async (payload) => {
    setError('');
    setProcessing(true);
    try {
      const result = await api.verifySubscriptionPayment(payload);
      setPendingVerification(null);
      finishSuccess(result.user);
    } catch (err) {
      setPendingVerification(payload);
      setError(`Your payment went through, but we could not confirm it yet: ${err.message}`);
    } finally {
      setProcessing(false);
    }
  };

  const handlePay = async () => {
    if (!plan || processing) return;
    setError('');
    setProcessing(true);
    try {
      const order = await api.createSubscriptionOrder(plan.id);
      const Razorpay = await loadRazorpay();

      const checkout = new Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        name: 'Vibloom',
        description: `${order.plan.label} subscription`,
        prefill: { contact: user?.phoneNumber || '', email: user?.email || '' },
        // Inside the Android app, Razorpay only offers PhonePe, Google Pay, Paytm etc. when told it may open them.
        ...(window.Capacitor?.getPlatform?.() === 'android' ? { webview_intent: true } : {}),
        // UPI first, then the other methods.
        config: {
          display: {
            blocks: { upi: { name: 'Pay with any UPI app', instruments: [{ method: 'upi' }] } },
            sequence: ['block.upi'],
            preferences: { show_default_blocks: true },
          },
        },
        theme: { color: getComputedStyle(document.documentElement).getPropertyValue('--purple').trim() || '#E23D6D' },
        handler: (response) => confirmPayment({
          razorpayOrderId: response.razorpay_order_id,
          razorpayPaymentId: response.razorpay_payment_id,
          razorpaySignature: response.razorpay_signature,
        }),
        modal: { ondismiss: () => setProcessing(false) },
      });
      checkout.on('payment.failed', (response) => {
        setError(response?.error?.description || 'The payment failed. You have not been charged.');
        setProcessing(false);
      });
      checkout.open();
    } catch (err) {
      setError(err.message || 'Could not start the payment');
      setProcessing(false);
    }
  };

  const handleSignOut = () => {
    if (window.confirm('Are you sure you want to sign out?')) logout();
  };

  if (success) {
    return (
      <div className="sub-page sub-success">
        <div className="sub-success-icon"><Check size={40} /></div>
        <h2>You're in!</h2>
        <p>Your subscription is active. Time to find your vibe.</p>
      </div>
    );
  }

  return (
    <div className="sub-page">
      <div className="sub-hero">
        {/* Without a subscription people can still browse (blurred), so they can always go back. */}
        <button
          className="sub-back"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/discover', { replace: true }))}
          aria-label="Back"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="sub-crown"><Crown size={28} /></div>
        <h1 className="sub-title">{canLeave ? 'Your subscription' : 'Unlock Vibloom'}</h1>
        <p className="sub-sub">
          {canLeave
            ? 'Add more time any time. It stacks on what you have left.'
            : 'Vibloom is free for women. Subscribe to see who likes you, like and pass on people, match and chat.'}
        </p>
      </div>

      <div className="sub-body">
        {status?.active && (
          <div className="sub-active">
            <ShieldCheck size={18} />
            <span>
              Active until <b>{formatDate(status.expiresAt)}</b> · {status.daysLeft} {status.daysLeft === 1 ? 'day' : 'days'} left
            </span>
          </div>
        )}

        <ul className="sub-benefits">
          {BENEFITS.map((b) => (
            <li key={b.text}><span className="sub-benefit-icon">{b.icon}</span>{b.text}</li>
          ))}
        </ul>

        {loadError ? (
          <div className="sub-error">
            <AlertCircle size={16} /><span>{loadError}</span>
            <button className="sub-link" onClick={loadStatus}>Retry</button>
          </div>
        ) : !status ? (
          <div className="sub-loading"><div className="spinner" /></div>
        ) : (
          <div className="sub-plans" role="radiogroup" aria-label="Subscription plans">
            {plans.map((p) => {
              const save = savingsPercent(p, weekly);
              const badge = BADGES[p.id];
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={selected === p.id}
                  className={`sub-plan ${selected === p.id ? 'sel' : ''}`}
                  onClick={() => setSelected(p.id)}
                  disabled={processing}
                >
                  {badge && <span className="sub-badge">{badge}</span>}
                  <span className="sub-radio">{selected === p.id && <Check size={12} />}</span>
                  <span className="sub-plan-main">
                    <span className="sub-plan-name">{p.label}</span>
                    <span className="sub-plan-sub">
                      {p.id === 'weekly' ? 'Try it out' : `${formatINR(pricePerWeek(p).toFixed(0))}/week`}
                      {save > 0 && <span className="sub-save"> · Save {save}%</span>}
                    </span>
                  </span>
                  <span className="sub-price">{formatINR(p.price)}</span>
                </button>
              );
            })}
          </div>
        )}

        {error && (
          <div className="sub-error">
            <AlertCircle size={16} /><span>{error}</span>
            {pendingVerification && (
              <button className="sub-link" onClick={() => confirmPayment(pendingVerification)} disabled={processing}>
                Try again
              </button>
            )}
          </div>
        )}

        <button
          className="btn btn-primary sub-pay"
          onClick={handlePay}
          disabled={!plan || processing || !!pendingVerification}
        >
          {processing ? <><Loader2 size={18} className="sub-spin" /> Processing…</> : plan ? `Pay ${formatINR(plan.price)}` : 'Pay'}
        </button>

        <p className="sub-fine">
          One-time payment, no auto-renewal. Access starts right away. Pay securely with UPI, cards or net banking via Razorpay.
        </p>

        {!canLeave && (
          <div className="sub-links">
            <button className="sub-link" onClick={() => navigate('/profile')}>My profile</button>
            <span>·</span>
            <button className="sub-link" onClick={handleSignOut}>Sign out</button>
          </div>
        )}
      </div>
    </div>
  );
};

export default SubscribePage;

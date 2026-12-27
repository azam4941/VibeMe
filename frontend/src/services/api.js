// API URL is set at build time via VITE_API_URL environment variable.
// If not provided, we fall back to production backend so APKs keep working.
const getApiBase = () => {
  const prodDefault = 'https://vibeme-backend.onrender.com/api';

  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }

  // Optional runtime override (useful for local backend testing on phone).
  const runtimeApi = localStorage.getItem('ct_api_base');
  if (runtimeApi) {
    return runtimeApi;
  }

  // Capacitor/Android build: default to deployed backend.
  if (window?.Capacitor) return prodDefault;

  const hostname = window.location.hostname;
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return `http://${hostname}:3001/api`;
  }
  // Production default (Render): when env isn't injected, use the deployed backend.
  return prodDefault;
};

// Expose the server origin (without /api) for socket.js
export const getServerBase = () => {
  const apiBase = getApiBase();
  return apiBase.replace(/\/api\/?$/, '');
};

const API_BASE = getApiBase();
console.log('🔗 API Base URL:', API_BASE);

class ApiService {
  getToken() {
    return localStorage.getItem('ct_token');
  }

  setToken(token) {
    localStorage.setItem('ct_token', token);
  }

  setUser(user) {
    localStorage.setItem('ct_user', JSON.stringify(user));
  }

  getUser() {
    const user = localStorage.getItem('ct_user');
    return user ? JSON.parse(user) : null;
  }

  clearToken() {
    localStorage.removeItem('ct_token');
    localStorage.removeItem('ct_user');
  }

  async request(endpoint, options = {}) {
    const token = this.getToken();
    const headers = {
      'Content-Type': 'application/json',
      'Bypass-Tunnel-Reminder': 'true',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...options.headers,
    };

    let res;
    try {
      res = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        headers,
      });
    } catch (error) {
      throw new Error(`Network error: cannot reach server (${API_BASE}). Check internet/backend deployment.`);
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: 'Request failed' }));
      const error = new Error(err.message || `Error ${res.status}`);
      error.status = res.status;
      error.code = err.code;
      if (res.status === 402 && err.code === 'SUBSCRIPTION_REQUIRED') {
        // The server says this account has no active subscription (e.g. it just expired).
        window.dispatchEvent(new CustomEvent('subscription-required'));
      }
      throw error;
    }

    return res.json();
  }

  // Fire-and-forget request that wakes a sleeping server (the free Render plan stops it after 15 idle minutes).
  // Called as soon as the sign-in screen shows, so the server is already awake when the person taps "Continue".
  warmUp() {
    return fetch(`${API_BASE}/health`, { cache: 'no-store' }).catch(() => {});
  }

  // Auth
  sendEmailOtp(email) {
    return this.request('/auth/email-otp/send', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  }

  verifyEmailOtp(email, otp) {
    return this.request('/auth/email-otp/verify', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    });
  }

  sendOtp(phoneNumber) {
    return this.request('/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber }),
    });
  }

  verifyOtp(phoneNumber, otp) {
    return this.request('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber, otp }),
    });
  }

  verifyFirebaseOtp(idToken) {
    return this.request('/auth/verify-firebase', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
  }

  passwordLogin(identifier, password) {
    return this.request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    });
  }

  setPassword(passwordToken, password, confirmPassword) {
    return this.request('/auth/password', {
      method: 'POST',
      body: JSON.stringify({ passwordToken, password, confirmPassword }),
    });
  }

  // Google sign-in: `idToken` is the Firebase ID token obtained after signing in with Google.
  verifyGoogle(idToken) {
    return this.request('/auth/verify-google', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
  }

  // Users
  getProfile() {
    return this.request('/users/me');
  }

  updateProfile(data) {
    return this.request('/users/me', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  requestVerification(idPhotoUrl) {
    return this.request('/users/me/verify-request', {
      method: 'PUT',
      body: JSON.stringify({ idPhotoUrl }),
    });
  }

  blockUser(userId, reason) {
    return this.request('/users/me/block', {
      method: 'POST',
      body: JSON.stringify({ userId, reason }),
    });
  }

  unblockUser(userId) {
    return this.request('/users/me/unblock', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  }

  updateFcmToken(token) {
    return this.request('/users/me/fcm-token', {
      method: 'PUT',
      body: JSON.stringify({ token }),
    });
  }

  getUserById(id) {
    return this.request(`/users/${id}`);
  }

  // Discovery (the swipe deck) and matching
  discover(filters = {}) {
    const params = new URLSearchParams();
    if (filters.minAge) params.set('minAge', filters.minAge);
    if (filters.maxAge) params.set('maxAge', filters.maxAge);
    if (filters.city) params.set('city', filters.city);
    if (filters.lookingFor) params.set('lookingFor', filters.lookingFor);
    if (filters.interests) params.set('interests', typeof filters.interests === 'string' ? filters.interests : filters.interests.join(','));
    if (filters.limit) params.set('limit', filters.limit);
    return this.request(`/discover?${params.toString()}`);
  }

  getInterests() {
    return this.request('/discover/interests');
  }

  swipe(userId, action) {
    return this.request('/matches/swipe', {
      method: 'POST',
      body: JSON.stringify({ userId, action }),
    });
  }

  getMatches() {
    return this.request('/matches');
  }

  // People who liked you and are waiting for an answer: [{ likeId, likedAt, user }]
  getLikes() {
    return this.request('/matches/likes');
  }

  unmatch(matchId) {
    return this.request(`/matches/${matchId}`, { method: 'DELETE' });
  }

  // Chat
  getChatRooms() {
    return this.request('/chat/rooms');
  }

  getChatRoom(roomId) {
    return this.request(`/chat/rooms/${roomId}`);
  }

  createChatRoom(userId) {
    return this.request('/chat/rooms', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  }

  getMessages(roomId, limit = 50, skip = 0) {
    return this.request(`/chat/rooms/${roomId}/messages?limit=${limit}&skip=${skip}`);
  }

  markAsRead(roomId) {
    return this.request(`/chat/rooms/${roomId}/read`, { method: 'POST' });
  }

  getUnreadCount() {
    return this.request('/chat/unread');
  }

  blockChatRoom(roomId) {
    return this.request(`/chat/rooms/${roomId}/block`, { method: 'PUT' });
  }

  // Admin
  getAdminDashboard() {
    return this.request('/admin/dashboard');
  }

  getAdminUsers() {
    return this.request('/admin/users');
  }

  adminBlockUser(id, reason) {
    return this.request(`/admin/users/${id}/block`, {
      method: 'PUT',
      body: JSON.stringify({ reason }),
    });
  }

  adminUnblockUser(id) {
    return this.request(`/admin/users/${id}/unblock`, { method: 'PUT' });
  }

  verifyUser(id, status = 'verified') {
    return this.request(`/admin/users/${id}/verify`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
  }

  getAdminReports(status) {
    const q = status ? `?status=${status}` : '';
    return this.request(`/admin/reports${q}`);
  }

  updateReport(id, data) {
    return this.request(`/admin/reports/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  // Report a user
  createReport(data) {
    return this.request('/reports', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Notifications
  getNotifications() {
    return this.request('/notifications');
  }

  getUnreadNotifCount() {
    return this.request('/notifications/unread-count');
  }

  markAllNotifRead() {
    return this.request('/notifications/read-all', { method: 'PUT' });
  }

  markNotifRead(id) {
    return this.request(`/notifications/${id}/read`, { method: 'PUT' });
  }

  deleteNotif(id) {
    return this.request(`/notifications/${id}`, { method: 'DELETE' });
  }

  // Subscriptions (required for men, free for women)
  getSubscriptionStatus() {
    return this.request('/subscriptions/status');
  }

  createSubscriptionOrder(planId) {
    return this.request('/subscriptions/order', {
      method: 'POST',
      body: JSON.stringify({ planId }),
    });
  }

  verifySubscriptionPayment({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
    return this.request('/subscriptions/verify', {
      method: 'POST',
      body: JSON.stringify({ razorpayOrderId, razorpayPaymentId, razorpaySignature }),
    });
  }

  // Account Management
  pauseAccount() {
    return this.request('/users/me/pause', { method: 'PUT' });
  }

  resumeAccount() {
    return this.request('/users/me/resume', { method: 'PUT' });
  }

  claimPlayAccess() {
    return this.request('/users/me/play-free', { method: 'POST' });
  }

  deleteAccount() {
    return this.request('/users/me', { method: 'DELETE' });
  }

  // Approximate position, used only to sort Discover nearest-first. The server rounds it (about 1 km).
  updateLocation(latitude, longitude) {
    return this.request('/users/me/location', {
      method: 'PUT',
      body: JSON.stringify({ latitude, longitude }),
    });
  }

  clearLocation() {
    return this.request('/users/me/location', { method: 'DELETE' });
  }
}

export const api = new ApiService();
export default api;

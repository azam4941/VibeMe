import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Camera, ArrowLeft, MapPin, AlertCircle, CheckCircle, X, Plus } from 'lucide-react';
import api from '../services/api';
import {
  GENDER_OPTIONS, INTERESTED_IN_OPTIONS, GOAL_OPTIONS, INTEREST_OPTIONS,
  MAX_PHOTOS, MIN_AGE, MAX_AGE, calculateAge, toDateInputValue, maxDobForAdult, isProfileComplete,
} from '../utils/profile';
import './ProfileSetupPage.css';

const STEP_TITLES = ['About you', 'Who do you want to meet?', 'Show your best self', 'Your interests'];

const ProfileSetupPage = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const { user, refreshUser } = useAuth();
  const isFirstTime = !isProfileComplete(user);

  const [formStep, setFormStep] = useState(1);
  const [name, setName] = useState(user?.name === 'New User' ? '' : (user?.name || ''));
  const [gender, setGender] = useState(user?.gender || '');
  const [dob, setDob] = useState(toDateInputValue(user?.dateOfBirth));
  const [interestedIn, setInterestedIn] = useState(user?.interestedIn || []);
  const [lookingFor, setLookingFor] = useState(user?.lookingFor || '');
  const [photos, setPhotos] = useState(user?.photos?.length ? user.photos : (user?.profilePhoto ? [user.profilePhoto] : []));
  const [bio, setBio] = useState(user?.bio || '');
  const [location, setLocation] = useState(user?.location || '');
  const [selectedInterests, setSelectedInterests] = useState(user?.interests || []);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState({});
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState(false);

  const age = calculateAge(dob);
  // Gender decides who pays, so the server refuses to change it once it has been set.
  const genderLocked = !!user?.gender;
  const clearError = (key) => setErrors((prev) => ({ ...prev, [key]: '' }));

  const toggleIn = (setter, value, max) =>
    setter((prev) => (prev.includes(value) ? prev.filter((v) => v !== value) : prev.length >= max ? prev : [...prev, value]));

  // ───── Photos ─────
  const resizeImage = (dataUrl) =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not read that image'));
      img.onload = () => {
        const MAX = 800;
        let { width, height } = img;
        if (width > height) {
          if (width > MAX) { height *= MAX / width; width = MAX; }
        } else if (height > MAX) { width *= MAX / height; height = MAX; }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.src = dataUrl;
    });

  const readFile = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read that file'));
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(file);
    });

  const handlePhotosChange = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    clearError('photos');

    const room = MAX_PHOTOS - photos.length;
    const added = [];
    for (const file of files.slice(0, room)) {
      if (!file.type.startsWith('image/')) { setErrors((p) => ({ ...p, photos: 'Only image files can be uploaded' })); continue; }
      if (file.size > 8 * 1024 * 1024) { setErrors((p) => ({ ...p, photos: 'Each photo must be under 8MB' })); continue; }
      try {
        added.push(await resizeImage(await readFile(file)));
      } catch (err) {
        setErrors((p) => ({ ...p, photos: err.message }));
      }
    }
    if (files.length > room) setErrors((p) => ({ ...p, photos: `You can add up to ${MAX_PHOTOS} photos` }));
    if (added.length) setPhotos((prev) => [...prev, ...added]);
  };

  const removePhoto = (index) => setPhotos((prev) => prev.filter((_, i) => i !== index));
  const makeMain = (index) => setPhotos((prev) => [prev[index], ...prev.filter((_, i) => i !== index)]);

  // ───── Navigation / validation ─────
  const handleBack = () => {
    if (formStep > 1) setFormStep(formStep - 1);
    else if (!isFirstTime) navigate('/profile');
  };

  const validateStep = (step) => {
    const errs = {};
    if (step === 1) {
      if (!name.trim()) errs.name = 'Name is required';
      else if (name.trim().length < 2) errs.name = 'Name must be at least 2 characters';
      else if (name.trim().length > 50) errs.name = 'Name must be under 50 characters';
      if (!gender) errs.gender = 'Please choose one';
      if (!dob) errs.dob = 'Date of birth is required';
      else if (age === null || age > MAX_AGE) errs.dob = 'Please enter a valid date of birth';
      else if (age < MIN_AGE) errs.dob = `You must be at least ${MIN_AGE} years old to use VibeMe`;
    }
    if (step === 2 && interestedIn.length === 0) errs.interestedIn = 'Choose at least one option';
    if (step === 3) {
      if (photos.length === 0) errs.photos = 'Add at least one photo';
      if (bio.length > 500) errs.bio = 'Bio must be under 500 characters';
      if (location.length > 100) errs.location = 'Location must be under 100 characters';
    }
    if (step === 4 && selectedInterests.length === 0) errs.interests = 'Pick at least one interest';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const goNext = () => { if (validateStep(formStep)) setFormStep(formStep + 1); };

  const handleSubmit = async () => {
    if (!validateStep(4)) return;
    setLoading(true);
    setSaveError('');
    setSaveSuccess(false);
    try {
      await api.updateProfile({
        name: name.trim(),
        gender,
        dateOfBirth: dob,
        interestedIn,
        lookingFor,
        bio: bio.trim(),
        location: location.trim(),
        photos,
        interests: selectedInterests,
      });
      await refreshUser();
      setSaveSuccess(true);
      setTimeout(() => navigate('/discover'), 800);
    } catch (err) {
      setSaveError(err.message || 'Failed to save profile. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="setup-page">
      <div className="setup-header">
        <div className="setup-top-row">
          {(!isFirstTime || formStep > 1) ? (
            <button className="back-btn" onClick={handleBack}><ArrowLeft size={20} /></button>
          ) : <div style={{ width: 36 }} />}
          <div className="setup-steps">
            {[1, 2, 3, 4].map((s) => (
              <div key={s} className={`step-dot ${s < formStep ? 'done' : ''} ${s === formStep ? 'active' : ''}`} />
            ))}
          </div>
        </div>
        <h2 className="setup-title">{isFirstTime ? 'Welcome to VibeMe ✨' : 'Edit your profile'}</h2>
        <p className="setup-sub">Step {formStep} of 4 — {STEP_TITLES[formStep - 1]}</p>
      </div>

      <div className="setup-body">
        {saveError && (
          <div className="setup-error-banner"><AlertCircle size={16} /><span>{saveError}</span></div>
        )}
        {saveSuccess && (
          <div className="setup-success-banner"><CheckCircle size={16} /><span>Profile saved!</span></div>
        )}

        {/* ───── Step 1: About you ───── */}
        {formStep === 1 && (
          <div className="animate-slideUp">
            <div className="input-group">
              <label className="ig-label">YOUR FIRST NAME *</label>
              <input
                className={`ig-input ${errors.name ? 'ig-input-error' : ''}`}
                placeholder="e.g. Priya"
                value={name}
                onChange={(e) => { setName(e.target.value); clearError('name'); }}
                maxLength={50}
              />
              {errors.name && <div className="field-error"><AlertCircle size={12} /> {errors.name}</div>}
            </div>

            <div className="input-group">
              <label className="ig-label">I AM *</label>
              <div className="choice-row">
                {GENDER_OPTIONS.map((g) => (
                  <button key={g.value} type="button" className={`choice-btn ${gender === g.value ? 'sel' : ''}`}
                    disabled={genderLocked}
                    onClick={() => { setGender(g.value); clearError('gender'); }}>
                    {g.label}
                  </button>
                ))}
              </div>
              {errors.gender && <div className="field-error"><AlertCircle size={12} /> {errors.gender}</div>}
              <div className="field-hint" style={{ textAlign: 'left' }}>
                {genderLocked
                  ? 'Your gender can’t be changed once it is set.'
                  : 'Choose carefully: you can’t change this later. VibeMe is free for women; men subscribe to swipe, match and chat.'}
              </div>
            </div>

            <div className="input-group">
              <label className="ig-label">DATE OF BIRTH * (you must be 18+)</label>
              <input
                type="date"
                className={`ig-input ${errors.dob ? 'ig-input-error' : ''}`}
                value={dob}
                max={maxDobForAdult()}
                onChange={(e) => { setDob(e.target.value); clearError('dob'); }}
              />
              {errors.dob && <div className="field-error"><AlertCircle size={12} /> {errors.dob}</div>}
              {!errors.dob && age !== null && age >= MIN_AGE && age <= MAX_AGE && <div className="field-hint">You are {age} years old. Only your age is shown on your profile.</div>}
            </div>

            <button className="btn btn-primary btn-block setup-next" onClick={goNext}>Continue</button>
          </div>
        )}

        {/* ───── Step 2: Preferences ───── */}
        {formStep === 2 && (
          <div className="animate-slideUp">
            <div className="input-group">
              <label className="ig-label">SHOW ME *</label>
              <div className="choice-col">
                {INTERESTED_IN_OPTIONS.map((o) => (
                  <button key={o.value} type="button" className={`choice-btn wide ${interestedIn.includes(o.value) ? 'sel' : ''}`}
                    onClick={() => { toggleIn(setInterestedIn, o.value, 3); clearError('interestedIn'); }}>
                    {o.label}
                  </button>
                ))}
              </div>
              {errors.interestedIn && <div className="field-error"><AlertCircle size={12} /> {errors.interestedIn}</div>}
            </div>

            <div className="input-group">
              <label className="ig-label">I'M LOOKING FOR</label>
              <div className="choice-col">
                {GOAL_OPTIONS.map((o) => (
                  <button key={o.value} type="button" className={`choice-btn wide ${lookingFor === o.value ? 'sel' : ''}`}
                    onClick={() => setLookingFor(lookingFor === o.value ? '' : o.value)}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setup-btns-row">
              <button className="btn btn-secondary flex-1" onClick={() => setFormStep(1)}>Back</button>
              <button className="btn btn-primary flex-2" onClick={goNext}>Continue</button>
            </div>
          </div>
        )}

        {/* ───── Step 3: Photos, bio, city ───── */}
        {formStep === 3 && (
          <div className="animate-slideUp">
            <div className="input-group">
              <label className="ig-label">YOUR PHOTOS * (up to {MAX_PHOTOS}, the first is your main photo)</label>
              <input type="file" ref={fileInputRef} onChange={handlePhotosChange} style={{ display: 'none' }} accept="image/*" multiple />
              <div className="photo-grid">
                {photos.map((src, i) => (
                  <div key={i} className="photo-slot" style={{ backgroundImage: `url(${src})` }}>
                    {i === 0 ? <span className="photo-main-badge">Main</span> : (
                      <button type="button" className="photo-make-main" onClick={() => makeMain(i)}>Make main</button>
                    )}
                    <button type="button" className="photo-remove" onClick={() => removePhoto(i)} aria-label="Remove photo"><X size={14} /></button>
                  </div>
                ))}
                {photos.length < MAX_PHOTOS && (
                  <button type="button" className="photo-slot photo-add" onClick={() => fileInputRef.current?.click()}>
                    {photos.length === 0 ? <Camera size={26} /> : <Plus size={26} />}
                    <span>Add photo</span>
                  </button>
                )}
              </div>
              {errors.photos && <div className="field-error"><AlertCircle size={12} /> {errors.photos}</div>}
            </div>

            <div className="input-group">
              <label className="ig-label">ABOUT ME</label>
              <textarea
                className={`ig-textarea ${errors.bio ? 'ig-input-error' : ''}`}
                value={bio}
                onChange={(e) => { setBio(e.target.value); clearError('bio'); }}
                placeholder="A line or two about you, what you enjoy, what you're looking for..."
                maxLength={500}
              />
              {errors.bio && <div className="field-error"><AlertCircle size={12} /> {errors.bio}</div>}
              <div className="field-hint">{bio.length}/500 characters</div>
            </div>

            <div className="input-group">
              <label className="ig-label">CITY</label>
              <div className="ig-input-with-icon">
                <MapPin size={16} className="ig-icon" />
                <input
                  className={`ig-input ig-input-icon ${errors.location ? 'ig-input-error' : ''}`}
                  placeholder="e.g. Mumbai"
                  value={location}
                  onChange={(e) => { setLocation(e.target.value); clearError('location'); }}
                  maxLength={100}
                />
              </div>
              {errors.location && <div className="field-error"><AlertCircle size={12} /> {errors.location}</div>}
            </div>

            <div className="setup-btns-row">
              <button className="btn btn-secondary flex-1" onClick={() => setFormStep(2)}>Back</button>
              <button className="btn btn-primary flex-2" onClick={goNext}>Continue</button>
            </div>
          </div>
        )}

        {/* ───── Step 4: Interests ───── */}
        {formStep === 4 && (
          <div className="animate-slideUp">
            <div className="input-group">
              <label className="ig-label">THINGS I LOVE (pick up to 10)</label>
              <div className="interest-grid">
                {INTEREST_OPTIONS.map((v) => (
                  <div key={v} className={`int-chip ${selectedInterests.includes(v) ? 'sel' : ''}`}
                    onClick={() => { toggleIn(setSelectedInterests, v, 10); clearError('interests'); }}>
                    {v}
                  </div>
                ))}
              </div>
              <div className="field-hint">{selectedInterests.length} selected — 3 or more makes a better profile</div>
              {errors.interests && <div className="field-error"><AlertCircle size={12} /> {errors.interests}</div>}
            </div>

            <div className="setup-btns-row">
              <button className="btn btn-secondary flex-1" onClick={() => setFormStep(3)}>Back</button>
              <button className="btn btn-primary flex-2" onClick={handleSubmit} disabled={loading}>
                {loading ? 'Saving...' : isFirstTime ? 'Start matching' : 'Save profile'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ProfileSetupPage;

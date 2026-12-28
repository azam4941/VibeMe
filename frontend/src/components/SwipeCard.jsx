import React from 'react';
import { motion, useMotionValue, useTransform, useAnimation } from 'framer-motion';
import { MapPin, BadgeCheck, Lock } from 'lucide-react';
import { getInitials, goalLabel } from '../utils/profile';
import './SubscribeBanner.css'; // the shared look of a locked (blurred) photo

// The exit direction comes from <AnimatePresence custom={dir}> so button taps and drags animate the same way.
const variants = {
  exit: (dir) => ({
    x: (dir || 0) * 700,
    rotate: (dir || 0) * 18,
    opacity: 0,
    transition: { duration: 0.28 },
  }),
};

const SwipeCard = ({ user, index, totalCards, onSwipe, onClick }) => {
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-200, 0, 200], [-12, 0, 12]);
  const likeOpacity = useTransform(x, [30, 120], [0, 1]);
  const nopeOpacity = useTransform(x, [-30, -120], [0, 1]);
  const controls = useAnimation();

  const isFront = index === 0;
  // Without a subscription the server sends a blurred, nameless card: it cannot be swiped, only tapped (to subscribe).
  const locked = !!user.locked;

  const handleDragEnd = (_, info) => {
    const threshold = 110;
    if (info.offset.x > threshold || info.velocity.x > 600) {
      onSwipe(user, 'like');
    } else if (info.offset.x < -threshold || info.velocity.x < -600) {
      onSwipe(user, 'pass');
    } else {
      controls.start({ x: 0, transition: { type: 'spring', stiffness: 300, damping: 22 } });
    }
  };

  return (
    <motion.div
      className="deck-card-wrap"
      custom={0}
      variants={variants}
      exit="exit"
      style={{
        zIndex: totalCards - index,
        pointerEvents: isFront ? 'auto' : 'none',
        opacity: index > 2 ? 0 : 1,
        x: isFront ? x : 0,
        rotate: isFront ? rotate : 0,
        scale: isFront ? 1 : index === 1 ? 0.95 : 0.9,
        y: isFront ? 0 : index === 1 ? 14 : 28,
      }}
      animate={controls}
      drag={isFront && !locked ? 'x' : false}
      dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }}
      dragElastic={0.9}
      onDragEnd={handleDragEnd}
      onTap={isFront ? onClick : undefined}
    >
      <div className={`deck-card ${locked ? 'locked' : ''}`}>
        {user.profilePhoto ? (
          <img className={`deck-photo ${locked ? 'locked-photo' : ''}`} src={user.profilePhoto} alt={locked ? 'Locked profile' : user.name} draggable={false} />
        ) : locked ? (
          <div className="deck-photo locked-photo-fallback"><Lock size={48} /></div>
        ) : (
          <div className="deck-photo deck-photo-fallback">{getInitials(user.name)}</div>
        )}

        {isFront && !locked && (
          <>
            <motion.div style={{ opacity: likeOpacity }} className="deck-stamp like">LIKE</motion.div>
            <motion.div style={{ opacity: nopeOpacity }} className="deck-stamp nope">NOPE</motion.div>
          </>
        )}

        {locked && (
          <div className="deck-lock-chip"><Lock size={13} /> Subscribe to see who</div>
        )}

        {user.isSample && <div className="deck-sample-chip">Sample profile</div>}

        <div className="deck-gradient" />

        <div className="deck-info">
          <div className="deck-name-row">
            <span className="deck-name">{user.name}{user.age ? `, ${user.age}` : ''}</span>
            {user.isVerified && <BadgeCheck size={20} className="deck-verified" />}
          </div>
          {(user.location || user.distanceLabel) && (
            <div className="deck-meta">
              <MapPin size={13} /> {[user.location, user.distanceLabel].filter(Boolean).join(' · ')}
            </div>
          )}
          {user.lookingFor && <div className="deck-goal">{goalLabel(user.lookingFor)}</div>}
          {user.bio && (
            <p className="deck-bio">{user.bio.length > 110 ? `${user.bio.slice(0, 110)}…` : user.bio}</p>
          )}
          {user.interests?.length > 0 && (
            <div className="deck-tags">
              {user.interests.slice(0, 4).map((item) => (
                <span key={item} className="deck-tag">{item}</span>
              ))}
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
};

export default SwipeCard;

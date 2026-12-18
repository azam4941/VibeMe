#!/usr/bin/env node
/**
 * Demo-profile generator for the PetaloMe dating app: 100 women + 100 men (all adults, ages 21-38).
 * The generated profiles are fictional DEV/DEMO data. Do not load them into a live database.
 *
 * Usage (run from /backend):
 *   node scripts/seed-profiles.js                      Dry run: validate + print a summary (no DB access)
 *   node scripts/seed-profiles.js --prompts out.json   Also write the per-profile image prompts / file names
 *   node scripts/seed-profiles.js --json out.json      Also write the generated profile documents
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/seed-profiles.js --write
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/seed-profiles.js --remove
 *
 * Env:
 *   FIRESTORE_EMULATOR_HOST  The local Firestore emulator (host:port). Required for --write / --remove unless
 *                   --allow-remote is passed, in which case the real project is used through the standard Google
 *                   credentials (GOOGLE_APPLICATION_CREDENTIALS) and GCLOUD_PROJECT. There is NO default database.
 *   PHOTO_BASE_URL  Photo location, e.g. /profiles (files in frontend/public/profiles) or an https URL.
 *                   profilePhoto = <PHOTO_BASE_URL>/<girl|boy>-NNN.jpg. Profiles without a photo never appear
 *                   in discovery, so --write refuses to run without it unless --allow-no-photos is passed.
 *
 * Safety:
 *   - A non-emulator database is refused unless --allow-remote is passed.
 *   - Seeded users are identifiable by phoneNumber /^0000\d{6}$/ (no real mobile number starts with 0),
 *     so --remove deletes only these and re-running --write updates them in place (idempotent).
 */
const fs = require('fs');

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const fail = (msg) => { console.error('ERROR: ' + msg); process.exit(1); };

// ───────────── deterministic RNG so every run produces the same 200 profiles ─────────────
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261215);
const int = (a, b) => a + Math.floor(rng() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sample = (arr, k) => shuffle(arr).slice(0, k);

// ───────────── pools ─────────────
const GIRL_FIRST = ['Aanya','Aditi','Ananya','Anika','Avni','Bhavna','Charvi','Chitra','Deepika','Diya','Esha','Fatima','Gauri','Harini','Ishita','Jhanvi','Kavya','Kiara','Lakshmi','Mahi','Meera','Mira','Myra','Naina','Nandini','Neha','Nisha','Pallavi','Pooja','Prachi','Radhika','Riya','Rupali','Saanvi','Sakshi','Sanya','Shreya','Simran','Sneha','Tanvi','Trisha','Uma','Vaani','Vidhi','Zoya','Aarohi','Ira','Navya','Tara','Zara'];
const BOY_FIRST = ['Aarav','Aditya','Akash','Amit','Anand','Arjun','Ayaan','Bhavesh','Chirag','Dev','Dhruv','Farhan','Gaurav','Harsh','Hemant','Ishaan','Jay','Kabir','Karan','Kunal','Lakshya','Manish','Mohit','Naveen','Neel','Nikhil','Omkar','Pranav','Rahul','Raj','Rohan','Sahil','Samar','Sameer','Siddharth','Sumit','Tarun','Utkarsh','Varun','Vihaan','Vikram','Vivek','Yash','Zaid','Aryan','Kartik','Rishi','Tejas','Veer','Ritvik'];
const SURNAMES = ['Sharma','Verma','Gupta','Singh','Patel','Reddy','Nair','Iyer','Menon','Kapoor','Malhotra','Mehta','Shah','Joshi','Kulkarni','Deshmukh','Bose','Sen','Das','Banerjee','Chatterjee','Mukherjee','Rao','Naidu','Pillai','Khan','Ansari','Qureshi','Chopra','Bhatia','Saxena','Mishra','Tiwari','Pandey','Yadav','Thakur','Rathore','Chauhan','Agarwal','Jain'];
const CITIES = ['New Delhi','Mumbai','Bengaluru','Hyderabad','Chennai','Pune','Kolkata','Jaipur','Ahmedabad','Chandigarh','Kochi','Lucknow','Indore','Goa'];
const GOALS = ['long-term', 'long-term', 'long-term', 'short-term', 'friendship', 'casual', 'not-sure'];
const CLOSERS = ['Say hi, I don\'t bite.', 'Good vibes only.', 'Be kind, be curious, and we will get along great.', 'No games, just good conversation.', 'Let\'s see where this goes.', 'Tell me your favourite song and we will start there.', 'Dog people get bonus points.', 'Swipe right if you made it to the end of my bio.'];
const HAIR = {
  girl: ['long straight black hair','shoulder-length wavy dark brown hair','a short bob haircut','hair tied in a neat ponytail','long curly hair','hair in a loose braid','hair worn open with soft layers'],
  boy: ['short neat black hair','medium-length wavy hair','short hair with light stubble','clean-shaven with short hair','a trimmed beard and short hair','slightly longer tousled hair','a close crop haircut'],
};
const ACCESSORY = ['', '', '', 'wearing glasses'];
const EXPRESSION = ['a warm natural smile','a confident relaxed smile','a soft thoughtful look','a friendly laugh','a calm and approachable expression'];

// ───────────── 20 archetypes -> 5 women + 5 men each ─────────────
// `interests` use the same option list as the app's profile setup (backend/src/common/dating.constants.ts).
const ARCHETYPES = [
  { key: 'software-engineer', interests: ['Technology','Gaming','Coffee'], look: 'wearing a casual smart shirt in a bright modern office', bios: [
    'Software engineer by day, terrible cook by night. Looking for someone who laughs at my bad puns and shares the last slice of pizza.',
    'Coffee, code and long walks around {city}. I am a good listener and an even better debugger of awkward silences.',
    'Tech nerd with a soft spot for road trips. Swipe right if you can recommend a good podcast.'] },
  { key: 'startup-founder', interests: ['Technology','Coffee','Travel','Fitness'], look: 'wearing a blazer over a plain t-shirt in a stylish co-working space', bios: [
    'Building something of my own in {city}, which means my schedule is chaos but my loyalty is not. Looking for someone ambitious and kind.',
    'Startup person who still makes time for Sunday brunch. Let us swap our worst business ideas.',
    'Dreamer with a plan (okay, half a plan). I like honest conversations and spontaneous weekend trips.'] },
  { key: 'fitness-lover', interests: ['Fitness','Sports','Hiking','Foodie'], look: 'wearing athletic wear in a bright gym', bios: [
    'Gym in the morning, biryani at night - balance! Looking for a workout buddy who becomes something more.',
    'Early riser, weekend trekker. I will race you up any hill in {city}.',
    'Fitness is my therapy, but I am just as happy on the couch with a good film. Be active, be kind.'] },
  { key: 'yoga-soul', interests: ['Yoga','Meditation','Reading','Coffee'], look: 'wearing soft neutral clothing in a sunlit yoga studio', bios: [
    'Calm mornings, chai and yoga. Looking for a gentle soul who values slow Sundays and deep conversations.',
    'I believe in good vibes and better listening. Let us skip the small talk and talk about what really matters.',
    'Mindful, curious and a little bit silly. Tell me your favourite book and I will tell you mine.'] },
  { key: 'musician', interests: ['Music','Art','Nightlife','Coffee'], look: 'wearing a casual jacket in a cozy music studio', bios: [
    'Guitar on weekends and a playlist for every mood. Send me your favourite song and I will tell you if we are compatible.',
    'Singer-songwriter from {city}. Looking for my duet partner, in music or in life.',
    'Concerts, open mics and late-night jam sessions. Bonus points if you can carry a tune, or at least pretend to.'] },
  { key: 'home-chef', interests: ['Cooking','Foodie','Travel'], look: 'wearing a kitchen apron in a warm home kitchen', bios: [
    'I will cook for you if you pick the movie. Street-food explorer, biryani loyalist, weekend baker.',
    'Food is my love language. Let us find the best chai stall in {city} together.',
    'Home chef with strong opinions about masala chai. Looking for a taste-tester for life.'] },
  { key: 'traveller', interests: ['Travel','Photography','Road trips','Hiking'], look: 'wearing a casual linen shirt outdoors with mountains softly blurred behind', bios: [
    'Always planning the next trip. Looking for a partner in crime for sunrise treks and spontaneous road trips.',
    'Backpacker at heart, planner by habit. Window seat, always.',
    'I have a map full of pins and room for one more person to share the view.'] },
  { key: 'photographer', interests: ['Photography','Art','Travel','Coffee'], look: 'with a camera hanging around the neck, in golden-hour light on a city street', bios: [
    'I see the world in golden hour. Happy to take your photo, and to make you laugh while I do it.',
    'Street photographer in {city}. I notice the small things, like your favourite coffee order.',
    'Camera roll full of sunsets and strangers\' dogs. Tell me about your favourite place.'] },
  { key: 'gamer', interests: ['Gaming','Technology','Movies','Pets'], look: 'wearing a hoodie with headphones around the neck and soft RGB lighting behind', bios: [
    'Gamer, movie buff, dog person. Looking for a co-op partner for real life.',
    'I will let you win at Mario Kart. Maybe. Ask me about my hot takes on sci-fi.',
    'Console, PC or board games, I am in. Looking for someone to share snacks and strategy with.'] },
  { key: 'language-nerd', interests: ['Languages','Reading','Travel','Writing'], look: 'wearing a smart-casual cardigan in a cozy cafe with books', bios: [
    'I speak a few languages but I am still learning how to say what I feel. Looking for someone patient and curious.',
    'Language nerd from {city}. Teach me your favourite phrase and I will teach you mine.',
    'Bookshops, cafes and conversations in more than one language.'] },
  { key: 'bookworm', interests: ['Reading','Writing','Coffee','Movies'], look: 'wearing a comfortable sweater in a library corner with natural window light', bios: [
    'Bookworm with a coffee addiction. Tell me the last book that changed your mind.',
    'Writing a novel and procrastinating beautifully. Looking for someone to read it first.',
    'Cosy nights, good stories and someone to share the blanket with.'] },
  { key: 'fashion-lover', interests: ['Fashion','Art','Photography','Nightlife'], look: 'wearing a stylish layered outfit on a fashionable street', bios: [
    'Thrift-shop hunter and outfit overthinker. Looking for someone who will tell me honestly if it works.',
    'Style is how I say who I am without speaking. What does yours say?',
    'Fashion by day, dance floor by night. Let us get dressed up for no reason.'] },
  { key: 'finance-pro', interests: ['Reading','Coffee','Sports','Travel'], look: 'wearing a crisp formal shirt in a bright office', bios: [
    'Spreadsheets at work, spontaneity everywhere else. Looking for someone who makes me forget about deadlines.',
    'Numbers person with a very non-numbers sense of humour. Dinner conversations welcome.',
    'I plan my savings carefully and my weekends not at all. Let us wander.'] },
  { key: 'designer', interests: ['Art','Fashion','Technology','Coffee'], look: 'wearing a trendy casual outfit in a creative studio with sketches blurred behind', bios: [
    'Designer who notices bad kerning on menus. Looking for someone who appreciates a well-made thing and a well-timed joke.',
    'Sketchbook, headphones and a love for exhibitions. Take me to your favourite gallery.',
    'I make things look good for a living. Looking for someone who makes me smile for free.'] },
  { key: 'film-buff', interests: ['Movies','Music','Writing','Coffee'], look: 'wearing a vintage jacket in a dim cinema-lobby ambience', bios: [
    'Film buff with a very long watchlist. Looking for someone to watch the classics, and the guilty pleasures, with.',
    'Bollywood singalongs and indie cinema, I contain multitudes.',
    'Bring your hot take on the best movie ending of all time.'] },
  { key: 'teacher', interests: ['Reading','Languages','Writing','Hiking'], look: 'wearing a simple shirt in a classroom with a whiteboard softly blurred behind', bios: [
    'Teacher who believes curiosity is the best chat-up line. Ask me anything about the stars.',
    'I spend my days explaining things patiently. Looking for someone who will explain why they love their favourite hobby.',
    'Nerdy, kind and always learning something new. Let us go to a museum and then eat way too much.'] },
  { key: 'sports-fan', interests: ['Sports','Cricket','Fitness','Foodie'], look: 'wearing a team jersey outdoors at a sports ground at sunset', bios: [
    'Cricket fanatic, weekend badminton player. Looking for someone who will cheer with me, even when we are losing.',
    'Match day is sacred in my house. Come for the game, stay for the snacks.',
    'Competitive on the court, soft everywhere else.'] },
  { key: 'busy-professional', interests: ['Reading','Travel','Coffee','Fitness'], look: 'wearing a smart blazer in a professional setting with a confident smile', bios: [
    'Busy with work but always up for a proper date. Looking for something real and low on drama.',
    'I keep a full calendar and an empty Sunday for the right person.',
    'Career-minded, family-minded and happiest on a long drive with good music.'] },
  { key: 'dancer', interests: ['Dancing','Music','Fitness','Nightlife'], look: 'wearing colourful comfortable activewear in a bright dance studio', bios: [
    'Dancer from {city}. If you can keep up on the dance floor, we will get along just fine.',
    'Classical at home, Bollywood in the car, anything at a wedding. Teach me your best move.',
    'Rhythm is my love language. Two left feet? I will teach you.'] },
  { key: 'storyteller', interests: ['Writing','Reading','Art','Coffee'], look: 'wearing a casual kurta in a quiet cafe with warm light', bios: [
    'Poet and professional overthinker. I will write you a line if you buy me a chai.',
    'Open-mic regular, midnight journaler, collector of small moments.',
    'Words are my comfort. Tell me a story and I will tell you one back.'] },
];

// ───────────── generation ─────────────
const PHONE_RE = /^0000\d{6}$/;
const photoBase = (process.env.PHOTO_BASE_URL || '').replace(/\/+$/, '');

function uniqueNames(firstNames, count) {
  const combos = [];
  for (const f of firstNames) for (const s of SURNAMES) combos.push(`${f} ${s}`);
  return shuffle(combos).slice(0, count);
}

function randomDob(age) {
  // A date that makes the person exactly `age` today-ish (within the year), stored at noon UTC.
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), now.getUTCDate(), 12));
  d.setUTCDate(d.getUTCDate() - int(1, 300));
  return d;
}

function interestedInFor(gender) {
  const other = gender === 'woman' ? 'man' : 'woman';
  const r = rng();
  if (r < 0.88) return [other];
  if (r < 0.95) return [other, gender];
  return [gender];
}

function generate() {
  const out = [];
  let phoneN = 1;
  for (const kind of ['girl', 'boy']) {
    const gender = kind === 'girl' ? 'woman' : 'man';
    const names = uniqueNames(kind === 'girl' ? GIRL_FIRST : BOY_FIRST, 100);
    for (let i = 0; i < 100; i++) {
      const arch = ARCHETYPES[i % ARCHETYPES.length];
      const age = int(21, 38);
      const city = pick(CITIES);
      let bio = pick(arch.bios).replace('{city}', city);
      if (rng() < 0.4) bio += ' ' + pick(CLOSERS);

      const verified = rng() < 0.7;
      const roll = rng();
      const file = `${kind}-${String(i + 1).padStart(3, '0')}.jpg`;
      const photo = photoBase ? `${photoBase}/${file}` : '';
      const prompt = [
        `Photorealistic head-and-shoulders portrait of a ${age}-year-old Indian ${gender} (adult)`,
        pick(HAIR[kind]), pick(ACCESSORY), arch.look, pick(EXPRESSION),
        'natural lighting, 85mm lens, shallow depth of field, realistic skin texture, looking at the camera',
      ].filter(Boolean).join(', ');

      out.push({
        meta: { gender: kind, archetype: arch.key, age, file, prompt },
        doc: {
          phoneNumber: '0000' + String(phoneN++).padStart(6, '0'),
          name: names[i].split(' ')[0] + ' ' + names[i].split(' ')[1],
          bio,
          gender,
          dateOfBirth: randomDob(age),
          interestedIn: interestedInFor(gender),
          lookingFor: pick(GOALS),
          interests: arch.interests.slice(),
          location: city,
          profilePhoto: photo,
          photos: photo ? [photo] : [],
          isVerified: verified,
          verificationStatus: verified ? 'verified' : 'none',
          accountStatus: 'active',
          currentStatus: roll < 0.5 ? 'online' : roll < 0.65 ? 'busy' : 'offline',
          lastActiveAt: new Date(Date.now() - int(1, 72) * 3600e3),
        },
      });
    }
  }
  return out;
}

function validate(profiles) {
  const errs = [];
  const phones = new Set(); const names = new Set();
  for (const { doc, meta } of profiles) {
    if (!PHONE_RE.test(doc.phoneNumber) || phones.has(doc.phoneNumber)) errs.push(`bad/duplicate phone ${doc.phoneNumber}`);
    if (names.has(doc.name)) errs.push(`duplicate name ${doc.name}`);
    if (doc.name.length < 2 || doc.name.length > 50) errs.push(`name length ${doc.name}`);
    if (doc.bio.length > 500) errs.push(`bio too long ${doc.name}`);
    if (doc.interests.length > 10) errs.push(`interests > 10 for ${doc.name}`);
    if (!['man', 'woman'].includes(doc.gender) || !doc.interestedIn.length) errs.push(`gender/interestedIn ${doc.name}`);
    if (meta.age < 21) errs.push(`age < 21 for ${doc.name}`);
    phones.add(doc.phoneNumber); names.add(doc.name);
  }
  const g = profiles.filter((p) => p.meta.gender === 'girl').length;
  const b = profiles.filter((p) => p.meta.gender === 'boy').length;
  if (g !== 100 || b !== 100) errs.push(`expected 100/100, got ${g}/${b}`);
  return errs;
}

// ───────────── database helpers ─────────────
// Documents are written the way the API stores them: the user document keeps only the primary photo, the
// gallery lives in `userPhotos/<userId>_<index>`, and `phoneIndex/<sha256(phone)>` marks the number as taken.
const crypto = require('crypto');
const seedId = (phone) => `seed_${phone}`;
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

const USER_DEFAULTS = {
  bio: '', gender: '', interestedIn: [], lookingFor: '', interests: [], location: '', profilePhoto: '', photoCount: 0,
  hasIdPhoto: false, isVerified: false, verificationStatus: 'none', isAdmin: false, isBlocked: false, blockReason: '',
  subscriptionPlan: '', accountStatus: 'active', currentStatus: 'offline', blockedUsers: [], reportCount: 0, fcmToken: '',
};

function connect() {
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulator && !has('--allow-remote')) {
    fail('FIRESTORE_EMULATOR_HOST is not set, so this would write to a real Firebase project. Refusing. Start the emulator and set it, or re-run with --allow-remote only if you are sure.');
  }
  const admin = require('firebase-admin');
  if (!admin.apps.length) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'demo-vibeme' });
  const db = admin.firestore();
  console.log(`Connected to Firestore${emulator ? ` emulator at ${emulator}` : ' (REAL project)'}`);
  return db;
}

async function commitInChunks(db, ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + 400)) op(batch);
    await batch.commit();
  }
}

async function main() {
  const profiles = generate();
  const errs = validate(profiles);
  if (errs.length) fail('validation failed:\n  ' + errs.join('\n  '));

  if (has('--remove')) {
    const db = connect();
    // Firestore has no regex queries, so scan the phone numbers and keep the seeded ones.
    const all = await db.collection('users').select('phoneNumber').get();
    const seeded = all.docs.filter((d) => PHONE_RE.test(d.get('phoneNumber') || ''));
    const ops = [];
    for (const d of seeded) {
      ops.push((b) => b.delete(d.ref));
      ops.push((b) => b.delete(db.collection('phoneIndex').doc(sha256(d.get('phoneNumber')))));
      for (let i = 0; i < 6; i++) ops.push((b) => b.delete(db.collection('userPhotos').doc(`${d.id}_${i}`)));
    }
    await commitInChunks(db, ops);
    console.log(`Matched ${seeded.length} seeded profiles, deleted them.`);
    return;
  }

  // summary
  console.log(`Generated ${profiles.length} profiles (${profiles.filter((p) => p.meta.gender === 'girl').length} women / ${profiles.filter((p) => p.meta.gender === 'boy').length} men), validation OK`);
  console.log(`Archetypes: ${ARCHETYPES.length} (5 per gender each) | ages 21-38 | verified ${profiles.filter((p) => p.doc.isVerified).length} | photo URL set: ${photoBase ? 'yes' : 'no (profilePhoto left empty)'}`);

  if (val('--prompts')) {
    fs.writeFileSync(val('--prompts'), JSON.stringify(profiles.map(({ meta, doc }) => ({ file: meta.file, gender: meta.gender, name: doc.name, prompt: meta.prompt })), null, 2));
    console.log(`Wrote image prompts -> ${val('--prompts')}`);
  }
  if (val('--json')) {
    fs.writeFileSync(val('--json'), JSON.stringify(profiles.map((p) => p.doc), null, 2));
    console.log(`Wrote profile documents -> ${val('--json')}`);
  }

  if (!has('--write')) {
    console.log('\nDry run - nothing written to any database. Samples:');
    for (const idx of [0, 7, 100, 113]) {
      const { doc, meta } = profiles[idx];
      console.log(`\n[${doc.gender}] ${doc.name} (${meta.age}, ${meta.archetype}) - ${doc.location} - ${doc.currentStatus} - interested in: ${doc.interestedIn.join('/')} - goal: ${doc.lookingFor}`);
      console.log(`  interests: ${doc.interests.join(', ')}`);
      console.log(`  bio: ${doc.bio}`);
      console.log(`  photo prompt: ${meta.prompt}`);
    }
    return;
  }

  if (!photoBase && !has('--allow-no-photos')) {
    fail('PHOTO_BASE_URL is not set. Profiles without a photo never show up in discovery. Set it (e.g. PHOTO_BASE_URL=/profiles) or pass --allow-no-photos.');
  }
  const db = connect();
  const now = new Date();
  const ops = [];
  for (const { doc } of profiles) {
    const id = seedId(doc.phoneNumber);
    const { photos = [], ...rest } = doc;
    const gallery = photos.filter(Boolean);
    // set + merge: re-running updates the profile in place without touching fields the app has changed since.
    ops.push((b) => b.set(db.collection('users').doc(id), {
      ...USER_DEFAULTS, ...rest, profilePhoto: gallery[0] || '', photoCount: gallery.length, updatedAt: now,
    }, { merge: true }));
    ops.push((b) => b.set(db.collection('phoneIndex').doc(sha256(doc.phoneNumber)), { userId: id, createdAt: now }, { merge: true }));
    gallery.forEach((data, index) => {
      ops.push((b) => b.set(db.collection('userPhotos').doc(`${id}_${index}`), { userId: id, index, data, updatedAt: now }));
    });
  }
  await commitInChunks(db, ops);
  console.log(`Done: wrote ${profiles.length} profiles (created or updated in place).`);
}

main().catch((e) => { console.error(e); process.exit(1); });

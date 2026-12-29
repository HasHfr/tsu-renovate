// ==UserScript==
// @name         TSU e-learning, renovated
// @namespace    tsu-renovate
// @version      0.18.0
// @description  A clean, dark, customizable dashboard for e-learning.tsu.ge (Moodle 4.5)
// @match        https://e-learning.tsu.ge/*
// @run-at       document-start
// @homepageURL  https://github.com/HasHfr/tsu-renovate
// @supportURL   https://github.com/HasHfr/tsu-renovate/issues
// @updateURL    https://raw.githubusercontent.com/HasHfr/tsu-renovate/main/tsu-renovate.user.js
// @downloadURL  https://raw.githubusercontent.com/HasHfr/tsu-renovate/main/tsu-renovate.user.js
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_getResourceText
// @connect      e-learning.tsu.ge
// @require      https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js
// @resource     jszip https://cdn.jsdelivr.net/npm/jszip@3.10.2/dist/jszip.min.js
// @resource     docx https://cdn.jsdelivr.net/npm/docx-preview@0.4.1/dist/docx-preview.min.js
// @resource     xlsx https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.core.min.js
// @resource     pdfjs https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs
// @resource     pdfworker https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs
// ==/UserScript==

(function () {
  'use strict';

  const ROOT = location.origin;
  const NOW = () => Math.floor(Date.now() / 1000);

  // Speed: times in ms since the browser started loading the page. Kept in memory only,
  // shown in Settings → Report a problem. No addresses with ids, no content.
  const SPEED = { marks: {}, views: [], reqs: [] };
  const speedMark = (k) => { if (!(k in SPEED.marks)) SPEED.marks[k] = Math.round(performance.now()); };
  speedMark('script');

  /* ------------------------------------------------------------------ *
   * Storage
   * ------------------------------------------------------------------ */
  const DEFAULTS = {
    variant: 'minimal',      // minimal | lively
    theme: 'slate',          // slate | midnight | paper
    accent: '#9AA8FF',
    textSize: 'medium',      // small | medium | large
    density: 'comfortable',  // comfortable | compact
    corners: 'soft',         // soft | square
    lang: 'auto',            // auto | ka | en | fr | ru
    showUnavailable: false,
    tidyNames: true,
    bgCheckHours: 6,         // 0 = off
    restyleOther: true,
    sounds: true,            // short interface sounds
    keepAlive: false,        // ping Moodle so the session doesn't time out
    fastStart: true,         // on the dashboard, don't load Moodle's own scripts and styles
    features: { tasks: true, news: true, preview: true, itemNotes: true, chat: true, grades: true, study: true, exercises: true, fileSearch: true },
  };
  // What a stored value is, so a value of the wrong kind (from a bad import, an old version or
  // damaged storage) falls back to the default instead of crashing the whole app
  const kindOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
  const isObj = (v) => kindOf(v) === 'object';
  const store = {
    get(k, d) {
      try {
        const v = GM_getValue(k);
        if (v === undefined) return d;
        if (d !== undefined && d !== null && kindOf(v) !== kindOf(d)) return d;
        return v;
      } catch (e) { return d; }
    },
    set(k, v) { try { GM_setValue(k, v); } catch (e) { /* ignore */ } },
    del(k) { try { GM_deleteValue(k); } catch (e) { /* ignore */ } },
  };
  // A brand-new install: nothing stored yet. Decided before anything is written.
  const FIRST_RUN = ['settings', 'seenVersion', 'cachedCourses', 'tourDone'].every((k) => store.get(k) === undefined);
  // Settings: unknown values go back to their default. The accent ends up inside CSS, so only
  // a plain #RRGGBB colour is ever accepted.
  const ENUMS = { variant: ['minimal', 'lively'], theme: ['slate', 'midnight', 'paper'], textSize: ['small', 'medium', 'large'],
    density: ['comfortable', 'compact'], corners: ['soft', 'square'], lang: ['auto', 'ka', 'en', 'fr', 'ru'], bgCheckHours: [0, 3, 6, 12] };
  const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
  function cleanSettings(raw) {
    const s = Object.assign({}, DEFAULTS);
    s.features = Object.assign({}, DEFAULTS.features);
    if (!isObj(raw)) return s;
    for (const k in DEFAULTS) {
      if (!(k in raw) || k === 'features') continue;
      const v = raw[k];
      if (ENUMS[k] ? ENUMS[k].includes(v) : k === 'accent' ? isColor(v) : typeof v === typeof DEFAULTS[k]) s[k] = v;
    }
    if (isObj(raw.features)) for (const f in DEFAULTS.features) if (typeof raw.features[f] === 'boolean') s.features[f] = raw.features[f];
    return s;
  }
  // Keep only map entries whose value passes the test
  function cleanMap(m, test) {
    if (!isObj(m)) return {};
    for (const k of Object.keys(m)) if (!test(m[k])) delete m[k];
    return m;
  }
  const isStr = (v) => typeof v === 'string';
  const isArr = Array.isArray;
  const isNumOrStr = (v) => typeof v === 'number' || typeof v === 'string';
  const settings = cleanSettings(store.get('settings', {}));
  const saveSettings = () => store.set('settings', settings);
  const feat = (f) => settings.features[f] !== false;

  // Small persistent maps
  const pins = new Set(store.get('pins', []).filter(isNumOrStr));
  const hiddenCourses = new Set(store.get('hiddenCourses', []).filter(isNumOrStr));
  const notes = cleanMap(store.get('notes', {}), isStr);            // courseId -> text
  const courseMeta = cleanMap(store.get('courseMeta', {}), isObj);  // courseId -> {color, nick}
  for (const m of Object.values(courseMeta)) { if (m.color !== undefined && !isColor(m.color)) delete m.color; if (m.nick !== undefined && !isStr(m.nick)) delete m.nick; }
  const seen = cleanMap(store.get('seen', {}), isArr);              // courseId -> [cmid]
  const gone = cleanMap(store.get('gone', {}), isArr);              // courseId -> [{id,name,section,when}]
  const recentSearches = store.get('recentSearches', []).filter(isStr).slice(0, 8);
  const opened = cleanMap(store.get('opened', {}), isArr);         // courseId -> [cmid] the user actually opened
  const persist = {
    pins: () => store.set('pins', [...pins]),
    hidden: () => store.set('hiddenCourses', [...hiddenCourses]),
    notes: () => store.set('notes', notes),
    meta: () => store.set('courseMeta', courseMeta),
    seen: () => store.set('seen', seen),
    gone: () => store.set('gone', gone),
    recent: () => store.set('recentSearches', recentSearches.slice(0, 8)),
    opened: () => store.set('opened', opened),
  };
  // Course content cache: one key per course so writes stay small
  const cacheKey = (id) => 'course:' + id;
  const getCached = (id) => { const v = store.get(cacheKey(id), null); return isObj(v) && isArr(v.sections) ? v : null; };
  // The saved course list, or null if it is missing or damaged
  const storedCourses = () => { const c = store.get('coursesList', null); return isObj(c) && isArr(c.list) ? c : null; };
  const setCached = (id, data) => {
    store.set(cacheKey(id), data);
    const idx = new Set(store.get('cachedCourses', []).filter(isNumOrStr));
    idx.add(id); store.set('cachedCourses', [...idx]);
  };

  /* ------------------------------------------------------------------ *
   * i18n
   * ------------------------------------------------------------------ */
  const STR = {
    en: {
      home: 'Home', courses: 'Courses', search: 'Search', inbox: 'Inbox', settings: 'Settings',
      greetMorning: 'Good morning, {n}', greetDay: 'Hello, {n}', greetEvening: 'Good evening, {n}',
      dueSoon: 'Next two weeks', nothingDue: 'Nothing due in the next two weeks.', overdue: 'Overdue',
      today: 'Today', tomorrow: 'Tomorrow',
      yourCourses: 'Your courses', allCourses: 'All', pinned: 'Pinned', hiddenByYou: 'Hidden',
      newCount: '{n} new', noCourses: 'No courses here.', noHidden: 'Courses you hide as outdated show up here.',
      pin: 'Pin', unpin: 'Unpin', hide: 'Hide as outdated', unhide: 'Show again',
      openMoodle: 'Open in Moodle', downloadAll: 'Download all', downloadSection: 'Download section', download: 'Download',
      notes: 'Notes', notesPh: 'Write anything about this course. It saves automatically and stays on this device.', saved: 'Saved',
      announcements: 'Announcements', noAnnouncements: 'No announcements yet.', moreInMoodle: 'See all in Moodle',
      unavailable: 'Not available yet ({n})', unavailableHint: 'Your teacher has hidden or restricted these sections.',
      removed: 'Removed since your last visit', removedHint: 'These were in the course before and are gone now. The links may no longer work.', dismiss: 'Dismiss',
      markAllSeen: 'Mark all as seen', newBadge: 'New',
      searchPh: 'Search courses, files, and notes', recent: 'Recent searches',
      indexAge: 'Search covers {n} courses, updated {t}.', indexNone: 'No courses indexed yet.', refreshIndex: 'Update index',
      indexing: 'Updating index… {a} of {b}', noResults: 'No matches for “{q}”.',
      notifications: 'Notifications', messages: 'Messages', markAllRead: 'Mark all as read',
      noNotifications: 'You’re all caught up.', noMessages: 'No conversations yet.', openMessages: 'Open messages',
      appearance: 'Appearance', theme: 'Theme', themeSlate: 'Slate', themeMidnight: 'Midnight', themePaper: 'Paper',
      accent: 'Accent color', custom: 'Custom', textSize: 'Text size', small: 'Small', medium: 'Medium', large: 'Large',
      density: 'Density', comfortable: 'Comfortable', compact: 'Compact', corners: 'Corners', soft: 'Rounded', square: 'Square',
      language: 'Interface language', langAuto: 'Same as Moodle', langHint: 'Changes this interface only, not Moodle’s own pages.',
      materials: 'Materials', showUnavailable: 'Show sections that aren’t available', tidyNames: 'Tidy course names (replace underscores with spaces)',
      bgCheck: 'Check courses for new materials', off: 'Off', everyH: 'Every {n} hours',
      otherPages: 'Other Moodle pages', restyle: 'Use the dark style on assignment, forum, and other pages',
      data: 'Your data', exportData: 'Export', importData: 'Import', reset: 'Reset everything',
      resetConfirm: 'Reset all settings, notes, pins, and course colors?', importDone: 'Imported. Reloading…', importFail: 'That file isn’t a valid export.',
      classic: 'Original Moodle', classicHint: 'Opens Moodle’s own pages in this tab. The “Back to the new look” button in the corner brings you back.', backToNew: 'Back to the new look',
      courseSettings: 'Course options', nickname: 'Display name', color: 'Color', resetName: 'Use original',
      loading: 'Loading…', error: 'Couldn’t load this. Check that you’re still logged in, then try again.', retry: 'Try again',
      downloading: 'Downloading {a} of {b}', zipping: 'Packing zip…', downloadDone: 'Downloaded {n} files',
      downloadFail: '{n} files couldn’t be downloaded', downloadFail1: '1 file couldn’t be downloaded', downloadDone1: 'Downloaded 1 file', errNet: 'No connection to e-learning. Check your internet, then try again.', errServer: 'e-learning isn’t responding right now. Try again in a few minutes.', failedFiles: 'Not downloaded: {f}', nothingToDownload: 'No downloadable files here.',
      link: 'Link', page: 'Page', forum: 'Forum', assign: 'Assignment', quiz: 'Quiz', workshop: 'Workshop', folder: 'Folder', file: 'File',
      checking: 'Checking courses for new materials…', justNow: 'just now', emptyCourse: 'This course has no materials yet.',
      logout: 'Log out', profile: 'Profile', due: 'Due {t}', noSections: 'Nothing in this section.',
      shortcuts: 'Press / to search from anywhere.', save: 'Save', university: 'University', uniSub: 'Information from the site’s front page.', categories: 'Course categories', siteMore: 'More from the front page', video: 'Video', catalog: 'Catalog', catalogSub: 'Every faculty and course in one place. Categories open right here, no page jumps.', catSearchPh: 'Find a category or course', savedCats: 'Saved categories', saveCat: 'Save category', unsaveCat: 'Remove from saved', enrolled: 'Enrolled', teachers: 'Teachers', noCoursesInCat: 'No courses directly in this category.', matchCats: 'Categories', matchCourses: 'Courses', searchingAll: 'Searching all courses…', pressEnter: 'Press Enter to search every course on the site.', browseAll: 'Browse all courses', collapseAll: 'Collapse all', noCatMatch: 'No categories match.', noCourseMatch: 'No courses match.', catEmptyTree: 'Couldn’t read the category list.', style: 'Style', minimal: 'Minimal', lively: 'Lively', minimalHint: 'Quiet, flat, and fast.', livelyHint: 'Motion, depth, and a live countdown to your next deadline.', upNext: 'Up next', open: 'Open', thisWeek: 'This week', openedOf: 'You’ve opened {a} of {b} materials', overdueN: '{n} overdue', jumpTo: 'Sections', itemsN: '{n} materials', allClear: 'Your week is clear',
    },
    ka: {
      home: 'მთავარი', courses: 'კურსები', search: 'ძიება', inbox: 'შემოსული', settings: 'პარამეტრები',
      greetMorning: 'დილა მშვიდობისა, {n}', greetDay: 'გამარჯობა, {n}', greetEvening: 'საღამო მშვიდობისა, {n}',
      dueSoon: 'მომდევნო ორი კვირა', nothingDue: 'მომდევნო ორ კვირაში ჩასაბარებელი არაფერი გაქვს.', overdue: 'ვადაგასული',
      today: 'დღეს', tomorrow: 'ხვალ',
      yourCourses: 'შენი კურსები', allCourses: 'ყველა', pinned: 'მიმაგრებული', hiddenByYou: 'დამალული',
      newCount: '{n} ახალი', noCourses: 'აქ კურსები არ არის.', noHidden: 'მოძველებულად მონიშნული კურსები აქ გამოჩნდება.',
      pin: 'მიმაგრება', unpin: 'მოხსნა', hide: 'მოძველებულად დამალვა', unhide: 'დაბრუნება',
      openMoodle: 'Moodle-ში გახსნა', downloadAll: 'ყველას ჩამოტვირთვა', downloadSection: 'განყოფილების ჩამოტვირთვა', download: 'ჩამოტვირთვა',
      notes: 'ჩანაწერები', notesPh: 'ჩაწერე რაც გინდა ამ კურსზე. ავტომატურად ინახება ამ მოწყობილობაზე.', saved: 'შენახულია',
      announcements: 'სიახლეები', noAnnouncements: 'სიახლეები ჯერ არ არის.', moreInMoodle: 'ყველა Moodle-ში',
      unavailable: 'ჯერ მიუწვდომელია ({n})', unavailableHint: 'ეს განყოფილებები ლექტორმა დამალა ან შეზღუდა.',
      removed: 'წაიშალა ბოლო ვიზიტის შემდეგ', removedHint: 'ეს მასალები ადრე კურსში იყო და ახლა აღარ არის. ბმულები შეიძლება აღარ მუშაობდეს.', dismiss: 'დახურვა',
      markAllSeen: 'ყველა ნანახად მონიშვნა', newBadge: 'ახალი',
      searchPh: 'მოძებნე კურსები, ფაილები და ჩანაწერები', recent: 'ბოლო ძიებები',
      indexAge: 'ძიება მოიცავს {n} კურსს, განახლდა {t}.', indexNone: 'კურსები ჯერ არ არის ინდექსირებული.', refreshIndex: 'ინდექსის განახლება',
      indexing: 'ინდექსის განახლება… {a} / {b}', noResults: '„{q}“ ვერ მოიძებნა.',
      notifications: 'შეტყობინებები', messages: 'მიმოწერა', markAllRead: 'ყველა წაკითხულად',
      noNotifications: 'ახალი არაფერია.', noMessages: 'მიმოწერა ჯერ არ გაქვს.', openMessages: 'მიმოწერის გახსნა',
      appearance: 'იერსახე', theme: 'თემა', themeSlate: 'ფიქალი', themeMidnight: 'შუაღამე', themePaper: 'ქაღალდი',
      accent: 'აქცენტის ფერი', custom: 'საკუთარი', textSize: 'ტექსტის ზომა', small: 'პატარა', medium: 'საშუალო', large: 'დიდი',
      density: 'სიმჭიდროვე', comfortable: 'ფართო', compact: 'კომპაქტური', corners: 'კუთხეები', soft: 'მომრგვალებული', square: 'მართკუთხა',
      language: 'ინტერფეისის ენა', langAuto: 'როგორც Moodle-ში', langHint: 'ცვლის მხოლოდ ამ ინტერფეისს და არა Moodle-ის გვერდებს.',
      materials: 'მასალები', showUnavailable: 'მიუწვდომელი განყოფილებების ჩვენება', tidyNames: 'კურსის სახელების გასუფთავება (ქვედა ტირეების ნაცვლად გამოტოვება)',
      bgCheck: 'ახალი მასალების შემოწმება', off: 'გამორთული', everyH: 'ყოველ {n} საათში',
      otherPages: 'Moodle-ის სხვა გვერდები', restyle: 'მუქი სტილი დავალების, ფორუმის და სხვა გვერდებზე',
      data: 'შენი მონაცემები', exportData: 'ექსპორტი', importData: 'იმპორტი', reset: 'ყველაფრის განულება',
      resetConfirm: 'წაიშალოს ყველა პარამეტრი, ჩანაწერი, მიმაგრება და კურსის ფერი?', importDone: 'იმპორტირდა. იტვირთება…', importFail: 'ეს ფაილი სწორი ექსპორტი არ არის.',
      classic: 'ორიგინალი Moodle', classicHint: 'ამ ჩანართში Moodle-ის ძველ გვერდებს გახსნის. კუთხეში ღილაკი „ახალ იერსახეზე დაბრუნება“ დაგაბრუნებს.', backToNew: 'ახალ იერსახეზე დაბრუნება',
      courseSettings: 'კურსის პარამეტრები', nickname: 'საჩვენებელი სახელი', color: 'ფერი', resetName: 'ორიგინალი',
      loading: 'იტვირთება…', error: 'ვერ ჩაიტვირთა. შეამოწმე, ისევ შესული ხარ თუ არა, და სცადე თავიდან.', retry: 'თავიდან ცდა',
      downloading: 'იტვირთება {a} / {b}', zipping: 'არქივის შექმნა…', downloadDone: 'ჩამოიტვირთა {n} ფაილი',
      downloadFail: '{n} ფაილი ვერ ჩამოიტვირთა', errNet: 'e-learning-თან კავშირი ვერ დამყარდა. შეამოწმე ინტერნეტი და სცადე თავიდან.', errServer: 'e-learning ახლა არ პასუხობს. სცადე რამდენიმე წუთში.', failedFiles: 'ვერ ჩამოიტვირთა: {f}', nothingToDownload: 'აქ ჩამოსატვირთი ფაილები არ არის.',
      link: 'ბმული', page: 'გვერდი', forum: 'ფორუმი', assign: 'დავალება', quiz: 'ქვიზი', workshop: 'ვორქშოპი', folder: 'საქაღალდე', file: 'ფაილი',
      checking: 'ახალი მასალების შემოწმება…', justNow: 'ახლახან', emptyCourse: 'ამ კურსში მასალები ჯერ არ არის.',
      logout: 'გასვლა', profile: 'პროფილი', due: 'ვადა: {t}', noSections: 'ამ განყოფილებაში არაფერია.',
      shortcuts: 'ძიებისთვის ნებისმიერ ადგილას დააჭირე /.', save: 'შენახვა', university: 'უნივერსიტეტი', uniSub: 'ინფორმაცია საიტის მთავარი გვერდიდან.', categories: 'კურსების კატეგორიები', siteMore: 'სხვა მასალა მთავარი გვერდიდან', video: 'ვიდეო', catalog: 'კატალოგი', catalogSub: 'ყველა ფაკულტეტი და კურსი ერთ ადგილას. კატეგორიები აქვე იხსნება, გვერდებს შორის ხტუნვის გარეშე.', catSearchPh: 'მოძებნე კატეგორია ან კურსი', savedCats: 'შენახული კატეგორიები', saveCat: 'კატეგორიის შენახვა', unsaveCat: 'შენახულიდან ამოშლა', enrolled: 'ჩარიცხული ხარ', teachers: 'ლექტორები', noCoursesInCat: 'ამ კატეგორიაში პირდაპირ კურსები არ არის.', matchCats: 'კატეგორიები', matchCourses: 'კურსები', searchingAll: 'ყველა კურსში ძიება…', pressEnter: 'დააჭირე Enter-ს, რომ მოძებნო საიტის ყველა კურსში.', browseAll: 'ყველა კურსის დათვალიერება', collapseAll: 'ყველას ჩაკეცვა', noCatMatch: 'კატეგორია ვერ მოიძებნა.', noCourseMatch: 'კურსი ვერ მოიძებნა.', catEmptyTree: 'კატეგორიების სია ვერ წავიკითხე.', style: 'სტილი', minimal: 'მინიმალური', lively: 'ცოცხალი', minimalHint: 'მშვიდი, ბრტყელი და სწრაფი.', livelyHint: 'მოძრაობა, სიღრმე და შემდეგი ვადის ცოცხალი ათვლა.', upNext: 'შემდეგი', open: 'გახსნა', thisWeek: 'ეს კვირა', openedOf: 'გახსნილი გაქვს {a} მასალა {b}-დან', overdueN: '{n} ვადაგადაცილებული', jumpTo: 'განყოფილებები', itemsN: '{n} მასალა', allClear: 'ეს კვირა თავისუფალია',
    },
    fr: {
      home: 'Accueil', courses: 'Cours', search: 'Recherche', inbox: 'Boîte', settings: 'Réglages',
      greetMorning: 'Bonjour, {n}', greetDay: 'Bonjour, {n}', greetEvening: 'Bonsoir, {n}',
      dueSoon: 'Les deux prochaines semaines', nothingDue: 'Rien à rendre dans les deux prochaines semaines.', overdue: 'En retard',
      today: 'Aujourd’hui', tomorrow: 'Demain',
      yourCourses: 'Vos cours', allCourses: 'Tous', pinned: 'Épinglés', hiddenByYou: 'Masqués',
      newCount: '{n} nouveau(x)', noCourses: 'Aucun cours ici.', noHidden: 'Les cours que vous masquez comme obsolètes apparaissent ici.',
      pin: 'Épingler', unpin: 'Désépingler', hide: 'Masquer comme obsolète', unhide: 'Réafficher',
      openMoodle: 'Ouvrir dans Moodle', downloadAll: 'Tout télécharger', downloadSection: 'Télécharger la section', download: 'Télécharger',
      notes: 'Notes', notesPh: 'Écrivez ce que vous voulez sur ce cours. Enregistré automatiquement sur cet appareil.', saved: 'Enregistré',
      announcements: 'Annonces', noAnnouncements: 'Aucune annonce pour l’instant.', moreInMoodle: 'Tout voir dans Moodle',
      unavailable: 'Pas encore disponible ({n})', unavailableHint: 'L’enseignant a masqué ou restreint ces sections.',
      removed: 'Retiré depuis votre dernière visite', removedHint: 'Ces éléments étaient dans le cours et n’y sont plus. Les liens peuvent ne plus fonctionner.', dismiss: 'Ignorer',
      markAllSeen: 'Tout marquer comme vu', newBadge: 'Nouveau',
      searchPh: 'Rechercher cours, fichiers et notes', recent: 'Recherches récentes',
      indexAge: 'La recherche couvre {n} cours, mise à jour {t}.', indexNone: 'Aucun cours indexé pour l’instant.', refreshIndex: 'Mettre à jour l’index',
      indexing: 'Mise à jour de l’index… {a} sur {b}', noResults: 'Aucun résultat pour « {q} ».',
      notifications: 'Notifications', messages: 'Messages', markAllRead: 'Tout marquer comme lu',
      noNotifications: 'Vous êtes à jour.', noMessages: 'Aucune conversation.', openMessages: 'Ouvrir les messages',
      appearance: 'Apparence', theme: 'Thème', themeSlate: 'Ardoise', themeMidnight: 'Minuit', themePaper: 'Papier',
      accent: 'Couleur d’accent', custom: 'Personnalisée', textSize: 'Taille du texte', small: 'Petite', medium: 'Moyenne', large: 'Grande',
      density: 'Densité', comfortable: 'Aérée', compact: 'Compacte', corners: 'Coins', soft: 'Arrondis', square: 'Droits',
      language: 'Langue de l’interface', langAuto: 'Comme Moodle', langHint: 'Change uniquement cette interface, pas les pages de Moodle.',
      materials: 'Supports', showUnavailable: 'Afficher les sections non disponibles', tidyNames: 'Noms de cours épurés (espaces au lieu des tirets bas)',
      bgCheck: 'Rechercher de nouveaux supports', off: 'Désactivé', everyH: 'Toutes les {n} heures',
      otherPages: 'Autres pages Moodle', restyle: 'Style sombre sur les devoirs, forums et autres pages',
      data: 'Vos données', exportData: 'Exporter', importData: 'Importer', reset: 'Tout réinitialiser',
      resetConfirm: 'Réinitialiser réglages, notes, épingles et couleurs ?', importDone: 'Importé. Rechargement…', importFail: 'Ce fichier n’est pas un export valide.',
      classic: 'Moodle d’origine', classicHint: 'Ouvre les pages d’origine de Moodle dans cet onglet. Le bouton « Revenir au nouveau look » dans le coin vous ramène.', backToNew: 'Revenir au nouveau look',
      courseSettings: 'Options du cours', nickname: 'Nom affiché', color: 'Couleur', resetName: 'Nom d’origine',
      loading: 'Chargement…', error: 'Chargement impossible. Vérifiez que vous êtes connecté, puis réessayez.', retry: 'Réessayer',
      downloading: 'Téléchargement {a} sur {b}', zipping: 'Création du zip…', downloadDone: '{n} fichiers téléchargés',
      downloadFail: '{n} fichiers n’ont pas pu être téléchargés', downloadFail1: '1 fichier n’a pas pu être téléchargé', downloadDone1: '1 fichier téléchargé', errNet: 'Pas de connexion à e-learning. Vérifiez votre connexion internet, puis réessayez.', errServer: 'e-learning ne répond pas pour le moment. Réessayez dans quelques minutes.', failedFiles: 'Non téléchargés : {f}', nothingToDownload: 'Aucun fichier téléchargeable ici.',
      link: 'Lien', page: 'Page', forum: 'Forum', assign: 'Devoir', quiz: 'Test', workshop: 'Atelier', folder: 'Dossier', file: 'Fichier',
      checking: 'Recherche de nouveaux supports…', justNow: 'à l’instant', emptyCourse: 'Ce cours n’a pas encore de supports.',
      logout: 'Déconnexion', profile: 'Profil', due: 'À rendre {t}', noSections: 'Rien dans cette section.',
      shortcuts: 'Appuyez sur / pour rechercher depuis n’importe où.', save: 'Enregistrer', university: 'Université', uniSub: 'Informations de la page d’accueil du site.', categories: 'Catégories de cours', siteMore: 'Autres contenus de la page d’accueil', video: 'Vidéo', catalog: 'Catalogue', catalogSub: 'Toutes les facultés et tous les cours au même endroit. Les catégories s’ouvrent ici, sans changer de page.', catSearchPh: 'Trouver une catégorie ou un cours', savedCats: 'Catégories enregistrées', saveCat: 'Enregistrer la catégorie', unsaveCat: 'Retirer des enregistrées', enrolled: 'Inscrit', teachers: 'Enseignants', noCoursesInCat: 'Aucun cours directement dans cette catégorie.', matchCats: 'Catégories', matchCourses: 'Cours', searchingAll: 'Recherche dans tous les cours…', pressEnter: 'Appuyez sur Entrée pour chercher dans tous les cours du site.', browseAll: 'Parcourir tous les cours', collapseAll: 'Tout replier', noCatMatch: 'Aucune catégorie trouvée.', noCourseMatch: 'Aucun cours trouvé.', catEmptyTree: 'Impossible de lire la liste des catégories.', style: 'Style', minimal: 'Minimal', lively: 'Vivant', minimalHint: 'Calme, plat et rapide.', livelyHint: 'Mouvement, profondeur et compte à rebours jusqu’à la prochaine échéance.', upNext: 'À venir', open: 'Ouvrir', thisWeek: 'Cette semaine', openedOf: 'Vous avez ouvert {a} supports sur {b}', overdueN: '{n} en retard', jumpTo: 'Sections', itemsN: '{n} supports', allClear: 'Semaine libre',
    },
    ru: {
      home: 'Главная', courses: 'Курсы', search: 'Поиск', inbox: 'Входящие', settings: 'Настройки',
      greetMorning: 'Доброе утро, {n}', greetDay: 'Здравствуйте, {n}', greetEvening: 'Добрый вечер, {n}',
      dueSoon: 'Ближайшие две недели', nothingDue: 'В ближайшие две недели сдавать нечего.', overdue: 'Просрочено',
      today: 'Сегодня', tomorrow: 'Завтра',
      yourCourses: 'Ваши курсы', allCourses: 'Все', pinned: 'Закреплённые', hiddenByYou: 'Скрытые',
      newCount: 'новых: {n}', noCourses: 'Здесь нет курсов.', noHidden: 'Курсы, скрытые как устаревшие, появятся здесь.',
      pin: 'Закрепить', unpin: 'Открепить', hide: 'Скрыть как устаревший', unhide: 'Вернуть',
      openMoodle: 'Открыть в Moodle', downloadAll: 'Скачать всё', downloadSection: 'Скачать раздел', download: 'Скачать',
      notes: 'Заметки', notesPh: 'Пишите что угодно об этом курсе. Сохраняется автоматически на этом устройстве.', saved: 'Сохранено',
      announcements: 'Объявления', noAnnouncements: 'Объявлений пока нет.', moreInMoodle: 'Все в Moodle',
      unavailable: 'Пока недоступно ({n})', unavailableHint: 'Преподаватель скрыл или ограничил эти разделы.',
      removed: 'Удалено с прошлого визита', removedHint: 'Эти материалы были в курсе, а теперь их нет. Ссылки могут не работать.', dismiss: 'Скрыть',
      markAllSeen: 'Отметить всё просмотренным', newBadge: 'Новое',
      searchPh: 'Поиск по курсам, файлам и заметкам', recent: 'Недавние запросы',
      indexAge: 'Поиск охватывает курсов: {n}, обновлено {t}.', indexNone: 'Курсы ещё не проиндексированы.', refreshIndex: 'Обновить индекс',
      indexing: 'Обновление индекса… {a} из {b}', noResults: 'По запросу «{q}» ничего не найдено.',
      notifications: 'Уведомления', messages: 'Сообщения', markAllRead: 'Прочитать все',
      noNotifications: 'Ничего нового.', noMessages: 'Переписок пока нет.', openMessages: 'Открыть сообщения',
      appearance: 'Внешний вид', theme: 'Тема', themeSlate: 'Сланец', themeMidnight: 'Полночь', themePaper: 'Бумага',
      accent: 'Цвет акцента', custom: 'Свой', textSize: 'Размер текста', small: 'Мелкий', medium: 'Средний', large: 'Крупный',
      density: 'Плотность', comfortable: 'Свободно', compact: 'Компактно', corners: 'Углы', soft: 'Скруглённые', square: 'Прямые',
      language: 'Язык интерфейса', langAuto: 'Как в Moodle', langHint: 'Меняет только этот интерфейс, не страницы Moodle.',
      materials: 'Материалы', showUnavailable: 'Показывать недоступные разделы', tidyNames: 'Аккуратные названия курсов (пробелы вместо подчёркиваний)',
      bgCheck: 'Проверять новые материалы', off: 'Выкл.', everyH: 'Каждые {n} ч',
      otherPages: 'Другие страницы Moodle', restyle: 'Тёмный стиль на страницах заданий, форумов и других',
      data: 'Ваши данные', exportData: 'Экспорт', importData: 'Импорт', reset: 'Сбросить всё',
      resetConfirm: 'Сбросить все настройки, заметки, закрепления и цвета курсов?', importDone: 'Импортировано. Перезагрузка…', importFail: 'Этот файл не является экспортом.',
      classic: 'Исходный Moodle', classicHint: 'Открывает исходные страницы Moodle в этой вкладке. Кнопка «Вернуться к новому виду» в углу вернёт обратно.', backToNew: 'Вернуться к новому виду',
      courseSettings: 'Параметры курса', nickname: 'Отображаемое имя', color: 'Цвет', resetName: 'Исходное',
      loading: 'Загрузка…', error: 'Не удалось загрузить. Проверьте, что вы вошли в систему, и попробуйте снова.', retry: 'Повторить',
      downloading: 'Загрузка {a} из {b}', zipping: 'Упаковка в zip…', downloadDone: 'Скачано файлов: {n}',
      downloadFail: 'Не удалось скачать файлов: {n}', errNet: 'Нет связи с e-learning. Проверьте интернет и попробуйте снова.', errServer: 'e-learning сейчас не отвечает. Попробуйте через несколько минут.', failedFiles: 'Не скачаны: {f}', nothingToDownload: 'Здесь нет файлов для скачивания.',
      link: 'Ссылка', page: 'Страница', forum: 'Форум', assign: 'Задание', quiz: 'Тест', workshop: 'Семинар', folder: 'Папка', file: 'Файл',
      checking: 'Проверка новых материалов…', justNow: 'только что', emptyCourse: 'В этом курсе пока нет материалов.',
      logout: 'Выйти', profile: 'Профиль', due: 'Срок: {t}', noSections: 'В этом разделе ничего нет.',
      shortcuts: 'Нажмите /, чтобы искать откуда угодно.', save: 'Сохранить', university: 'Университет', uniSub: 'Информация с главной страницы сайта.', categories: 'Категории курсов', siteMore: 'Другое с главной страницы', video: 'Видео', catalog: 'Каталог', catalogSub: 'Все факультеты и курсы в одном месте. Категории открываются прямо здесь, без переходов.', catSearchPh: 'Найти категорию или курс', savedCats: 'Сохранённые категории', saveCat: 'Сохранить категорию', unsaveCat: 'Убрать из сохранённых', enrolled: 'Вы записаны', teachers: 'Преподаватели', noCoursesInCat: 'В этой категории нет курсов напрямую.', matchCats: 'Категории', matchCourses: 'Курсы', searchingAll: 'Поиск по всем курсам…', pressEnter: 'Нажмите Enter, чтобы искать по всем курсам сайта.', browseAll: 'Все курсы сайта', collapseAll: 'Свернуть всё', noCatMatch: 'Категории не найдены.', noCourseMatch: 'Курсы не найдены.', catEmptyTree: 'Не удалось прочитать список категорий.', style: 'Стиль', minimal: 'Минимальный', lively: 'Живой', minimalHint: 'Спокойный, плоский и быстрый.', livelyHint: 'Движение, глубина и живой отсчёт до ближайшего срока.', upNext: 'Далее', open: 'Открыть', thisWeek: 'Эта неделя', openedOf: 'Открыто материалов: {a} из {b}', overdueN: 'просрочено: {n}', jumpTo: 'Разделы', itemsN: 'материалов: {n}', allClear: 'Неделя свободна',
    },
  };
  // Strings for the study, tasks, notes, chat, and grades features
  const STR2 = {
    en: {
      version: 'Version', wnOpen: 'What’s new', wnTitle: 'What’s new in {v}', wnThanks: 'Thank you for using my script! I hope it makes e-learning a little easier.', wnOk: 'Got it', wnAll: 'Older versions on GitHub', wnEarlier: 'Earlier updates',
      packBtn: 'Offline copy', packTitle: 'Save an offline copy of this course', packWhat: 'One file with this course’s sections, your notes, exercise checklists and every file. It opens in Firefox with no internet, on a laptop or a phone.', packSize: 'It is about as big as the course files together. Use Wi-Fi on a phone.', packGo: 'Save offline copy', packListing: 'Collecting course files…', packReading: 'Saving files: {a} of {b}', packBuilding: 'Putting the offline copy together…', packDone: 'Offline copy saved. Open it from your downloads, no internet needed.', packSome: 'Offline copy saved without {n} files that couldn’t be downloaded.', packFail: 'Couldn’t make the offline copy. Check that you’re still logged in, then try again.', packLast: 'Last saved {t}.', packNew: '{n} new files since then', packAndroid: 'On Android, open it from Firefox’s Downloads list.', offTitle: 'Offline copy', offSaved: 'Saved {d}', offFilter: 'Filter materials', offNotes: 'Your notes', offOnline: 'Needs internet', offOpen: 'Open', offSave: 'Save to device', offBack: 'Back', offNoView: 'This file can’t be shown here. Save it to your device to open it with another app.', offTooBig: 'Too large to include. Open it online.', offMissing: 'Couldn’t be downloaded when this copy was made.', offPage: '{a} / {b}', offLoading: 'Opening…', offTicks: 'Ticks you make here stay in this copy only.', offEmpty: 'Nothing matches.', offFiles: '{n} files',
      fFiles: 'Search inside files', fsStore: '{n} files read, {mb} MB on this device', fsClearBtn: 'Clear', fsCleared: 'File text cleared', fsPartial: '{n} files searchable so far', fsContinue: 'Continue reading', fsTitle: 'Inside files', fsIntro: 'Search the text of the PDFs, slides and Word files in your courses. Each file is downloaded once and its text stays on this device.', fsStart: 'Read course files', fsUpdate: 'Check for new files', fsStatus: '{n} files searchable, updated {t}', fsSkipped: '{n} have no text to read (scanned or old formats)', fsListing: 'Looking for files in your courses…', fsRunning: 'Reading files: {a} of {b}', fsStop: 'Stop', fsStopped: 'Stopped. Everything read so far is searchable.', fsSlide: 'slide {n}', fsMorePages: '+{n} more', fsOpenAt: 'Open at page {n}', fsOpenSlide: 'Open at slide {n}', ckPdf: 'Reading text from PDFs',
      oldFormat: 'Older .{ext} files can’t be shown in the browser. Download it to open it.', pptNote: 'A simplified view: text, pictures and tables in place, without animations or exact fonts.', sheetMore: 'Showing the first {n} rows. Download the file to see the rest.', sheetEmpty: 'This sheet is empty.', slideN: 'Slide {n}',
      ckAfter: 'Skipped because “{name}” didn’t pass',
      ckTitle: 'Self-check', ckSub: 'Tests every part of the dashboard against the live site, using the same code the app uses.', ckOpen: 'Run self-check', ckHint: 'Run this when something looks wrong, or after the university updates the site.', ckRunAgain: 'Run again', ckCopy: 'Copy report', ckCopied: 'Report copied', ckRunning: 'Checking {a} of {b}…', ckSummary: '{p} working, {w} to look at, {f} broken, {s} not tested', ckPass: 'Works', ckWarn: 'Look at this', ckFail: 'Broken', ckSkip: 'Not tested', ckFound: '{n} found', ckNone: 'None in your courses, so it couldn’t be tested', ckEmpty: 'The page loaded, but nothing could be read from it', ckTimeout: 'No answer after {n} seconds', ckReportHint: 'The report lists results and page addresses only, no names or messages. Send it along with a description of what looks wrong.', ckSession: 'Signed-in session', ckCourses: 'Your course list', ckCourse: 'Reading a course page', ckDeadlines: 'Upcoming deadlines', ckNotif: 'Notifications', ckMsgs: 'Messages', ckAssign: 'Assignment status', ckQuiz: 'Quiz grade and dates', ckReview: 'Quiz attempt review', ckWorkshop: 'Workshop phase', ckFolder: 'Folder contents', ckForum: 'Course announcements', ckThread: 'Forum discussion', ckEx: 'Textbook exercises', ckFront: 'University front page', ckCatalog: 'Course catalog', ckZip: 'Zip downloads', ckOffice: 'Office previews', ckStorage: 'Saving your data',
      exTab: 'Exercises', exMaterials: 'Materials', exPage: 'p. {n}', exLeft: '{n} left', exMarkAll: 'Mark all done', exClear: 'Clear', exHideDone: 'Hide finished', exProgress: '{a} of {b} exercises done', exTextbook: 'Textbook exercises', exAllDone: 'Every exercise is ticked off.', exHint: 'Tap a number once you’ve solved it. Progress is saved in this browser.', exCurrent: 'This week', fEx: 'Exercises: tick off textbook exercises listed under course files',
      gLoginTitle: 'Log in', gLoginSub: 'Use your TSU e-learning account.', gUser: 'Username or email', gPass: 'Password', gShowPw: 'Show password', gHidePw: 'Hide password', gCaps: 'Caps Lock is on', gLogin: 'Log in', gForgot: 'Forgot your password?', gOr: 'or', gGuest: 'Continue as guest', gNoAcc: 'No account yet?', gSignup: 'Create one', gUni: 'Ivane Javakhishvili Tbilisi State University', gTag: 'Courses, deadlines and files in one place.', gHeroT: 'Your courses, deadlines and files', gHeroP: 'Log in to pick up where you left off. You can search the course catalog without an account.', gSearchPh: 'Search courses', gFaculties: 'Faculties', gContact: 'Questions about your account? Write to', gLoginFail: 'The login form didn’t load.', gOpenLogin: 'Open the login page', gLoggingIn: 'Logging in…',
      assignInfo: 'About this assignment', yourWork: 'Your submission', feedbackT: 'Feedback', attachedF: 'Files', backToAssign: 'Back to the assignment', pickFiles: 'Choose files', moreSrc: 'Other sources',
      quizInfo: 'About this quiz', attemptN: 'Attempt {n}', startAttempt: 'Start attempt', continueAttempt: 'Continue attempt', finalGrade: 'Final grade', noAttempts: 'You haven’t attempted this quiz yet.',
      review: 'Review', yourAnswer: 'Your answer', teacherComment: 'Teacher’s comment', questionN: 'Question {n}', closedL: 'Closed', notOpenL: 'Not open yet', correctAnswer: 'Correct answer', noReview: 'This review isn’t available. Open it in Moodle instead.',
      yesterday: 'Yesterday', allDone: 'Nothing to do right now.', nothingNew: 'Nothing new yet.', notifyEnd: 'Notify me when it ends',
      tasks: 'Tasks', news: 'What’s new', grades: 'Grades', study: 'Study', notesAll: 'Notes', more: 'More',
      tasksSub: 'Assignments, quizzes and workshops from all your courses.', todo: 'To do', checkingL: 'Checking…', submittedL: 'Submitted', gradedL: 'Graded', draftL: 'Draft',
      tasksEmpty: 'No assignments, quizzes or workshops found in your courses.', refresh: 'Refresh', updatedAgo: 'Updated {t}', checkingN: 'Checking {a} of {b} courses…',
      workshops: 'Workshops', yourTasks: 'Your tasks', gradeL: 'Grade', phaseL: 'Phase',
      gradesSub: 'Grades found in your assignments and workshops, plus any you add yourself.', addGrade: 'Add grade', gradeName: 'What was it?', score: 'Score', outOf: 'Out of',
      average: 'Average', fromMoodle: 'From Moodle', yours: 'Added by you', noGrades: 'No grades yet. Add one, or they appear here once your work is graded.', remove: 'Remove', overall: 'Overall',
      newsSub: 'New and removed materials across all your courses.', addedL: 'Added', removedL: 'Removed', checkNow: 'Check now', newsEmpty: 'Nothing new yet. New materials show up here after the next check.',
      preview: 'Preview', close: 'Close', openTab: 'Open in new tab', previewFail: 'This file can’t be previewed here. Download it instead.',
      notesSub: 'All your notes in one place.', exportNotes: 'Export as Markdown', edit: 'Edit', done: 'Done', itemNote: 'Note for this file', notesEmpty: 'No notes yet. Open a course and press Notes, or add a note to any file.',
      notesHint: 'Formatting: # heading, **bold**, *italic*, - list, - [ ] checklist', courseNotes: 'Course notes',
      typeMessage: 'Write a message', send: 'Send', sendFail: 'Couldn’t send. Try again.', back: 'Back', gradeBad: 'Enter a score between 0 and the maximum, like 7.5 out of 10.', swIris: 'Iris', swSage: 'Sage', swAmber: 'Amber', swRose: 'Rose', swSky: 'Sky', swLilac: 'Lilac', swCoral: 'Coral', swOlive: 'Olive', mainNav: 'Main menu', thread: 'Thread', replyMoodle: 'Reply in Moodle',
      studySub: 'A focus timer and the time you spend on each course.', start: 'Start', stop: 'Stop', noLimit: 'No limit', minN: '{n} min',
      studying: 'Studying {c}', general: 'General', sessions: 'Recent sessions', noStudy: 'No study sessions yet. Pick a course and start the timer.',
      focusDone: 'Session finished: {t} of {c}', studiedWeek: 'Studied {t} this week', weekTotal: 'This week',
      features: 'Features', featuresHint: 'Turn off what you don’t use. Turned-off features disappear from the menu.',
      fTasks: 'Tasks: assignments, quizzes and workshops in one list', fNews: 'What’s new: a feed of new and removed materials', fPreview: 'Preview PDFs and images inside the site',
      fItemNotes: 'Notes on individual files', fChat: 'Read and reply to messages here', fGrades: 'Grade tracker', fStudy: 'Study timer',
      newMaterials: '{n} new materials', unreadN: '{n} unread', continueWith: 'Continue where you left off', seeAll: 'See all', pickCourse: 'Course', length: 'Length',
    },
    ka: {
      version: 'ვერსია', wnOpen: 'რა არის ახალი', wnTitle: 'რა არის ახალი: {v}', wnThanks: 'მადლობა, რომ ჩემს კოდს იყენებ! იმედია, e-learning-ს ცოტათი გაგიმარტივებს.', wnOk: 'გასაგებია', wnAll: 'ძველი ვერსიები GitHub-ზე', wnEarlier: 'წინა განახლებები',
      packBtn: 'ოფლაინ ასლი', packTitle: 'ამ კურსის ოფლაინ ასლის შენახვა', packWhat: 'ერთი ფაილი ამ კურსის განყოფილებებით, შენი ჩანაწერებით, სავარჯიშოების სიებით და ყველა ფაილით. იხსნება Firefox-ში ინტერნეტის გარეშე, ლეპტოპზეც და ტელეფონზეც.', packSize: 'დაახლოებით იმხელაა, რამხელაც კურსის ფაილები ერთად. ტელეფონზე Wi-Fi გამოიყენე.', packGo: 'ოფლაინ ასლის შენახვა', packListing: 'ვაგროვებ კურსის ფაილებს…', packReading: 'ფაილების შენახვა: {a} / {b}', packBuilding: 'ვაწყობ ოფლაინ ასლს…', packDone: 'ოფლაინ ასლი შენახულია. გახსენი ჩამოტვირთვებიდან, ინტერნეტი არ დაგჭირდება.', packSome: 'ოფლაინ ასლი შენახულია {n} ფაილის გარეშე, რომლებიც ვერ ჩამოიტვირთა.', packFail: 'ოფლაინ ასლი ვერ შეიქმნა. შეამოწმე, ისევ შესული ხარ თუ არა, და სცადე თავიდან.', packLast: 'ბოლოს შენახულია {t}.', packNew: 'მას შემდეგ {n} ახალი ფაილი', packAndroid: 'Android-ზე გახსენი Firefox-ის ჩამოტვირთვების სიიდან.', offTitle: 'ოფლაინ ასლი', offSaved: 'შენახულია {d}', offFilter: 'მასალების გაფილტვრა', offNotes: 'შენი ჩანაწერები', offOnline: 'საჭიროებს ინტერნეტს', offOpen: 'გახსნა', offSave: 'მოწყობილობაზე შენახვა', offBack: 'უკან', offNoView: 'ეს ფაილი აქ ვერ გამოჩნდება. შეინახე მოწყობილობაზე და გახსენი სხვა აპით.', offTooBig: 'ძალიან დიდია ჩასართავად. გახსენი ონლაინ.', offMissing: 'ასლის შექმნისას ვერ ჩამოიტვირთა.', offPage: '{a} / {b}', offLoading: 'იხსნება…', offTicks: 'აქ მონიშნული მხოლოდ ამ ასლში რჩება.', offEmpty: 'ვერაფერი მოიძებნა.', offFiles: '{n} ფაილი',
      fFiles: 'ფაილებში ძიება', fsStore: 'წაკითხულია {n} ფაილი, ამ მოწყობილობაზე {mb} MB', fsClearBtn: 'გასუფთავება', fsCleared: 'ფაილების ტექსტი წაიშალა', fsPartial: 'ჯერჯერობით საძიებოა {n} ფაილი', fsContinue: 'კითხვის გაგრძელება', fsTitle: 'ფაილებში', fsIntro: 'მოძებნე ტექსტი შენი კურსების PDF-ებში, სლაიდებსა და Word ფაილებში. თითოეული ფაილი ერთხელ ჩამოიტვირთება და მისი ტექსტი ამ მოწყობილობაზე რჩება.', fsStart: 'კურსის ფაილების წაკითხვა', fsUpdate: 'ახალი ფაილების შემოწმება', fsStatus: 'საძიებოა {n} ფაილი, განახლდა {t}', fsSkipped: '{n} ფაილში წასაკითხი ტექსტი არ არის (დასკანერებული ან ძველი ფორმატი)', fsListing: 'ვეძებ ფაილებს შენს კურსებში…', fsRunning: 'ფაილების კითხვა: {a} / {b}', fsStop: 'შეჩერება', fsStopped: 'შეჩერდა. რაც უკვე წავიკითხე, საძიებოა.', fsSlide: 'სლაიდი {n}', fsMorePages: '+{n} სხვა', fsOpenAt: 'გახსნა {n} გვერდზე', fsOpenSlide: 'გახსნა {n} სლაიდზე', ckPdf: 'PDF-დან ტექსტის წაკითხვა',
      oldFormat: 'ძველი .{ext} ფაილები ბრაუზერში ვერ გამოჩნდება. გასახსნელად ჩამოტვირთე.', pptNote: 'გამარტივებული ხედი: ტექსტი, სურათები და ცხრილები თავის ადგილას, ანიმაციებისა და ზუსტი შრიფტების გარეშე.', sheetMore: 'ნაჩვენებია პირველი {n} სტრიქონი. დანარჩენის სანახავად ჩამოტვირთე ფაილი.', sheetEmpty: 'ეს ფურცელი ცარიელია.', slideN: 'სლაიდი {n}',
      ckAfter: 'გამოტოვდა, რადგან „{name}“ ვერ შემოწმდა',
      ckTitle: 'თვითშემოწმება', ckSub: 'ამოწმებს პანელის ყველა ნაწილს ცოცხალ საიტზე, იმავე კოდით, რასაც აპი იყენებს.', ckOpen: 'შემოწმების გაშვება', ckHint: 'გაუშვი, როცა რამე არასწორად ჩანს, ან როცა უნივერსიტეტი საიტს განაახლებს.', ckRunAgain: 'თავიდან გაშვება', ckCopy: 'ანგარიშის კოპირება', ckCopied: 'ანგარიში დაკოპირდა', ckRunning: 'მოწმდება {a} / {b}…', ckSummary: 'მუშაობს {p}, სანახავია {w}, გაფუჭებულია {f}, არ შემოწმდა {s}', ckPass: 'მუშაობს', ckWarn: 'ნახე', ckFail: 'გაფუჭებულია', ckSkip: 'არ შემოწმდა', ckFound: 'ნაპოვნია {n}', ckNone: 'შენს კურსებში არ არის, ამიტომ ვერ შემოწმდა', ckEmpty: 'გვერდი ჩაიტვირთა, მაგრამ მისგან ვერაფერი წავიკითხე', ckTimeout: '{n} წამში პასუხი არ მოვიდა', ckReportHint: 'ანგარიშში მხოლოდ შედეგები და გვერდების მისამართებია, სახელები და შეტყობინებები არა. გაგზავნე იმის აღწერასთან ერთად, რაც არასწორად ჩანს.', ckSession: 'შესული სესია', ckCourses: 'შენი კურსების სია', ckCourse: 'კურსის გვერდის წაკითხვა', ckDeadlines: 'მოახლოებული ვადები', ckNotif: 'შეტყობინებები', ckMsgs: 'მიმოწერა', ckAssign: 'დავალების სტატუსი', ckQuiz: 'ქვიზის შეფასება და თარიღები', ckReview: 'ქვიზის მცდელობის მიმოხილვა', ckWorkshop: 'ვორქშოპის ეტაპი', ckFolder: 'საქაღალდის შიგთავსი', ckForum: 'კურსის განცხადებები', ckThread: 'ფორუმის დისკუსია', ckEx: 'სახელმძღვანელოს სავარჯიშოები', ckFront: 'უნივერსიტეტის მთავარი გვერდი', ckCatalog: 'კურსების კატალოგი', ckZip: 'Zip ჩამოტვირთვა', ckOffice: 'Office ფაილების გადახედვა', ckStorage: 'მონაცემების შენახვა',
      exTab: 'სავარჯიშოები', exMaterials: 'მასალები', exPage: 'გვ. {n}', exLeft: 'დარჩა {n}', exMarkAll: 'ყველას მონიშვნა', exClear: 'გასუფთავება', exHideDone: 'დასრულებულების დამალვა', exProgress: 'შესრულებულია {a} / {b}', exTextbook: 'სახელმძღვანელოს სავარჯიშოები', exAllDone: 'ყველა სავარჯიშო მონიშნულია.', exHint: 'დააჭირე ნომერს, როცა ამოხსნი. პროგრესი ამ ბრაუზერში ინახება.', exCurrent: 'ეს კვირა', fEx: 'სავარჯიშოები: მონიშნე ფაილების ქვეშ მითითებული სავარჯიშოები',
      gLoginTitle: 'შესვლა', gLoginSub: 'გამოიყენე შენი თსუ e-learning ანგარიში.', gUser: 'მომხმარებელი ან ელფოსტა', gPass: 'პაროლი', gShowPw: 'პაროლის ჩვენება', gHidePw: 'პაროლის დამალვა', gCaps: 'Caps Lock ჩართულია', gLogin: 'შესვლა', gForgot: 'დაგავიწყდა პაროლი?', gOr: 'ან', gGuest: 'სტუმრად შესვლა', gNoAcc: 'ჯერ არ გაქვს ანგარიში?', gSignup: 'შექმენი', gUni: 'ივანე ჯავახიშვილის სახელობის თბილისის სახელმწიფო უნივერსიტეტი', gTag: 'კურსები, ვადები და ფაილები ერთ ადგილას.', gHeroT: 'შენი კურსები, ვადები და ფაილები', gHeroP: 'შედი და გააგრძელე იქიდან, სადაც გაჩერდი. კურსების კატალოგში ძებნა ანგარიშის გარეშეც შეგიძლია.', gSearchPh: 'მოძებნე კურსები', gFaculties: 'ფაკულტეტები', gContact: 'ანგარიშთან დაკავშირებული კითხვებისთვის მოგვწერე:', gLoginFail: 'შესვლის ფორმა ვერ ჩაიტვირთა.', gOpenLogin: 'შესვლის გვერდის გახსნა', gLoggingIn: 'შესვლა…',
      assignInfo: 'დავალების შესახებ', yourWork: 'შენი ნაშრომი', feedbackT: 'უკუკავშირი', attachedF: 'ფაილები', backToAssign: 'დავალებაზე დაბრუნება', pickFiles: 'აირჩიე ფაილები', moreSrc: 'სხვა წყაროები',
      quizInfo: 'ქვიზის შესახებ', attemptN: 'მცდელობა {n}', startAttempt: 'მცდელობის დაწყება', continueAttempt: 'მცდელობის გაგრძელება', finalGrade: 'საბოლოო შეფასება', noAttempts: 'ეს ქვიზი ჯერ არ გაგივლია.',
      review: 'მიმოხილვა', yourAnswer: 'შენი პასუხი', teacherComment: 'ლექტორის კომენტარი', questionN: 'კითხვა {n}', closedL: 'დახურულია', notOpenL: 'ჯერ არ გახსნილა', correctAnswer: 'სწორი პასუხი', noReview: 'მიმოხილვა მიუწვდომელია. გახსენი Moodle-ში.',
      yesterday: 'გუშინ', allDone: 'ახლა გასაკეთებელი არაფერია.', nothingNew: 'ჯერ ახალი არაფერია.', notifyEnd: 'შემატყობინე დასრულებისას',
      tasks: 'დავალებები', news: 'სიახლეები', grades: 'ქულები', study: 'სწავლა', notesAll: 'ჩანაწერები', more: 'მეტი',
      tasksSub: 'დავალებები, ქვიზები და ვორქშოპები ყველა კურსიდან.', todo: 'გასაკეთებელი', checkingL: 'მოწმდება…', submittedL: 'გაგზავნილი', gradedL: 'შეფასებული', draftL: 'მონახაზი',
      tasksEmpty: 'შენს კურსებში დავალებები, ქვიზები და ვორქშოპები ვერ მოიძებნა.', refresh: 'განახლება', updatedAgo: 'განახლდა {t}', checkingN: 'მოწმდება {a} / {b} კურსი…',
      workshops: 'ვორქშოპები', yourTasks: 'შენი ამოცანები', gradeL: 'ქულა', phaseL: 'ეტაპი',
      gradesSub: 'დავალებებსა და ვორქშოპებში ნაპოვნი ქულები და ის, რასაც თავად დაამატებ.', addGrade: 'ქულის დამატება', gradeName: 'რა იყო?', score: 'ქულა', outOf: 'მაქსიმუმი',
      average: 'საშუალო', fromMoodle: 'Moodle-დან', yours: 'შენი დამატებული', noGrades: 'ქულები ჯერ არ არის. დაამატე ან დაელოდე შეფასებას.', remove: 'წაშლა', overall: 'სულ',
      newsSub: 'ახალი და წაშლილი მასალები ყველა კურსში.', addedL: 'დაემატა', removedL: 'წაიშალა', checkNow: 'შემოწმება', newsEmpty: 'ჯერ ახალი არაფერია. ახალი მასალები შემდეგი შემოწმების შემდეგ გამოჩნდება.',
      preview: 'ნახვა', close: 'დახურვა', openTab: 'ახალ ჩანართში გახსნა', previewFail: 'ამ ფაილის აქ ნახვა შეუძლებელია. ჩამოტვირთე.',
      notesSub: 'ყველა ჩანაწერი ერთ ადგილას.', exportNotes: 'Markdown-ად ექსპორტი', edit: 'რედაქტირება', done: 'მზადაა', itemNote: 'ჩანაწერი ამ ფაილზე', notesEmpty: 'ჩანაწერები ჯერ არ გაქვს. გახსენი კურსი და დააჭირე „ჩანაწერებს“ ან დაამატე ჩანაწერი ფაილზე.',
      notesHint: 'ფორმატი: # სათაური, **მუქი**, *დახრილი*, - სია, - [ ] ჩამონათვალი', courseNotes: 'კურსის ჩანაწერები',
      typeMessage: 'დაწერე შეტყობინება', send: 'გაგზავნა', sendFail: 'ვერ გაიგზავნა. სცადე თავიდან.', back: 'უკან', gradeBad: 'შეიყვანე ქულა 0-სა და მაქსიმუმს შორის, მაგალითად 7.5 10-დან.', swIris: 'ზამბახი', swSage: 'სალბი', swAmber: 'ქარვა', swRose: 'ვარდისფერი', swSky: 'ცისფერი', swLilac: 'იასამნისფერი', swCoral: 'მარჯანი', swOlive: 'ზეთისხილი', mainNav: 'მთავარი მენიუ', thread: 'თემა', replyMoodle: 'პასუხი Moodle-ში',
      studySub: 'ფოკუსის ტაიმერი და თითოეულ კურსზე დახარჯული დრო.', start: 'დაწყება', stop: 'შეჩერება', noLimit: 'ლიმიტის გარეშე', minN: '{n} წთ',
      studying: 'სწავლობ: {c}', general: 'ზოგადი', sessions: 'ბოლო სესიები', noStudy: 'სესიები ჯერ არ არის. აირჩიე კურსი და ჩართე ტაიმერი.',
      focusDone: 'სესია დასრულდა: {t}, {c}', studiedWeek: 'ამ კვირაში: {t}', weekTotal: 'ეს კვირა',
      features: 'ფუნქციები', featuresHint: 'გამორთე ის, რასაც არ იყენებ. გამორთული ფუნქციები მენიუდან ქრება.',
      fTasks: 'დავალებები: დავალებები, ქვიზები და ვორქშოპები ერთ სიაში', fNews: 'სიახლეები: ახალი და წაშლილი მასალების ნაკადი', fPreview: 'PDF-ების და სურათების ნახვა საიტზევე',
      fItemNotes: 'ჩანაწერები ცალკეულ ფაილებზე', fChat: 'შეტყობინებების წაკითხვა და პასუხი აქვე', fGrades: 'ქულების აღრიცხვა', fStudy: 'სწავლის ტაიმერი',
      newMaterials: '{n} ახალი მასალა', unreadN: '{n} წაუკითხავი', continueWith: 'განაგრძე იქიდან, სადაც გაჩერდი', seeAll: 'ყველა', pickCourse: 'კურსი', length: 'ხანგრძლივობა',
    },
    fr: {
      version: 'Version', wnOpen: 'Nouveautés', wnTitle: 'Nouveautés de la {v}', wnThanks: 'Merci d’utiliser mon script ! J’espère qu’il vous simplifie un peu e-learning.', wnOk: 'Compris', wnAll: 'Versions plus anciennes sur GitHub', wnEarlier: 'Mises à jour précédentes',
      packBtn: 'Copie hors ligne', packTitle: 'Enregistrer une copie hors ligne de ce cours', packWhat: 'Un seul fichier avec les sections du cours, vos notes, les listes d’exercices et tous les fichiers. Il s’ouvre dans Firefox sans internet, sur ordinateur ou téléphone.', packSize: 'Il pèse à peu près autant que les fichiers du cours réunis. Utilisez le Wi-Fi sur un téléphone.', packGo: 'Enregistrer la copie hors ligne', packListing: 'Récupération des fichiers du cours…', packReading: 'Enregistrement des fichiers : {a} sur {b}', packBuilding: 'Assemblage de la copie hors ligne…', packDone: 'Copie hors ligne enregistrée. Ouvrez-la depuis vos téléchargements, sans internet.', packSome: 'Copie hors ligne enregistrée sans {n} fichiers qui n’ont pas pu être téléchargés.', packFail: 'Impossible de créer la copie hors ligne. Vérifiez que vous êtes toujours connecté, puis réessayez.', packLast: 'Dernier enregistrement {t}.', packNew: '{n} nouveaux fichiers depuis', packAndroid: 'Sur Android, ouvrez-la depuis la liste des téléchargements de Firefox.', offTitle: 'Copie hors ligne', offSaved: 'Enregistrée le {d}', offFilter: 'Filtrer les supports', offNotes: 'Vos notes', offOnline: 'Nécessite internet', offOpen: 'Ouvrir', offSave: 'Enregistrer sur l’appareil', offBack: 'Retour', offNoView: 'Ce fichier ne peut pas s’afficher ici. Enregistrez-le sur l’appareil pour l’ouvrir avec une autre application.', offTooBig: 'Trop volumineux pour être inclus. Ouvrez-le en ligne.', offMissing: 'N’a pas pu être téléchargé lors de la création de cette copie.', offPage: '{a} / {b}', offLoading: 'Ouverture…', offTicks: 'Les cases cochées ici restent dans cette copie seulement.', offEmpty: 'Aucun résultat.', offFiles: '{n} fichiers',
      fFiles: 'Recherche dans les fichiers', fsStore: '{n} fichiers lus, {mb} Mo sur cet appareil', fsClearBtn: 'Effacer', fsCleared: 'Texte des fichiers effacé', fsPartial: '{n} fichiers consultables pour l’instant', fsContinue: 'Continuer la lecture', fsTitle: 'Dans les fichiers', fsIntro: 'Cherchez dans le texte des PDF, diapositives et fichiers Word de vos cours. Chaque fichier est téléchargé une fois et son texte reste sur cet appareil.', fsStart: 'Lire les fichiers des cours', fsUpdate: 'Chercher de nouveaux fichiers', fsStatus: '{n} fichiers consultables, mis à jour {t}', fsSkipped: '{n} sans texte lisible (numérisés ou anciens formats)', fsListing: 'Recherche des fichiers dans vos cours…', fsRunning: 'Lecture des fichiers : {a} sur {b}', fsStop: 'Arrêter', fsStopped: 'Arrêté. Tout ce qui a été lu est consultable.', fsSlide: 'diapo {n}', fsMorePages: '+{n} autres', fsOpenAt: 'Ouvrir à la page {n}', fsOpenSlide: 'Ouvrir à la diapositive {n}', ckPdf: 'Lecture du texte des PDF',
      oldFormat: 'Les anciens fichiers .{ext} ne peuvent pas s’afficher dans le navigateur. Téléchargez-le pour l’ouvrir.', pptNote: 'Vue simplifiée : texte, images et tableaux à leur place, sans animations ni polices exactes.', sheetMore: 'Affichage des {n} premières lignes. Téléchargez le fichier pour voir la suite.', sheetEmpty: 'Cette feuille est vide.', slideN: 'Diapositive {n}',
      ckAfter: 'Ignoré car « {name} » n’a pas réussi',
      ckTitle: 'Autodiagnostic', ckSub: 'Teste chaque partie du tableau de bord sur le site réel, avec le même code que l’application.', ckOpen: 'Lancer l’autodiagnostic', ckHint: 'À lancer quand quelque chose semble faux, ou après une mise à jour du site par l’université.', ckRunAgain: 'Relancer', ckCopy: 'Copier le rapport', ckCopied: 'Rapport copié', ckRunning: 'Vérification {a} sur {b}…', ckSummary: '{p} fonctionnent, {w} à vérifier, {f} en panne, {s} non testés', ckPass: 'Fonctionne', ckWarn: 'À vérifier', ckFail: 'En panne', ckSkip: 'Non testé', ckFound: '{n} trouvés', ckNone: 'Aucun dans vos cours, donc impossible à tester', ckEmpty: 'La page s’est chargée, mais rien n’a pu y être lu', ckTimeout: 'Pas de réponse après {n} secondes', ckReportHint: 'Le rapport contient seulement les résultats et les adresses des pages, sans noms ni messages. Envoyez-le avec une description du problème.', ckSession: 'Session connectée', ckCourses: 'Votre liste de cours', ckCourse: 'Lecture d’une page de cours', ckDeadlines: 'Échéances à venir', ckNotif: 'Notifications', ckMsgs: 'Messages', ckAssign: 'État des devoirs', ckQuiz: 'Note et dates des tests', ckReview: 'Relecture d’une tentative', ckWorkshop: 'Phase de l’atelier', ckFolder: 'Contenu des dossiers', ckForum: 'Annonces du cours', ckThread: 'Discussion du forum', ckEx: 'Exercices du manuel', ckFront: 'Page d’accueil de l’université', ckCatalog: 'Catalogue des cours', ckZip: 'Téléchargements zip', ckOffice: 'Aperçu des fichiers Office', ckStorage: 'Enregistrement de vos données',
      exTab: 'Exercices', exMaterials: 'Supports', exPage: 'p. {n}', exLeft: '{n} restants', exMarkAll: 'Tout cocher', exClear: 'Effacer', exHideDone: 'Masquer les terminés', exProgress: '{a} exercices faits sur {b}', exTextbook: 'Exercices du manuel', exAllDone: 'Tous les exercices sont cochés.', exHint: 'Touchez un numéro une fois l’exercice résolu. La progression est enregistrée dans ce navigateur.', exCurrent: 'Cette semaine', fEx: 'Exercices : cocher les exercices indiqués sous les fichiers du cours',
      gLoginTitle: 'Connexion', gLoginSub: 'Utilisez votre compte TSU e-learning.', gUser: 'Nom d’utilisateur ou e-mail', gPass: 'Mot de passe', gShowPw: 'Afficher le mot de passe', gHidePw: 'Masquer le mot de passe', gCaps: 'Verr. Maj est activé', gLogin: 'Se connecter', gForgot: 'Mot de passe oublié ?', gOr: 'ou', gGuest: 'Continuer en invité', gNoAcc: 'Pas encore de compte ?', gSignup: 'Créer un compte', gUni: 'Université d’État de Tbilissi Ivane Javakhishvili', gTag: 'Cours, échéances et fichiers au même endroit.', gHeroT: 'Vos cours, échéances et fichiers', gHeroP: 'Connectez-vous pour reprendre là où vous en étiez. Le catalogue des cours est consultable sans compte.', gSearchPh: 'Rechercher des cours', gFaculties: 'Facultés', gContact: 'Une question sur votre compte ? Écrivez à', gLoginFail: 'Le formulaire de connexion n’a pas pu être chargé.', gOpenLogin: 'Ouvrir la page de connexion', gLoggingIn: 'Connexion…',
      assignInfo: 'À propos de ce devoir', yourWork: 'Votre travail', feedbackT: 'Commentaires', attachedF: 'Fichiers', backToAssign: 'Retour au devoir', pickFiles: 'Choisir des fichiers', moreSrc: 'Autres sources',
      quizInfo: 'À propos de ce test', attemptN: 'Tentative {n}', startAttempt: 'Commencer', continueAttempt: 'Continuer la tentative', finalGrade: 'Note finale', noAttempts: 'Vous n’avez pas encore fait ce test.',
      review: 'Relecture', yourAnswer: 'Votre réponse', teacherComment: 'Commentaire de l’enseignant', questionN: 'Question {n}', closedL: 'Fermé', notOpenL: 'Pas encore ouvert', correctAnswer: 'Bonne réponse', noReview: 'Cette relecture n’est pas disponible. Ouvrez-la dans Moodle.',
      yesterday: 'Hier', allDone: 'Rien à faire pour le moment.', nothingNew: 'Rien de nouveau pour l’instant.', notifyEnd: 'Me prévenir à la fin',
      tasks: 'Tâches', news: 'Nouveautés', grades: 'Notes obtenues', study: 'Étude', notesAll: 'Notes', more: 'Plus',
      tasksSub: 'Devoirs, tests et ateliers de tous vos cours.', todo: 'À faire', checkingL: 'Vérification…', submittedL: 'Remis', gradedL: 'Évalué', draftL: 'Brouillon',
      tasksEmpty: 'Aucun devoir, test ni atelier dans vos cours.', refresh: 'Actualiser', updatedAgo: 'Mis à jour {t}', checkingN: 'Vérification de {a} cours sur {b}…',
      workshops: 'Ateliers', yourTasks: 'Vos tâches', gradeL: 'Note', phaseL: 'Phase',
      gradesSub: 'Les notes trouvées dans vos devoirs et ateliers, plus celles que vous ajoutez.', addGrade: 'Ajouter une note', gradeName: 'De quoi s’agissait-il ?', score: 'Score', outOf: 'Sur',
      average: 'Moyenne', fromMoodle: 'Depuis Moodle', yours: 'Ajoutée par vous', noGrades: 'Pas encore de notes. Ajoutez-en une, ou elles apparaîtront une fois votre travail évalué.', remove: 'Supprimer', overall: 'Global',
      newsSub: 'Supports ajoutés et retirés dans tous vos cours.', addedL: 'Ajouté', removedL: 'Retiré', checkNow: 'Vérifier', newsEmpty: 'Rien de nouveau. Les nouveaux supports apparaîtront après la prochaine vérification.',
      preview: 'Aperçu', close: 'Fermer', openTab: 'Ouvrir dans un onglet', previewFail: 'Ce fichier ne peut pas être prévisualisé ici. Téléchargez-le.',
      notesSub: 'Toutes vos notes au même endroit.', exportNotes: 'Exporter en Markdown', edit: 'Modifier', done: 'Terminé', itemNote: 'Note sur ce fichier', notesEmpty: 'Aucune note. Ouvrez un cours et appuyez sur Notes, ou ajoutez une note à un fichier.',
      notesHint: 'Mise en forme : # titre, **gras**, *italique*, - liste, - [ ] case à cocher', courseNotes: 'Notes du cours',
      typeMessage: 'Écrire un message', send: 'Envoyer', sendFail: 'Envoi impossible. Réessayez.', back: 'Retour', gradeBad: 'Saisissez une note entre 0 et le maximum, par exemple 7,5 sur 10.', swIris: 'Iris', swSage: 'Sauge', swAmber: 'Ambre', swRose: 'Rose', swSky: 'Ciel', swLilac: 'Lilas', swCoral: 'Corail', swOlive: 'Olive', mainNav: 'Menu principal', thread: 'Discussion', replyMoodle: 'Répondre dans Moodle',
      studySub: 'Un minuteur de concentration et le temps passé sur chaque cours.', start: 'Démarrer', stop: 'Arrêter', noLimit: 'Sans limite', minN: '{n} min',
      studying: 'Étude : {c}', general: 'Général', sessions: 'Sessions récentes', noStudy: 'Aucune session. Choisissez un cours et lancez le minuteur.',
      focusDone: 'Session terminée : {t} de {c}', studiedWeek: '{t} d’étude cette semaine', weekTotal: 'Cette semaine',
      features: 'Fonctions', featuresHint: 'Désactivez ce que vous n’utilisez pas. Les fonctions désactivées disparaissent du menu.',
      fTasks: 'Tâches : devoirs, tests et ateliers dans une liste', fNews: 'Nouveautés : fil des supports ajoutés et retirés', fPreview: 'Aperçu des PDF et images dans le site',
      fItemNotes: 'Notes sur chaque fichier', fChat: 'Lire et répondre aux messages ici', fGrades: 'Suivi des notes', fStudy: 'Minuteur d’étude',
      newMaterials: '{n} nouveaux supports', unreadN: '{n} non lus', continueWith: 'Reprendre là où vous en étiez', seeAll: 'Tout voir', pickCourse: 'Cours', length: 'Durée',
    },
    ru: {
      version: 'Версия', wnOpen: 'Что нового', wnTitle: 'Что нового в {v}', wnThanks: 'Спасибо, что пользуетесь моим скриптом! Надеюсь, с ним e-learning станет немного удобнее.', wnOk: 'Понятно', wnAll: 'Более ранние версии на GitHub', wnEarlier: 'Прошлые обновления',
      packBtn: 'Офлайн-копия', packTitle: 'Сохранить офлайн-копию курса', packWhat: 'Один файл с разделами курса, вашими заметками, списками упражнений и всеми файлами. Открывается в Firefox без интернета, на ноутбуке или телефоне.', packSize: 'Он весит примерно как все файлы курса вместе. На телефоне используйте Wi-Fi.', packGo: 'Сохранить офлайн-копию', packListing: 'Собираю файлы курса…', packReading: 'Сохранение файлов: {a} из {b}', packBuilding: 'Собираю офлайн-копию…', packDone: 'Офлайн-копия сохранена. Откройте её из загрузок, интернет не нужен.', packSome: 'Офлайн-копия сохранена. Не удалось скачать файлов: {n}.', packFail: 'Не удалось создать офлайн-копию. Проверьте, что вы всё ещё вошли, и попробуйте снова.', packLast: 'Последнее сохранение {t}.', packNew: 'с тех пор новых файлов: {n}', packAndroid: 'На Android откройте её из списка загрузок Firefox.', offTitle: 'Офлайн-копия', offSaved: 'Сохранено {d}', offFilter: 'Фильтр материалов', offNotes: 'Ваши заметки', offOnline: 'Нужен интернет', offOpen: 'Открыть', offSave: 'Сохранить на устройство', offBack: 'Назад', offNoView: 'Этот файл нельзя показать здесь. Сохраните его на устройство, чтобы открыть в другом приложении.', offTooBig: 'Слишком большой, чтобы включить. Откройте онлайн.', offMissing: 'Не удалось скачать при создании этой копии.', offPage: '{a} / {b}', offLoading: 'Открываю…', offTicks: 'Отметки, сделанные здесь, остаются только в этой копии.', offEmpty: 'Ничего не найдено.', offFiles: 'файлов: {n}',
      fFiles: 'Поиск внутри файлов', fsStore: 'Прочитано файлов: {n}, {mb} МБ на этом устройстве', fsClearBtn: 'Очистить', fsCleared: 'Текст файлов удалён', fsPartial: 'Пока доступно для поиска файлов: {n}', fsContinue: 'Продолжить чтение', fsTitle: 'Внутри файлов', fsIntro: 'Ищите по тексту PDF, слайдов и файлов Word в ваших курсах. Каждый файл скачивается один раз, а его текст хранится на этом устройстве.', fsStart: 'Прочитать файлы курсов', fsUpdate: 'Проверить новые файлы', fsStatus: 'Доступно для поиска файлов: {n}, обновлено {t}', fsSkipped: 'Без текста для чтения: {n} (сканы или старые форматы)', fsListing: 'Ищу файлы в ваших курсах…', fsRunning: 'Чтение файлов: {a} из {b}', fsStop: 'Остановить', fsStopped: 'Остановлено. Всё прочитанное доступно для поиска.', fsSlide: 'слайд {n}', fsMorePages: 'ещё {n}', fsOpenAt: 'Открыть на странице {n}', fsOpenSlide: 'Открыть на слайде {n}', ckPdf: 'Чтение текста из PDF',
      oldFormat: 'Старые файлы .{ext} нельзя показать в браузере. Скачайте файл, чтобы открыть его.', pptNote: 'Упрощённый вид: текст, картинки и таблицы на своих местах, без анимаций и точных шрифтов.', sheetMore: 'Показано строк: {n}. Скачайте файл, чтобы увидеть остальное.', sheetEmpty: 'Этот лист пуст.', slideN: 'Слайд {n}',
      ckAfter: 'Пропущено, так как «{name}» не прошло',
      ckTitle: 'Самопроверка', ckSub: 'Проверяет каждую часть панели на живом сайте тем же кодом, что использует приложение.', ckOpen: 'Запустить самопроверку', ckHint: 'Запускайте, если что-то выглядит неправильно или университет обновил сайт.', ckRunAgain: 'Запустить снова', ckCopy: 'Скопировать отчёт', ckCopied: 'Отчёт скопирован', ckRunning: 'Проверка {a} из {b}…', ckSummary: 'Работает: {p}, проверить: {w}, сломано: {f}, не проверено: {s}', ckPass: 'Работает', ckWarn: 'Проверьте', ckFail: 'Сломано', ckSkip: 'Не проверено', ckFound: 'найдено: {n}', ckNone: 'В ваших курсах нет, поэтому проверить нельзя', ckEmpty: 'Страница загрузилась, но из неё ничего не удалось прочитать', ckTimeout: 'Нет ответа (ожидание: {n} с)', ckReportHint: 'В отчёте только результаты и адреса страниц, без имён и сообщений. Отправьте его вместе с описанием проблемы.', ckSession: 'Сеанс входа', ckCourses: 'Список ваших курсов', ckCourse: 'Чтение страницы курса', ckDeadlines: 'Ближайшие сроки', ckNotif: 'Уведомления', ckMsgs: 'Сообщения', ckAssign: 'Статус задания', ckQuiz: 'Оценка и даты теста', ckReview: 'Просмотр попытки теста', ckWorkshop: 'Этап семинара', ckFolder: 'Содержимое папки', ckForum: 'Объявления курса', ckThread: 'Обсуждение на форуме', ckEx: 'Упражнения из учебника', ckFront: 'Главная страница университета', ckCatalog: 'Каталог курсов', ckZip: 'Скачивание zip', ckOffice: 'Просмотр файлов Office', ckStorage: 'Сохранение ваших данных',
      exTab: 'Упражнения', exMaterials: 'Материалы', exPage: 'стр. {n}', exLeft: 'осталось {n}', exMarkAll: 'Отметить все', exClear: 'Сбросить', exHideDone: 'Скрыть выполненные', exProgress: 'Выполнено {a} из {b}', exTextbook: 'Упражнения из учебника', exAllDone: 'Все упражнения отмечены.', exHint: 'Нажмите на номер, когда решите задачу. Прогресс сохраняется в этом браузере.', exCurrent: 'Эта неделя', fEx: 'Упражнения: отмечать задачи, указанные под файлами курса',
      gLoginTitle: 'Вход', gLoginSub: 'Используйте свою учётную запись TSU e-learning.', gUser: 'Логин или e-mail', gPass: 'Пароль', gShowPw: 'Показать пароль', gHidePw: 'Скрыть пароль', gCaps: 'Включён Caps Lock', gLogin: 'Войти', gForgot: 'Забыли пароль?', gOr: 'или', gGuest: 'Войти как гость', gNoAcc: 'Нет учётной записи?', gSignup: 'Создать', gUni: 'Тбилисский государственный университет имени Иване Джавахишвили', gTag: 'Курсы, сроки и файлы в одном месте.', gHeroT: 'Ваши курсы, сроки и файлы', gHeroP: 'Войдите, чтобы продолжить с того места, где остановились. Каталог курсов доступен и без учётной записи.', gSearchPh: 'Поиск курсов', gFaculties: 'Факультеты', gContact: 'Вопросы об учётной записи? Пишите на', gLoginFail: 'Не удалось загрузить форму входа.', gOpenLogin: 'Открыть страницу входа', gLoggingIn: 'Вход…',
      assignInfo: 'О задании', yourWork: 'Ваша работа', feedbackT: 'Отзыв', attachedF: 'Файлы', backToAssign: 'Назад к заданию', pickFiles: 'Выбрать файлы', moreSrc: 'Другие источники',
      quizInfo: 'О тесте', attemptN: 'Попытка {n}', startAttempt: 'Начать попытку', continueAttempt: 'Продолжить попытку', finalGrade: 'Итоговая оценка', noAttempts: 'Вы ещё не проходили этот тест.',
      review: 'Просмотр', yourAnswer: 'Ваш ответ', teacherComment: 'Комментарий преподавателя', questionN: 'Вопрос {n}', closedL: 'Закрыт', notOpenL: 'Ещё не открыт', correctAnswer: 'Правильный ответ', noReview: 'Просмотр недоступен. Откройте его в Moodle.',
      yesterday: 'Вчера', allDone: 'Сейчас делать нечего.', nothingNew: 'Пока ничего нового.', notifyEnd: 'Уведомить по окончании',
      tasks: 'Задания', news: 'Новое', grades: 'Оценки', study: 'Учёба', notesAll: 'Заметки', more: 'Ещё',
      tasksSub: 'Задания, тесты и семинары из всех ваших курсов.', todo: 'Сделать', checkingL: 'Проверяется…', submittedL: 'Отправлено', gradedL: 'Оценено', draftL: 'Черновик',
      tasksEmpty: 'В ваших курсах нет заданий, тестов и семинаров.', refresh: 'Обновить', updatedAgo: 'Обновлено {t}', checkingN: 'Проверка курсов: {a} из {b}…',
      workshops: 'Семинары', yourTasks: 'Ваши задачи', gradeL: 'Оценка', phaseL: 'Этап',
      gradesSub: 'Оценки из заданий и семинаров, а также добавленные вами.', addGrade: 'Добавить оценку', gradeName: 'За что?', score: 'Баллы', outOf: 'Из',
      average: 'Среднее', fromMoodle: 'Из Moodle', yours: 'Добавлено вами', noGrades: 'Оценок пока нет. Добавьте свою или дождитесь проверки работ.', remove: 'Удалить', overall: 'Итого',
      newsSub: 'Новые и удалённые материалы во всех курсах.', addedL: 'Добавлено', removedL: 'Удалено', checkNow: 'Проверить', newsEmpty: 'Пока ничего нового. Новые материалы появятся после следующей проверки.',
      preview: 'Просмотр', close: 'Закрыть', openTab: 'Открыть в новой вкладке', previewFail: 'Этот файл нельзя просмотреть здесь. Скачайте его.',
      notesSub: 'Все ваши заметки в одном месте.', exportNotes: 'Экспорт в Markdown', edit: 'Изменить', done: 'Готово', itemNote: 'Заметка к файлу', notesEmpty: 'Заметок пока нет. Откройте курс и нажмите «Заметки» или добавьте заметку к файлу.',
      notesHint: 'Формат: # заголовок, **жирный**, *курсив*, - список, - [ ] чек-лист', courseNotes: 'Заметки курса',
      typeMessage: 'Напишите сообщение', send: 'Отправить', sendFail: 'Не удалось отправить. Попробуйте снова.', back: 'Назад', gradeBad: 'Введите балл от 0 до максимума, например 7,5 из 10.', swIris: 'Ирис', swSage: 'Шалфей', swAmber: 'Янтарь', swRose: 'Роза', swSky: 'Небо', swLilac: 'Сирень', swCoral: 'Коралл', swOlive: 'Олива', mainNav: 'Главное меню', thread: 'Обсуждение', replyMoodle: 'Ответить в Moodle',
      studySub: 'Таймер концентрации и время, потраченное на каждый курс.', start: 'Старт', stop: 'Стоп', noLimit: 'Без лимита', minN: '{n} мин',
      studying: 'Учёба: {c}', general: 'Общее', sessions: 'Недавние сессии', noStudy: 'Сессий пока нет. Выберите курс и запустите таймер.',
      focusDone: 'Сессия завершена: {t}, {c}', studiedWeek: 'На этой неделе: {t}', weekTotal: 'Эта неделя',
      features: 'Функции', featuresHint: 'Отключите то, чем не пользуетесь. Отключённые функции исчезают из меню.',
      fTasks: 'Задания: задания, тесты и семинары одним списком', fNews: 'Новое: лента новых и удалённых материалов', fPreview: 'Просмотр PDF и изображений прямо на сайте',
      fItemNotes: 'Заметки к отдельным файлам', fChat: 'Читать и отвечать на сообщения здесь', fGrades: 'Учёт оценок', fStudy: 'Таймер учёбы',
      newMaterials: 'новых материалов: {n}', unreadN: 'непрочитанных: {n}', continueWith: 'Продолжить с того же места', seeAll: 'Все', pickCourse: 'Курс', length: 'Длительность',
    },
  };
  const STR3 = {
    en: {
      tourMenuT: 'Everything is in this menu', tourMenuB: 'Courses, tasks, inbox and your tools. Press / on any page to search.', tourMenuBm: 'Your main pages are here. Search, tools and Settings are under More.',
      tourMoodleT: 'This opens the original Moodle', tourMoodleB: 'Use it if something looks wrong or a page is missing here. It opens Moodle’s own pages in this tab.', tourBackT: 'And this brings you back',
      tourBackB: 'On Moodle’s pages, look for this button in the bottom-left corner.', tourImportant: 'Remember this one', welHi: 'Welcome',
      welHiB: 'This is your usual TSU e-learning with a new look. Your courses, files and grades haven’t changed.', welLook: 'Choose your look', welLookB: 'The page changes as you pick.',
      welUse: 'A few last choices', welUseB: 'You can change all of this later in Settings.', welKeep: 'Keeps you logged in while e-learning is open. Leave it off on shared computers.',
      welTidy: 'Tidy course names', welTidyB: 'Shows spaces instead of underscores.', welGo: 'Continue',
      welDone: 'Done', welAgain: 'Open the welcome setup', sounds: 'Sounds',
      soundsOn: 'Play short sounds for clicks, messages and timers',
      tourNext: 'Next', tourBack: 'Back', tourDone: 'Get started', tourSkip: 'Skip', tourStep: '{a} of {b}', tourRow: 'Tour', tourAgain: 'Show the tour again',
      keepAlive: 'Stay logged in', fastStart: 'Fast start', fastStartOn: 'Open the dashboard without loading Moodle’s own scripts', fastStartHint: 'The dashboard appears sooner because the browser skips files this look doesn’t use. Turn it off if the dashboard ever fails to load.', keepAliveOn: 'Keep me logged in while e-learning is open',
      keepAliveHint: 'Moodle logs you out after a while without activity. This checks in with the site every few minutes while a tab is open, and again as soon as you come back to it. Leave it off on shared computers.',
      repBtn: 'Report a problem', repWhat: 'What went wrong?', repPh: 'For example: the Tasks page is empty, but I have an assignment due on Friday.',
      repIncl: 'Added automatically', repPrivacy: 'No names, messages, grades or course contents. Only what is listed here.',
      repCopy: 'Copy report', repCopied: 'Report copied. Paste it wherever you report problems.', repGitHub: 'Open on GitHub', repClose: 'Close',
      repErrors: 'Recent errors', repNone: 'none',
    },
    ka: {
      tourMenuT: 'ყველაფერი ამ მენიუშია', tourMenuB: 'კურსები, დავალებები, შეტყობინებები და შენი ხელსაწყოები. საძიებლად ნებისმიერ გვერდზე დააჭირე /.', tourMenuBm: 'მთავარი გვერდები აქ არის. ძიებას, ხელსაწყოებს და პარამეტრებს გვერდზე „მეტი“ იპოვი.',
      tourMoodleT: 'ეს ორიგინალ Moodle-ს ხსნის', tourMoodleB: 'გამოიყენე, თუ რამე არასწორად ჩანს ან გვერდი აქ არ არის. Moodle-ის საკუთარი გვერდები ამავე ჩანართში გაიხსნება.', tourBackT: 'ეს კი უკან დაგაბრუნებს',
      tourBackB: 'Moodle-ის გვერდებზე ეს ღილაკი ქვედა მარცხენა კუთხეშია.', tourImportant: 'ეს დაიმახსოვრე', welHi: 'კეთილი იყოს შენი მობრძანება',
      welHiB: 'ეს შენთვის ნაცნობი თსუ e-learning-ია, ახალი იერსახით. შენი კურსები, ფაილები და ქულები არ შეცვლილა.', welLook: 'აირჩიე იერსახე', welLookB: 'გვერდი არჩევისთანავე იცვლება.',
      welUse: 'ბოლო რამდენიმე არჩევანი', welUseB: 'ყველაფერს მოგვიანებით პარამეტრებში შეცვლი.', welKeep: 'სისტემიდან არ გამოხვალ, სანამ e-learning ღიაა. საერთო კომპიუტერზე ნუ ჩართავ.',
      welTidy: 'კურსების სუფთა სახელები', welTidyB: 'ქვედა ტირეების ნაცვლად გამოტოვებებს აჩვენებს.', welGo: 'გაგრძელება',
      welDone: 'მზადაა', welAgain: 'საწყისი პარამეტრების გახსნა', sounds: 'ხმები',
      soundsOn: 'მოკლე ხმები დაჭერისას, შეტყობინებისას და ტაიმერისას',
      tourNext: 'შემდეგი', tourBack: 'უკან', tourDone: 'დაწყება', tourSkip: 'გამოტოვება', tourStep: '{a} / {b}', tourRow: 'გაცნობა', tourAgain: 'გაცნობის თავიდან ნახვა',
      keepAlive: 'სისტემაში დარჩენა', fastStart: 'სწრაფი გახსნა', fastStartOn: 'მთავარი გვერდი Moodle-ის საკუთარი სკრიპტების ჩატვირთვის გარეშე გაიხსნას', fastStartHint: 'მთავარი გვერდი უფრო მალე ჩანს, რადგან ბრაუზერი ტოვებს ფაილებს, რომლებსაც ეს იერსახე არ იყენებს. გამორთე, თუ მთავარი გვერდი ოდესმე არ ჩაიტვირთება.', keepAliveOn: 'არ გამომიყვანო სისტემიდან, სანამ e-learning ღიაა',
      keepAliveHint: 'Moodle უმოქმედობის შემდეგ სისტემიდან გამოგიყვანს. ეს რამდენიმე წუთში ერთხელ ეხმიანება საიტს, სანამ ჩანართი ღიაა, და ისევ, როგორც კი მას დაუბრუნდები. საერთო კომპიუტერზე ნუ ჩართავ.',
      repBtn: 'პრობლემის შეტყობინება', repWhat: 'რა მოხდა?', repPh: 'მაგალითად: დავალებების გვერდი ცარიელია, თუმცა პარასკევს ჩასაბარებელი მაქვს.',
      repIncl: 'ავტომატურად დაემატება', repPrivacy: 'სახელები, შეტყობინებები, ქულები და კურსების შიგთავსი არ ემატება. მხოლოდ ის, რაც აქ ჩანს.',
      repCopy: 'ანგარიშის კოპირება', repCopied: 'ანგარიში დაკოპირდა. ჩასვი იქ, სადაც პრობლემებს აგზავნი.', repGitHub: 'GitHub-ზე გახსნა', repClose: 'დახურვა',
      repErrors: 'ბოლო შეცდომები', repNone: 'არ არის',
    },
    fr: {
      tourMenuT: 'Tout est dans ce menu', tourMenuB: 'Cours, tâches, messages et vos outils. Appuyez sur / sur n’importe quelle page pour chercher.', tourMenuBm: 'Vos pages principales sont ici. La recherche, les outils et les réglages sont sous Plus.',
      tourMoodleT: 'Ceci ouvre le Moodle d’origine', tourMoodleB: 'À utiliser si quelque chose s’affiche mal ou s’il manque une page ici. Les pages de Moodle s’ouvrent dans cet onglet.', tourBackT: 'Et ceci vous ramène ici',
      tourBackB: 'Sur les pages de Moodle, cherchez ce bouton en bas à gauche.', tourImportant: 'À retenir', welHi: 'Bienvenue',
      welHiB: 'C’est votre TSU e-learning habituel, avec un nouveau look. Vos cours, fichiers et notes n’ont pas changé.', welLook: 'Choisissez votre look', welLookB: 'La page change à chaque choix.',
      welUse: 'Quelques derniers choix', welUseB: 'Tout se change plus tard dans les Réglages.', welKeep: 'Vous garde connecté tant qu’e-learning est ouvert. Laissez désactivé sur un ordinateur partagé.',
      welTidy: 'Noms de cours épurés', welTidyB: 'Affiche des espaces au lieu des tirets bas.', welGo: 'Continuer',
      welDone: 'Terminé', welAgain: 'Ouvrir la configuration de départ', sounds: 'Sons',
      soundsOn: 'Jouer de courts sons pour les clics, messages et minuteurs',
      tourNext: 'Suivant', tourBack: 'Retour', tourDone: 'Commencer', tourSkip: 'Passer', tourStep: '{a} sur {b}', tourRow: 'Visite', tourAgain: 'Revoir la visite',
      keepAlive: 'Rester connecté', fastStart: 'Démarrage rapide', fastStartOn: 'Ouvrir l’accueil sans charger les scripts de Moodle', fastStartHint: 'L’accueil s’affiche plus tôt car le navigateur saute les fichiers que ce look n’utilise pas. Désactivez-le si l’accueil ne se charge plus.', keepAliveOn: 'Me garder connecté tant qu’e-learning est ouvert',
      keepAliveHint: 'Moodle vous déconnecte après un moment d’inactivité. Ceci contacte le site toutes les quelques minutes tant qu’un onglet est ouvert, et dès que vous y revenez. Laissez désactivé sur un ordinateur partagé.',
      repBtn: 'Signaler un problème', repWhat: 'Qu’est-ce qui ne va pas ?', repPh: 'Par exemple : la page Tâches est vide, alors que j’ai un devoir pour vendredi.',
      repIncl: 'Ajouté automatiquement', repPrivacy: 'Aucun nom, message, note ni contenu de cours. Seulement ce qui est listé ici.',
      repCopy: 'Copier le rapport', repCopied: 'Rapport copié. Collez-le là où vous signalez les problèmes.', repGitHub: 'Ouvrir sur GitHub', repClose: 'Fermer',
      repErrors: 'Erreurs récentes', repNone: 'aucune',
    },
    ru: {
      tourMenuT: 'Всё в этом меню', tourMenuB: 'Курсы, задания, сообщения и ваши инструменты. Нажмите / на любой странице, чтобы искать.', tourMenuBm: 'Главные страницы здесь. Поиск, инструменты и настройки найдёте в разделе «Ещё».',
      tourMoodleT: 'Это открывает исходный Moodle', tourMoodleB: 'Пригодится, если что-то выглядит не так или здесь нет нужной страницы. Страницы Moodle откроются в этой же вкладке.', tourBackT: 'А это вернёт вас обратно',
      tourBackB: 'На страницах Moodle ищите эту кнопку в левом нижнем углу.', tourImportant: 'Запомните', welHi: 'Добро пожаловать',
      welHiB: 'Это ваш обычный TSU e-learning в новом виде. Курсы, файлы и оценки не изменились.', welLook: 'Выберите внешний вид', welLookB: 'Страница меняется сразу после выбора.',
      welUse: 'Последние настройки', welUseB: 'Всё это можно изменить позже в Настройках.', welKeep: 'Вы остаётесь в системе, пока открыт e-learning. На общем компьютере не включайте.',
      welTidy: 'Аккуратные названия курсов', welTidyB: 'Показывает пробелы вместо подчёркиваний.', welGo: 'Продолжить',
      welDone: 'Готово', welAgain: 'Открыть начальную настройку', sounds: 'Звуки',
      soundsOn: 'Короткие звуки при нажатиях, сообщениях и по таймеру',
      tourNext: 'Далее', tourBack: 'Назад', tourDone: 'Начать', tourSkip: 'Пропустить', tourStep: '{a} из {b}', tourRow: 'Знакомство', tourAgain: 'Показать знакомство снова',
      keepAlive: 'Не выходить', fastStart: 'Быстрый запуск', fastStartOn: 'Открывать главную без загрузки собственных скриптов Moodle', fastStartHint: 'Главная появляется быстрее, потому что браузер пропускает файлы, которые этот вид не использует. Выключите, если главная перестанет загружаться.', keepAliveOn: 'Не выходить из системы, пока e-learning открыт',
      keepAliveHint: 'Moodle выходит из системы после бездействия. Это обращается к сайту каждые несколько минут, пока вкладка открыта, и сразу, как только вы к ней возвращаетесь. На общем компьютере не включайте.',
      repBtn: 'Сообщить о проблеме', repWhat: 'Что пошло не так?', repPh: 'Например: страница заданий пустая, хотя у меня задание на пятницу.',
      repIncl: 'Добавится автоматически', repPrivacy: 'Без имён, сообщений, оценок и содержимого курсов. Только то, что указано здесь.',
      repCopy: 'Скопировать отчёт', repCopied: 'Отчёт скопирован. Вставьте его туда, куда сообщаете о проблемах.', repGitHub: 'Открыть на GitHub', repClose: 'Закрыть',
      repErrors: 'Недавние ошибки', repNone: 'нет',
    },
  };
  for (const l in STR2) Object.assign(STR[l], STR2[l]);
  for (const l in STR3) Object.assign(STR[l], STR3[l]);

  let LANG = 'en';
  const LOCALES = { en: 'en-GB', ka: 'ka-GE', fr: 'fr-FR', ru: 'ru-RU' };
  // Chrome ships without Georgian Intl data and would silently use English instead
  const KA_INTL = Intl.DateTimeFormat.supportedLocalesOf('ka').length > 0;
  function intl(kind, opt) {
    return LANG === 'ka' && !KA_INTL ? kaIntl(kind, opt) : new Intl[kind](LOCALES[LANG], opt);
  }
  /* Georgian stand-in for the Intl formatters, covering the options used here and giving the same text as Firefox.
     Offline copies embed this function too, so it must not use anything outside itself. */
  function kaIntl(kind, opt) {
    const two = (n) => String(n).padStart(2, '0');
    if (kind === 'DateTimeFormat') {
      const DAYS = ['კვირა', 'ორშაბათი', 'სამშაბათი', 'ოთხშაბათი', 'ხუთშაბათი', 'პარასკევი', 'შაბათი'];
      const MONTHS = ['იანვარი', 'თებერვალი', 'მარტი', 'აპრილი', 'მაისი', 'ივნისი', 'ივლისი', 'აგვისტო', 'სექტემბერი', 'ოქტომბერი', 'ნოემბერი', 'დეკემბერი'];
      const SHORT = ['იან', 'თებ', 'მარ', 'აპრ', 'მაი', 'ივნ', 'ივლ', 'აგვ', 'სექ', 'ოქტ', 'ნოე', 'დეკ'];
      return { format: (d) => {
        const time = two(d.getHours()) + ':' + two(d.getMinutes());
        if (!opt) return d.getDate() + '.' + (d.getMonth() + 1) + '.' + d.getFullYear() + ', ' + time + ':' + two(d.getSeconds());
        const out = [];
        if (opt.weekday) out.push(DAYS[d.getDay()].slice(0, { narrow: 1, short: 3 }[opt.weekday]));
        if (opt.day) out.push(d.getDate() + ' ' + (opt.month === 'long' ? MONTHS : SHORT)[d.getMonth()] + (opt.year ? '. ' + d.getFullYear() : ''));
        if (opt.hour) out.push(time);
        return out.join(', ');
      } };
    }
    if (kind === 'RelativeTimeFormat') {
      const WORDS = { minute: { 0: 'ამ წუთში' }, hour: { 0: 'ამ საათში' }, day: { '-2': 'გუშინწინ', '-1': 'გუშინ', 0: 'დღეს', 1: 'ხვალ', 2: 'ზეგ' } };
      const AGO = { minute: 'წუთის', hour: 'საათის', day: 'დღის' };
      const IN = { minute: 'წუთში', hour: 'საათში', day: 'დღეში' };
      return { format: (n, unit) => WORDS[unit][n] || (n < 0 ? -n + ' ' + AGO[unit] + ' წინ' : n + ' ' + IN[unit]) };
    }
    // Numbers: decimal comma, and a no-break space between thousands from five digits up
    const num = (n) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: Math.abs(n) >= 10000 }).format(n).replace(/[.,]/g, (c) => (c === '.' ? ',' : '\u00a0'));
    if (opt.style !== 'unit') return { format: num };
    const formatToParts = (n) => [{ type: 'integer', value: num(n) }, ...(opt.unit === 'day' ? [{ type: 'literal', value: ' ' }] : []),
      { type: 'unit', value: { minute: 'წთ', hour: 'სთ', day: 'დღე' }[opt.unit] }];
    return { formatToParts, format: (n) => formatToParts(n).map((p) => p.value).join('') };
  }
  function t(key, vars) {
    // "1 file", not "1 files": a key ending in 1 holds the singular where a language needs one
    if (vars && +vars.n === 1 && STR[LANG] && STR[LANG][key + '1']) key += '1';
    let s = (STR[LANG] && STR[LANG][key]) || STR.en[key] || key;
    if (vars) for (const k in vars) s = s.split('{' + k + '}').join(vars[k]);
    return s;
  }

  /* ------------------------------------------------------------------ *
   * Page detection
   * ------------------------------------------------------------------ */
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(location.search);
  const isTakeover =
    /^\/my(\/index\.php)?$/.test(path) ||
    path === '/my/courses.php' ||
    path === '/course/view.php' ||
    path === '/' || path === '/index.php' ||
    path === '/course/index.php' || path === '/course/search.php' ||
    path === '/mod/quiz/view.php' || path === '/mod/quiz/review.php' ||
    // Reading an assignment only: uploading, submitting and grading stay on Moodle's own forms
    (path === '/mod/assign/view.php' && params.has('id') && /^(view)?$/.test(params.get('action') || '')) ||
    path === '/login/index.php';
  const classicMode = params.has('classic') || sessionStorage.getItem('tsu-classic') === '1';
  if (params.has('classic')) sessionStorage.setItem('tsu-classic', '1');

  /* ------------------------------------------------------------------ *
   * Styles
   * ------------------------------------------------------------------ */
  const FONT_URL = 'https://fonts.googleapis.com/css2?family=Onest:wght@400;600&family=Noto+Sans+Georgian:wght@400;600&display=swap';

  const THEMES = {
    slate:    { bg: '#191C24', panel: '#1F232D', raise: '#272C38', line: '#2F3441', text: '#E8E6E1', muted: '#A0A6B3', faint: '#6E7482', scheme: 'dark' },
    midnight: { bg: '#050608', panel: '#0D0F13', raise: '#15181E', line: '#20242C', text: '#E6E4DF', muted: '#979CA8', faint: '#5F6470', scheme: 'dark' },
    paper:    { bg: '#F1F2F5', panel: '#FFFFFF', raise: '#F6F7F9', line: '#E1E3E9', text: '#1B1E26', muted: '#575D6B', faint: '#8A8F9C', scheme: 'light' },
  };
  const ACCENTS = [
    ['Iris', '#9AA8FF'], ['Sage', '#8FC9A3'], ['Amber', '#E8B86B'],
    ['Rose', '#EE9AB0'], ['Sky', '#7CC4E8'], ['Lilac', '#C3A3F0'],
  ];
  const SW_NAMES = { '#9AA8FF': 'swIris', '#8FC9A3': 'swSage', '#E8B86B': 'swAmber', '#EE9AB0': 'swRose', '#7CC4E8': 'swSky', '#C3A3F0': 'swLilac', '#E89A7A': 'swCoral', '#B5C46A': 'swOlive' };
  const swName = (c) => (SW_NAMES[c] ? t(SW_NAMES[c]) : c);
  const COURSE_COLORS = ['#9AA8FF', '#8FC9A3', '#E8B86B', '#EE9AB0', '#7CC4E8', '#C3A3F0', '#E89A7A', '#B5C46A'];

  // WCAG colour maths, so text in the accent or status colours stays readable on every theme
  const rgbOf = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const hexOf = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const lumOf = (hex) => { const [r, g, b] = rgbOf(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // Move a colour toward the theme's text colour until it reads at `need`:1 on every background given
  // Changes lightness only, so the colour keeps its hue and stays vivid
  function readable(hex, bgs, toward, need = 4.5) {
    if (bgs.every((bg) => ratio(hex, bg) >= need)) return hex;
    let [r, g, b] = rgbOf(hex).map((v) => v / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l0 = (mx + mn) / 2, d = mx - mn;
    const sat = d ? d / (1 - Math.abs(2 * l0 - 1)) : 0;
    let hue = 0;
    if (d) hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    if (hue < 0) hue += 6;
    const fromHsl = (l) => {
      const c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs((hue % 2 + 2) % 2 - 1)), m = l - c / 2;
      const [p, q, w] = hue < 1 ? [c, x, 0] : hue < 2 ? [x, c, 0] : hue < 3 ? [0, c, x] : hue < 4 ? [0, x, c] : hue < 5 ? [x, 0, c] : [c, 0, x];
      return hexOf([p + m, q + m, w + m].map((v) => v * 255));
    };
    const dir = lumOf(toward) < lumOf(hex) ? -1 : 1;
    for (let l = l0; l >= 0 && l <= 1; l += dir * 0.02) {
      const c = fromHsl(l);
      if (bgs.every((bg) => ratio(c, bg) >= need)) return c;
    }
    return toward;
  }
  function contrastText(hex) {
    return ratio(hex, '#FFFFFF') >= ratio(hex, '#14161C') ? '#FFFFFF' : '#14161C';
  }

  function themeVars() {
    const th = THEMES[settings.theme] || THEMES.slate;
    // Text sits on the page, on panels and on raised rows: it has to read on all three
    const bgs = [th.bg, th.panel, th.raise];
    const fs = { small: 14, medium: 15, large: 16.5 }[settings.textSize] || 15;
    const pad = settings.density === 'compact' ? 0.72 : 1;
    const r = settings.corners === 'square' ? 2 : 10;
    return `:root{
      --bg:${th.bg};--panel:${th.panel};--raise:${th.raise};--line:${th.line};
      --text:${th.text};--muted:${readable(th.muted, bgs, th.text)};--faint:${readable(th.faint, bgs, th.text)};
      --acc:${settings.accent};--on-acc:${contrastText(settings.accent)};
      --acc-text:${readable(settings.accent, bgs, th.text)};
      --good:${readable('#8FC9A3', bgs, th.text, 6.2)};--ok:${readable('#7CC4E8', bgs, th.text, 6.2)};
      --warn:${readable('#E8B86B', bgs, th.text, 6.2)};--bad:${readable('#F08C8C', bgs, th.text, 6.2)};
      --tmix:${th.scheme === 'light' ? '50%' : '100%'};
      --cmix:${th.scheme === 'light' ? '45%' : '100%'};
      --acc-soft:color-mix(in srgb, ${settings.accent} 16%, transparent);
      --fs:${fs}px;--k:${pad};--r:${r}px;--r-sm:${Math.max(2, r - 4)}px;
      color-scheme:${th.scheme};
    }`;
  }

  const APP_CSS = `
  html,body{margin:0;padding:0;background:var(--bg)!important;}
  body > *:not(#tsu):not(#tsu-toast){display:none!important;}
  #tsu, #tsu *{box-sizing:border-box;}
  #tsu{
    font-family:Onest,"Noto Sans Georgian",system-ui,sans-serif;font-size:var(--fs);line-height:1.5;
    color:var(--text);background:var(--bg);min-height:100vh;display:grid;grid-template-columns:232px minmax(0,1fr);
    -webkit-font-smoothing:antialiased;
  }
  :where(#tsu) a{color:inherit;text-decoration:none;}
  :where(#tsu) button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;padding:0;}
  :where(#tsu) input,:where(#tsu) textarea,:where(#tsu) select{font:inherit;color:var(--text);}
  #tsu :focus-visible{outline:2px solid var(--acc);outline-offset:2px;border-radius:var(--r-sm);}
  #tsu svg{width:18px;height:18px;flex:none;stroke:currentColor;fill:none;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;}

  /* Rail */
  .t-rail{position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:4px;padding:24px 12px;border-right:1px solid var(--line);background:var(--bg);}
  .t-brand{display:flex;align-items:center;gap:10px;padding:0 12px 20px;font-weight:600;letter-spacing:-.01em;}
  .t-brand i{width:10px;height:10px;border-radius:50%;background:var(--acc);display:block;}
  .t-nav{display:flex;align-items:center;gap:12px;padding:calc(9px*var(--k)) 12px;border-radius:var(--r-sm);color:var(--muted);position:relative;}
  .t-nav:hover{color:var(--text);background:var(--panel);}
  .t-nav[aria-current="page"]{color:var(--text);background:var(--panel);}
  .t-nav[aria-current="page"]::before{content:"";position:absolute;left:-12px;top:8px;bottom:8px;width:3px;border-radius:2px;background:var(--acc);}
  .t-count{margin-left:auto;font-size:12px;font-weight:600;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--acc);color:var(--on-acc);display:inline-flex;align-items:center;justify-content:center;}
  .t-rail-sep{height:1px;background:var(--line);margin:16px 12px;}
  .t-rail-head{padding:0 12px 6px;font-size:13px;color:var(--faint);}
  .t-pin{display:flex;align-items:center;gap:10px;padding:6px 12px;border-radius:var(--r-sm);color:var(--muted);font-size:14px;}
  .t-pin:hover,.t-pin[aria-current="page"]{color:var(--text);background:var(--panel);}
  .t-pin span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .t-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--c,var(--acc));}
  .t-rail-foot{margin-top:auto;display:flex;flex-direction:column;gap:2px;}
  .t-rail-foot a{padding:6px 12px;font-size:13px;color:var(--faint);border-radius:var(--r-sm);}
  .t-rail-foot a:hover{color:var(--text);}
  .t-rail-foot .t-classic{display:flex;align-items:center;gap:8px;margin:4px 0;padding:8px 12px;color:var(--text);border:1px solid var(--line);}
  .t-rail-foot .t-classic:hover{border-color:var(--acc);}
  .t-rail-foot .t-classic svg{width:15px;height:15px;color:var(--acc-text);}

  /* Main */
  .t-main{min-width:0;padding:40px clamp(20px,4vw,56px) 96px;max-width:1120px;width:100%;}
  .t-h1{font-size:calc(var(--fs)*1.75);font-weight:600;letter-spacing:-.02em;line-height:1.2;margin:0 0 6px;overflow-wrap:break-word;}
  .t-sub{color:var(--muted);margin:0 0 32px;}
  .t-h2{font-size:calc(var(--fs)*1.1);font-weight:600;margin:0;letter-spacing:-.01em;}
  .t-block{margin:0 0 calc(40px*var(--k));}
  .t-blockhead{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;margin-bottom:12px;flex-wrap:wrap;}
  .t-blockhead > *{min-width:0;}
  .t-muted{color:var(--muted);} .t-faint{color:var(--faint);} .t-small{font-size:13px;}
  .t-btn{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 14px;border-radius:var(--r-sm);border:1px solid var(--line)!important;background:var(--panel)!important;color:var(--text);font-size:14px;white-space:nowrap;}
  .t-btn:hover{border-color:var(--faint)!important;}
  .t-btn.primary{background:var(--acc)!important;border-color:var(--acc)!important;color:var(--on-acc)!important;}
  .t-btn.ghost{background:transparent!important;border-color:transparent!important;color:var(--muted);}
  .t-btn.ghost:hover{color:var(--text);background:var(--panel)!important;}
  .t-btn[disabled]{opacity:.5;cursor:progress;}
  .t-icon-btn{width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;border-radius:var(--r-sm);color:var(--muted);}
  .t-icon-btn:hover{background:var(--raise);color:var(--text);}
  .t-icon-btn[aria-pressed="true"]{color:var(--acc-text);}
  .t-panel{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);}
  .t-empty{padding:20px;color:var(--muted);}
  .t-err{padding:20px;color:var(--muted);display:flex;gap:16px;align-items:center;flex-wrap:wrap;}
  .t-skel{height:14px;border-radius:4px;background:var(--raise);margin:14px 20px;animation:tpulse 1.4s ease-in-out infinite;}
  @keyframes tpulse{50%{opacity:.45}}

  /* Deadlines */
  .t-due-line{display:flex;align-items:center;gap:10px;color:var(--muted);padding:14px 18px;}
  .t-strip{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(132px,1fr);overflow-x:auto;scrollbar-width:thin;}
  .t-day{border-right:1px solid var(--line);padding:12px 10px 14px;min-height:120px;display:flex;flex-direction:column;gap:6px;}
  .t-day:last-child{border-right:0;}
  .t-day-h{font-size:13px;color:var(--faint);display:flex;justify-content:space-between;gap:6px;}
  .t-day-h b{font-weight:600;color:var(--muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .t-day-h span{flex:none;}
  .t-day.today .t-day-h b{color:var(--acc-text);}
  .t-day.over .t-day-h b{color:var(--bad);}
  .t-ev{display:block;font-size:13px;line-height:1.35;padding:6px 8px;border-radius:var(--r-sm);background:var(--raise);border-left:3px solid var(--c,var(--acc));}
  .t-ev:hover{background:var(--line);}
  .t-ev small{display:block;color:var(--faint);font-size:11.5px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .t-agenda{display:none;}

  /* Course list (the signature) */
  .t-courses{border-top:1px solid var(--line);}
  .t-course{display:grid;grid-template-columns:4px minmax(0,1fr) auto;gap:0 18px;align-items:center;padding:calc(18px*var(--k)) 4px;border-bottom:1px solid var(--line);}
  .t-course::before{content:"";grid-row:1/3;align-self:stretch;border-radius:2px;background:var(--c);}
  .t-course-name{font-size:calc(var(--fs)*1.33);font-weight:600;letter-spacing:-.015em;line-height:1.25;overflow-wrap:break-word;}
  .t-course:hover .t-course-name{color:color-mix(in srgb,var(--c) var(--cmix),var(--text));}
  .t-course-meta{grid-column:2;display:flex;gap:16px;flex-wrap:wrap;color:var(--faint);font-size:13px;margin-top:4px;}
  .t-course-meta .new{color:var(--acc-text);font-weight:600;}
  .t-course-act{grid-column:3;grid-row:1/3;display:flex;gap:2px;}
  .t-tabs{display:flex;gap:4px;margin-bottom:16px;flex-wrap:wrap;}
  .t-tab{height:32px;padding:0 12px;border-radius:16px;color:var(--muted);font-size:14px;}
  .t-tab[aria-selected="true"],.t-tab[aria-pressed="true"]{background:var(--panel);color:var(--text);box-shadow:inset 0 0 0 1px var(--line);}

  /* Home grid */
  .t-home-grid{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:48px;}
  @media (min-width:761px) and (max-width:1100px){ .t-home-grid{grid-template-columns:minmax(0,1fr);gap:8px;} }

  /* Rows */
  .t-list{display:flex;flex-direction:column;}
  .t-row{display:flex;align-items:center;gap:14px;padding:calc(10px*var(--k)) 12px;border-radius:var(--r-sm);min-height:44px;}
  .t-row:hover{background:var(--panel);}
  .t-row-main{min-width:0;flex:1;display:flex;flex-direction:column;}
  .t-row-title{overflow-wrap:break-word;}
  .t-row-title a:hover{color:var(--acc-text);}
  .t-row-sub{font-size:13px;color:var(--faint);}
  .t-row-act{display:flex;gap:2px;flex:none;}
  .t-type{flex:none;width:38px;height:26px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:600;letter-spacing:.02em;background:color-mix(in srgb,var(--tc) 16%,transparent);color:color-mix(in srgb,var(--tc) var(--tmix),var(--text));}
  .t-new{font-size:11.5px;font-weight:600;color:var(--on-acc);background:var(--acc);border-radius:9px;padding:1px 8px;margin-left:8px;vertical-align:2px;}
  .t-unread{width:8px;height:8px;border-radius:50%;background:var(--acc);flex:none;}
  .t-read{width:8px;height:8px;flex:none;}

  /* Course page */
  .t-course-head{display:flex;gap:18px;align-items:flex-start;margin-bottom:28px;}
  .t-course-head::before{content:"";width:6px;align-self:stretch;border-radius:3px;background:var(--c);flex:none;}
  .t-course-head .t-h1{margin:0;}
  .t-course-tools{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;}
  .t-course-wrap{display:grid;grid-template-columns:minmax(0,1fr);gap:40px;}
  .t-course-wrap.notes-open{grid-template-columns:minmax(0,1fr) 300px;}
  .t-sec{margin-bottom:calc(28px*var(--k));}
  .t-sec-h{display:flex;align-items:center;gap:12px;padding:0 12px 8px;border-bottom:1px solid var(--line);margin-bottom:6px;}
  .t-sec-h h3{margin:0;font-size:var(--fs);font-weight:600;flex:1;min-width:0;overflow-wrap:break-word;}
  .t-sec-h .t-faint{font-size:13px;}
  .t-label{padding:8px 12px 8px 64px;color:var(--muted);font-size:14px;white-space:pre-line;}
  .t-avail{font-size:12.5px;color:var(--warn);}
  .t-files{padding:2px 0 6px 52px;}
  .t-files .t-row{min-height:36px;padding:6px 12px;}
  .t-details{border:1px dashed var(--line);border-radius:var(--r);padding:4px 8px;margin-bottom:28px;}
  .t-details summary{cursor:pointer;padding:10px 8px;color:var(--muted);list-style:none;display:flex;gap:10px;align-items:center;}
  .t-details summary::-webkit-details-marker{display:none;}
  .t-details[open] summary svg.chev{transform:rotate(90deg);}
  .t-notes{position:sticky;top:24px;align-self:start;display:flex;flex-direction:column;gap:8px;}
  .t-notes textarea{width:100%;min-height:340px;resize:vertical;background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:14px;line-height:1.6;}
  .t-notes textarea:focus{outline:none;border-color:var(--acc);}
  .t-notes-h{display:flex;justify-content:space-between;align-items:center;}
  .t-sheet-back{display:none;}
  .t-pop{position:absolute;z-index:20;background:var(--raise);border:1px solid var(--line);border-radius:var(--r);padding:16px;width:280px;box-shadow:0 12px 32px rgba(0,0,0,.35);}

  /* Search */
  .t-search{display:flex;align-items:center;gap:12px;height:52px;padding:0 16px;border-radius:var(--r);background:var(--panel);border:1px solid var(--line);margin-bottom:24px;}
  .t-search:focus-within{border-color:var(--acc);}
  .t-search input{flex:1;background:none;border:0;outline:none;font-size:calc(var(--fs)*1.1);min-width:0;}
  .t-chip{display:inline-flex;align-items:center;height:32px;padding:0 12px;border-radius:16px;background:var(--panel);border:1px solid var(--line)!important;color:var(--muted);font-size:14px;margin:0 6px 6px 0;}
  .t-chip:hover{color:var(--text);}
  .t-res-group{margin-bottom:24px;}
  .t-res-group h3{display:flex;align-items:center;gap:10px;overflow-wrap:break-word;min-width:0;font-size:14px;font-weight:600;color:var(--muted);margin:0 0 4px 12px;}
  mark.t-hl{background:var(--acc-soft);color:inherit;border-radius:3px;padding:0 1px;}

  /* Settings */
  .t-set{display:grid;grid-template-columns:220px minmax(0,1fr);gap:16px 32px;padding:20px 0;border-bottom:1px solid var(--line);align-items:start;}
  .t-set-l{color:var(--muted);padding-top:6px;}
  .t-set-l:empty{display:none;}
  .t-set:has(> .t-set-l:empty){grid-template-columns:minmax(0,1fr);}
  .t-seg{display:inline-flex;background:var(--panel);border:1px solid var(--line);border-radius:var(--r-sm);padding:3px;gap:2px;flex-wrap:wrap;}
  .t-seg button{height:32px;padding:0 14px;border-radius:calc(var(--r-sm) - 2px);color:var(--muted);font-size:14px;}
  .t-seg button[aria-pressed="true"]{background:var(--raise);color:var(--text);box-shadow:inset 0 0 0 1px var(--line);}
  .t-swatches{display:flex;gap:10px;flex-wrap:wrap;align-items:center;}
  .t-sw{width:32px;height:32px;border-radius:50%;background:var(--s);box-shadow:inset 0 0 0 1px rgba(0,0,0,.2);}
  .t-sw[aria-pressed="true"]{box-shadow:0 0 0 2px var(--bg),0 0 0 4px var(--s);}
  .t-sw-custom{position:relative;overflow:hidden;width:32px;height:32px;border-radius:50%;border:1px dashed var(--faint);display:inline-flex;align-items:center;justify-content:center;color:var(--muted);}
  .t-sw-custom input{position:absolute;inset:0;opacity:0;cursor:pointer;}
  .t-check{display:flex;gap:12px;align-items:flex-start;padding:6px 0;cursor:pointer;}
  .t-check input{width:18px;height:18px;accent-color:var(--acc);margin:3px 0 0;flex:none;}
  .t-input{height:38px;padding:0 12px;border-radius:var(--r-sm);border:1px solid var(--line);background:var(--panel);width:100%;}
  .t-input:focus{outline:none;border-color:var(--acc);}
  .t-hint{font-size:13px;color:var(--faint);margin-top:6px;}

  /* University info */
  .t-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:24px;margin-bottom:40px;align-items:start;}
  .t-tile{padding:24px 28px;}
  .t-tile h2{margin:0 0 16px;font-size:calc(var(--fs)*1.2);font-weight:600;letter-spacing:-.01em;line-height:1.3;}
  .t-rich{color:var(--muted);max-width:68ch;}
  .t-rich p,.t-rich div{margin:0 0 12px;}
  .t-rich div:has(> p:only-child){margin:0;}
  .t-rich strong,.t-rich b{color:var(--text);font-weight:600;}
  .t-rich a{color:var(--acc-text);text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--acc) 40%,transparent);text-underline-offset:3px;}
  .t-rich ul,.t-rich ol{margin:0 0 12px;padding-left:20px;}
  .t-rich li{margin:0 0 6px;}
  .t-rich li::marker{color:var(--faint);}
  .t-rich img{max-width:100%;height:auto;border-radius:var(--r-sm);}
  .t-rich pre{margin:0 0 12px;padding:10px 12px;background:var(--panel);border:1px solid var(--line);border-radius:var(--r-sm);overflow:auto;font:13px/1.5 ui-monospace,monospace;color:var(--text);white-space:pre;}
  .t-rich code{font:.92em ui-monospace,monospace;color:var(--text);}
  .t-rich table{border-collapse:collapse;margin:0 0 12px;display:block;overflow-x:auto;max-width:100%;}
  .t-rich td,.t-rich th{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top;}
  .t-label.t-rich{white-space:normal;max-width:none;}
  .t-label.t-rich > :last-child{margin-bottom:0;}
  .t-rich img{display:block;max-width:min(100%,280px);height:auto;border-radius:var(--r-sm);margin:4px 0 16px;}
  .t-rich .t-vid{display:inline-flex;align-items:center;gap:8px;text-decoration:none;}
  .t-cats{display:flex;flex-wrap:wrap;gap:0;}
  .t-cats a{display:inline-flex;align-items:center;gap:8px;}
  .t-cats .n{color:var(--faint);font-size:12.5px;}

  /* Catalog */
  .t-saved{display:flex;flex-wrap:wrap;margin-bottom:24px;}
  .t-saved .t-chip{gap:8px;}
  .t-saved .t-chip svg{width:14px;height:14px;color:var(--acc-text);}
  .t-tree{border-top:1px solid var(--line);}
  .t-node{position:relative;}
  .t-node-row{display:flex;align-items:center;gap:4px;min-height:44px;border-bottom:1px solid var(--line);padding-left:calc(var(--d) * 22px);}
  .t-node-row:hover{background:var(--panel);}
  .t-node-row.flash{animation:tflash 1.6s ease-out;}
  @keyframes tflash{0%{background:var(--acc-soft)}100%{background:transparent}}
  .t-node-toggle{flex:1;min-width:0;display:flex;align-items:center;gap:10px;text-align:left;padding:10px 8px;min-height:44px;}
  .t-node-toggle svg{color:var(--faint);transition:transform .15s;}
  .t-node-toggle[aria-expanded="true"] svg.chev{transform:rotate(90deg);color:var(--acc-text);}
  .t-node-name{overflow-wrap:break-word;}
  .t-node-toggle[aria-expanded="true"] .t-node-name{font-weight:600;}
  .t-node-kids{position:relative;}
  .t-node-kids::before{content:"";position:absolute;top:0;bottom:8px;left:calc(var(--d) * 22px + 16px);width:1px;background:var(--line);}
  .t-node .t-star{opacity:.0;}
  .t-node-row:hover .t-star,.t-node .t-star[aria-pressed="true"],.t-node .t-star:focus-visible{opacity:1;}
  .t-node .t-star[aria-pressed="true"]{color:var(--acc-text);}
  .t-node .t-star[aria-pressed="true"] svg{fill:currentColor;}
  .t-crs{display:flex;align-items:center;gap:12px;min-height:44px;padding:8px 12px 8px calc(var(--d) * 22px + 34px);border-bottom:1px solid var(--line);}
  .t-crs:hover{background:var(--panel);}
  .t-crs-main{flex:1;min-width:0;display:flex;flex-direction:column;}
  .t-crs-main a:hover{color:var(--acc-text);}
  .t-crs-sub{font-size:13px;color:var(--faint);}
  .t-tag{font-size:11.5px;padding:1px 8px;border-radius:9px;background:var(--raise);color:var(--muted);white-space:nowrap;}
  .t-tag.acc{background:var(--acc-soft);color:var(--acc-text);font-weight:600;}
  .t-crumb{font-size:13px;color:var(--faint);overflow-wrap:break-word;}
  .t-node-note{padding:10px 12px 10px calc(var(--d) * 22px + 34px);color:var(--faint);font-size:14px;border-bottom:1px solid var(--line);}
  @media (max-width:760px){ .t-node-row{padding-left:calc(var(--d) * 14px);} .t-crs,.t-node-note{padding-left:calc(var(--d) * 14px + 22px);} .t-node-kids::before{left:calc(var(--d) * 14px + 16px);} .t-node .t-star{opacity:1;} }

  .t-mono{display:none;}
  .t-variants{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;max-width:560px;}
  .t-variant{display:flex;gap:14px;align-items:center;text-align:left;padding:14px;border-radius:var(--r);border:1px solid var(--line)!important;background:var(--panel)!important;}
  .t-variant[aria-pressed="true"]{border-color:var(--acc)!important;box-shadow:0 0 0 1px var(--acc);}
  .t-variant-art{flex:none;width:56px;height:44px;border-radius:var(--r-sm);background:var(--raise);display:flex;align-items:center;justify-content:center;color:var(--muted);}
  .t-variant[aria-pressed="true"] .t-variant-art{color:var(--acc-text);}
  .t-variant-art svg{width:40px;height:30px;fill:currentColor;stroke:none;opacity:.8;}
  .t-variant-txt{display:flex;flex-direction:column;gap:2px;}
  .t-variant-txt small{color:var(--faint);font-size:12.5px;line-height:1.35;}
  .t-tag.bad{background:color-mix(in srgb,#F08C8C 18%,transparent);color:var(--bad);font-weight:600;}

  /* Toast */
  #tsu-toast{position:fixed;right:20px;bottom:20px;z-index:99999;display:flex;flex-direction:column;gap:8px;font-family:Onest,"Noto Sans Georgian",system-ui,sans-serif;font-size:14px;}
  .t-toast{background:var(--raise);color:var(--text);border:1px solid var(--line);border-radius:var(--r);padding:12px 16px;min-width:240px;max-width:340px;box-shadow:0 12px 32px rgba(0,0,0,.35);}
  .t-bar{height:3px;background:var(--line);border-radius:2px;margin-top:8px;overflow:hidden;}
  .t-bar i{display:block;height:100%;background:var(--acc);width:0;transition:width .2s;}

  .t-checking{display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--faint);}
  .t-checking::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--acc);animation:tpulse 1.2s infinite;}

  /* Mobile */
  html:has(#tsu){scroll-padding-top:16px;}
  @media (max-width:380px){ #tsu .t-tabbar a{font-size:10px;} }
  @media (max-width:760px){ html:has(#tsu){scroll-padding-top:64px;scroll-padding-bottom:calc(84px + env(safe-area-inset-bottom));} }
  .t-tabbar{display:none;}
  .t-topbar{display:none;}
  @media (max-width: 760px){
    #tsu{grid-template-columns:minmax(0,1fr);}
    .t-rail{display:none;}
    .t-main{padding:16px 16px calc(96px + env(safe-area-inset-bottom));}
    .t-topbar{display:flex;align-items:center;gap:8px;height:52px;margin:-16px -16px 12px;padding:0 8px 0 16px;position:sticky;top:0;z-index:10;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(12px);border-bottom:1px solid var(--line);}
    .t-topbar b{font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
    .t-tabbar{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;left:0;right:0;bottom:0;z-index:30;padding:6px 4px calc(6px + env(safe-area-inset-bottom));background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(14px);border-top:1px solid var(--line);}
    .t-tabbar a{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 0;font-size:11px;color:var(--faint);position:relative;min-height:48px;justify-content:center;}
    .t-tabbar a[aria-current="page"]{color:var(--acc-text);}
    .t-tabbar svg{width:22px;height:22px;}
    .t-tabbar a{min-width:0;}
    .t-tabbar a > span:not(.t-count){display:block;max-width:100%;padding:0 3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
    .t-tabbar .t-count{position:absolute;top:2px;left:calc(50% + 6px);min-width:18px;height:18px;font-size:11px;margin:0;}
    .t-h1{font-size:calc(var(--fs)*1.45);}
    .t-sub{margin-bottom:20px;}
    .t-home-grid{grid-template-columns:minmax(0,1fr);gap:8px;}
    .t-strip{display:none;}
    .t-agenda{display:block;}
    .t-agenda .t-ev{margin:0 12px 8px;}
    .t-agenda h3{margin:12px 12px 6px;font-size:13px;font-weight:600;color:var(--muted);}
    .t-course{grid-template-columns:4px minmax(0,1fr) auto;gap:0 14px;padding:14px 0;}
    .t-course-name{font-size:calc(var(--fs)*1.12);}
    .t-course-wrap.notes-open{grid-template-columns:minmax(0,1fr);}
    .t-notes{position:fixed;left:0;right:0;bottom:0;top:auto;z-index:40;background:var(--raise);border-top-left-radius:16px;border-top-right-radius:16px;padding:12px 16px calc(16px + env(safe-area-inset-bottom));box-shadow:0 -12px 32px rgba(0,0,0,.35);}
    .t-notes::before{content:"";width:40px;height:4px;border-radius:2px;background:var(--line);margin:0 auto 4px;}
    .t-notes textarea{min-height:40vh;}
    .t-sheet-back{display:block;position:fixed;inset:0;z-index:35;background:rgba(0,0,0,.45);}
    .t-set{grid-template-columns:minmax(0,1fr);gap:10px;}
    .t-label{padding-left:12px;}
    .t-tile{padding:18px 16px;}
    .t-files{padding-left:20px;}
    .t-course-head::before{width:4px;}
    .t-row-act .t-icon-btn,.t-icon-btn{width:44px;height:44px;}
    .t-btn{min-height:44px;}
    .t-tab{min-height:40px;}
    #tsu-toast{left:12px;right:12px;bottom:calc(84px + env(safe-area-inset-bottom));}
    .t-toast{max-width:none;}
    .t-pop{left:12px!important;right:12px;width:auto;}
  }
  @media (prefers-reduced-motion: reduce){ *{animation:none!important;transition:none!important;} }
  `;

  const LIVELY_CSS = `
  #tsu.lv{--ease:cubic-bezier(.2,.8,.2,1);--spring:cubic-bezier(.34,1.56,.64,1);--rl:calc(var(--r) + 6px);
    background:radial-gradient(1200px 500px at 85% -10%, color-mix(in srgb,var(--acc) 7%,transparent), transparent 60%), var(--bg);}
  @keyframes lvIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
  @keyframes lvFade{from{opacity:0}to{opacity:1}}
  @keyframes lvDrop{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
  @keyframes lvShimmer{to{background-position:-200% 0}}
  @keyframes lvPop{0%{transform:scale(1)}40%{transform:scale(1.4) rotate(-8deg)}100%{transform:scale(1)}}
  @keyframes lvGrow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
  @keyframes lvSheet{from{transform:translateY(100%)}to{transform:none}}
  @keyframes lvSlideL{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}
  @keyframes lvToast{from{opacity:0;transform:translateY(16px) scale(.96)}to{opacity:1;transform:none}}

  #tsu.lv .t-main > *{animation:lvIn .5s var(--ease) both;animation-delay:calc(var(--i,0) * 55ms);}
  #tsu.lv .t-courses,#tsu.lv .t-list,#tsu.lv .t-strip,#tsu.lv .t-tiles,#tsu.lv .t-tree,#tsu.lv .t-agenda{animation:lvFade .35s ease-out both;}
  #tsu.lv .t-skel{background:linear-gradient(90deg,var(--raise) 0%,var(--line) 50%,var(--raise) 100%);background-size:200% 100%;animation:lvShimmer 1.4s linear infinite;}
  #tsu.lv .pop{animation:lvPop .45s var(--spring);}

  /* Rail */
  #tsu.lv .t-rail{background:color-mix(in srgb,var(--panel) 70%,transparent);backdrop-filter:blur(16px);}
  #tsu.lv .t-nav{border-radius:12px;transition:color .2s;position:relative;z-index:1;}
  #tsu.lv .t-nav:hover{background:transparent;}
  #tsu.lv .t-nav[aria-current="page"]{background:transparent;}
  #tsu.lv .t-nav[aria-current="page"]::before{display:none;}
  #tsu.lv .t-nav svg{transition:transform .3s var(--spring);}
  #tsu.lv .t-nav:hover svg{transform:translateX(2px);}
  #tsu.lv .t-rail-ind{position:absolute;left:12px;right:12px;top:0;border-radius:12px;background:var(--raise);opacity:0;pointer-events:none;
    box-shadow:inset 3px 0 0 var(--acc),0 8px 20px -12px rgba(0,0,0,.6);}
  #tsu.lv .t-rail-ind.go{transition:transform .32s var(--ease),height .3s var(--ease);}
  #tsu.lv .t-main .t-count{animation:lvPop .5s var(--spring);}

  /* Buttons */
  #tsu.lv .t-btn{border-radius:12px;transition:transform .15s var(--ease),border-color .2s,background .2s,box-shadow .2s;}
  #tsu.lv .t-btn:active,#tsu.lv .t-icon-btn:active,#tsu.lv .t-chip:active,#tsu.lv .t-tab:active{transform:scale(.96);}
  #tsu.lv .t-btn.primary{box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 8px 22px -10px var(--acc);}
  #tsu.lv .t-btn.primary:hover{box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 12px 28px -10px var(--acc);transform:translateY(-1px);}
  #tsu.lv .t-icon-btn{border-radius:12px;transition:background .2s,color .2s,transform .15s var(--ease);}
  #tsu.lv .t-icon-btn[aria-pressed="true"] svg{fill:color-mix(in srgb,currentColor 25%,transparent);}
  #tsu.lv .t-panel{border-radius:var(--rl);box-shadow:inset 0 1px 0 rgba(255,255,255,.03),0 18px 40px -28px rgba(0,0,0,.7);}
  #tsu.lv .t-chip{transition:background .2s,color .2s,border-color .2s,transform .15s var(--ease);}
  #tsu.lv .t-chip:hover{border-color:var(--faint)!important;}

  /* Hero */
  #tsu.lv .t-hero{position:relative;overflow:hidden;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:32px;padding:28px 32px;margin-bottom:40px;
    background:radial-gradient(520px 240px at 0% 0%, color-mix(in srgb,var(--c,var(--acc)) 24%,transparent), transparent 70%), var(--panel);
    border-color:color-mix(in srgb,var(--c,var(--acc)) 30%,var(--line));}
  #tsu.lv .t-hero-main{display:flex;flex-direction:column;gap:10px;min-width:0;}
  #tsu.lv .t-hero-top{display:flex;align-items:center;gap:12px;}
  #tsu.lv .t-hero-label{font-size:13px;color:color-mix(in srgb,var(--c) var(--cmix),var(--text));font-weight:600;}
  #tsu.lv .t-hero-title{font-size:calc(var(--fs)*1.7);font-weight:600;letter-spacing:-.02em;line-height:1.15;overflow-wrap:break-word;}
  #tsu.lv .t-hero-title:hover{color:color-mix(in srgb,var(--c) var(--cmix),var(--text));}
  #tsu.lv .t-hero-course{display:flex;align-items:center;gap:8px;color:var(--muted);}
  #tsu.lv .t-hero-course .t-dot{--c:inherit;background:var(--c);}
  #tsu.lv .t-hero-due{display:flex;align-items:baseline;gap:16px;flex-wrap:wrap;margin:6px 0 8px;}
  #tsu.lv .t-clock{display:flex;gap:14px;font-variant-numeric:tabular-nums;}
  #tsu.lv .t-clock-seg b{font-size:calc(var(--fs)*2.6);font-weight:600;letter-spacing:-.04em;line-height:1;}
  #tsu.lv .t-clock-seg small{font-size:14px;color:var(--muted);margin-left:3px;}
  #tsu.lv .t-hero-side{align-self:end;}
  #tsu.lv .t-meter{display:flex;gap:10px;align-items:flex-end;height:84px;}
  #tsu.lv .t-meter-col{display:flex;flex-direction:column;align-items:center;gap:8px;width:18px;}
  #tsu.lv .t-meter-col i{display:block;width:100%;border-radius:6px;background:color-mix(in srgb,var(--text) 14%,transparent);transform-origin:bottom;
    animation:lvGrow .7s var(--spring) both;animation-delay:calc(300ms + var(--d) * 60ms);}
  #tsu.lv .t-meter-col.today i{background:var(--c);}
  #tsu.lv .t-meter-col span{font-size:11.5px;color:var(--faint);}
  #tsu.lv .t-meter-col.today span{color:var(--text);font-weight:600;}

  /* Deadline strip */
  #tsu.lv .t-ev{border-radius:10px;border-left-width:0;box-shadow:inset 3px 0 0 var(--c);transition:transform .2s var(--ease),background .2s;}
  #tsu.lv .t-ev:hover{transform:translateY(-2px);background:color-mix(in srgb,var(--c) 14%,var(--raise));}

  /* Course tiles */
  #tsu.lv .t-hero-side{display:flex;flex-direction:column;justify-content:flex-end;}
  #tsu.lv .t-lv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px;border-top:0;}
  #tsu.lv .t-ctile{position:relative;overflow:hidden;display:flex;flex-direction:column;gap:4px;min-height:148px;padding:18px 18px 16px;border-radius:var(--rl);
    background:linear-gradient(160deg, color-mix(in srgb,var(--c) 16%,var(--panel)), var(--panel) 70%);
    border:1px solid color-mix(in srgb,var(--c) 22%,var(--line));
    transition:transform .35s var(--ease),box-shadow .35s var(--ease),border-color .3s;}
  #tsu.lv .t-ctile:hover{transform:translateY(-3px);border-color:color-mix(in srgb,var(--c) 50%,var(--line));box-shadow:0 18px 36px -22px color-mix(in srgb,var(--c) 70%,black);}
  #tsu.lv .t-ctile:active{transform:translateY(-1px) scale(.99);}
  #tsu.lv .t-mono{display:block;position:absolute;right:-8px;bottom:-26px;font-size:104px;font-weight:600;letter-spacing:-.06em;line-height:1;color:color-mix(in srgb,var(--c) var(--cmix),var(--text));opacity:.15;pointer-events:none;transition:transform .6s var(--ease),opacity .4s;}
  #tsu.lv .t-ctile:hover .t-mono{transform:translate(-6px,-6px) rotate(-3deg);opacity:.24;}
  #tsu.lv .t-ctile-name{position:relative;font-size:calc(var(--fs)*1.1);font-weight:600;line-height:1.3;letter-spacing:-.01em;padding-right:36px;overflow-wrap:break-word;}
  #tsu.lv .t-ctile-cat{position:relative;font-size:13px;color:var(--muted);}
  #tsu.lv .t-ctile-foot{position:relative;margin-top:auto;padding-top:14px;display:flex;gap:10px;align-items:center;font-size:12.5px;color:var(--faint);}
  #tsu.lv .t-tile-pin{position:absolute;top:8px;right:8px;z-index:1;}
  #tsu.lv .t-tile-pin[aria-pressed="false"]{opacity:.0;}
  #tsu.lv .t-ctile:hover .t-tile-pin,#tsu.lv .t-tile-pin:focus-visible{opacity:1;}
  #tsu.lv .t-course{transition:background .2s;border-radius:0;}
  #tsu.lv .t-course:hover{background:color-mix(in srgb,var(--c) 6%,transparent);}

  /* Course page */
  #tsu.lv .t-course-head{position:relative;overflow:hidden;padding:28px 28px 24px;border-radius:var(--rl);
    background:linear-gradient(135deg, color-mix(in srgb,var(--c) 22%,var(--panel)), var(--panel) 65%);
    border:1px solid color-mix(in srgb,var(--c) 26%,var(--line));}
  #tsu.lv .t-course-head::before{display:none;}
  #tsu.lv .t-course-head .t-mono{font-size:180px;bottom:-56px;right:-4px;opacity:.14;}
  #tsu.lv .t-progress{display:flex;align-items:center;gap:16px;margin:-8px 0 20px;flex-wrap:wrap;}
  #tsu.lv .t-progress-txt{font-size:13px;color:var(--muted);}
  #tsu.lv .t-progress-bar{flex:1;min-width:120px;height:6px;border-radius:3px;background:var(--line);overflow:hidden;}
  #tsu.lv .t-progress-bar i{display:block;height:100%;width:var(--p);border-radius:3px;background:var(--c,var(--acc));transform-origin:left;animation:lvGrowX .9s var(--ease) both .2s;}
  @keyframes lvGrowX{from{transform:scaleX(0)}to{transform:scaleX(1)}}
  #tsu.lv .t-secnav{position:sticky;top:0;z-index:5;display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:10px 0;margin:0 0 16px;
    background:color-mix(in srgb,var(--bg) 85%,transparent);backdrop-filter:blur(12px);}
  #tsu.lv .t-secnav .t-chip{flex:none;margin:0;}
  #tsu.lv .t-secnav .t-chip[aria-current="true"]{background:var(--c,var(--acc))!important;border-color:transparent!important;color:var(--on-acc);}
  #tsu.lv .t-sec{scroll-margin-top:72px;padding:16px 8px 8px;border-radius:var(--rl);background:color-mix(in srgb,var(--panel) 60%,transparent);border:1px solid var(--line);}
  #tsu.lv .t-sec-h{border-bottom:0;}
  #tsu.lv .t-row{transition:background .2s,box-shadow .2s;}
  #tsu.lv .t-sec .t-row:hover{background:color-mix(in srgb,var(--c,var(--acc)) 9%,transparent);box-shadow:inset 3px 0 0 var(--c,var(--acc));}
  #tsu.lv .t-type{transition:transform .25s var(--spring);}
  #tsu.lv .t-row:hover .t-type{transform:scale(1.08);}
  #tsu.lv .t-new{animation:lvPop .6s var(--spring) .4s both;}
  #tsu.lv .t-notes{animation:lvSlideL .35s var(--ease);}
  #tsu.lv .t-files > *,#tsu.lv .t-node-kids > *,#tsu.lv .t-details[open] > :not(summary){animation:lvDrop .25s var(--ease) both;}
  #tsu.lv .t-details{border-style:solid;border-radius:var(--rl);background:color-mix(in srgb,var(--panel) 50%,transparent);}
  #tsu.lv .t-details summary svg.chev,#tsu.lv .t-node-toggle svg{transition:transform .3s var(--spring);}
  #tsu.lv .t-node-row{transition:background .2s;}
  #tsu.lv .t-node-row.flash{animation:tflash 1.8s var(--ease);}
  #tsu.lv .t-node .t-star{transition:opacity .2s,color .2s;}

  /* Settings and search */
  #tsu.lv .t-search{border-radius:16px;transition:border-color .2s,box-shadow .3s;}
  #tsu.lv .t-search:focus-within{box-shadow:0 0 0 4px var(--acc-soft);}
  #tsu.lv .t-seg button{transition:background .2s,color .2s;}
  #tsu.lv .t-sw{transition:transform .2s var(--spring);}
  #tsu.lv .t-sw:hover{transform:scale(1.12);}
  #tsu.lv .t-variant{transition:border-color .2s,box-shadow .2s,transform .15s var(--ease);}
  #tsu.lv .t-variant:active{transform:scale(.98);}
  #tsu.lv .t-pop{border-radius:var(--rl);animation:lvDrop .2s var(--ease);}

  /* Toasts (outside #tsu) */
  html:has(#tsu.lv) .t-toast{border-radius:16px;animation:lvToast .4s var(--spring,cubic-bezier(.34,1.56,.64,1));backdrop-filter:blur(14px);background:color-mix(in srgb,var(--raise) 88%,transparent);}

  /* Mobile */
  #tsu.lv .t-tabbar .t-tab-ind{display:none;}
  @media (max-width:760px){
    #tsu.lv{background:var(--bg);}
    #tsu.lv .t-main{padding-bottom:calc(120px + env(safe-area-inset-bottom));}
    #tsu.lv .t-tabbar{left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));padding:6px;border-radius:24px;border:1px solid var(--line);
      background:color-mix(in srgb,var(--raise) 82%,transparent);backdrop-filter:blur(18px);box-shadow:0 16px 40px -12px rgba(0,0,0,.6);}
    #tsu.lv .t-tabbar a{z-index:1;border-radius:18px;transition:color .25s;}
    #tsu.lv .t-tabbar a[aria-current="page"]{color:var(--on-acc);}
    #tsu.lv .t-tabbar .t-tab-ind{display:block;position:absolute;top:6px;bottom:6px;left:6px;width:calc((100% - 12px) / 5);border-radius:18px;background:var(--acc);opacity:0;
      transform:translateX(calc(var(--ti,0) * 100%));box-shadow:0 6px 18px -6px var(--acc);}
    #tsu.lv .t-tabbar .t-tab-ind.go{transition:transform .32s var(--ease);}
    #tsu.lv .t-tabbar .t-count{box-shadow:0 0 0 2px var(--raise);}
    #tsu.lv .t-hero{grid-template-columns:minmax(0,1fr);gap:20px;padding:22px 20px;margin-bottom:28px;}
    #tsu.lv .t-hero-title{font-size:calc(var(--fs)*1.4);}
    #tsu.lv .t-clock-seg b{font-size:calc(var(--fs)*2.2);}
    #tsu.lv .t-hero-side{align-self:stretch;}
    #tsu.lv .t-meter{justify-content:space-between;height:72px;}
    #tsu.lv .t-meter-col{width:28px;}
    #tsu.lv .t-hero .t-btn.primary{width:100%;justify-content:center;height:48px;}
    #tsu.lv .t-lv-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}
    #tsu.lv .t-ctile{min-height:128px;padding:14px 14px 12px;}
    #tsu.lv .t-ctile-name{font-size:var(--fs);padding-right:28px;}
    #tsu.lv .t-mono{font-size:80px;bottom:-20px;}
    #tsu.lv .t-tile-pin[aria-pressed="false"]{opacity:.5;}
    #tsu.lv .t-course-head{padding:20px 18px 18px;}
    #tsu.lv .t-course-head .t-mono{font-size:120px;bottom:-36px;}
    #tsu.lv .t-secnav{top:52px;margin-left:-16px;margin-right:-16px;padding:10px 16px;}
    #tsu.lv .t-sec{scroll-margin-top:120px;padding:12px 4px 4px;}
    #tsu.lv .t-notes{animation:lvSheet .4s var(--ease);}
    #tsu.lv .t-topbar{background:color-mix(in srgb,var(--bg) 75%,transparent);}
  }
  @media (prefers-reduced-motion: reduce){ #tsu.lv *,#tsu.lv *::before{animation:none!important;transition:none!important;} }
  `;

  // Light-touch dark style for Moodle pages we don't replace
  const FEAT_CSS = `
  /* Layout: centred main, wide home with a side column */
  .t-main{margin-inline:auto;}
  .t-main.wide{max-width:1500px;}
  .t-rail{overflow-y:auto;scrollbar-width:none;}
  .t-home2{display:grid;grid-template-columns:minmax(0,1fr);gap:0 40px;align-items:start;}
  .t-home-main,.t-side{min-width:0;}
  .t-side{display:flex;flex-direction:column;}
  @media (min-width:1240px){ .t-home2{grid-template-columns:minmax(0,1fr) minmax(300px,360px);} }
  @media (min-width:761px) and (max-width:1239px){ .t-side{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 32px;} }
  .t-widget .t-blockhead{margin-bottom:10px;}
  .t-widget .t-empty{padding:14px;}
  .t-h2-n{font-size:12px;font-weight:600;color:var(--muted);background:var(--raise);border-radius:10px;padding:1px 8px;margin-left:10px;vertical-align:2px;}
  .t-pad{padding:6px;}
  .t-done-line{display:flex;align-items:center;gap:10px;}
  .t-done-line svg{color:var(--good);}
  .t-pagehead{display:flex;align-items:flex-end;justify-content:space-between;gap:16px 24px;flex-wrap:wrap;margin-bottom:28px;}
  .t-pagehead .t-h1{margin:0 0 6px;}
  .t-pagehead-act{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
  .t-meta{display:flex;align-items:center;gap:4px 14px;flex-wrap:wrap;font-size:13px;color:var(--faint);margin-top:2px;}
  .t-meta > span{display:inline-flex;align-items:center;gap:6px;}
  .t-meta svg{width:14px;height:14px;}
  .t-ctag{display:inline-flex;align-items:center;gap:6px;color:var(--muted);min-width:0;max-width:100%;overflow-wrap:break-word;}
  .t-ctag:hover{color:var(--text);}
  .t-ctag .t-dot{background:var(--c);}
  .t-late{color:var(--bad);}
  select.t-input{appearance:auto;}

  /* Status pills */
  .t-pill{font-size:12px;font-weight:600;padding:3px 10px;border-radius:12px;white-space:nowrap;background:var(--raise);color:var(--muted);}
  .t-pill.good{background:color-mix(in srgb,#8FC9A3 18%,transparent);color:var(--good);}
  .t-pill.ok{background:color-mix(in srgb,#7CC4E8 16%,transparent);color:var(--ok);}
  .t-pill.warn{background:color-mix(in srgb,#E8B86B 18%,transparent);color:var(--warn);}
  .t-pill.bad{background:color-mix(in srgb,#F08C8C 18%,transparent);color:var(--bad);}

  /* Tasks */
  .t-task{align-items:flex-start;}
  .t-task .t-type{margin-top:2px;}
  .t-task-end{display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex:none;}
  .t-task.compact .t-task-end{flex-direction:row;align-items:center;}
  .t-task.compact .t-task-end .t-grade{display:none;}
  .t-grade{font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap;}
  .t-steps{list-style:none;margin:8px 0 2px;padding:0;display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted);}
  .t-steps li{display:flex;gap:8px;align-items:flex-start;}
  .t-steps li svg{width:14px;height:14px;margin-top:3px;color:var(--faint);}
  .t-steps li.done{color:var(--faint);text-decoration:line-through;}
  .t-steps li.done svg{color:var(--good);}
  .t-news.del .t-row-title{color:var(--faint);}
  .t-news.del .t-row-title > span:first-child{text-decoration:line-through;}

  /* Bars and rings */
  .t-mbar{height:6px;border-radius:3px;background:var(--raise);overflow:hidden;}
  .t-mbar i{display:block;height:100%;width:var(--p);background:var(--c,var(--acc));border-radius:3px;}
  .t-ring{position:relative;display:inline-grid;place-items:center;width:120px;height:120px;flex:none;}
  #tsu .t-ring svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);}
  .t-ring circle{fill:none;stroke-width:8;}
  .t-ring .bg{stroke:var(--raise);}
  .t-ring .fg{stroke:var(--c,var(--acc));stroke-linecap:round;stroke-dasharray:1;stroke-dashoffset:calc((1 - var(--p,0)) * 1px);transition:stroke-dashoffset .6s;}
  .t-ring-l{position:relative;font-size:22px;font-variant-numeric:tabular-nums;}

  /* Grades */
  .t-gsum{display:flex;align-items:center;gap:28px;padding:24px 28px;margin-bottom:24px;}
  .t-big{display:block;font-size:calc(var(--fs)*2.2);font-weight:600;letter-spacing:-.02em;line-height:1.1;font-variant-numeric:tabular-nums;}
  .t-gcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px;}
  .t-gcard{padding:18px 18px 10px;display:flex;flex-direction:column;gap:12px;}
  .t-gcard-h{display:flex;align-items:center;justify-content:space-between;gap:12px;}
  .t-gcard-h .t-ctag{color:var(--text);font-weight:600;}
  .t-gcard-h b{font-variant-numeric:tabular-nums;font-size:calc(var(--fs)*1.2);}
  .t-gcard .t-row{padding-left:4px;padding-right:0;}
  .t-gform{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px;padding:16px;}
  .t-gform label{display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--muted);min-width:180px;}
  .t-gform label.grow{flex:1;}
  .t-gform label.num{min-width:0;width:110px;}
  .t-gform .t-btn{height:38px;}

  /* Notes */
  .t-md{line-height:1.6;overflow-wrap:anywhere;}
  .t-md p{margin:0 0 8px;}
  .t-md h3,.t-md h4,.t-md h5{margin:14px 0 6px;font-weight:600;line-height:1.3;}
  .t-md h3{font-size:calc(var(--fs)*1.15);}
  .t-md h4{font-size:var(--fs);}
  .t-md h5{font-size:var(--fs);color:var(--muted);}
  .t-md ul,.t-md ol{margin:0 0 8px;padding-left:22px;}
  .t-md li{margin:2px 0;}
  .t-md .t-md-task{list-style:none;margin-left:-22px;}
  .t-md-task label{display:flex;gap:10px;align-items:flex-start;cursor:pointer;}
  .t-md-task input{width:16px;height:16px;margin:4px 0 0;accent-color:var(--acc);flex:none;}
  .t-md-task.done span{color:var(--faint);text-decoration:line-through;}
  .t-md code{font-family:ui-monospace,monospace;font-size:.9em;background:var(--raise);padding:1px 5px;border-radius:4px;}
  .t-md a{color:var(--acc-text);text-decoration:underline;text-underline-offset:2px;}
  .t-md > :first-child{margin-top:0;}
  .t-notebox{display:flex;flex-direction:column;gap:8px;}
  .t-notearea{width:100%;min-height:120px;resize:vertical;background:var(--bg);border:1px solid var(--line);border-radius:var(--r-sm);padding:12px;line-height:1.6;}
  .t-notearea:focus{outline:none;border-color:var(--acc);}
  .t-notebar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:flex-end;}
  .t-notebar .t-hint{margin:0 auto 0 0;font-size:12px;}
  .t-notes .t-notebox{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:14px;}
  .t-notes .t-notearea{min-height:300px;background:var(--bg);}
  .t-notes-q{max-width:420px;margin-bottom:24px;}
  .t-ncards{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px;}
  .t-ncard{padding:16px;display:flex;flex-direction:column;gap:10px;}
  .t-ncard-h{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--muted);}
  .t-ncard-h a:hover{color:var(--acc-text);}
  .t-inote{margin:2px 12px 10px 64px;padding:12px;background:var(--raise);border-radius:var(--r-sm);}
  .t-inote .t-notearea{min-height:80px;background:var(--panel);}
  .t-inote-peek{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--muted);cursor:pointer;margin-top:2px;min-width:0;}
  .t-inote-peek svg{width:14px;height:14px;color:var(--acc-text);}
  .t-inote-peek[hidden]{display:none;}
  .t-inote-peek span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .t-icon-btn.has{color:var(--acc-text);}

  /* Preview drawer */
  .t-drawer-wrap{position:fixed;inset:0;z-index:60;}
  .t-drawer-back{position:absolute;inset:0;background:rgba(0,0,0,.5);}
  .t-drawer{position:absolute;top:0;right:0;bottom:0;width:min(920px,64vw);background:var(--bg);border-left:1px solid var(--line);display:flex;flex-direction:column;box-shadow:-24px 0 48px rgba(0,0,0,.35);}
  .t-drawer-h{display:flex;align-items:center;gap:4px;padding:10px 10px 10px 20px;border-bottom:1px solid var(--line);}
  .t-drawer-h b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}
  .t-drawer-body{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;}
  .t-drawer-frame{flex:1;width:100%;border:0;background:#fff;}
  .t-drawer-img{flex:1;display:grid;place-items:center;padding:20px;}
  .t-drawer-img img{max-width:100%;max-height:100%;object-fit:contain;border-radius:var(--r-sm);}
  .t-drawer-pre{margin:0;padding:20px;font:13px/1.55 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;}

  /* Chat and threads */
  .t-main.chat{display:flex;flex-direction:column;min-height:100vh;min-height:100dvh;padding-bottom:0;}
  .t-chat-h{display:flex;align-items:center;gap:12px;padding-bottom:16px;border-bottom:1px solid var(--line);max-width:760px;width:100%;}
  .t-chat-name{flex:1;font-size:calc(var(--fs)*1.15);font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .t-avatar{width:36px;height:36px;border-radius:50%;flex:none;display:inline-grid;place-items:center;background:var(--acc-soft);color:var(--acc-text);font-size:13px;font-weight:600;}
  .t-chat{flex:1;display:flex;flex-direction:column;gap:6px;padding:20px 0;max-width:760px;width:100%;}
  .t-chat-day{align-self:center;font-size:12px;color:var(--faint);margin:12px 0 4px;}
  .t-bubble{align-self:flex-start;max-width:min(560px,82%);background:var(--panel);border:1px solid var(--line);border-radius:16px 16px 16px 6px;padding:8px 12px 6px;}
  .t-bubble.me{align-self:flex-end;background:var(--acc);border-color:var(--acc);color:var(--on-acc);border-radius:16px 16px 6px 16px;}
  .t-bubble-t{white-space:pre-wrap;overflow-wrap:anywhere;}
  .t-bubble time{display:block;font-size:11px;opacity:.65;text-align:right;margin-top:2px;}
  .t-bubble.pending{opacity:.6;}
  .t-bubble.fail{background:color-mix(in srgb,#F08C8C 25%,var(--panel));border-color:#F08C8C;color:var(--text);}
  .t-composer{position:sticky;bottom:0;display:flex;gap:8px;align-items:flex-end;padding:12px 0 24px;background:var(--bg);max-width:760px;width:100%;}
  .t-composer > *{flex:none;}
  .t-composer .t-composer-in{flex:1 1 auto;min-width:0;}
  .t-composer-in{flex:1;min-height:44px;max-height:160px;resize:none;background:var(--panel);border:1px solid var(--line);border-radius:22px;padding:10px 16px;line-height:1.45;}
  .t-composer-in:focus{outline:none;border-color:var(--acc);}
  #tsu .t-send{height:44px;border-radius:22px;}
  .t-thread{display:flex;flex-direction:column;gap:12px;max-width:820px;}
  .t-post{padding:18px 20px;margin-left:calc(var(--dep,0) * 24px);}
  .t-post-h{display:flex;align-items:center;gap:12px;margin-bottom:10px;}
  .t-post-s{font-size:var(--fs);font-weight:600;margin:0 0 8px;}

  /* Study */
  .t-scard{display:flex;align-items:center;gap:40px;padding:28px 32px;margin-bottom:40px;flex-wrap:wrap;}
  .t-scard .t-ring{width:220px;height:220px;}
  .t-scard .t-ring circle{stroke-width:6;}
  .t-sclock{position:relative;font-size:44px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums;}
  .t-scard-ctl{flex:1;min-width:260px;display:flex;flex-direction:column;gap:16px;}
  .t-field{display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--muted);}
  .t-field .t-input{max-width:420px;}
  .t-scard-go{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
  #tsu .t-sbtn{height:44px;padding:0 22px;font-size:15px;}
  .t-sweek{padding:20px;display:grid;grid-template-columns:minmax(200px,280px) minmax(0,1fr);gap:32px;align-items:end;}
  .t-wbars{display:grid;grid-template-columns:repeat(7,1fr);gap:8px;height:120px;align-items:end;}
  .t-wbar{display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end;}
  .t-wbar i{display:block;width:100%;max-width:22px;height:max(4px,var(--h));border-radius:4px;background:color-mix(in srgb,var(--acc) 45%,var(--raise));}
  .t-wbar.today i{background:var(--acc);}
  .t-wbar span{font-size:11px;color:var(--faint);}
  .t-wbar.today span{color:var(--text);font-weight:600;}
  .t-sbycourse{display:flex;flex-direction:column;gap:14px;}
  .t-sbc-h{display:flex;justify-content:space-between;gap:12px;font-size:14px;margin-bottom:6px;}
  .t-sbc-h span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .t-swidget{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 18px;}
  .t-swidget-main{display:flex;flex-direction:column;gap:2px;min-width:0;}
  .t-swidget-total,.t-swidget-clock{font-size:calc(var(--fs)*1.5);font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-.01em;}
  .t-swidget-clock{color:color-mix(in srgb,var(--c) var(--cmix),var(--text));}
  #tsu .t-schip{display:flex;align-items:center;gap:10px;margin:0 0 8px;padding:10px 12px;border-radius:var(--r-sm);background:var(--panel);border:1px solid var(--line);color:var(--text);font-size:13px;}
  .t-schip i{width:8px;height:8px;border-radius:50%;background:var(--c,var(--acc));animation:tpulse 1.2s infinite;flex:none;}
  .t-schip b{font-variant-numeric:tabular-nums;font-weight:600;}
  .t-schip small{color:var(--faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;font-size:12px;}
  #tsu .t-schip-float{display:none;}

  /* Hero stats (shown when nothing is due) */
  .t-hstats{display:grid;grid-template-columns:repeat(2,minmax(130px,1fr));gap:10px;}
  .t-hstat{display:grid;grid-template-columns:auto 1fr;column-gap:12px;align-items:center;padding:12px 14px;border-radius:var(--r-sm);background:color-mix(in srgb,var(--raise) 70%,transparent);border:1px solid var(--line);}
  .t-hstat svg{grid-row:1 / span 2;color:var(--acc-text);}
  .t-hstat b{font-size:calc(var(--fs)*1.25);font-variant-numeric:tabular-nums;line-height:1.2;}
  .t-hstat span{font-size:12.5px;color:var(--muted);}
  .t-hstat:hover{border-color:var(--faint);}

  /* More menu */
  .t-moregrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;}
  .t-moretile{position:relative;display:flex;flex-direction:column;gap:12px;padding:18px 16px;border-radius:var(--r);background:var(--panel);border:1px solid var(--line);min-height:96px;}
  #tsu .t-moretile svg{width:22px;height:22px;color:var(--acc-text);}
  .t-moretile .t-count{position:absolute;top:12px;right:12px;}

  @media (max-width:760px){
    .t-drawer{left:0;width:auto;top:6vh;border-left:0;border-top-left-radius:16px;border-top-right-radius:16px;overflow:hidden;}
    .t-hide-m{display:none!important;}
    .t-composer{bottom:calc(66px + env(safe-area-inset-bottom));padding:8px 0;}
    .t-post{margin-left:calc(var(--dep,0) * 10px);padding:14px 16px;}
    .t-scard{flex-direction:column;align-items:stretch;padding:24px 20px;gap:24px;}
    .t-scard .t-ring{align-self:center;width:200px;height:200px;}
    .t-sweek{grid-template-columns:minmax(0,1fr);}
    #tsu .t-sbtn{width:100%;justify-content:center;height:48px;}
    .t-gsum{padding:20px;gap:20px;}
    .t-gsum .t-ring{width:96px;height:96px;}
    .t-gcards,.t-ncards{grid-template-columns:minmax(0,1fr);}
    .t-gform label{min-width:0;flex:1 1 100%;}
    .t-gform label.num{flex:1 1 40%;width:auto;}
    .t-gform .t-btn{width:100%;justify-content:center;height:44px;}
    .t-inote{margin-left:12px;}
    .t-task-end{flex-direction:column;}
    #tsu .t-schip-float{display:flex;position:fixed;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:31;margin:0;box-shadow:0 8px 24px rgba(0,0,0,.35);max-width:62vw;}
    .t-pagehead{margin-bottom:20px;}
  }


  /* Quiz review */
  .t-linkbtn{display:inline-flex;align-items:center;gap:6px;color:var(--acc-text);font-weight:600;}
  .t-linkbtn:hover{text-decoration:underline;}
  .t-rvsum{display:flex;align-items:center;gap:28px;padding:20px 24px;margin-bottom:16px;flex-wrap:wrap;}
  .t-rvsum .t-ring-l{font-size:18px;}
  .t-rvfacts{flex:1;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px 24px;margin:0;}
  .t-rvfacts dt{font-size:12.5px;color:var(--faint);}
  .t-rvfacts dd{margin:2px 0 0;}
  .t-qjump{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px;padding:8px 0;position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(12px);}
  .t-qchip{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 12px;border-radius:17px;background:var(--panel);border:1px solid var(--line);font-weight:600;}
  .t-qchip small{font-weight:400;color:var(--muted);font-variant-numeric:tabular-nums;}
  .t-qchip.good{border-color:color-mix(in srgb,#8FC9A3 55%,var(--line));}
  .t-qchip.warn{border-color:color-mix(in srgb,#E8B86B 55%,var(--line));}
  .t-qchip.bad{border-color:color-mix(in srgb,#F08C8C 55%,var(--line));}
  .t-q{padding:20px 22px;margin-bottom:16px;display:flex;flex-direction:column;gap:14px;scroll-margin-top:64px;}
  .t-q-h{display:flex;align-items:center;gap:12px;}
  .t-q-h .t-pill{margin-left:auto;}
  .t-q-lab{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--faint);margin-bottom:6px;}
  .t-q-lab svg{width:14px;height:14px;}
  .t-code{margin:0;padding:14px 16px;border-radius:var(--r-sm);background:var(--bg);border:1px solid var(--line);font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto;}
  .t-q-opts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;}
  .t-q-opts li{display:flex;gap:8px;align-items:flex-start;padding:6px 10px;border-radius:var(--r-sm);color:var(--muted);}
  .t-q-opts li svg{width:14px;height:14px;margin-top:4px;}
  .t-q-opts li.on{background:var(--raise);color:var(--text);}
  .t-q-opts li.ok svg{color:var(--good);}
  .t-q-opts li.bad svg{color:var(--bad);}
  .t-q-right{font-size:14px;color:var(--good);}
  .t-q-comment{padding:12px 14px;border-radius:var(--r-sm);background:var(--acc-soft);box-shadow:inset 3px 0 0 var(--acc);}
  .t-q-comment .t-q-lab{color:var(--acc-text);}
  .t-q-general{font-size:14px;color:var(--muted);}
  @media (max-width:760px){ .t-qjump{top:52px;} .t-q{padding:16px;} .t-rvsum{gap:16px;padding:16px;} .t-rvsum .t-ring{width:96px;height:96px;} }
  #tsu.lv .t-q,#tsu.lv .t-rvsum{border-radius:var(--rl);}
  #tsu.lv .t-qchip{transition:transform .15s var(--ease),border-color .2s;}
  #tsu.lv .t-qchip:hover{transform:translateY(-2px);}

  .t-quizhead{display:flex;align-items:center;gap:32px;padding:24px 28px;margin-bottom:32px;flex-wrap:wrap;}
  .t-quizhead .t-ring{width:140px;height:140px;}
  .t-quizhead-main{flex:1;min-width:240px;display:flex;flex-direction:column;gap:14px;}
  .t-quizdates{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;color:var(--muted);font-size:14px;}
  .t-quizdates li{display:flex;gap:10px;align-items:flex-start;}
  .t-quizdates svg{width:15px;height:15px;margin-top:3px;color:var(--faint);}
  .t-quiz-go{margin:4px 0 0;}
  .t-pad-l{padding:16px 20px;}
  .t-attempts{display:flex;flex-direction:column;gap:12px;}
  .t-asg > div{min-width:0;overflow-wrap:anywhere;}
  .t-asg > .wide{grid-column:1/-1;}
  .t-asg .t-list{margin:0 -12px;}
  .t-asg dd > a{color:var(--acc-text);}
  .t-asg-act{display:flex;flex-wrap:wrap;gap:10px;}
  .t-asg-note{padding:14px 20px;margin-bottom:16px;}
  @media (max-width:760px){ .t-asg-act{flex-direction:column;} .t-asg-act .t-btn{width:100%;justify-content:center;} }
  .t-attempt{padding:18px 20px;display:flex;flex-direction:column;gap:14px;}
  .t-attempt-h{display:flex;align-items:center;justify-content:space-between;gap:12px;}
  @media (max-width:760px){ .t-quizhead{padding:20px;gap:20px;} .t-quizhead .t-ring{width:110px;height:110px;} .t-quiz-go .t-btn{width:100%;justify-content:center;} }
  #tsu.lv .t-quizhead,#tsu.lv .t-attempt{border-radius:var(--rl);}
  #tsu.lv .t-quizhead{background:radial-gradient(600px 260px at 0% 0%, color-mix(in srgb,var(--acc) 14%,transparent),transparent 70%),var(--panel);}

  /* Exercises */
  .t-row-desc{font-size:13.5px;color:var(--muted);white-space:pre-line;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;}
  .t-exs{display:flex;flex-wrap:wrap;align-items:center;gap:6px 16px;padding:0 12px 12px 64px;}
  .t-ex-set{display:flex;flex-wrap:wrap;align-items:center;gap:6px;}
  .t-ex-page{height:28px;padding:0 10px;border-radius:14px;display:inline-flex;align-items:center;font-size:12.5px;font-weight:600;color:var(--text);background:var(--raise);}
  .t-ex-n{min-width:32px;height:28px;padding:0 8px;border-radius:14px;border:1px solid var(--line)!important;display:inline-flex;align-items:center;justify-content:center;
    font-size:13px;font-variant-numeric:tabular-nums;transition:background .15s,border-color .15s,color .15s;}
  .t-ex-n:hover{border-color:var(--acc)!important;}
  .t-ex-n[aria-pressed="true"]{background:var(--acc-soft);border-color:transparent!important;color:var(--faint);text-decoration:line-through;}
  .t-ex-count{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--faint);font-variant-numeric:tabular-nums;white-space:nowrap;}
  .t-ex-count.done{color:var(--good);}
  .t-ex-count svg{width:14px;height:14px;}
  .t-exmode{margin-bottom:20px;}
  .t-exmode-n[hidden]{display:none;}
  .t-exmode-n{margin-left:8px;font-size:12px;font-weight:600;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--acc);color:var(--on-acc);display:inline-flex;align-items:center;justify-content:center;}
  .t-exhead{display:flex;align-items:center;gap:16px 32px;flex-wrap:wrap;padding:18px 20px;margin-bottom:8px;}
  .t-exhead-txt{font-weight:600;margin-bottom:10px;}
  .t-exbar{height:8px;border-radius:4px;background:var(--raise);overflow:hidden;}
  .t-exbar i{display:block;height:100%;width:var(--p,0%);background:var(--acc);border-radius:4px;transition:width .35s;}
  .t-exc{padding:16px 18px;margin-bottom:12px;display:flex;flex-direction:column;gap:14px;scroll-margin-top:24px;}
  .t-exc.cur{box-shadow:inset 3px 0 0 var(--acc);}
  .t-exc.fin{opacity:.62;}
  .t-exc.future{opacity:.8;}
  .t-exc-h{display:flex;align-items:flex-start;gap:12px;}
  .t-exc-week{display:flex;gap:10px;align-items:center;font-size:13px;color:var(--faint);margin-bottom:2px;}
  .t-exc-week b{color:var(--acc-text);}
  .t-exc-title{font-weight:600;}
  .t-exc-title a:hover{color:var(--acc-text);}
  .t-exc .t-exs{padding:0;}
  .t-exc-foot{display:flex;gap:8px;flex-wrap:wrap;margin:-4px 0 -6px -10px;}
  @media (max-width:760px){
    .t-exs{padding:0 8px 12px 8px;}
    .t-ex-n{min-width:40px;height:36px;border-radius:18px;}
    .t-ex-page{height:36px;border-radius:18px;}
    .t-exc{padding:14px;}
  }
  #tsu.lv .t-exc{border-radius:var(--rl);}
  #tsu.lv .t-ex-n{transition:transform .15s var(--spring),background .2s,border-color .2s,color .2s;}
  #tsu.lv .t-ex-n:active{transform:scale(.9);}

  /* Self-check */
  .t-ck-head{padding:18px 20px;margin-bottom:16px;}
  .t-ck-sum{margin:0 0 10px;font-weight:600;}
  .t-exbar.bad i{background:#F08C8C;}
  .t-ck-ic{flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--raise);color:var(--faint);}
  .t-ck-ic svg{width:15px;height:15px;}
  .t-ck-st{flex:none;font-size:12.5px;font-weight:600;color:var(--faint);white-space:nowrap;}
  .t-ck.wait{opacity:.45;}
  .t-ck.run .t-ck-ic{box-shadow:0 0 0 2px var(--acc);}
  .t-ck.pass .t-ck-ic{background:color-mix(in srgb,#8FC9A3 18%,transparent);color:var(--good);}
  .t-ck.pass .t-ck-st{color:var(--good);}
  .t-ck.warn .t-ck-ic{background:color-mix(in srgb,#E8B86B 18%,transparent);color:var(--warn);}
  .t-ck.warn .t-ck-st{color:var(--warn);}
  .t-ck.fail .t-ck-ic{background:color-mix(in srgb,#F08C8C 18%,transparent);color:var(--bad);}
  .t-ck.fail .t-ck-st{color:var(--bad);}
  .t-ck .t-icon-btn[hidden]{display:none;}
  @media (max-width:760px){ .t-ck .t-ck-st{display:none;} }

  /* Offline copy */
  .t-pack-n{min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--acc);color:var(--on-acc, #111);font-size:11px;font-weight:700;display:inline-grid;place-items:center;}
  .t-pack-n[hidden]{display:none;}
  .t-pack-pop{width:min(360px, calc(100vw - 24px));}
  .t-pack-pop p{margin:0 0 10px;line-height:1.5;font-size:14px;}
  .t-pack-pop .t-h3{margin:0 0 10px;font-size:16px;}
  .t-q-typed{margin:0;color:var(--text);font-weight:500;}
  .t-flash{animation:tFlash 1.8s ease;border-radius:var(--r);}
  @keyframes tFlash{0%,40%{background:var(--acc-soft)}100%{background:transparent}}
  .t-wn-wrap{position:fixed;inset:0;z-index:70;display:grid;place-items:center;padding:16px;}
  .t-wn-back{position:absolute;inset:0;background:rgba(0,0,0,.55);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);animation:wnFade .25s ease both;}
  .t-wn{position:relative;width:min(460px,100%);max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);overflow:auto;background:var(--raise);border:1px solid var(--line);border-radius:calc(var(--r) + 6px);padding:24px;box-shadow:0 30px 80px rgba(0,0,0,.45);animation:wnIn .32s cubic-bezier(.2,.7,.2,1) both;}
  .t-wn-v{display:inline-block;font-size:12.5px;font-weight:600;color:var(--acc-text);background:var(--acc-soft);padding:3px 10px;border-radius:999px;}
  .t-wn h2{margin:12px 0 14px;font-size:20px;line-height:1.25;}
  .t-wn-g h3{margin:14px 0 6px;font-size:13px;color:var(--muted);font-weight:600;}
  .t-wn ul{margin:0;padding:0;list-style:none;display:grid;gap:10px;}
  .t-wn li{position:relative;padding-left:18px;line-height:1.5;}
  .t-wn li::before{content:"";position:absolute;left:2px;top:.6em;width:7px;height:7px;border-radius:50%;background:var(--acc);}
  .t-wn-old{margin-top:14px;border-top:1px solid var(--line);padding-top:10px;}
  .t-wn-old summary{cursor:pointer;color:var(--muted);font-size:14px;}
  .t-wn-old li::before{background:var(--faint);}
  .t-wn-thanks{display:flex;gap:10px;align-items:flex-start;margin:20px 0 0;padding:12px 14px;border-radius:var(--r);background:var(--acc-soft);line-height:1.45;}
  .t-wn-thanks svg{flex:none;width:18px;height:18px;margin-top:1px;color:var(--acc-text);}
  .t-wn-f{display:flex;justify-content:flex-end;margin-top:18px;}
  .t-wn-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap;}
  .t-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}
  .t-tour{position:fixed;inset:0;z-index:100;--te:cubic-bezier(.22,.8,.24,1);}
  .t-tour-block{position:fixed;inset:0;}
  .t-tour-hole{position:fixed;border-radius:16px;pointer-events:none;box-shadow:0 0 0 200vmax rgba(6,8,14,0);
    transition:left .5s var(--te),top .5s var(--te),width .5s var(--te),height .5s var(--te),box-shadow .35s ease;}
  .t-tour.on .t-tour-hole{box-shadow:0 0 0 200vmax rgba(4,6,12,.74);}
  .t-tour-hole::after{content:"";position:absolute;inset:-3px;border-radius:19px;border:2px solid var(--acc);opacity:0;transition:opacity .3s;}
  .t-tour-hole.lit::after{opacity:1;animation:tourRing 2s ease-out .5s infinite;}
  .t-tour-hole.key::after{border-width:3px;box-shadow:0 0 0 4px color-mix(in srgb,var(--acc) 30%,transparent),0 0 28px var(--acc);}
  .t-tour-card{position:fixed;left:0;top:0;width:min(380px,calc(100vw - 24px));max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:auto;
    background:var(--raise);border:1px solid var(--line);border-radius:20px;box-shadow:0 24px 60px -16px rgba(0,0,0,.6);
    overflow-x:hidden;opacity:0;scale:.96;transition:transform .5s var(--te),opacity .3s ease,scale .35s var(--te);}
  .t-tour-card.still{transition:opacity .3s ease,scale .35s var(--te);}
  .t-tour.on .t-tour-card{opacity:1;scale:1;}
  .t-tour-card.mid{width:min(440px,calc(100vw - 24px));}
  .t-tour-prog{height:3px;background:var(--line);}
  .t-tour-prog i{display:block;height:100%;width:var(--p);background:var(--acc);transition:width .5s var(--te);}
  .t-tour-body{padding:20px 22px 18px;animation:tourIn .4s var(--te) both;}
  .t-tour-body h2{margin:14px 0 6px;font-size:calc(var(--fs)*1.2);line-height:1.3;}
  .t-tour-top{display:flex;align-items:center;gap:10px;}
  .t-tour-n{margin-left:auto;font-size:12px;color:var(--faint);font-variant-numeric:tabular-nums;}
  .t-tour-key{font-size:12px;font-weight:600;padding:3px 10px;border-radius:999px;background:var(--acc);color:var(--on-acc);}
  .t-tour-pill{position:fixed;left:16px;bottom:16px;display:inline-flex;align-items:center;gap:8px;height:42px;padding:0 18px;border-radius:21px;
    background:var(--acc);color:var(--on-acc);font-weight:600;font-size:14px;opacity:0;visibility:hidden;transition:opacity .3s ease,visibility 0s .3s;}
  .t-tour-pill.on{opacity:1;visibility:visible;transition:opacity .35s ease .15s;}
  .t-tour-pill svg{width:16px;height:16px;}
  .t-tour-path{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:14px;font-size:13px;color:var(--faint);}
  .t-tour-path span{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:10px;background:var(--bg);border:1px solid var(--line);color:var(--text);}
  .t-tour-path i{font-style:normal;}
  .t-tour-path svg{width:15px;height:15px;color:var(--acc-text);}
  .t-tour .t-tour-f{margin-top:20px;}
  @keyframes tourIn{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:none}}
  @keyframes tourRing{0%{transform:scale(1);opacity:1}70%{transform:scale(1.08);opacity:0}100%{opacity:0}}
  /* Welcome: centred hello, then docked to the side so the page behind shows each choice */
  .t-wel{position:fixed;inset:0;z-index:100;--te:cubic-bezier(.22,.8,.24,1);background:rgba(4,6,12,0);transition:background .4s ease;}
  .t-wel.on{background:rgba(4,6,12,.72);}
  .t-wel.on.side{background:rgba(4,6,12,.18);}
  .t-wel-card{position:absolute;top:50%;left:50%;width:min(460px,calc(100vw - 24px));max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);display:flex;flex-direction:column;
    translate:-50% -50%;opacity:0;scale:.96;background:var(--raise);color:var(--text);border:1px solid var(--line);border-radius:20px;overflow:hidden;box-shadow:0 24px 60px -16px rgba(0,0,0,.6);
    transition:left .5s var(--te),opacity .3s ease,scale .35s var(--te);}
  .t-wel.on .t-wel-card{opacity:1;scale:1;}
  .t-wel-body{padding:24px 24px 8px;overflow:auto;flex:1;min-height:0;}
  .t-wel-body.turn{animation:tourIn .4s var(--te) both;}
  .t-wel-body h2{margin:0 0 6px;font-size:calc(var(--fs)*1.45);line-height:1.25;letter-spacing:-.01em;}
  .t-wel-g{margin-top:20px;}
  .t-wel-g h3{margin:0 0 8px;font-size:14px;font-weight:600;color:var(--muted);}
  .t-wel-langs,.t-wel-two{display:grid;grid-template-columns:1fr 1fr;gap:8px;}
  .t-wel-three{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}
  .t-wel-o{display:flex;flex-direction:column;gap:4px;min-height:44px;justify-content:center;text-align:left;padding:10px 12px;border-radius:12px;border:1px solid var(--line)!important;background:var(--panel)!important;color:var(--text);font-size:14px;
    transition:border-color .2s,box-shadow .2s;}
  .t-wel-two .t-wel-o{justify-content:flex-start;}
  .t-wel-o:hover{border-color:var(--faint)!important;}
  .t-wel-o[aria-pressed="true"]{border-color:var(--acc)!important;box-shadow:0 0 0 1px var(--acc);}
  .t-wel-o small{color:var(--muted);font-size:12.5px;line-height:1.35;}
  .t-wel-mini{display:flex;flex-direction:column;gap:4px;padding:8px;border:1px solid;border-radius:8px;margin-bottom:4px;}
  .t-wel-mini i{height:5px;border-radius:3px;width:55%;}
  .t-wel-mini i:first-child{height:12px;width:100%;}
  .t-wel-mini i:last-child{width:80%;opacity:.6;}
  .t-wel-ts{margin:16px 0 8px;}
  .t-wel-t{padding:12px 0;border-top:1px solid var(--line);}
  .t-wel-t:first-child{border-top:0;}
  .t-wel-t b{display:block;font-weight:600;}
  .t-wel-t small{display:block;color:var(--muted);font-size:13px;line-height:1.45;margin-top:2px;}
  .t-wel-f{display:flex;align-items:center;gap:8px;padding:14px 24px 18px;}
  .t-wel-f .t-tour-n{margin:0 auto 0 0;}
  @media (min-width:900px){ .t-wel.side .t-wel-card{left:calc(100% - 254px);} }
  @media (max-width:760px){
    .t-wel-card{top:auto;bottom:calc(12px + env(safe-area-inset-bottom));translate:-50% 0;max-height:calc(100dvh - 24px - env(safe-area-inset-bottom));}
    .t-wel-body{padding:20px 18px 8px;} .t-wel-f{padding:12px 18px 16px;}
  }
  @media (prefers-reduced-motion:reduce){
    .t-wel,.t-wel-card,.t-tour-pill{transition:none;}
    .t-wel-body.turn{animation:none;}
    .t-tour-hole,.t-tour-card,.t-tour-prog i{transition:none;}
    .t-tour-body,.t-tour-hole.lit::after{animation:none;}
  }
  .t-tour-ic{width:48px;height:48px;border-radius:14px;display:grid;place-items:center;background:var(--acc-soft);color:var(--acc-text);}
  .t-tour-ic svg{width:24px;height:24px;}
  .t-tour-b{margin:0;line-height:1.55;color:var(--muted);}
  .t-tour-f{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:22px;flex-wrap:wrap;}
  .t-tour-btns{display:flex;gap:8px;margin-left:auto;}
  .t-rep-l{display:block;font-weight:600;margin-bottom:6px;}
  .t-rep-what{height:auto;padding:10px 12px;resize:vertical;min-height:96px;font:inherit;color:inherit;}
  .t-rep-d dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 12px;margin:10px 0 0;font-size:13px;}
  .t-rep-d dt{color:var(--muted);}
  .t-rep-d dd{margin:0;overflow-wrap:anywhere;}
  .t-rep-f{flex-wrap:wrap;gap:8px;}
  @keyframes wnIn{from{opacity:0;transform:translateY(12px) scale(.98)}to{opacity:1;transform:none}}
  @keyframes wnFade{from{opacity:0}to{opacity:1}}
  .t-pack-new{color:var(--acc-text);font-weight:600;}

  /* Search inside files */
  .t-fs{border:1px solid var(--line);border-radius:var(--r);padding:14px 16px;margin:-8px 0 28px;}
  .t-fs-line{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap;color:var(--muted);font-size:13px;}
  .t-fs .t-bar{margin-top:10px;}
  .t-btn.sm{height:30px;padding:0 10px;font-size:13px;}
  .t-res-group h3 svg{width:16px;height:16px;}
  .t-linkbtn{all:unset;cursor:pointer;}
  .t-linkbtn:hover{text-decoration:underline;}
  .t-linkbtn:focus-visible{outline:2px solid var(--acc);outline-offset:2px;border-radius:4px;}
  .t-fhit{align-items:flex-start;}
  .t-fhit-snip{display:block;color:var(--muted);font-size:13px;line-height:1.5;margin:4px 0 6px;overflow-wrap:anywhere;}
  .t-fhit .t-row-sub{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;}
  .t-fhit-pages{display:inline-flex;flex-wrap:wrap;gap:4px;align-items:center;}
  .t-pg{height:24px;padding:0 8px;border-radius:999px;font-size:12px;color:var(--muted);box-shadow:inset 0 0 0 1px var(--line);}
  .t-pg:hover,.t-pg.on{color:var(--text);background:var(--acc-soft);}

  /* Office previews */
  .t-docx{padding:12px 0;}
  .t-docx .docx-wrapper{background:transparent!important;padding:0!important;align-items:center;}
  .t-docx .docx-wrapper > section.docx{box-shadow:0 8px 24px rgba(0,0,0,.35)!important;margin-bottom:16px!important;}
  .t-docx.reflow{padding:8px;}
  .t-docx.reflow .docx-wrapper > section.docx{width:auto!important;min-height:0!important;padding:20px 16px!important;border-radius:8px;}
  .t-docx.reflow table{max-width:100%;}
  .t-docx.reflow img{max-width:100%;height:auto;}
  .t-sheet-tabs{display:flex;gap:4px;padding:8px 12px;border-bottom:1px solid var(--line);overflow-x:auto;flex:none;}
  .t-sheet-tabs button{height:32px;padding:0 12px;border-radius:var(--r-sm);color:var(--muted);white-space:nowrap;}
  .t-sheet-tabs button[aria-selected="true"]{background:var(--raise);color:var(--text);box-shadow:inset 0 0 0 1px var(--line);}
  .t-sheet-view{flex:1;min-height:0;display:flex;flex-direction:column;}
  .t-sheet-scroll{flex:1;min-height:0;overflow:auto;}
  .t-sheet{border-collapse:separate;border-spacing:0;font-size:13px;font-variant-numeric:tabular-nums;}
  .t-sheet th,.t-sheet td{border-right:1px solid var(--line);border-bottom:1px solid var(--line);padding:4px 10px;white-space:nowrap;max-width:360px;overflow:hidden;text-overflow:ellipsis;text-align:left;}
  .t-sheet td.num{text-align:right;}
  .t-sheet thead th{position:sticky;top:0;z-index:2;background:var(--panel);color:var(--faint);font-weight:600;text-align:center;}
  .t-sheet tbody th{position:sticky;left:0;z-index:1;background:var(--panel);color:var(--faint);font-weight:400;text-align:right;min-width:44px;}
  .t-sheet thead th.corner{left:0;z-index:3;}
  .t-sheet tbody tr:hover td{background:var(--acc-soft);}
  .t-ppt{display:flex;flex-direction:column;gap:20px;padding:4px 20px 24px;}
  .t-ppt-note{margin:12px 20px 4px;}
  .t-ppt-fig{margin:0;}
  .t-ppt-fig figcaption{text-align:center;font-size:12px;color:var(--faint);margin-top:6px;}
  .t-ppt-slide{position:relative;width:100%;overflow:hidden;container-type:inline-size;border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.35);
    color:#1a1a1a;font-family:var(--ppt-minor);line-height:1.15;background:#fff;}
  .t-ppt-el{position:absolute;box-sizing:border-box;}
  .t-ppt-img{object-fit:fill;}
  .t-ppt-txt{position:absolute;inset:0;display:flex;flex-direction:column;padding:0.8cqw 1cqw;overflow:visible;}
  .t-ppt-p{margin:0 0 .25em;overflow-wrap:break-word;}
  .t-ppt-p.bu{display:block;padding-left:1.1em;text-indent:-1.1em;}
  .t-ppt-bu{display:inline-block;width:1.1em;text-indent:0;}
  .t-ppt-tbl{width:100%;height:100%;border-collapse:collapse;}
  .t-ppt-tbl td{border:1px solid rgba(0,0,0,.25);padding:.4cqw .6cqw;vertical-align:top;position:relative;}
  .t-ppt-tbl .t-ppt-txt{position:static;padding:0;}

  /* Lively additions */
  #tsu.lv .t-drawer{animation:lvDrawer .32s var(--ease);}
  #tsu.lv .t-drawer-back{animation:lvFade .25s var(--ease);}
  #tsu.lv .t-drawer-wrap.out .t-drawer{transform:translateX(100%);transition:transform .22s var(--ease);}
  #tsu.lv .t-drawer-wrap.out .t-drawer-back{opacity:0;transition:opacity .22s;}
  @keyframes lvDrawer{from{transform:translateX(48px);opacity:0}to{transform:none;opacity:1}}
  @keyframes lvBubble{from{transform:scale(.92) translateY(6px);opacity:0}}
  #tsu.lv .t-bubble{animation:lvBubble .3s var(--spring) both;}
  #tsu.lv .t-ring .fg{filter:drop-shadow(0 0 6px color-mix(in srgb,var(--c,var(--acc)) 55%,transparent));}
  #tsu.lv .t-scard{background:radial-gradient(600px 280px at 0% 0%, color-mix(in srgb,var(--c) 18%,transparent),transparent 70%),var(--panel);border-radius:var(--rl);}
  #tsu.lv .t-gcard,#tsu.lv .t-ncard,#tsu.lv .t-moretile,#tsu.lv .t-gsum,#tsu.lv .t-swidget{border-radius:var(--rl);}
  #tsu.lv .t-gcard{background:linear-gradient(160deg,color-mix(in srgb,var(--c) 10%,var(--panel)),var(--panel) 60%);}
  #tsu.lv .t-mbar i{animation:lvGrowX .8s var(--ease) both;transform-origin:left;}
  #tsu.lv .t-wbar i{animation:lvGrow .6s var(--ease) both;transform-origin:bottom;}
  #tsu.lv .t-hstat{transition:transform .2s var(--ease),border-color .2s;}
  #tsu.lv .t-hstat:hover{transform:translateY(-2px);}
  #tsu.lv .t-moretile{transition:transform .15s var(--ease);}
  #tsu.lv .t-moretile:active{transform:scale(.97);}
  #tsu.lv .t-inote{animation:lvDrop .25s var(--ease);}
  #tsu.lv .t-schip i{box-shadow:0 0 0 4px color-mix(in srgb,var(--c,var(--acc)) 25%,transparent);}
  #tsu.lv .t-swidget{background:radial-gradient(320px 140px at 0% 0%, color-mix(in srgb,var(--c) 16%,transparent),transparent 70%),var(--panel);}
  @media (max-width:760px){
    #tsu.lv .t-drawer{animation:lvSheet .4s var(--ease);}
    #tsu.lv .t-drawer-wrap.out .t-drawer{transform:translateY(100%);}
    #tsu.lv .t-composer{bottom:calc(88px + env(safe-area-inset-bottom));}
    #tsu.lv .t-schip-float{bottom:calc(92px + env(safe-area-inset-bottom));}
  }
  `;

  const RESTYLE_CSS = `
  body#page-mod-assign-view, body.pagelayout-incourse, body.pagelayout-standard, body.pagelayout-report, body.pagelayout-admin, body.pagelayout-base{
    --bs-body-bg:var(--bg);--bs-body-color:var(--text);--bs-border-color:var(--line);--bs-secondary-bg:var(--panel);--bs-tertiary-bg:var(--panel);
  }
  body.tsu-restyle{background:var(--bg)!important;color:var(--text)!important;font-family:Onest,"Noto Sans Georgian",system-ui,sans-serif!important;}
  body.tsu-restyle #page, body.tsu-restyle #page-wrapper, body.tsu-restyle #topofscroll, body.tsu-restyle .main-inner, body.tsu-restyle #region-main,
  body.tsu-restyle #page-content, body.tsu-restyle .card, body.tsu-restyle .drawer, body.tsu-restyle #page-header, body.tsu-restyle footer,
  body.tsu-restyle #page-footer, body.tsu-restyle .modal-content, body.tsu-restyle .dropdown-menu, body.tsu-restyle .list-group-item,
  body.tsu-restyle .popover-region-container, body.tsu-restyle .bg-white, body.tsu-restyle .bg-light{
    background:var(--panel)!important;color:var(--text)!important;border-color:var(--line)!important;
  }
  body.tsu-restyle #page-wrapper, body.tsu-restyle #page{background:var(--bg)!important;}
  body.tsu-restyle .table, body.tsu-restyle table{color:var(--text)!important;--bs-table-bg:transparent;--bs-table-color:var(--text);}
  body.tsu-restyle .table td, body.tsu-restyle .table th, body.tsu-restyle table td, body.tsu-restyle table th{border-color:var(--line)!important;background:transparent!important;color:var(--text)!important;}
  body.tsu-restyle a{color:var(--acc-text)!important;}
  body.tsu-restyle .btn-primary{background:var(--acc)!important;border-color:var(--acc)!important;color:var(--on-acc)!important;}
  body.tsu-restyle .btn-secondary, body.tsu-restyle .btn-outline-secondary{background:var(--raise)!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle input, body.tsu-restyle textarea, body.tsu-restyle select, body.tsu-restyle .form-control, body.tsu-restyle .form-select{
    background:var(--raise)!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle .text-muted, body.tsu-restyle .dimmed_text{color:var(--muted)!important;}
  body.tsu-restyle h1, body.tsu-restyle h2, body.tsu-restyle h3, body.tsu-restyle h4, body.tsu-restyle h5{color:var(--text)!important;}
  body.tsu-restyle #adaptable-page-header-wrapper, body.tsu-restyle #main-navbar, body.tsu-restyle header, body.tsu-restyle .navbar{
    background:var(--panel)!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle .navbar a, body.tsu-restyle header a{color:var(--text)!important;}
  body.tsu-restyle .box, body.tsu-restyle .generalbox, body.tsu-restyle .activity-header, body.tsu-restyle .activity-information,
  body.tsu-restyle .activity-description, body.tsu-restyle .alert, body.tsu-restyle .card-header, body.tsu-restyle .card-body,
  body.tsu-restyle .que .info, body.tsu-restyle .que .formulation, body.tsu-restyle .que .outcome, body.tsu-restyle .que .comment,
  body.tsu-restyle .que .history, body.tsu-restyle .qn_buttons, body.tsu-restyle .block, body.tsu-restyle .block .content,
  body.tsu-restyle .editor_atto_content, body.tsu-restyle .tox-edit-area, body.tsu-restyle .filemanager, body.tsu-restyle .fp-content,
  body.tsu-restyle .path-mod-quiz #mod_quiz_navblock, body.tsu-restyle .breadcrumb, body.tsu-restyle .mod_quiz-next-nav{
    background:var(--panel)!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle .que .formulation, body.tsu-restyle .que .outcome, body.tsu-restyle .que .comment{background:var(--raise)!important;}
  body.tsu-restyle .activity-header *, body.tsu-restyle .activity-information *, body.tsu-restyle .box *, body.tsu-restyle .que *{color:inherit;}
  body.tsu-restyle .activity-dates, body.tsu-restyle .activity-dates *{color:var(--muted)!important;}
  body.tsu-restyle tr, body.tsu-restyle tbody, body.tsu-restyle thead, body.tsu-restyle tfoot,
  body.tsu-restyle .table-striped > tbody > tr > *, body.tsu-restyle .generaltable tbody tr:nth-of-type(odd) > *,
  body.tsu-restyle .generaltable tbody tr:nth-of-type(even) > *{background:transparent!important;color:var(--text)!important;--bs-table-accent-bg:transparent!important;}
  body.tsu-restyle .generaltable tbody tr:nth-of-type(odd){background:color-mix(in srgb,var(--raise) 55%,transparent)!important;}
  body.tsu-restyle th{color:var(--muted)!important;font-weight:600;}
  body.tsu-restyle pre, body.tsu-restyle code, body.tsu-restyle .qtype_essay_response{background:var(--bg)!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle .qnbutton .thispageholder, body.tsu-restyle .qnbutton{background:var(--raise)!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-form #adaptable-page-header-wrapper, body.tsu-form #page-second-header, body.tsu-form #page-footer, body.tsu-form #back-to-top,
  body.tsu-form #theme_adaptable-drawers-courseindex, body.tsu-form #theme_adaptable-drawers-sidepost, body.tsu-form #theme_adaptable-drawers-primary,
  body.tsu-form .drawer-toggles, body.tsu-form .secondary-navigation{display:none!important;}
  body.tsu-form #page{margin:0!important;padding:0!important;}
  body.tsu-form #maincontainer{max-width:800px!important;margin:0 auto!important;padding:32px 16px 48px!important;background:var(--bg)!important;}
  body.tsu-form #page-content, body.tsu-form #region-main-box{background:var(--bg)!important;margin:0!important;padding:0!important;}
  body.tsu-form #region-main{background:none!important;border:0!important;box-shadow:none!important;padding:0!important;margin:0!important;overflow:visible!important;}
  body.tsu-form :is(h1,h2,h3,h4,h5){font-family:Onest,"Noto Sans Georgian",system-ui,sans-serif!important;font-weight:600!important;}
  body.tsu-form #region-main > h2{font-size:28px!important;line-height:1.25!important;margin:0 0 12px!important;padding:0!important;overflow-wrap:anywhere;}
  body.tsu-form svg{width:18px;height:18px;flex:none;stroke:currentColor;fill:none;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;}
  body.tsu-form #tsu-back{position:static;height:36px;margin:0 0 20px;padding:0 12px 0 8px;background:none;color:var(--muted)!important;box-shadow:none;border-radius:var(--r);font-weight:500;}
  body.tsu-form #tsu-back:hover{background:var(--raise);color:var(--text)!important;}
  body.tsu-form :is(a,button,input,select,textarea,summary):focus-visible{outline:2px solid var(--acc)!important;outline-offset:2px;box-shadow:none!important;}
  body.tsu-form .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:0 16px!important;border-radius:var(--r)!important;font:500 15px Onest,"Noto Sans Georgian",system-ui,sans-serif!important;
    box-shadow:none!important;transition:background-color .15s,border-color .15s;}
  body.tsu-form .btn-primary:hover{background:color-mix(in srgb,var(--acc) 88%,var(--text))!important;}
  body.tsu-form .btn-secondary:hover{border-color:var(--muted)!important;}
  /* Dates, and how long is left */
  body.tsu-form .activity-header{background:none!important;border:0!important;padding:0!important;margin:0!important;max-width:none!important;}
  body.tsu-form .activity-information{background:none!important;border:0!important;padding:0!important;margin:0!important;}
  body.tsu-form .activity-dates{display:flex;flex-wrap:wrap;gap:4px 20px;margin:0 0 24px!important;padding:0!important;border:0!important;font-size:15px;}
  body.tsu-form .activity-dates strong{font-weight:500;}
  body.tsu-form .tsu-left{display:inline-block;margin-left:6px;padding:0 8px;border-radius:6px;font-weight:600;line-height:22px;font-size:13px;color:var(--text)!important;background:var(--raise);}
  body.tsu-form .tsu-left.soon{color:var(--warn)!important;background:color-mix(in srgb,var(--warn) 14%,transparent);}
  body.tsu-form .tsu-left.late{color:var(--bad)!important;background:color-mix(in srgb,var(--bad) 14%,transparent);}
  /* The task text, foldable */
  body.tsu-form .tsu-card, body.tsu-form form.mform > fieldset, body.tsu-form .submitforgrading{display:block;background:var(--panel)!important;border:1px solid var(--line)!important;border-radius:calc(var(--r) + 6px)!important;margin:0 0 16px!important;padding:20px 24px!important;}
  body.tsu-form .tsu-card summary{display:flex;align-items:center;gap:8px;cursor:pointer;list-style:none;font-weight:600;font-size:17px;border-radius:4px;}
  body.tsu-form .tsu-card summary::-webkit-details-marker{display:none;}
  body.tsu-form .tsu-card summary svg{margin-left:auto;color:var(--muted);transition:transform .2s;}
  body.tsu-form .tsu-card[open] summary svg{transform:rotate(90deg);}
  body.tsu-form .tsu-card .activity-description, body.tsu-form .tsu-card .box{border:0!important;margin:0!important;padding:0!important;background:none!important;}
  body.tsu-form .tsu-card .activity-description{margin-top:12px!important;font-size:15px;line-height:1.6;overflow-wrap:break-word;}
  body.tsu-form .tsu-card .activity-description p{margin:0 0 10px;}
  body.tsu-form .tsu-card img{max-width:100%;height:auto;}
  body.tsu-form .tsu-file{display:flex;align-items:center;gap:12px;margin-top:8px;padding:10px 12px;border-radius:var(--r);background:var(--raise);color:var(--text)!important;text-decoration:none!important;overflow-wrap:anywhere;}
  body.tsu-form .tsu-file:hover{background:color-mix(in srgb,var(--raise) 80%,var(--text) 8%);}
  body.tsu-form .tsu-file b{flex:none;min-width:40px;text-align:center;font-size:11px;font-weight:600;line-height:24px;border-radius:6px;color:color-mix(in srgb,var(--tc) var(--tmix),var(--text));background:color-mix(in srgb,var(--tc) 16%,transparent);}
  body.tsu-form .tsu-file svg{margin-left:auto;color:var(--muted);}
  /* The form: label above its field, one column */
  body.tsu-form :is(.editsubmissionform,.submitforgrading form,.box.boxaligncenter){background:none!important;border:0!important;padding:0!important;margin:0!important;}
  body.tsu-form form.mform fieldset > .d-flex:first-of-type{margin:0 0 16px!important;}
  body.tsu-form .ftoggler h3, body.tsu-form .submitforgrading h3{font-size:17px!important;line-height:1.4!important;margin:0 0 4px!important;padding:0!important;}
  body.tsu-form .ftoggler .btn-icon{min-height:32px;width:32px;padding:0!important;margin-right:8px!important;background:var(--raise)!important;border:0!important;color:var(--muted)!important;}
  body.tsu-form .ftoggler .btn-icon :is(i,span){background:none!important;color:inherit!important;margin:0!important;}
  body.tsu-form.tsu-one .ftoggler .fheader{display:none!important;}
  body.tsu-form .fcontainer, body.tsu-form form.mform{padding:0!important;}
  body.tsu-form .fitem.row{display:block!important;margin:0 0 20px!important;}
  body.tsu-form .fcontainer > .fitem:last-child{margin-bottom:0!important;}
  body.tsu-form .fitem.row > [class*="col-md-"]{width:100%!important;max-width:none!important;flex:none!important;padding:0!important;}
  body.tsu-form .fitem.row > .col-form-label{margin-bottom:8px;font-weight:500;}
  body.tsu-form .fitem.row > .col-form-label:not(:has(label,span,img,a)){display:none!important;}
  body.tsu-form .felement > p{margin:16px 0 8px;width:100%;color:var(--muted);font-size:14px;}
  body.tsu-form .form-check{gap:10px;align-items:flex-start;padding:0!important;}
  body.tsu-form .form-check input[type=checkbox]{position:static!important;width:20px;height:20px;margin:2px 0 0!important;flex:none;float:none;accent-color:var(--acc);}
  body.tsu-form .form-check input[type=checkbox]:checked{background-color:var(--acc)!important;border-color:var(--acc)!important;}
  body.tsu-form .invalid-feedback{color:var(--bad)!important;font-size:14px;}
  body.tsu-form .is-invalid{border-color:var(--bad)!important;}
  body.tsu-form .tox-tinymce{border:1px solid var(--line)!important;border-radius:var(--r)!important;}
  /* Moodle's upload box */
  body.tsu-form .filemanager .fp-restrictions{text-align:left;margin:-4px 0 12px;font-size:14px;color:var(--muted);}
  body.tsu-form .filemanager .fp-navbar{background:none!important;border:0!important;box-shadow:none!important;}
  body.tsu-form .filemanager-toolbar{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;padding:0 0 12px;overflow:visible;}
  body.tsu-form .filemanager.fm-loading .filemanager-toolbar, body.tsu-form .fitem.disabled .filemanager-toolbar{display:none;}
  body.tsu-form .filemanager .fp-toolbar{float:none;display:flex;flex-wrap:wrap;gap:8px;}
  body.tsu-form .filemanager .fp-toolbar > div{float:none;margin:0;}
  body.tsu-form .filemanager .fp-toolbar .btn, body.tsu-form .filemanager .fp-viewbar .btn{min-height:36px;padding:0 12px!important;font-size:14px!important;margin:0!important;}
  body.tsu-form .filemanager .btn .icon{margin:0!important;width:auto;height:auto;font-size:14px;}
  body.tsu-form .filemanager .fp-viewbar .btn{border-radius:0!important;margin-left:-1px!important;}
  body.tsu-form .filemanager .fp-viewbar .btn:first-child{border-radius:var(--r) 0 0 var(--r)!important;}
  body.tsu-form .filemanager .fp-viewbar .btn:last-child{border-radius:0 var(--r) var(--r) 0!important;}
  body.tsu-form .filemanager .fp-viewbar .btn.checked{background:var(--acc-soft)!important;color:var(--acc-text)!important;}
  body.tsu-form .filemanager.fm-noitems .fp-viewbar, body.tsu-form .filemanager.fm-noitems .fp-toolbar .tsu-pickw,
  body.tsu-form .filemanager.fm-maxfiles .tsu-pickw{display:none!important;}
  body.tsu-form .filemanager .fp-pathbar{padding:0 0 8px;font-size:14px;}
  body.tsu-form .filemanager .fp-pathbar .fp-path-folder{background:none!important;margin:0;height:auto;}
  body.tsu-form .filemanager .fp-pathbar .fp-path-folder-name{margin:0;}
  body.tsu-form .filemanager .fp-pathbar .fp-path-folder + .fp-path-folder::before{content:"/";margin:0 8px;color:var(--faint);}
  body.tsu-form .filemanager .fp-pathbar:not(:has(.fp-path-folder + .fp-path-folder)){display:none;}
  body.tsu-form .filemanager-container{position:relative;min-height:216px;background:var(--bg)!important;border:0!important;border-radius:var(--r)!important;}
  body.tsu-form .filemanager .fp-content{background:none!important;min-height:216px;padding:8px;}
  body.tsu-form .filemanager.fm-noitems .fm-empty-container{inset:0;padding:16px;border:2px dashed color-mix(in srgb,var(--muted) 55%,transparent);border-radius:var(--r);
    display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:var(--muted);font-size:14px;}
  body.tsu-form .filemanager.fm-noitems .dndupload-inprogress .fm-empty-container{display:none;}
  body.tsu-form .fm-empty-container :is(.dndupload-arrow,br){display:none!important;}
  body.tsu-form .filemanager-container .dndupload-target{inset:0;padding:0;display:none;align-items:center;justify-content:center;background:color-mix(in srgb,var(--acc) 14%,var(--bg))!important;
    border:2px dashed var(--acc)!important;border-radius:var(--r);box-shadow:none;color:var(--text);font-weight:500;z-index:2;}
  body.tsu-form.dndsupported .dndupload-ready .dndupload-target, .dndsupported body.tsu-form .dndupload-ready .dndupload-target{display:flex;}
  body.tsu-form .filemanager .dndupload-target :is(.dndupload-arrow,br){display:none!important;}
  body.tsu-form .dndupload-progressbars{padding:16px;font-size:14px;}
  body.tsu-form .dndupload-progressbars .progress, body.tsu-form .dndupload-progressbars progress{width:100%;height:8px;margin:6px 0 12px;border-radius:4px;background:var(--raise)!important;accent-color:var(--acc);}
  body.tsu-form .progress-bar{background:var(--acc)!important;color:transparent;}
  body.tsu-form .filemanager .fp-iconview .fp-file{margin:6px;width:128px;}
  body.tsu-form .filemanager .fp-iconview .fp-file > a.d-block{display:block;border-radius:var(--r);padding:8px;color:var(--text)!important;text-decoration:none!important;}
  body.tsu-form .filemanager .fp-iconview .fp-file > a.d-block:hover{background:var(--raise);}
  body.tsu-form .filemanager .fp-iconview .fp-thumbnail{min-width:0;width:100%!important;min-height:0;height:96px!important;line-height:96px;border:0!important;background:none!important;box-shadow:none!important;}
  body.tsu-form .filemanager .fp-iconview .fp-thumbnail img{border:0!important;background:none!important;box-shadow:none!important;max-height:80px!important;}
  body.tsu-form .filemanager .fp-iconview .fp-filename-field{position:static;height:auto;margin:0;overflow:hidden!important;}
  body.tsu-form .filemanager .fp-iconview .fp-filename{min-width:0;width:auto!important;padding:4px 0 0;background:none!important;font-size:14px;line-height:1.35;color:var(--text);
    display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden!important;white-space:normal!important;overflow-wrap:anywhere;}
  body.tsu-form .filemanager .fp-contextmenu.btn{display:none;min-height:28px;width:28px;padding:0!important;background:var(--raise)!important;border-color:var(--line)!important;color:var(--text)!important;}
  body.tsu-form .filemanager .fp-iconview .fp-folder.fp-hascontextmenu .fp-contextmenu{display:flex;right:4px;bottom:auto;top:4px;}
  body.tsu-restyle :is(.filemanager,.file-picker) .yui3-datatable-header{background:none!important;color:var(--muted)!important;border-color:var(--line)!important;}
  body.tsu-restyle :is(.filemanager,.file-picker) :is(.yui3-datatable-odd,.yui3-datatable-even) .yui3-datatable-cell{background:none!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle :is(.filemanager,.file-picker) .yui3-datatable-table{border-color:var(--line)!important;}
  body.tsu-restyle .form-filetypes-descriptions small{color:var(--muted)!important;}
  body.tsu-form .tsu-types{display:flex;flex-wrap:wrap;gap:6px;width:100%;margin:0;padding:0;list-style:none;}
  body.tsu-form .tsu-types li{padding:0 8px;line-height:24px;border-radius:6px;font-size:13px;color:var(--muted);background:var(--raise);}
  /* Save and Cancel stay in reach */
  body.tsu-form form.mform > #fgroup_id_buttonar{position:sticky;bottom:0;z-index:5;margin:0!important;padding:12px 0 calc(12px + env(safe-area-inset-bottom))!important;border:0!important;background:var(--bg)!important;}
  body.tsu-form .submitforgrading form.mform > #fgroup_id_buttonar{position:static;background:none!important;padding-bottom:0!important;}
  body.tsu-form #fgroup_id_buttonar .d-flex{gap:8px;}
  body.tsu-form #fgroup_id_buttonar .fitem{margin:0!important;}
  body.tsu-form #fgroup_id_buttonar input.btn{min-height:44px;padding:0 20px!important;}
  body.tsu-form #fgroup_id_buttonar input.btn[name="cancel"]{background:none!important;border-color:transparent!important;color:var(--muted)!important;}
  body.tsu-form #fgroup_id_buttonar input.btn[name="cancel"]:hover{background:var(--raise)!important;color:var(--text)!important;}
  @media (hover:none){body.tsu-form .fm-empty-container .dndupload-message{display:none!important;}}
  @media (max-width:600px){
    body.tsu-form #maincontainer{padding:16px 12px 24px!important;}
    body.tsu-form #region-main > h2{font-size:22px!important;}
    body.tsu-form .tsu-left{display:block;width:max-content;margin:4px 0 0;}
    body.tsu-form .tsu-card, body.tsu-form form.mform > fieldset, body.tsu-form .submitforgrading{padding:16px!important;}
    body.tsu-form #fgroup_id_buttonar .fitem:not(.btn-cancel){flex:1;}
    body.tsu-form #fgroup_id_buttonar .fitem:not(.btn-cancel) :is(span,input.btn-primary){display:block;width:100%;}
    body.tsu-form .filemanager .fp-iconview{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));}
    body.tsu-form .filemanager .fp-iconview .fp-file{width:auto;margin:2px;}
  }
  @media (prefers-reduced-motion:reduce){body.tsu-form *{transition:none!important;}}
  /* Moodle's pop-up windows: file details, upload, questions */
  body.tsu-restyle .moodle-dialogue-base .moodle-dialogue-wrap{background:var(--panel)!important;color:var(--text)!important;border:1px solid var(--line)!important;border-radius:16px!important;box-shadow:0 24px 64px rgba(0,0,0,.4)!important;overflow:hidden;}
  body.tsu-restyle .moodle-dialogue-base .moodle-dialogue-fullscreen .moodle-dialogue-wrap{border-radius:0!important;overflow:auto;}
  body.tsu-restyle .moodle-dialogue-base :is(.moodle-dialogue-hd,.moodle-dialogue-bd,.moodle-dialogue-ft){background:none!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle .moodle-dialogue-base .moodle-dialogue-hd{display:flex!important;align-items:center;gap:12px;min-height:56px;padding:8px 8px 8px 20px!important;}
  body.tsu-restyle .moodle-dialogue-base .moodle-dialogue-hd .yui3-widget-buttons{position:static!important;margin-left:auto;}
  body.tsu-restyle .moodle-dialogue-base .moodle-dialogue-bd{padding:16px 20px!important;}
  body.tsu-restyle .moodle-dialogue-base .moodle-dialogue-hd, body.tsu-restyle .moodle-dialogue-base .moodle-dialogue-hd :is(h1,h2,h3,h4,h5){font:600 17px/1.4 Onest,"Noto Sans Georgian",system-ui,sans-serif!important;margin:0;overflow-wrap:anywhere;}
  body.tsu-restyle .moodle-dialogue-base .closebutton{color:var(--muted)!important;background:none!important;text-shadow:none;opacity:1;}
  body.tsu-restyle .moodle-dialogue-base .moodle-dialogue-lightbox{background:#000!important;}
  body.tsu-restyle .file-picker :is(.fp-content,.fp-navbar,.fp-repo-items,.fp-iconview .fp-filename), body.tsu-restyle .moodle-dialogue-base .filemanager{background:none!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle :is(.filemanager,.file-picker).fp-select .fp-thumbnail{background:var(--raise)!important;border-color:var(--line)!important;box-shadow:none!important;}
  body.tsu-restyle .file-picker .fp-repo.active a, body.tsu-restyle .file-picker .nav-link.active{background:var(--acc-soft)!important;color:var(--text)!important;border-radius:var(--r);}
  body.tsu-restyle :is(.filemanager,.file-picker).fp-select .fp-thumbnail img{border:0!important;background:none!important;box-shadow:none!important;}
  body.tsu-restyle .moodle-dialogue-base .btn-cancel{background:var(--raise)!important;color:var(--text)!important;border-color:var(--line)!important;}
  body.tsu-restyle :is(.filemanager,.file-picker) :is(.yui3-datatable,.yui3-datatable-cell,.yui3-datatable-header,.ygtvlabel){font-family:inherit!important;font-size:14px;}
  body.tsu-restyle .fp-info{color:var(--muted);}
  #tsu-back{position:fixed;left:16px;bottom:16px;z-index:99999;display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border-radius:20px;
    background:var(--acc);color:var(--on-acc)!important;font:600 14px Onest,"Noto Sans Georgian",system-ui,sans-serif;text-decoration:none!important;box-shadow:0 8px 24px rgba(0,0,0,.3);}
  #tsu-back svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;}
  `;

  function addStyle(id, css) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('style');
      el.id = id;
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = css;
    return el;
  }
  function addFont() {
    if (document.getElementById('tsu-font')) return;
    const l = document.createElement('link');
    l.id = 'tsu-font'; l.rel = 'stylesheet'; l.href = FONT_URL;
    (document.head || document.documentElement).appendChild(l);
  }

  /* ------------------------------------------------------------------ *
   * Icons (static markup, safe to inject)
   * ------------------------------------------------------------------ */
  const ICONS = {
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
    courses: '<path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z"/><path d="M20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
    pin: '<path d="M12 17v5"/><path d="M8 3h8l-1 6 3 4H6l3-4z"/>',
    note: '<path d="M5 3h10l4 4v14H5z"/><path d="M15 3v4h4"/><path d="M9 12h6M9 16h4"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 14v6H4V5h6"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    back: '<path d="m15 6-6 6 6 6"/>',
    eyeoff: '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-2.6 3.2M6.6 6.6C4.3 8.1 3 12 3 12s4 6 9 6a9 9 0 0 0 4.3-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
    msg: '<path d="M4 5h16v11H9l-5 4z"/>',
    grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5"/>',
    star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    building: '<path d="M3 21h18"/><path d="M5 21V10l7-5 7 5v11"/><path d="M9 21v-6h6v6"/><path d="M3 10h18"/>',
    play: '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z"/>',
    tasks: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="m3.5 6 1.5 1.5L7.5 5"/><path d="m3.5 12 1.5 1.5 2.5-2.5"/><path d="M4 18h2"/>',
    spark: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><path d="M12 8.5 13.2 11 15.5 12l-2.3 1-1.2 2.5-1.2-2.5L8.5 12l2.3-1z"/>',
    timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9.5 2.5h5"/>',
    chart: '<path d="M5 20V11M11 20V5M17 20v-6"/><path d="M3 20h18"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    send: '<path d="M4 12 20 4l-5 16-3-6.5z"/><path d="M12 13.5 20 4"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  };
  function icon(name) {
    const span = document.createElement('span');
    span.style.display = 'contents';
    span.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"' + (name === 'chev' ? ' class="chev"' : '') + '>' + (ICONS[name] || '') + '</svg>';
    return span.firstChild;
  }

  /* ------------------------------------------------------------------ *
   * DOM helper (never uses innerHTML for remote text)
   * ------------------------------------------------------------------ */
  // Links built from site data must never run code: only web, mail, local blob and
  // relative addresses pass. Browsers ignore tabs and newlines inside a scheme, so drop them first.
  function safeHref(u) {
    const s = String(u);
    const m = /^([a-z][a-z0-9+.-]*):/i.exec(s.replace(/[\u0000-\u0020\u007f]/g, ''));
    return !m || /^(https?|mailto|tel|blob)$/i.test(m[1]) ? s : '#';
  }
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'vars') for (const vk in v) el.style.setProperty(vk, v[vk]);
        else if (k === 'href' || k === 'action' || k === 'formaction') el.setAttribute(k, safeHref(v));
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  /* ------------------------------------------------------------------ *
   * Network
   * ------------------------------------------------------------------ */
  let SESSKEY = '';
  const recentErrors = [];   // last few failures, shown in Report a problem
  let USERID = 0;
  let USERNAME = '';

  // What went wrong last ('net', 'server' or 'login'), so error messages can say something useful
  let lastFail = '';
  const failWith = (kind, msg) => { lastFail = kind; return new Error(msg); };
  function req(url, opt = {}) {
    const t0 = performance.now();
    const what = (/[?&]info=([\w]+)/.exec(url) || [])[1] || url.replace(/^https?:\/\/[^/]+/, '').split('?')[0].replace(/\d+/g, '#');
    const done = (ok) => { SPEED.reqs.push({ what, ms: Math.round(performance.now() - t0), ok }); if (SPEED.reqs.length > 80) SPEED.reqs.shift(); };
    return new Promise((resolve, reject) => {
      // Files can be large and phones slow: instead of a fixed limit, give up only
      // when nothing has arrived for a minute
      const stall = opt.responseType === 'arraybuffer';
      let watch = null, ctl = null;
      const kick = () => { if (!stall) return; clearTimeout(watch); watch = setTimeout(() => { try { ctl && ctl.abort(); } catch (e) { /* ignore */ } reject(failWith('net', 'Timeout')); }, 60000); };
      const end = () => clearTimeout(watch);
      ctl = GM_xmlhttpRequest({
        method: opt.method || 'GET',
        url: url.startsWith('http') ? url : ROOT + url,
        data: opt.data,
        headers: opt.headers || {},
        responseType: opt.responseType,
        timeout: stall ? 0 : (opt.timeout || 60000),
        onprogress: stall ? kick : undefined,
        onload: (r) => {
          end();
          done(r.status >= 200 && r.status < 400);
          if (r.status >= 200 && r.status < 400) resolve(r);
          else reject(failWith(r.status >= 500 ? 'server' : r.status === 401 || r.status === 403 ? 'login' : 'server', 'HTTP ' + r.status));
        },
        onerror: () => { end(); done(false); reject(failWith('net', 'Network error')); },
        ontimeout: () => { end(); done(false); reject(failWith('net', 'Timeout')); },
      });
      kick();
    });
  }

  // Two parts of the page often ask for the same data at the same moment (start-up and Home both
  // want notifications). While a read is on its way, a second identical read shares its answer.
  // Only reads: anything that changes something always goes out on its own.
  const inflight = new Map();
  function ajax(methodname, args) {
    if (!/_get_|_count$|^core_course_get/.test(methodname)) return ajaxNow(methodname, args);
    const key = methodname + JSON.stringify(args);
    if (inflight.has(key)) return inflight.get(key);
    const p = ajaxNow(methodname, args).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }
  async function ajaxNow(methodname, args) {
    const r = await req('/lib/ajax/service.php?sesskey=' + encodeURIComponent(SESSKEY) + '&info=' + methodname, {
      method: 'POST',
      data: JSON.stringify([{ index: 0, methodname, args }]),
      headers: { 'Content-Type': 'application/json' },
    });
    let j;
    try { j = JSON.parse(r.responseText); } catch (e) { throw new Error('Bad response'); }
    if (j && j.error) throw new Error(j.error);
    if (!Array.isArray(j) || !j[0]) throw new Error('Bad response');
    if (j[0].error) { noteError(methodname + ': ' + ((j[0].exception && j[0].exception.errorcode) || 'failed')); throw new Error((j[0].exception && j[0].exception.message) || 'Request failed'); }
    return j[0].data;
  }

  async function fetchDoc(url) {
    const r = await req(url);
    if (/\/login\/index\.php/.test(r.finalUrl || '')) throw failWith('login', 'Logged out');
    return new DOMParser().parseFromString(r.responseText, 'text/html');
  }

  async function pool(items, n, fn, onProgress) {
    const out = new Array(items.length);
    let i = 0, done = 0;
    async function worker() {
      while (i < items.length) {
        const idx = i++;
        try { out[idx] = await fn(items[idx], idx); } catch (e) { out[idx] = { error: e }; }
        done++; if (onProgress) onProgress(done, items.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Parsers
   * ------------------------------------------------------------------ */
  function fileTypeFromIcon(src) {
    const m = /\/f\/([a-z0-9-]+)/i.exec(src || '');
    return m ? m[1] : '';
  }

  function parseCourseDoc(doc, courseId) {
    const sections = [];
    doc.querySelectorAll('li[data-for="section"]').forEach((sec) => {
      const items = [];
      sec.querySelectorAll('li.activity[data-for="cmitem"]').forEach((li) => {
        const modMatch = /modtype_([a-z0-9]+)/.exec(li.className);
        const mod = modMatch ? modMatch[1] : 'unknown';
        const card = li.querySelector('[data-region="activity-card"]') || li;
        const link = li.querySelector('a.aalink, .activityname a');
        let name = '';
        const inst = li.querySelector('.instancename');
        if (inst) {
          const clone = inst.cloneNode(true);
          clone.querySelectorAll('.accesshide').forEach((x) => x.remove());
          name = clone.textContent.trim();
        }
        if (!name) name = (card.getAttribute('data-activityname') || '').trim();
        const iconEl = li.querySelector('img.activityicon');
        const avail = li.querySelector('.availabilityinfo');
        const item = {
          id: +li.getAttribute('data-id'),
          mod,
          name,
          url: link ? link.href || link.getAttribute('href') : '',
          ftype: fileTypeFromIcon(iconEl && iconEl.getAttribute('src')),
          avail: avail ? avail.textContent.replace(/\s+/g, ' ').trim() : '',
        };
        if (mod === 'label') {
          const alt = li.querySelector('.activity-altcontent, .contentwithoutlink');
          const parts = [];
          if (alt) {
            alt.querySelectorAll('p, li, h1, h2, h3, h4, h5').forEach((p) => {
              const tx = p.textContent.replace(/\s+/g, ' ').trim();
              if (tx && !parts.includes(tx)) parts.push(tx);
            });
            if (!parts.length) parts.push(alt.textContent.replace(/\s+/g, ' ').trim());
          }
          item.text = parts.join('\n').slice(0, 2000);
          if (alt && alt.innerHTML.length < 20000) item.html = alt.innerHTML;
          item.name = item.name || (item.text || '').slice(0, 80);
        } else {
          const d = li.querySelector('.activity-description, .activity-altcontent');
          if (d) {
            const tx = [...d.querySelectorAll('p, li')].map((p) => p.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
            item.desc = (tx.length ? [...new Set(tx)].join('\n') : d.textContent.replace(/\s+/g, ' ').trim()).slice(0, 1500);
            const ex = parseExercises(item.desc);
            if (ex) item.ex = ex;
          }
        }
        items.push(item);
      });
      const badges = [...sec.querySelectorAll('[data-region="sectionbadges"] .badge')].map((b) => b.textContent.trim()).filter(Boolean);
      const secAvail = sec.querySelector('.section_availability');
      sections.push({
        id: +sec.getAttribute('data-id'),
        num: +sec.getAttribute('data-number'),
        name: (sec.getAttribute('data-sectionname') || (sec.querySelector('.sectionname') || {}).textContent || '').trim(),
        current: sec.classList.contains('current'),
        unavailable: sec.classList.contains('hidden') || (items.length === 0 && badges.length > 0),
        badge: badges[0] || '',
        avail: secAvail ? secAvail.textContent.replace(/\s+/g, ' ').trim() : '',
        items,
      });
    });
    const titleEl = doc.querySelector('#coursetitle, .page-header-headings h1, h1');
    let title = doc.title.replace(/\s*\|\s*e-learning\.tsu\.ge\s*$/, '').replace(/^[^:]+:\s*/, '');
    if (!title && titleEl) title = titleEl.textContent.trim();
    return { id: courseId, title, sections, t: NOW() };
  }

  function parseFolderDoc(doc) {
    const files = [];
    doc.querySelectorAll('.foldertree a[href*="pluginfile.php"], .filemanager a[href*="pluginfile.php"]').forEach((a) => {
      const href = a.href || a.getAttribute('href');
      // folder subpath from pluginfile URL: .../mod_folder/content/<rev>/<sub/path/file>
      const m = /mod_folder\/content\/\d+\/(.+?)(\?|$)/.exec(href);
      const rel = m ? decodeURIComponent(m[1]) : a.textContent.trim();
      files.push({ name: a.textContent.trim() || rel.split('/').pop(), rel, url: href });
    });
    return files;
  }

  function parseForumDoc(doc) {
    const seenIds = new Set();
    const out = [];
    doc.querySelectorAll('a[href*="/mod/forum/discuss.php?d="]').forEach((a) => {
      const m = /[?&]d=(\d+)/.exec(a.getAttribute('href'));
      if (!m || seenIds.has(m[1])) return;
      const title = a.textContent.replace(/\s+/g, ' ').trim();
      if (!title) return;
      seenIds.add(m[1]);
      const row = a.closest('tr, [data-region="discussion-list-item"], article');
      const time = row && row.querySelector('time[datetime]');
      out.push({ id: +m[1], title, url: a.href || a.getAttribute('href'), date: time ? time.getAttribute('datetime') : '' });
    });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Data layer
   * ------------------------------------------------------------------ */
  const mem = {};

  async function getCourses(force) {
    if (mem.courses && !force) return mem.courses;
    const cached = storedCourses();
    const fresh = async () => {
      const d = await ajax('core_course_get_enrolled_courses_by_timeline_classification', {
        offset: 0, limit: 0, classification: 'all', sort: 'fullname', customfieldname: '', customfieldvalue: '',
      });
      const list = (d.courses || []).map((c) => ({
        id: c.id, fullname: c.fullnamedisplay || c.fullname, shortname: c.shortname,
        category: c.coursecategory || '', startdate: c.startdate, enddate: c.enddate, url: c.viewurl,
      }));
      store.set('coursesList', { t: NOW(), list });
      mem.courses = list;
      if (list.length) {
        const ids = new Set(list.map((c) => String(c.id)));
        for (const [m, save] of [[seen, persist.seen], [opened, persist.opened], [gone, persist.gone]]) {
          const old = Object.keys(m).filter((k) => !ids.has(k));
          if (old.length) { old.forEach((k) => delete m[k]); save(); }
        }
      }
      return list;
    };
    if (cached && !force && NOW() - cached.t < 1800) { mem.courses = cached.list; return cached.list; }
    try { return await fresh(); } catch (e) { if (cached) { mem.courses = cached.list; return cached.list; } throw e; }
  }

  // The last deadlines, for showing at once while fresh ones load (up to a day old)
  function savedDeadlines() {
    const c = store.get('deadlinesCache');
    if (!c || !Array.isArray(c.evs) || typeof c.t !== 'number' || NOW() - c.t > 86400) return null;
    return c.evs.filter((e) => e && typeof e.time === 'number' && typeof e.name === 'string')
      .map((e) => Object.assign({}, e, { overdue: e.time < NOW() }));
  }
  let deadlinesRun = null;
  function getDeadlines() {
    if (deadlinesRun) return deadlinesRun;
    deadlinesRun = getDeadlinesNow().then((evs) => { store.set('deadlinesCache', { t: NOW(), evs }); return evs; })
      .finally(() => { deadlinesRun = null; });
    return deadlinesRun;
  }
  async function getDeadlinesNow() {
    const from = NOW() - 14 * 86400;
    const d = await ajax('core_calendar_get_action_events_by_timesort', {
      timesortfrom: from, timesortto: NOW() + 15 * 86400, limitnum: 50, limittononsuspendedevents: true,
    });
    return (d.events || []).map((e) => ({
      id: e.id, name: e.activityname || e.name, time: e.timesort || e.timestart,
      courseId: e.course ? e.course.id : 0, course: e.course ? (e.course.fullnamedisplay || e.course.fullname) : '',
      url: (e.action && e.action.url) || e.url || '', mod: e.modulename || '', kind: e.eventtype || '',
      page: e.url || '',
      overdue: (e.timesort || e.timestart) < NOW(),
    }));
  }

  // The last notifications (the few Home shows), for showing at once while fresh ones load
  function savedNotifications() {
    const c = store.get('notifCache');
    if (!c || typeof c.t !== 'number' || NOW() - c.t > 86400 || !Array.isArray(c.list)) return null;
    const list = c.list.filter((n) => n && typeof n.subject === 'string' && typeof n.url === 'string' && typeof n.time === 'number');
    return { unread: Math.max(0, +c.unread || 0), list };
  }
  async function getNotifications() {
    const n = await getNotificationsNow();
    store.set('notifCache', { t: NOW(), unread: n.unread, list: n.list.slice(0, 5) });
    return n;
  }
  async function getNotificationsNow() {
    const d = await ajax('message_popup_get_popup_notifications', { useridto: USERID, newestfirst: true, limit: 30, offset: 0 });
    return {
      unread: d.unreadcount || 0,
      list: (d.notifications || []).map((n) => ({
        id: n.id, subject: n.subject || n.shortenedsubject || '', text: n.smallmessage || '',
        url: n.contexturl || ('/message/output/popup/notifications.php?notificationid=' + n.id),
        time: n.timecreated, read: !!n.read,
      })),
    };
  }

  async function getConversations() {
    const d = await ajax('core_message_get_conversations', {
      userid: USERID, limitfrom: 0, limitnum: 30, type: null, favourites: null, mergeself: true,
    });
    return (d.conversations || []).map((c) => {
      const others = (c.members || []).filter((m) => m.id !== USERID);
      const last = (c.messages || [])[0];
      const txt = last ? new DOMParser().parseFromString(last.text || '', 'text/html').body.textContent.trim() : '';
      return {
        id: c.id, name: c.name || others.map((m) => m.fullname).join(', ') || '—',
        text: txt, time: last ? last.timecreated : 0, unread: c.unreadcount || 0,
        url: '/message/index.php?convid=' + c.id,
      };
    });
  }

  async function getUnreadMessages() {
    try {
      const d = await ajax('core_message_get_unread_conversations_count', { useridto: USERID });
      return +d || 0;
    } catch (e) { return 0; }
  }

  // Course content, with "new since last visit" and "removed" tracking
  async function getCourseContent(id, { force = false, doc = null } = {}) {
    const prev = getCached(id);
    if (!force && !doc && prev && NOW() - prev.t < 600) return prev;
    const d = doc || await fetchDoc('/course/view.php?id=' + id);
    // Every real course page has at least its General section. Anything else (an enrolment or
    // maintenance page, an error page) must not be read as "the course is now empty".
    if (!d.querySelector('li[data-for="section"]')) {
      const bid = (d.body && d.body.id) || '';
      throw new Error(/page-login|page-enrol/.test(bid) ? 'Logged out' : 'Not a course page');
    }
    const data = parseCourseDoc(d, id);
    trackChanges(id, prev, data);
    setCached(id, data);
    return data;
  }

  function allItems(data) {
    return data.sections.flatMap((s) => s.items.map((it) => Object.assign({ section: s.name }, it)));
  }

  function trackChanges(id, prev, data) {
    const now = allItems(data).filter((i) => i.mod !== 'label');
    const live = new Set(now.map((i) => i.id));
    if (seen[id] && seen[id].some((x) => !live.has(x))) { seen[id] = seen[id].filter((x) => live.has(x)); persist.seen(); }
    if (opened[id] && opened[id].some((x) => !live.has(x))) { opened[id] = opened[id].filter((x) => live.has(x)); persist.opened(); }
    if (!seen[id]) { // first time: baseline, nothing is "new"
      seen[id] = now.map((i) => i.id);
      persist.seen();
    }
    if (prev) {
      const prevIds = new Set(allItems(prev).map((i) => i.id));
      const added = now.filter((i) => !prevIds.has(i.id));
      added.forEach((i) => feed.unshift({ k: 'add', c: id, id: i.id, n: i.name, mod: i.mod, ft: i.ftype, s: i.section, u: i.url, t: NOW() }));
      const nowIds = new Set(now.map((i) => i.id));
      const lost = allItems(prev).filter((i) => i.mod !== 'label' && !nowIds.has(i.id));
      if (lost.length) {
        const g = gone[id] || [];
        const have = new Set(g.map((x) => x.id));
        lost.forEach((i) => {
          if (!have.has(i.id)) g.push({ id: i.id, name: i.name, section: i.section, mod: i.mod, ftype: i.ftype, url: i.url, when: NOW() });
          feed.unshift({ k: 'del', c: id, id: i.id, n: i.name, mod: i.mod, ft: i.ftype, s: i.section, u: i.url, t: NOW() });
        });
        gone[id] = g.slice(-50);
        persist.gone();
      }
      if (added.length || lost.length) persistFeed();
    }
  }

  function newItems(id, data) {
    const s = new Set(seen[id] || []);
    if (!seen[id]) return [];
    return allItems(data).filter((i) => i.mod !== 'label' && !s.has(i.id));
  }
  function markOpened(cid, ids) {
    const o = new Set(opened[cid] || []);
    const before = o.size;
    ids.forEach((x) => o.add(x));
    if (o.size === before) return;
    opened[cid] = [...o]; persist.opened();
    document.querySelectorAll('.t-progress').forEach((el) => el.upd && el.upd());
  }
  function markSeen(id, ids) {
    const s = new Set(seen[id] || []);
    ids.forEach((x) => s.add(x));
    seen[id] = [...s];
    persist.seen();
  }

  /* ------------------------------------------------------------------ *
   * Formatting
   * ------------------------------------------------------------------ */
  function tidy(name) {
    if (!name) return '';
    return settings.tidyNames ? name.replace(/_+/g, ' ').replace(/\s{2,}/g, ' ').trim() : name;
  }
  function courseName(c) {
    const meta = courseMeta[c.id];
    return (meta && meta.nick) || tidy(c.fullname || c.title || '');
  }
  function courseColor(id) {
    const meta = courseMeta[id];
    return (meta && meta.color) || COURSE_COLORS[Math.abs(+id) % COURSE_COLORS.length];
  }
  function fmtDate(ts, opt) {
    return intl('DateTimeFormat', opt || { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(ts * 1000));
  }
  function fmtRel(ts) {
    const diff = ts - NOW();
    const abs = Math.abs(diff);
    if (abs < 60) return t('justNow');
    const rtf = intl('RelativeTimeFormat', { numeric: 'auto' });
    if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
    if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
    return fmtDate(ts, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  const TYPE_INFO = {
    pdf: ['PDF', '#EE8B8B'], powerpoint: ['PPT', '#E8A56B'], document: ['DOC', '#7CA8F0'], spreadsheet: ['XLS', '#7FC79A'],
    archive: ['ZIP', '#C3A3F0'], image: ['IMG', '#7CC4E8'], video: ['VID', '#EE9AB0'], audio: ['AUD', '#EE9AB0'],
    text: ['TXT', '#A0A6B3'], markup: ['HTM', '#A0A6B3'], sourcecode: ['SRC', '#B5C46A'], unknown: ['FILE', '#A0A6B3'],
  };
  // Short labels for activity badges; English uses the codes in typeBadge
  const BADGES = {
    ka: { folder: 'საქ', page: 'გვ', forum: 'ფორ', assign: 'დავ', quiz: 'ტესტ', workshop: 'სახ', ex: 'სავ' },
    fr: { folder: 'DOS', forum: 'FOR', assign: 'DEV', workshop: 'ATL' },
    ru: { folder: 'ПАП', page: 'СТР', forum: 'ФОР', assign: 'ЗАД', quiz: 'ТЕСТ', workshop: 'СЕМ', ex: 'УПР' },
  };
  function typeBadge(item) {
    let label, color;
    if (item.mod === 'resource') { [label, color] = TYPE_INFO[item.ftype] || TYPE_INFO.unknown; }
    else {
      const m = { url: ['URL', '#7CC4E8'], folder: ['DIR', '#E8B86B'], page: ['PAGE', '#A0A6B3'], forum: ['FRM', '#8FC9A3'],
        assign: ['TASK', '#E89A7A'], quiz: ['QUIZ', '#C3A3F0'], workshop: ['WKS', '#E89A7A'] }[item.mod];
      [label, color] = m || [item.mod.slice(0, 4).toUpperCase(), '#A0A6B3'];
    }
    if (item.mod !== 'resource' && BADGES[LANG] && BADGES[LANG][item.mod]) label = BADGES[LANG][item.mod];
    const name = { url: t('link'), folder: t('folder'), page: t('page'), forum: t('forum'), assign: t('assign'), quiz: t('quiz'), workshop: t('workshop') }[item.mod] || t('file');
    return h('span', { class: 't-type', vars: { '--tc': color }, title: name, 'aria-label': name }, label);
  }

  // Search ignores case, accents and underscores. normMap keeps, for every character of the
  // simplified text, where it came from, so highlights and snippets land on the right letters.
  function normMap(text) {
    let n = ''; const map = [];
    for (let i = 0; i < text.length; i++) {
      const d = text[i].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/_/g, ' ');
      for (let k = 0; k < d.length; k++) { n += d[k]; map.push(i); }
    }
    map.push(text.length);
    return { n, map };
  }
  function markMatches(text, needles) {
    const frag = document.createDocumentFragment();
    const qs = needles.map(norm).filter((x) => x.trim());
    if (!text || !qs.length) { frag.append(text || ''); return frag; }
    const { n, map } = normMap(text);
    const spans = [];
    qs.forEach((q) => { let i = n.indexOf(q); while (i >= 0) { spans.push([map[i], map[i + q.length]]); i = n.indexOf(q, i + q.length); } });
    spans.sort((x, y) => x[0] - y[0]);
    let at = 0;
    spans.forEach(([s0, e0]) => {
      if (s0 < at) s0 = at;
      if (e0 <= s0) return;
      frag.append(text.slice(at, s0), h('mark', { class: 't-hl' }, text.slice(s0, e0)));
      at = e0;
    });
    frag.append(text.slice(at));
    return frag;
  }
  function highlight(text, q) { return markMatches(text, q ? [q] : []); }
  function norm(s) { return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/_/g, ' '); }

  /* ------------------------------------------------------------------ *
   * Toasts and downloads
   * ------------------------------------------------------------------ */
  function toastHost() {
    let el = document.getElementById('tsu-toast');
    if (!el) { el = h('div', { id: 'tsu-toast', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(el); }
    return el;
  }
  function toast(msg, ms = 3200) {
    const el = h('div', { class: 't-toast' }, msg);
    toastHost().appendChild(el);
    if (ms) setTimeout(() => el.remove(), ms);
    return el;
  }
  function progressToast(label) {
    const bar = h('i');
    const txt = h('div', null, label);
    const el = h('div', { class: 't-toast' }, txt, h('div', { class: 't-bar' }, bar));
    toastHost().appendChild(el);
    return {
      set(text, frac) { txt.textContent = text; if (frac != null) bar.style.width = Math.round(frac * 100) + '%'; },
      done(text, ms) { txt.textContent = text; bar.style.width = '100%'; setTimeout(() => el.remove(), ms || 3500); },
    };
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name, style: { display: 'none' } });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 30000);
  }
  function safeName(s) {
    let n = String(s || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
    if (!n || /^\.+$/.test(n)) n = 'file';
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
    if (n.length > 120) { const ext = (/\.[a-z0-9]{1,8}$/i.exec(n) || [''])[0]; n = n.slice(0, 120 - ext.length).trim() + ext; }
    return n;
  }
  // File name from a Content-Disposition header. filename*= is percent-encoded UTF-8. A plain
  // filename="…" arrives as raw UTF-8 bytes that the request API hands over one byte per
  // character, so those are decoded again. A stray % must not throw.
  function nameFromHeader(cd) {
    const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(cd || '');
    if (star) { try { return decodeURIComponent(star[1].trim()); } catch (e) { return star[1].trim(); } }
    const plain = /filename\s*=\s*"([^"]*)"|filename\s*=\s*([^;]+)/i.exec(cd || '');
    let n = plain ? (plain[1] !== undefined ? plain[1] : plain[2]).trim() : '';
    if (n && /^[\u0000-\u00ff]*$/.test(n) && /[\u0080-\u00ff]/.test(n)) {
      try { n = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(n, (c) => c.charCodeAt(0))); } catch (e) { /* not UTF-8: keep as is */ }
    }
    if (/%[0-9a-f]{2}/i.test(n)) { try { n = decodeURIComponent(n); } catch (e) { /* keep */ } }
    return n;
  }
  function nameFromUrl(u) {
    try { const p = new URL(u).pathname.split('/').pop() || ''; try { return decodeURIComponent(p); } catch (e) { return p; } } catch (e) { return ''; }
  }
  function headerVal(raw, name) {
    const m = new RegExp('^' + name + ':\\s*(.*)$', 'im').exec(raw || '');
    return m ? m[1].trim() : '';
  }

  // Turn an item into a list of {path, url} downloads
  async function resolveItem(item, prefix) {
    if (item.mod === 'resource') {
      return [{ path: prefix, item, url: '/mod/resource/view.php?id=' + item.id + '&redirect=1' }];
    }
    if (item.mod === 'folder') {
      const doc = await fetchDoc('/mod/folder/view.php?id=' + item.id);
      return parseFolderDoc(doc).map((f) => ({ path: prefix + safeName(item.name) + '/', name: f.rel, url: f.url }));
    }
    return [];
  }
  async function fetchFile(entry) {
    let r = await req(entry.url, { responseType: 'arraybuffer' });
    let ctype = headerVal(r.responseHeaders, 'content-type');
    let finalUrl = r.finalUrl || entry.url;
    if (/text\/html/i.test(ctype) && entry.item) {
      // Resource shown inside a page instead of redirecting: find the file link
      const doc = new DOMParser().parseFromString(new TextDecoder().decode(r.response), 'text/html');
      const a = doc.querySelector('.resourceworkaround a[href*="pluginfile.php"], a[href*="pluginfile.php"], object[data*="pluginfile.php"], iframe[src*="pluginfile.php"], img[src*="pluginfile.php"]');
      const u = a && (a.getAttribute('href') || a.getAttribute('data') || a.getAttribute('src'));
      if (!u) throw new Error('No file');
      r = await req(u, { responseType: 'arraybuffer' });
      finalUrl = r.finalUrl || u;
    }
    let name = entry.name || '';
    const cd = headerVal(r.responseHeaders, 'content-disposition');
    if (!name) name = nameFromHeader(cd);
    if (!name) name = nameFromUrl(finalUrl);
    if (!name && entry.item) name = entry.item.name;
    return { path: entry.path + name.split('/').map(safeName).join('/'), data: new Uint8Array(r.response), url: finalUrl };
  }

  async function downloadItems(items, zipName, courseId) {
    const dl = items.filter((i) => i.mod === 'resource' || i.mod === 'folder');
    if (!dl.length) { toast(t('nothingToDownload')); return; }
    if (courseId) markOpened(courseId, dl.map((i) => i.id));
    const p = progressToast(t('loading'));
    const entriesNested = await pool(dl, 3, (it) => resolveItem(it, it._prefix || ''));
    const entries = entriesNested.filter((e) => Array.isArray(e)).flat();
    let failed = entriesNested.filter((e) => e && e.error).length;
    const failedNames = dl.filter((it, i) => entriesNested[i] && entriesNested[i].error).map((it) => it.name);
    if (!entries.length) { p.done(t('nothingToDownload')); return; }
    p.set(t('downloading', { a: 0, b: entries.length }), 0);
    const files = await pool(entries, 3, fetchFile, (d, n) => p.set(t('downloading', { a: d, b: n }), d / n));
    const ok = files.filter((f) => f && !f.error);
    failed += files.length - ok.length;
    entries.forEach((e, i) => { if (!files[i] || files[i].error) failedNames.push(e.name || (e.item && e.item.name) || e.url.split('/').pop()); });
    if (ok.length === 1 && entries.length === 1) {
      saveBlob(new Blob([ok[0].data]), ok[0].path.split('/').pop());
    } else if (ok.length) {
      p.set(t('zipping'), 1);
      const tree = {};
      for (const f of ok) {
        let pth = f.path, n = 1;
        while (tree[pth]) { pth = f.path.replace(/(\.[^./]+)?$/, ' (' + (n++) + ')$1'); }
        tree[pth] = [f.data, { level: 0 }];
      }
      let zipped = null;
      try { zipped = typeof fflate !== 'undefined' ? fflate.zipSync(tree) : null; } catch (e) { zipped = null; }
      if (!zipped) { p.done(t('error')); return; }
      saveBlob(new Blob([zipped], { type: 'application/zip' }), safeName(zipName) + '.zip');
    }
    if (failed) {
      const list = failedNames.slice(0, 4).map((x) => tidy(String(x))).join(', ') + (failedNames.length > 4 ? '…' : '');
      p.done(t('downloadFail', { n: failed }) + (list ? '. ' + t('failedFiles', { f: list }) : ''), 9000);
    } else { p.done(t('downloadDone', { n: ok.length })); sfx('good'); }
  }

  /* ------------------------------------------------------------------ *
   * App shell and router
   * ------------------------------------------------------------------ */
  let app, main, rail, tabbar;
  const counts = { notif: 0, msgs: 0, tasks: 0, news: 0 };
  const countOf = (key) => key === 'inbox' ? (counts.notif || 0) + (counts.msgs || 0) : (counts[key] || 0);
  function recount() {
    counts.news = feat('news') ? unseenAll().length : 0;
    counts.tasks = feat('tasks') ? Object.values(tasksStore.items).filter(isTodo).length : 0;
  }
  let initialCourseDoc = null;
  let initialHomeDoc = null;
  let initialCatDoc = null;
  let initialQuizDoc = null; // { key, doc }
  const leaveHooks = [];
  const onLeave = (fn) => leaveHooks.push(fn);
  const isLively = () => settings.variant === 'lively';
  const buzz = () => { if (isLively() && navigator.vibrate) try { navigator.vibrate(8); } catch (e) { /* ignore */ } };
  // Interface sounds, made on the spot (no files to load). Each note: frequency, start, length,
  // loudness, and optionally the frequency it glides to.
  const SFX = {
    tap: [[480, 0, 0.05, 0.5, 360]],
    nav: [[420, 0, 0.08, 0.5, 600]],
    on: [[523, 0, 0.07, 0.5], [784, 0.06, 0.12, 0.5]],
    off: [[587, 0, 0.07, 0.45], [392, 0.06, 0.11, 0.45]],
    step: [[587, 0, 0.09, 0.5], [880, 0.05, 0.14, 0.35]],
    key: [[659, 0, 0.1, 0.6], [988, 0.09, 0.1, 0.6], [1319, 0.18, 0.3, 0.5]],
    good: [[659, 0, 0.09, 0.5], [880, 0.07, 0.09, 0.5], [1175, 0.14, 0.22, 0.45]],
    bad: [[262, 0, 0.1, 0.7], [196, 0.1, 0.18, 0.7]],
    hello: [[523, 0, 0.5, 0.4], [659, 0.08, 0.5, 0.4], [784, 0.16, 0.5, 0.4], [1047, 0.24, 0.7, 0.4]],
    timer: [[784, 0, 0.25, 0.9], [1047, 0.18, 0.4, 0.9], [784, 0.7, 0.25, 0.9], [1047, 0.88, 0.6, 0.9]],
  };
  let sfxCtx = null, sfxAt = 0, sfxIdle = 0;
  function sfx(name) {
    if (!settings.sounds) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    // Browsers allow sound only after the first click or key press
    if (!AC || (navigator.userActivation && !navigator.userActivation.hasBeenActive)) return;
    const asked = sfxAt = performance.now();
    const play = () => {
      const t0 = sfxCtx.currentTime + 0.005;
      SFX[name].forEach(([f, at, len, vol, to]) => {
        const o = sfxCtx.createOscillator(), g = sfxCtx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(f, t0 + at);
        if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + at + len);
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(vol * 0.12, t0 + at + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
        o.connect(g); g.connect(sfxCtx.destination);
        o.start(t0 + at); o.stop(t0 + at + len + 0.02);
      });
    };
    try {
      if (!sfxCtx) sfxCtx = new AC();
      if (sfxCtx.state === 'running') play();
      else sfxCtx.resume().then(() => { if (performance.now() - asked < 500) play(); }).catch(() => {});
      // Let go of the audio device when nothing has played for a while
      clearTimeout(sfxIdle);
      sfxIdle = setTimeout(() => { sfxCtx.suspend().catch(() => {}); }, 5000);
    } catch (e) { /* no audio here */ }
  }
  // One listener gives every button its click; an action with its own sound plays that instead
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || !e.target.closest) return; // sfx() checks the setting, so switching sounds on is heard
    const el = e.target.closest('a[href], button, summary, input[type="checkbox"]');
    if (!el || el.disabled || !el.closest('#tsu:not(.g)')) return;
    const asked = performance.now();
    const name = el.type === 'checkbox' ? (el.checked ? 'on' : 'off')
      : el.matches('.t-nav, .t-tabbar a, .t-moretile') ? 'nav'
        : el.getAttribute('aria-pressed') === 'false' ? 'on' : 'tap';
    setTimeout(() => { if (sfxAt < asked) sfx(name); }, 0);
  }, true);
  const popEl = (el) => { if (!el || !isLively()) return; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); };
  function monogram(name) {
    const words = (name || '').replace(/[_\-–.,:()]+/g, ' ').split(/\s+/).filter((w) => w && !/^(of|and|the|in|for|to|da|და|и|et|de|la|le|des|\d+)$/i.test(w));
    return (words.slice(0, 2).map((w) => w[0]).join('') || '·').toUpperCase();
  }

  function route() {
    const hash = location.hash.replace(/^#\/?/, '');
    const [p, qs] = hash.split('?');
    const parts = p.split('/').filter(Boolean);
    return { name: parts[0] || 'home', arg: parts[1], q: new URLSearchParams(qs || '') };
  }
  function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

  function navLink(href, ic, label, key, current) {
    return h('a', { class: 't-nav', href, 'aria-current': current ? 'page' : null },
      icon(ic), h('span', null, label),
      key && countOf(key) ? h('span', { class: 't-count' }, countOf(key) > 99 ? '99+' : countOf(key)) : null);
  }

  function navItems() {
    return {
      main: [
        ['home', '#/', 'home', t('home')],
        ['courses', '#/courses', 'courses', t('courses')],
        feat('tasks') && ['tasks', '#/tasks', 'tasks', t('tasks'), 'tasks'],
        feat('news') && ['news', '#/news', 'spark', t('news'), 'news'],
        ['inbox', '#/inbox', 'inbox', t('inbox'), 'inbox'],
        ['search', '#/search', 'search', t('search')],
      ].filter(Boolean),
      tools: [
        ['catalog', '#/catalog', 'grid', t('catalog')],
        feat('study') && ['study', '#/study', 'timer', t('study')],
        feat('grades') && ['grades', '#/grades', 'chart', t('grades')],
        ['notes', '#/notes', 'note', t('notesAll')],
        ['info', '#/info', 'building', t('university')],
        ['settings', '#/settings', 'settings', t('settings')],
      ].filter(Boolean),
    };
  }
  const activeKey = (r) => ({ course: 'courses', chat: 'inbox', thread: 'inbox', review: feat('tasks') ? 'tasks' : 'courses', quiz: feat('tasks') ? 'tasks' : 'courses', assign: feat('tasks') ? 'tasks' : 'courses' }[r.name] || r.name);
  const tabKeys = () => ['home', 'courses', feat('tasks') ? 'tasks' : 'search', 'inbox'];
  function studyChip(cls) {
    const r = study.running;
    if (!r) return null;
    return h('a', { class: 't-schip ' + (cls || ''), href: '#/study', vars: { '--c': r.c ? courseColor(r.c) : 'var(--acc)' } },
      h('i'), h('b', { 'data-clock': '' }, ''), h('small', null, courseLabel(r.c)));
  }

  function buildRail(r) {
    const pinnedCourses = (mem.courses || []).filter((c) => pins.has(c.id) && !hiddenCourses.has(c.id));
    const act = activeKey(r);
    const n = navItems();
    const link = ([k, href, ic, label, ck]) => navLink(href, ic, label, ck, act === k);
    return h('nav', { class: 't-rail', 'aria-label': t('mainNav') },
      h('a', { class: 't-brand', href: '#/' }, h('i'), 'TSU'),
      n.main.map(link),
      h('div', { class: 't-rail-sep' }),
      n.tools.map(link),
      pinnedCourses.length ? [
        h('div', { class: 't-rail-sep' }),
        h('div', { class: 't-rail-head' }, t('pinned')),
        pinnedCourses.map((c) => h('a', {
          class: 't-pin', href: '#/course/' + c.id, title: courseName(c),
          'aria-current': r.name === 'course' && +r.arg === c.id ? 'page' : null,
        }, h('i', { class: 't-dot', vars: { '--c': courseColor(c.id) } }), h('span', null, courseName(c)))),
      ] : null,
      h('div', { class: 't-rail-foot' },
        r.name !== 'study' ? studyChip() : null,
        USERNAME ? h('a', { href: ROOT + '/user/profile.php' }, USERNAME) : null,
        h('a', { class: 't-classic', href: classicHref(), title: t('classicHint') }, icon('external'), t('classic')),
        h('a', { href: ROOT + '/login/logout.php?sesskey=' + encodeURIComponent(SESSKEY) }, t('logout')),
      ),
    );
  }

  function buildTabbar(r) {
    const act = activeKey(r);
    const keys = tabKeys();
    const n = navItems();
    const all = [...n.main, ...n.tools];
    const tab = (href, ic, label, active, key) => h('a', { href, 'aria-current': active ? 'page' : null },
      icon(ic), h('span', null, label),
      key && countOf(key) ? h('span', { class: 't-count' }, countOf(key) > 99 ? '99+' : countOf(key)) : null);
    const moreCount = all.filter(([k, , , , ck]) => !keys.includes(k) && ck).reduce((a, [, , , , ck]) => a + countOf(ck), 0);
    return h('nav', { class: 't-tabbar', 'aria-label': t('mainNav') },
      keys.map((k) => {
        const it = all.find((x) => x[0] === k);
        return tab(it[1], it[2], it[3], act === k || (k === 'courses' && act === 'catalog'), it[4]);
      }),
      h('a', { href: '#/more', 'aria-current': !keys.includes(act) && act !== 'catalog' ? 'page' : null },
        icon('menu'), h('span', null, t('more')),
        moreCount ? h('span', { class: 't-count' }, moreCount > 99 ? '99+' : moreCount) : null));
  }

  function topbar(title, backHref) {
    return h('div', { class: 't-topbar' },
      backHref ? h('a', { class: 't-icon-btn', href: backHref, 'aria-label': t('back') }, icon('back')) : null,
      h('b', null, title));
  }

  function refreshChrome() {
    try { refreshChromeNow(); } catch (e) { noteError(e && e.message); console.error('[tsu-renovate]', e); }
  }
  function refreshChromeNow() {
    const r = route();
    recount();
    rail = swapNav(rail, buildRail(r), '.t-rail-ind');
    tabbar = swapNav(tabbar, buildTabbar(r), '.t-tab-ind');
    if (isLively()) placeIndicators();
    const oldChip = app && app.querySelector(':scope > .t-schip-float');
    if (oldChip) oldChip.remove();
    const chip = r.name !== 'study' && r.name !== 'chat' ? studyChip('t-schip-float') : null;
    if (chip && app) app.appendChild(chip);
    if (study.running) studyTick();
    // The Lively "all clear" numbers were drawn before the counts were known
    document.querySelectorAll('#tsu-main .t-hstats').forEach((el) => { const n = heroStats(); if (n.outerHTML !== el.outerHTML) el.replaceWith(n); });
  }

  // The sidebar and tab bar are rebuilt on every page change and whenever a count changes, often
  // while the pill is still sliding. Keep the same bar and pill, and change only what differs
  // (usually which link is current, or a number), so nothing else is thrown away and redrawn.
  // The links carry no listeners, so keeping an unchanged one is the same as replacing it.
  function syncAttrs(oldEl, newEl) {
    [...oldEl.attributes].forEach((a) => { if (a.name !== 'inert' && !newEl.hasAttribute(a.name)) oldEl.removeAttribute(a.name); });
    [...newEl.attributes].forEach((a) => { if (oldEl.getAttribute(a.name) !== a.value) oldEl.setAttribute(a.name, a.value); });
  }
  function patchKids(oldEl, newEl, keep) {
    const o = [...oldEl.childNodes].filter((n) => n !== keep), nw = [...newEl.childNodes];
    if (o.length !== nw.length) { o.forEach((n) => n.remove()); oldEl.append(...nw); return; }
    o.forEach((n, i) => {
      const m = nw[i];
      if (n.nodeType === 3 && m.nodeType === 3) { if (n.data !== m.data) n.data = m.data; return; }
      if (n.nodeType === 1 && m.nodeType === 1 && n.tagName === m.tagName) {
        if (n.outerHTML === m.outerHTML) return;
        syncAttrs(n, m); patchKids(n, m, null); return;
      }
      n.replaceWith(m);
    });
  }
  function swapNav(oldEl, newEl, indSel) {
    if (!oldEl || !oldEl.isConnected || oldEl.tagName !== newEl.tagName) { if (oldEl) oldEl.replaceWith(newEl); return newEl; }
    const ind = oldEl.querySelector(':scope > ' + indSel);
    syncAttrs(oldEl, newEl);
    patchKids(oldEl, newEl, ind && isLively() ? ind : null);
    if (ind && !isLively()) ind.remove();
    return oldEl;
  }

  // Lively: a pill that slides to the active item in the sidebar and tab bar
  let lastRailY = null, lastTab = null;
  function placeIndicators() {
    const act = rail.querySelector('.t-nav[aria-current="page"]');
    const oldInd = rail.querySelector(':scope > .t-rail-ind');
    if (oldInd && act) {
      oldInd.classList.add('go');
      oldInd.style.height = act.offsetHeight + 'px';
      oldInd.style.transform = 'translateY(' + act.offsetTop + 'px)';
      oldInd.style.opacity = '1';
      lastRailY = act.offsetTop;
    } else if (oldInd) oldInd.style.opacity = '0';
    const ind = oldInd || h('span', { class: 't-rail-ind', 'aria-hidden': 'true' });
    if (!oldInd) rail.prepend(ind);
    if (act && !oldInd) {
      const y = act.offsetTop, hgt = act.offsetHeight;
      ind.style.height = hgt + 'px';
      ind.style.transform = 'translateY(' + (lastRailY == null ? y : lastRailY) + 'px)';
      ind.style.opacity = '1';
      // Two frames later the page may have changed again (a quick click, or a tab in the background):
      // slide to wherever the latest call put it, not to where this one was
      requestAnimationFrame(() => requestAnimationFrame(() => { ind.classList.add('go'); ind.style.transform = 'translateY(' + lastRailY + 'px)'; }));
      lastRailY = y;
    }
    const tabs = [...tabbar.querySelectorAll('a')];
    const idx = tabs.findIndex((a) => a.getAttribute('aria-current') === 'page');
    const oldT = tabbar.querySelector(':scope > .t-tab-ind');
    if (oldT) {
      if (idx >= 0) { oldT.classList.add('go'); oldT.style.setProperty('--ti', idx); oldT.style.opacity = '1'; lastTab = idx; }
      else oldT.style.opacity = '0';
      return;
    }
    const tind = h('span', { class: 't-tab-ind', 'aria-hidden': 'true' });
    tabbar.prepend(tind);
    if (idx >= 0) {
      tind.style.setProperty('--ti', lastTab == null ? idx : lastTab);
      tind.style.opacity = '1';
      requestAnimationFrame(() => requestAnimationFrame(() => { tind.classList.add('go'); tind.style.setProperty('--ti', lastTab); }));
      lastTab = idx;
    }
  }

  // Moodle links into a course with #section-N, ?section=N or #module-N: turn them into our own
  // course address and keep the jump
  function courseHash(cid, section) {
    const sec = (/^#section-(\d+)$/.exec(location.hash) || [])[1] || section;
    const mod = (/^#module-(\d+)$/.exec(location.hash) || [])[1];
    history.replaceState(null, '', location.pathname + location.search + '#/course/' + cid + (mod ? '?mod=' + mod : sec ? '?sec=' + sec : ''));
  }
  let renderToken = 0;
  function render() {
    if (location.hash && !/^#\//.test(location.hash) && location.pathname === '/course/view.php') {
      const cid = +new URLSearchParams(location.search).get('id');
      if (cid) courseHash(cid);
    }
    const r = route();
    renderToken++;
    while (leaveHooks.length) { try { leaveHooks.pop()(); } catch (e) { /* ignore */ } }
    closePreview();
    refreshChrome();
    document.querySelectorAll('#tsu > .t-pop, #tsu > .t-sheet-back').forEach((el) => el.remove());
    main.replaceChildren();
    main.className = 't-main';
    window.scrollTo(0, 0);
    const views = {
      home: viewHome, courses: viewCourses, course: viewCourse, search: viewSearch, inbox: viewInbox, settings: viewSettings, info: viewInfo, catalog: viewCatalog,
      notes: viewNotes, more: viewMore,
      tasks: feat('tasks') ? viewTasks : null, news: feat('news') ? viewNews : null, grades: feat('grades') ? viewGrades : null,
      study: feat('study') ? viewStudy : null, chat: feat('chat') ? viewChat : null, thread: feat('chat') ? viewThread : null, review: viewReview, quiz: viewQuiz, assign: viewAssign, check: viewCheck,
    };
    // A page that throws while drawing shows an error with a way to Settings (where Reset lives)
    // instead of leaving an empty screen
    if (!views[r.name]) {
      // Unknown page or a feature that is turned off: show Home and say so in the address
      history.replaceState(null, '', location.pathname + location.search + '#/');
      r.name = 'home';
    }
    pageTitle = '';
    speedView(r.name, renderToken);
    try { views[r.name](r, renderToken); } catch (e) {
      noteError(e && e.message); console.error('[tsu-renovate]', e);
      main.replaceChildren(h('div', { class: 't-err' }, h('span', null, t('error')),
        h('button', { class: 't-btn', onclick: () => render() }, icon('refresh'), t('retry')),
        r.name !== 'settings' ? h('a', { class: 't-btn', href: '#/settings' }, icon('settings'), t('settings')) : null));
    }
    if (isLively()) [...main.children].slice(0, 12).forEach((el, i) => el.style.setProperty('--i', i));
    document.title = pageTitle ? pageTitle + ' · e-learning' : ({ home: t('home'), courses: t('courses'), search: t('search'), inbox: t('inbox'), settings: t('settings'), info: t('university'), catalog: t('catalog'),
      tasks: t('tasks'), news: t('news'), grades: t('grades'), study: t('study'), notes: t('notesAll'), chat: t('messages'), thread: t('thread'), more: t('more'), review: t('review'), quiz: t('quiz'), assign: t('assign'), check: t('ckTitle') }[r.name] || 'TSU') + ' · e-learning';
  }
  const stale = (tok) => tok !== renderToken;
  // A page counts as ready once nothing in it is still loading ([aria-busy]); gives up after 30 s
  let speedObs = null;
  function speedView(name, tok) {
    const t0 = performance.now();
    if (speedObs) speedObs.disconnect();
    let timer = 0;
    const check = () => {
      if (stale(tok)) { speedObs.disconnect(); clearTimeout(timer); return; }
      if (main.querySelector('[aria-busy="true"]')) return;
      speedObs.disconnect(); clearTimeout(timer);
      const ms = Math.round(performance.now() - t0);
      SPEED.views.push({ name, ms, first: !SPEED.views.length });
      if (SPEED.views.length > 40) SPEED.views.shift();
      speedMark('firstReady');
    };
    speedObs = new MutationObserver(check);
    speedObs.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] });
    timer = setTimeout(() => speedObs.disconnect(), 30000);
    setTimeout(check, 0);
  }
  // Redraw the same page without jumping back to the top
  const redraw = () => { const y = window.scrollY; render(); requestAnimationFrame(() => window.scrollTo(0, y)); };
  // A view can name its page (a course, a thread) for the browser tab
  let pageTitle = '';
  const setPageTitle = (txt) => { pageTitle = txt || ''; if (pageTitle) document.title = pageTitle + ' · e-learning'; };

  function skeleton(n = 4) { return h('div', { 'aria-busy': 'true', 'aria-label': t('loading') }, Array.from({ length: n }, (_, i) => h('div', { class: 't-skel', style: { width: (85 - i * 12) + '%' } }))); }
  function errorText() {
    const k = lastFail; lastFail = '';
    return k === 'net' ? t('errNet') : k === 'server' ? t('errServer') : t('error');
  }
  function errorBox(retry) {
    return h('div', { class: 't-err' }, h('span', null, errorText()), retry ? h('button', { class: 't-btn', onclick: retry }, icon('refresh'), t('retry')) : null);
  }

  /* ------------------------------------------------------------------ *
   * View: Home
   * ------------------------------------------------------------------ */
  function greeting() {
    const hr = new Date().getHours();
    const first = (USERNAME || '').split(' ')[0];
    const key = hr < 12 ? 'greetMorning' : hr < 18 ? 'greetDay' : 'greetEvening';
    return first ? t(key, { n: first }) : t('home');
  }

  function viewHome(r, tok) {
    const today = new Date();
    main.classList.add('wide');
    main.append(
      topbar(t('home')),
      h('h1', { class: 't-h1' }, greeting()),
      h('p', { class: 't-sub' }, intl('DateTimeFormat', { weekday: 'long', day: 'numeric', month: 'long' }).format(today)),
    );
    const left = h('div', { class: 't-home-main' });
    const side = h('aside', { class: 't-side' });
    main.append(h('div', { class: 't-home2' }, left, side));

    // Lively: "Up next" hero with a live countdown
    const hero = isLively() ? h('section', { class: 't-hero t-panel' }, skeleton(3)) : null;
    if (hero) left.append(hero);

    // Deadlines
    const dueBox = h('section', { class: 't-block' },
      h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('dueSoon'))),
      h('div', { class: 't-panel' }, skeleton(2)));
    left.append(dueBox);
    let heroEl = hero, shownKey = '';
    const showDue = (evs) => {
      // Skip redrawing when nothing changed, so the countdown and layout don't jump
      const key = JSON.stringify(evs.map((e) => [e.id, e.time, e.name]));
      if (key === shownKey) return;
      shownKey = key;
      dueBox.lastChild.replaceChildren(renderDeadlines(evs));
      if (heroEl) { const nh = lvHero(evs); heroEl.replaceWith(nh); heroEl = nh; }
      if (!evs.length && hero) dueBox.hidden = true; else dueBox.hidden = false;
    };
    // Show the last known deadlines straight away; fresh ones replace them when they arrive
    const saved = savedDeadlines();
    if (saved) showDue(saved);
    const loadDue = () => getDeadlines().then((evs) => { if (!stale(tok)) showDue(evs); })
      .catch(() => {
        if (stale(tok) || saved) return; // keep showing the saved ones
        dueBox.lastChild.replaceChildren(errorBox(loadDue));
        if (heroEl) { heroEl.remove(); heroEl = null; }
      });
    loadDue();

    // Courses
    const coursesCol = h('section', { class: 't-block' },
      h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('yourCourses')), h('span', { class: 't-checking-slot' })),
      skeleton(4));
    left.append(coursesCol);
    const loadCourses = () => getCourses().then((list) => {
      if (stale(tok)) return;
      refreshChrome();
      const visible = sortCourses(list.filter((c) => !hiddenCourses.has(c.id)));
      coursesCol.lastChild.replaceWith(visible.length ? courseList(visible) : h('div', { class: 't-empty' }, t('noCourses')));
      backgroundCheck(visible, coursesCol, tok);
    }).catch(() => { if (!stale(tok)) coursesCol.lastChild.replaceWith(errorBox(loadCourses)); });
    loadCourses();

    // Side column: study, tasks, what's new, notifications
    if (feat('study')) side.append(studyWidget());
    if (feat('tasks')) side.append(tasksWidget(tok));
    if (feat('news')) side.append(newsWidget());
    const inboxBody = h('div', { class: 't-panel t-pad' }, skeleton(3));
    side.append(widget(t('notifications'), '#/inbox', inboxBody));
    side.append(h('a', { class: 't-row t-panel', href: '#/info', style: { marginBottom: '32px' } }, icon('building'),
      h('div', { class: 't-row-main' }, h('span', { class: 't-row-title' }, t('university')), h('span', { class: 't-row-sub' }, t('uniSub'))), icon('chev')));
    const showInbox = (n) => {
      const list = n.list.slice(0, 5);
      inboxBody.replaceChildren(list.length ? notifList(list) : h('div', { class: 't-empty' }, t('noNotifications')));
    };
    const savedN = savedNotifications();
    if (savedN) showInbox(savedN);
    const loadInbox = () => getNotifications().then((n) => {
      if (stale(tok)) return;
      counts.notif = n.unread; refreshChrome();
      showInbox(n);
    }).catch(() => { if (!stale(tok) && !savedN) inboxBody.replaceChildren(errorBox(loadInbox)); });
    loadInbox();
  }

  function sortCourses(list) {
    return list.slice().sort((a, b) => (pins.has(b.id) - pins.has(a.id)) || courseName(a).localeCompare(courseName(b)));
  }

  function renderDeadlines(evs) {
    if (!evs.length) return h('div', { class: 't-due-line' }, icon('check'), t('nothingDue'));
    const dayKey = (d) => d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const overdue = evs.filter((e) => e.time * 1000 < Date.now());
    const upcoming = evs.filter((e) => e.time * 1000 >= Date.now());
    const byDay = {};
    upcoming.forEach((e) => { const k = dayKey(new Date(e.time * 1000)); (byDay[k] = byDay[k] || []).push(e); });

    const evEl = (e) => h('a', { class: 't-ev', href: e.url || '#', vars: { '--c': courseColor(e.courseId) } },
      e.name, h('small', null, fmtDate(e.time, e.time < NOW() ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' }) + '  ' + tidy(courseMeta[e.courseId] && courseMeta[e.courseId].nick || e.course)));

    const cols = [];
    if (overdue.length) cols.push(h('div', { class: 't-day over' }, h('div', { class: 't-day-h' }, h('b', { title: t('overdue') }, t('overdue'))), overdue.map(evEl)));
    for (let i = 0; i < 14; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const list = byDay[dayKey(d)] || [];
      const label = i === 0 ? t('today') : i === 1 ? t('tomorrow') : intl('DateTimeFormat', { weekday: 'short' }).format(d);
      cols.push(h('div', { class: 't-day' + (i === 0 ? ' today' : '') },
        h('div', { class: 't-day-h' }, h('b', null, label), h('span', null, d.getDate())), list.map(evEl)));
    }
    // Mobile agenda: only days with events
    const agenda = h('div', { class: 't-agenda' });
    if (overdue.length) agenda.append(h('h3', null, t('overdue')), ...overdue.map(evEl));
    for (let i = 0; i < 14; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const list = byDay[dayKey(d)];
      if (!list) continue;
      const label = i === 0 ? t('today') : i === 1 ? t('tomorrow') : intl('DateTimeFormat', { weekday: 'long', day: 'numeric', month: 'short' }).format(d);
      agenda.append(h('h3', null, label), ...list.map(evEl));
    }
    return h('div', null, h('div', { class: 't-strip' }, cols), agenda);
  }

  function courseList(list) {
    if (isLively()) return h('div', { class: 't-courses t-lv-grid' }, list.map((c) => courseTile(c)));
    return h('div', { class: 't-courses' }, list.map((c) => courseRow(c)));
  }

  function courseTile(c) {
    const cached = getCached(c.id);
    const nNew = cached ? newItems(c.id, cached).length : 0;
    const total = cached ? allItems(cached).filter((i) => i.mod !== 'label').length : 0;
    const pinBtn = h('button', {
      class: 't-icon-btn t-tile-pin', 'aria-pressed': pins.has(c.id) ? 'true' : 'false', 'aria-label': t('pin'), title: t('pin'),
      onclick: (e) => {
        e.preventDefault(); e.stopPropagation();
        pins.has(c.id) ? pins.delete(c.id) : pins.add(c.id); persist.pins();
        pinBtn.setAttribute('aria-pressed', pins.has(c.id) ? 'true' : 'false');
        popEl(pinBtn); buzz(); refreshChrome();
      },
    }, icon('pin'));
    return h('a', { class: 't-ctile', href: '#/course/' + c.id, vars: { '--c': courseColor(c.id) }, 'data-cid': c.id },
      h('span', { class: 't-mono', 'aria-hidden': 'true' }, monogram(courseName(c))),
      pinBtn,
      h('span', { class: 't-ctile-name' }, courseName(c)),
      c.category ? h('span', { class: 't-ctile-cat' }, c.category) : null,
      h('span', { class: 't-ctile-foot' },
        nNew ? h('span', { class: 't-new', style: { marginLeft: 0 } }, t('newCount', { n: nNew })) : null,
        total ? h('span', null, t('itemsN', { n: total })) : null));
  }

  function lvHero(evs) {
    const now = Date.now();
    const upcoming = evs.filter((e) => e.time * 1000 >= now).sort((a, b) => a.time - b.time);
    const overdue = evs.filter((e) => e.time * 1000 < now);
    const next = upcoming[0];
    const start = new Date(); start.setHours(0, 0, 0, 0);
    // Week meter: how much is due on each of the next 7 days
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const e = new Date(d); e.setDate(d.getDate() + 1);
      return { d, n: upcoming.filter((x) => x.time * 1000 >= d && x.time * 1000 < e).length };
    });
    const meter = h('div', { class: 't-meter', 'aria-label': t('thisWeek') },
      days.map((x, i) => h('div', { class: 't-meter-col' + (i === 0 ? ' today' : ''), title: x.n ? String(x.n) : '' },
        h('i', { style: { height: Math.min(56, 6 + x.n * 16) + 'px' }, vars: { '--d': i } }),
        h('span', null, intl('DateTimeFormat', { weekday: 'narrow' }).format(x.d)))));
    const unit = (n, u) => intl('NumberFormat', { style: 'unit', unit: u, unitDisplay: 'narrow' }).formatToParts(n);
    const clock = h('div', { class: 't-clock', 'aria-live': 'off' });
    const tick = () => {
      if (!next) return;
      let s = Math.max(0, next.time - Math.floor(Date.now() / 1000));
      const d = Math.floor(s / 86400); s -= d * 86400;
      const hh = Math.floor(s / 3600); s -= hh * 3600;
      const mm = Math.floor(s / 60);
      const segs = (d ? [[d, 'day'], [hh, 'hour']] : [[hh, 'hour'], [mm, 'minute']]).filter(([n], i) => n || i);
      clock.replaceChildren(...segs.map(([n, u]) => h('span', { class: 't-clock-seg' },
        unit(n, u).map((p) => p.type === 'integer' ? h('b', null, p.value) : h('small', null, p.value.trim())))));
    };
    tick();
    const timer = setInterval(tick, 30000);
    onLeave(() => clearInterval(timer));
    const color = next ? courseColor(next.courseId) : 'var(--acc)';
    return h('section', { class: 't-hero t-panel', vars: { '--c': color } },
      h('div', { class: 't-hero-main' },
        h('div', { class: 't-hero-top' },
          h('span', { class: 't-hero-label' }, next ? t('upNext') : t('allClear')),
          overdue.length ? h('a', { class: 't-tag bad', href: overdue[0].url || '#' }, t('overdueN', { n: overdue.length })) : null),
        next ? [
          h('a', { class: 't-hero-title', href: next.url || '#' }, next.name),
          h('div', { class: 't-hero-course' }, h('i', { class: 't-dot' }), tidy(courseMeta[next.courseId] && courseMeta[next.courseId].nick || next.course)),
          h('div', { class: 't-hero-due' }, clock, h('span', { class: 't-faint t-small' }, fmtDate(next.time, { weekday: 'long', hour: '2-digit', minute: '2-digit' }))),
          h('div', null, h('a', { class: 't-btn primary', href: next.url || '#' }, t('open'), icon('chev'))),
        ] : h('p', { class: 't-muted', style: { margin: '8px 0 0' } }, t('nothingDue'))),
      h('div', { class: 't-hero-side' }, next
        ? [h('div', { class: 't-small t-faint', style: { marginBottom: '10px' } }, t('thisWeek')), meter]
        : heroStats()));
  }
  function heroStats() {
    const items = [
      feat('tasks') && ['#/tasks', 'tasks', Object.values(tasksStore.items).filter(isTodo).length, t('todo')],
      feat('news') && ['#/news', 'spark', counts.news || 0, t('news')],
      ['#/inbox', 'inbox', countOf('inbox'), t('inbox')],
      feat('study') && ['#/study', 'timer', fmtDur(studyWeekTotal()), t('weekTotal')],
    ].filter(Boolean);
    return h('div', { class: 't-hstats' }, items.map(([href, ic, val, label]) => h('a', { class: 't-hstat', href }, icon(ic), h('b', null, val), h('span', null, label))));
  }
  function courseRow(c, opts = {}) {
    const cached = getCached(c.id);
    const nNew = cached ? newItems(c.id, cached).length : 0;
    const pinned = pins.has(c.id);
    const row = h('div', { class: 't-course', vars: { '--c': courseColor(c.id) }, 'data-cid': c.id },
      h('a', { class: 't-course-name', href: '#/course/' + c.id }, courseName(c)),
      h('div', { class: 't-course-meta' },
        nNew ? h('span', { class: 'new' }, t('newCount', { n: nNew })) : null,
        c.category ? h('span', null, c.category) : null),
      h('div', { class: 't-course-act' },
        h('button', {
          class: 't-icon-btn', 'aria-pressed': pinned ? 'true' : 'false', title: pinned ? t('unpin') : t('pin'), 'aria-label': pinned ? t('unpin') : t('pin'),
          onclick: () => { pinned ? pins.delete(c.id) : pins.add(c.id); persist.pins(); redraw(); },
        }, icon('pin')),
        opts.hideToggle ? h('button', {
          class: 't-icon-btn', title: hiddenCourses.has(c.id) ? t('unhide') : t('hide'), 'aria-label': hiddenCourses.has(c.id) ? t('unhide') : t('hide'),
          onclick: () => { hiddenCourses.has(c.id) ? hiddenCourses.delete(c.id) : hiddenCourses.add(c.id); persist.hidden(); redraw(); },
        }, icon(hiddenCourses.has(c.id) ? 'eye' : 'eyeoff')) : null));
    return row;
  }

  async function backgroundCheck(list, col, tok) {
    const hrs = +settings.bgCheckHours;
    if (!hrs) return;
    const last = store.get('lastBgCheck', 0);
    if (NOW() - last < hrs * 3600) return;
    store.set('lastBgCheck', NOW());
    const slot = col.querySelector('.t-checking-slot');
    if (slot) slot.replaceWith(h('span', { class: 't-checking' }, t('checking')));
    await pool(list, 2, (c) => getCourseContent(c.id, { force: true }));
    if (stale(tok)) return;
    const ind = col.querySelector('.t-checking');
    if (ind) ind.remove();
    const fresh = courseList(sortCourses(list));
    const old = col.querySelector('.t-courses');
    if (old) old.replaceWith(fresh);
    refreshChrome();
    const nw = main.querySelector('.t-side .t-widget[data-news]');
    if (nw) nw.replaceWith(newsWidget());
  }

  function notifList(list, onRead) {
    return h('div', { class: 't-list' }, list.map((n) => h('div', { class: 't-row' },
      h('span', { class: n.read ? 't-read' : 't-unread', 'aria-label': n.read ? null : t('newBadge') }),
      h('div', { class: 't-row-main' },
        h('a', {
          class: 't-row-title', href: threadHref(n.url) || (n.url.startsWith('http') ? n.url : ROOT + n.url),
          onclick: (e) => {
            if (!n.read) {
              ajax('core_message_mark_notification_read', { notificationid: n.id, timeread: NOW() }).catch(() => {});
              n.read = true; counts.notif = Math.max(0, (counts.notif || 0) - 1);
              const dot = e.currentTarget.closest('.t-row').firstChild; dot.className = 't-read'; dot.removeAttribute('aria-label');
              refreshChrome();
            }
            if (onRead) onRead(n);
          },
        }, n.subject),
        h('span', { class: 't-row-sub' }, fmtRel(n.time))))));
  }

  /* ------------------------------------------------------------------ *
   * View: Courses
   * ------------------------------------------------------------------ */
  function viewCourses(r, tok) {
    const filter = r.q.get('f') || 'all';
    main.append(topbar(t('courses')), h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap', marginBottom: '20px' } },
      h('h1', { class: 't-h1', style: { margin: 0 } }, t('courses')),
      h('a', { class: 't-btn', href: '#/catalog' }, icon('grid'), t('browseAll'))));
    const tabs = h('div', { class: 't-tabs', role: 'tablist' },
      [['all', t('allCourses')], ['pinned', t('pinned')], ['hidden', t('hiddenByYou')]].map(([k, label]) =>
        h('button', { class: 't-tab', role: 'tab', 'aria-selected': filter === k ? 'true' : 'false', onclick: () => go('#/courses?f=' + k) }, label)));
    const body = skeleton(5);
    main.append(tabs, body);
    const load = () => getCourses(true).then((list) => {
      if (stale(tok)) return;
      let shown = list;
      if (filter === 'pinned') shown = list.filter((c) => pins.has(c.id));
      else if (filter === 'hidden') shown = list.filter((c) => hiddenCourses.has(c.id));
      else shown = list.filter((c) => !hiddenCourses.has(c.id));
      const empty = filter === 'hidden' ? t('noHidden') : t('noCourses');
      body.replaceWith(shown.length ? h('div', { class: 't-courses' }, sortCourses(shown).map((c) => courseRow(c, { hideToggle: true }))) : h('div', { class: 't-empty' }, empty));
    }).catch(() => { if (!stale(tok)) body.replaceWith(errorBox(load)); });
    load();
  }

  /* ------------------------------------------------------------------ *
   * View: Course
   * ------------------------------------------------------------------ */
  function viewCourse(r, tok) {
    const id = +r.arg;
    const c = (mem.courses || []).find((x) => x.id === id) || { id, fullname: (getCached(id) || {}).title || '' };
    const color = courseColor(id);
    main.style.setProperty('--c', color);
    const notesOpen = sessionStorage.getItem('tsu-notes') === '1' && window.innerWidth > 760;

    const titleEl = h('h1', { class: 't-h1' }, courseName(c) || t('loading'));
    setPageTitle(courseName(c));
    const tools = h('div', { class: 't-course-tools' });
    main.append(topbar(courseName(c), '#/courses'),
      h('header', { class: 't-course-head', vars: { '--c': color } },
        h('span', { class: 't-mono', 'aria-hidden': 'true' }, monogram(courseName(c))),
        h('div', { style: { minWidth: 0, flex: 1, position: 'relative' } }, titleEl, tools)));

    const content = h('div', null, skeleton(6));
    const wrap = h('div', { class: 't-course-wrap' + (notesOpen ? ' notes-open' : '') }, content);
    main.append(wrap);

    // Notes
    let notesEl = null, sheetBack = null;
    const toggleNotes = () => {
      if (notesEl) { notesEl.remove(); notesEl = null; if (sheetBack) sheetBack.remove(); sheetBack = null; wrap.classList.remove('notes-open'); sessionStorage.setItem('tsu-notes', '0'); return; }
      const nb = noteBox({ get: () => notes[id] || '', set: (v) => setCourseNote(id, v), focus: true });
      notesEl = h('aside', { class: 't-notes' },
        h('div', { class: 't-notes-h' }, h('h2', { class: 't-h2' }, t('notes')),
          h('button', { class: 't-icon-btn', 'aria-label': t('dismiss'), onclick: toggleNotes }, icon('x'))), nb);
      wrap.appendChild(notesEl);
      wrap.classList.add('notes-open');
      if (window.innerWidth <= 760) { sheetBack = h('div', { class: 't-sheet-back', onclick: toggleNotes }); document.getElementById('tsu').appendChild(sheetBack); }
      sessionStorage.setItem('tsu-notes', '1');
    };
    if (notesOpen) toggleNotes();

    const pinned = pins.has(id);
    tools.append(...[
      h('button', { class: 't-btn primary', 'data-act': 'dlall' }, icon('download'), t('downloadAll')),
      h('button', { class: 't-btn', onclick: toggleNotes }, icon('note'), t('notes')),
      HAS_LIBS ? h('button', { class: 't-btn', 'data-act': 'pack', disabled: true }, icon('download'), t('packBtn'), h('span', { class: 't-pack-n', hidden: true })) : null,
      h('button', { class: 't-btn', 'aria-pressed': pinned ? 'true' : 'false', onclick: (e) => {
        const b = e.currentTarget; const on = !pins.has(id);
        on ? pins.add(id) : pins.delete(id); persist.pins();
        if (!isLively()) { redraw(); return; }
        b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.lastChild.textContent = on ? t('unpin') : t('pin');
        popEl(b.firstChild); buzz(); refreshChrome();
      } }, icon('pin'), h('span', null, pinned ? t('unpin') : t('pin'))),
      h('button', { class: 't-icon-btn', title: t('courseSettings'), 'aria-label': t('courseSettings'), onclick: (e) => courseOptions(e.currentTarget, c) }, icon('dots')),
      h('a', { class: 't-btn ghost', href: ROOT + '/course/view.php?id=' + id + '&classic=1' }, icon('external'), t('openMoodle')),
    ].filter(Boolean));

    if (r.q && r.q.get('ex')) sessionStorage.setItem('tsu-ex-' + id, '1');
    // What a drawn copy showed, without its fetch time
    const courseKey = (d) => JSON.stringify(Object.assign({}, d, { t: 0 }));
    let drawnKey = '';
    const load = (force) => {
      const doc = initialCourseDoc && initialCourseDoc.id === id ? initialCourseDoc.doc : null;
      initialCourseDoc = null;
      return getCourseContent(id, { force, doc }).then((data) => {
        if (stale(tok)) return;
        if (!c.fullname && data.title) { c.fullname = data.title; titleEl.textContent = courseName(c); setPageTitle(courseName(c)); }
        // Unchanged since the saved copy on screen: keep it (open sections, scroll, focus stay as they are)
        const key = courseKey(data);
        if (key !== drawnKey || !content.querySelector('.t-sec, .t-empty')) content.replaceChildren(renderCourse(id, data, c));
        else content.querySelector(':scope > .t-err')?.remove();
        drawnKey = key;
        tools.querySelector('[data-act="dlall"]').onclick = () => {
          const items = data.sections.filter((s) => !s.unavailable).flatMap((s) => s.items.map((it) => Object.assign({ _prefix: safeName(tidy(s.name)) + '/' }, it)));
          downloadItems(items, courseName(c), id);
        };
        const pb = tools.querySelector('[data-act="pack"]');
        if (pb) {
          pb.disabled = false;
          pb.onclick = (e) => packDialog(e.currentTarget, id, data, c);
          const fresh = packNewCount(id, data);
          const nEl = pb.querySelector('.t-pack-n');
          nEl.textContent = fresh; nEl.hidden = !fresh;
          if (fresh) pb.title = t('packNew', { n: fresh });
        }
      }).catch(() => {
        if (stale(tok)) return;
        if (content.querySelector('.t-sec, .t-empty')) {
          // Keep what we already showed from the cache, with a note that it may be out of date
          content.querySelector(':scope > .t-err')?.remove();
          content.prepend(errorBox(() => load(true)));
        } else content.replaceChildren(errorBox(() => load(true)));
        if (!c.fullname) titleEl.textContent = t('error');
      });
    };
    // Show cache instantly, then refresh
    const cached = getCached(id);
    if (cached) { content.replaceChildren(renderCourse(id, cached, c)); drawnKey = courseKey(cached); }
    // A link to one section or item: scroll there once it is on screen
    const jumpTo = r.q && (r.q.get('mod') ? 'mod-' + r.q.get('mod') : r.q.get('sec') ? 'sec-' + r.q.get('sec') : '');
    let jumped = false;
    const jump = () => {
      if (!jumpTo || stale(tok)) return;
      const el = document.getElementById(jumpTo);
      if (!el) return;
      // Scroll once; the fresh copy drawn after the refresh keeps the highlight
      if (!jumped) el.scrollIntoView({ block: 'start' });
      jumped = true;
      if (jumpTo.startsWith('mod-')) el.classList.add('t-flash');
    };
    jump();
    load(true).then(jump);
  }

  function courseOptions(anchor, c) {
    const old = document.querySelector('.t-pop');
    if (old) { old.remove(); return; }
    const meta = courseMeta[c.id] || {};
    const input = h('input', { class: 't-input', value: meta.nick || '', placeholder: tidy(c.fullname) });
    const apply = () => { courseMeta[c.id] = Object.assign({}, courseMeta[c.id], { nick: input.value.trim() || undefined }); persist.meta(); };
    const pop = h('div', { class: 't-pop', role: 'dialog', 'aria-label': t('courseSettings') },
      h('label', { class: 't-small t-muted' }, t('nickname')),
      h('div', { style: { display: 'flex', gap: '8px', margin: '6px 0 16px' } }, input,
        h('button', { class: 't-btn', onclick: () => { input.value = ''; apply(); done(); } }, t('resetName'))),
      h('div', { class: 't-small t-muted', style: { marginBottom: '8px' } }, t('color')),
      h('div', { class: 't-swatches' }, COURSE_COLORS.map((col) => h('button', {
        class: 't-sw', vars: { '--s': col }, 'aria-label': swName(col), title: swName(col), 'aria-pressed': courseColor(c.id) === col ? 'true' : 'false',
        onclick: () => { courseMeta[c.id] = Object.assign({}, courseMeta[c.id], { color: col }); persist.meta(); apply(); done(); },
      }))),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '16px' } },
        h('button', { class: 't-btn primary', onclick: () => { apply(); done(); } }, icon('check'), t('save'))));
    pop.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === input) { apply(); done(); } if (e.key === 'Escape') { close(); anchor.focus(); } });
    const rect = anchor.getBoundingClientRect();
    pop.style.top = (rect.bottom + window.scrollY + 8) + 'px';
    pop.style.left = Math.max(12, rect.left + window.scrollX - 80) + 'px';
    document.getElementById('tsu').appendChild(pop);
    input.focus();
    const off = (e) => { if (!pop.contains(e.target)) close(); };
    function close() { pop.remove(); document.removeEventListener('mousedown', off); }
    // Saving redraws the page; keep the reader where they were
    function done() { close(); redraw(); }
    setTimeout(() => document.addEventListener('mousedown', off), 0);
  }

  function renderCourse(id, data, c) {
    const frag = h('div');
    const sets = feat('exercises') ? exSets(data) : [];
    if (sets.length) {
      const mode = sessionStorage.getItem('tsu-ex-' + id) === '1';
      const left = sets.reduce((n, x) => n + exCount(x.it).left, 0);
      const sw = (on) => { sessionStorage.setItem('tsu-ex-' + id, on ? '1' : '0'); frag.replaceWith(renderCourse(id, data, c)); };
      frag.append(h('div', { class: 't-seg t-exmode', role: 'group' },
        h('button', { 'aria-pressed': mode ? 'false' : 'true', onclick: () => sw(false) }, t('exMaterials')),
        h('button', { 'aria-pressed': mode ? 'true' : 'false', onclick: () => sw(true) }, t('exTab'), h('span', { class: 't-exmode-n', hidden: !left }, left))));
      const badge = frag.querySelector('.t-exmode-n');
      const updBadge = () => { const n = sets.reduce((a, x) => a + exCount(x.it).left, 0); badge.textContent = n; badge.hidden = !n; };
      badge.upd = updBadge;
      if (mode) { frag.append(exView(sets, updBadge)); return frag; }
    }
    const fresh = new Set(newItems(id, data).map((i) => i.id));
    const avail = data.sections.filter((s) => !s.unavailable);
    const unavail = data.sections.filter((s) => s.unavailable);

    if (isLively()) {
      // Only things that can be opened: not text labels, not items locked behind a restriction
      const all = allItems(data).filter((i) => i.mod !== 'label' && i.url && !data.sections.find((s) => s.name === i.section && s.unavailable));
      if (all.length) {
        const txt = h('div', { class: 't-progress-txt' });
        const bar = h('i');
        const prog = h('div', { class: 't-progress' }, txt, h('div', { class: 't-progress-bar' }, bar));
        prog.upd = () => {
          const op = new Set(opened[id] || []);
          const a = all.filter((i) => op.has(i.id)).length;
          txt.textContent = t('openedOf', { a, b: all.length });
          bar.style.setProperty('--p', Math.round(a / all.length * 100) + '%');
        };
        prog.upd();
        frag.append(prog);
      }
      const navSecs = data.sections.filter((s) => !s.unavailable && s.items.some((i) => i.mod !== 'label' && i.mod !== 'forum'));
      if (navSecs.length > 2) {
        const chips = navSecs.map((s) => h('button', { class: 't-chip', 'data-sec': s.num, onclick: () => {
          const el = document.getElementById('sec-' + s.num); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } }, tidy(s.name) || '—'));
        const nav = h('nav', { class: 't-secnav', 'aria-label': t('jumpTo') }, chips);
        frag.append(nav);
        requestAnimationFrame(() => {
          const obs = new IntersectionObserver((ents) => {
            ents.forEach((en) => {
              if (!en.isIntersecting) return;
              const num = en.target.id.replace('sec-', '');
              chips.forEach((c) => c.setAttribute('aria-current', c.dataset.sec === num ? 'true' : 'false'));
              const act = chips.find((c) => c.dataset.sec === num);
              if (act) nav.scrollTo({ left: act.offsetLeft - 24, behavior: 'smooth' });
            });
          }, { rootMargin: '-30% 0px -60% 0px' });
          frag.querySelectorAll('.t-sec').forEach((sec) => obs.observe(sec));
          onLeave(() => obs.disconnect());
        });
      }
    }

    if (fresh.size) {
      frag.append(h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginBottom: '12px' } },
        h('button', { class: 't-btn ghost', onclick: () => { markSeen(id, [...fresh]); render(); } }, icon('check'), t('markAllSeen'))));
    }

    // Announcements from the first forum in the general section
    const s0 = data.sections.find((s) => s.num === 0);
    const news = s0 && s0.items.find((i) => i.mod === 'forum');
    if (news) frag.append(announcementsBlock(news));

    // Removed since last visit
    const g = gone[id] || [];
    if (g.length) {
      frag.append(h('details', { class: 't-details' },
        h('summary', null, icon('chev'), h('span', null, t('removed') + ' (' + g.length + ')')),
        h('p', { class: 't-hint', style: { margin: '0 8px 8px' } }, t('removedHint')),
        h('div', { class: 't-list' }, g.map((it) => h('div', { class: 't-row' }, typeBadge(it),
          h('div', { class: 't-row-main' }, h('span', { class: 't-row-title' }, it.name), h('span', { class: 't-row-sub' }, tidy(it.section) + '  ' + fmtRel(it.when)))))),
        h('div', { style: { padding: '4px 8px 10px' } }, h('button', { class: 't-btn ghost', onclick: () => { delete gone[id]; persist.gone(); render(); } }, t('dismiss')))));
    }

    if (!avail.some((s) => s.items.length)) frag.append(h('div', { class: 't-empty' }, t('emptyCourse')));

    avail.forEach((s) => {
      if (!s.items.length) return;
      const isNews = (it) => news && it.mod === 'forum' && it.name === news.name;
      const items = s.items.filter((it) => !isNews(it));
      if (!items.length) return;
      frag.append(h('section', { class: 't-sec', id: 'sec-' + s.num },
        h('div', { class: 't-sec-h' },
          h('h3', null, tidy(s.name) || '—'),
          items.some((i) => i.mod !== 'label') ? h('span', { class: 't-faint' }, items.filter((i) => i.mod !== 'label').length) : null,
          items.some((i) => i.mod === 'resource' || i.mod === 'folder')
            ? h('button', { class: 't-icon-btn', title: t('downloadSection'), 'aria-label': t('downloadSection'), onclick: () => downloadItems(items, courseName(c) + ' - ' + tidy(s.name), id) }, icon('download'))
            : null),
        s.avail ? h('div', { class: 't-avail', style: { padding: '0 12px 6px' } }, s.avail) : null,
        h('div', { class: 't-list' }, items.map((it) => itemRow(id, it, fresh.has(it.id))))));
    });

    if (unavail.length) {
      const det = h('details', { class: 't-details', open: settings.showUnavailable ? true : null },
        h('summary', null, icon('chev'), h('span', null, t('unavailable', { n: unavail.length }))),
        h('p', { class: 't-hint', style: { margin: '0 8px 8px' } }, t('unavailableHint')),
        h('div', { class: 't-list' }, unavail.map((s) => h('div', { class: 't-row' },
          h('span', { class: 't-type', vars: { '--tc': '#6E7482' } }, '—'),
          h('div', { class: 't-row-main' }, h('span', { class: 't-row-title t-muted' }, tidy(s.name)), s.badge || s.avail ? h('span', { class: 't-row-sub' }, s.avail || s.badge) : null)))));
      frag.append(det);
    }
    return frag;
  }

  function itemRow(courseId, it, isNew) {
    if (it.mod === 'label') {
      if (it.html) return richIn(new DOMParser().parseFromString(it.html, 'text/html').body, 't-label');
      return it.text ? h('div', { class: 't-label' }, it.text) : null;
    }
    const onOpen = () => {
      if (isNew) markSeen(courseId, [it.id]);
      markOpened(courseId, [it.id]);
    };
    const wrap = h('div', { id: 'mod-' + it.id });
    const filesBox = h('div', { class: 't-files' });
    const preview = canPreviewMod(it.mod, it.ftype);
    const noteSlot = h('div');
    const peek = h('span', { class: 't-inote-peek', hidden: true, onclick: () => toggleNote(true) });
    let noteOpen = false;
    const hasNote = () => !!(itemNotes[it.id] && (itemNotes[it.id].x || '').trim());
    const updPeek = () => {
      const x = hasNote() ? itemNotes[it.id].x.trim().split('\n')[0].replace(/^\s*(?:[-*]\s+)?(?:\[[ xX]\]\s*)?#*\s*/, '') : '';
      peek.hidden = !x || noteOpen;
      peek.replaceChildren(icon('note'), h('span', null, x));
      if (noteBtn) noteBtn.classList.toggle('has', hasNote());
    };
    const toggleNote = (force) => {
      noteOpen = force === true ? true : !noteOpen;
      if (!noteOpen) noteSlot.replaceChildren();
      else noteSlot.replaceChildren(h('div', { class: 't-inote' }, h('div', { class: 't-small t-faint', style: { marginBottom: '6px' } }, t('itemNote')),
        noteBox({ get: () => (itemNotes[it.id] || {}).x || '', set: (v) => { setItemNote(it, courseId, v); updPeek(); }, focus: true })));
      if (noteBtn) noteBtn.setAttribute('aria-expanded', noteOpen ? 'true' : 'false');
      updPeek();
    };
    const noteBtn = feat('itemNotes') ? h('button', { class: 't-icon-btn', title: t('itemNote'), 'aria-label': t('itemNote'), 'aria-expanded': 'false', onclick: () => toggleNote() }, icon('note')) : null;
    const row = h('div', { class: 't-row' },
      typeBadge(it),
      h('div', { class: 't-row-main' },
        h('span', { class: 't-row-title' },
          h('a', {
            href: it.mod === 'quiz' || it.mod === 'assign' ? '#/' + it.mod + '/' + it.id : it.url, target: it.mod === 'resource' || it.mod === 'url' ? '_blank' : null, rel: 'noopener',
            onclick: (e) => { onOpen(); if (preview && plainClick(e)) { e.preventDefault(); openPreview({ title: it.name, item: it }); } },
          }, it.name),
          isNew ? h('span', { class: 't-new' }, t('newBadge')) : null),
        it.avail ? h('span', { class: 't-avail' }, it.avail) : null,
        it.desc && !(it.ex && feat('exercises')) ? h('span', { class: 't-row-desc' }, it.desc) : null,
        feat('itemNotes') ? peek : null),
      h('div', { class: 't-row-act' },
        preview ? h('button', { class: 't-icon-btn', title: t('preview'), 'aria-label': t('preview'), onclick: () => { onOpen(); openPreview({ title: it.name, item: it }); } }, icon('eye')) : null,
        noteBtn,
        it.mod === 'folder' ? h('button', {
          class: 't-icon-btn', 'aria-expanded': 'false', 'aria-label': t('folder'),
          onclick: async (e) => {
            const b = e.currentTarget;
            if (b.getAttribute('aria-expanded') === 'true') { filesBox.replaceChildren(); b.setAttribute('aria-expanded', 'false'); b.firstChild.style.transform = ''; return; }
            b.setAttribute('aria-expanded', 'true'); b.firstChild.style.transform = 'rotate(90deg)';
            filesBox.replaceChildren(skeleton(2));
            try {
              const files = parseFolderDoc(await fetchDoc('/mod/folder/view.php?id=' + it.id));
              filesBox.replaceChildren(h('div', { class: 't-list' }, files.map((f) => h('div', { class: 't-row' },
                h('span', { class: 't-type', vars: { '--tc': (TYPE_INFO[guessType(f.name)] || TYPE_INFO.unknown)[1] } }, (TYPE_INFO[guessType(f.name)] || TYPE_INFO.unknown)[0]),
                h('div', { class: 't-row-main' }, h('a', { class: 't-row-title', href: f.url.replace(/[?&]forcedownload=1/, ''), target: '_blank', rel: 'noopener' }, f.rel)),
                h('div', { class: 't-row-act' },
                  feat('preview') && previewKind('', f.rel) ? h('button', { class: 't-icon-btn', title: t('preview'), 'aria-label': t('preview'), onclick: () => openPreview({ title: f.rel, name: f.rel.split('/').pop(), url: f.url }) }, icon('eye')) : null,
                  h('a', { class: 't-icon-btn', href: f.url, 'aria-label': t('download'), title: t('download') }, icon('download')))))));
              onOpen();
            } catch (err) { filesBox.replaceChildren(errorBox()); }
          },
        }, icon('chev')) : null,
        it.mod === 'resource' || it.mod === 'folder'
          ? h('button', { class: 't-icon-btn', title: t('download'), 'aria-label': t('download'), onclick: () => { onOpen(); downloadItems([it], it.name); } }, icon('download'))
          : it.mod === 'url' ? h('a', { class: 't-icon-btn', href: it.url, target: '_blank', rel: 'noopener', 'aria-label': t('link'), onclick: onOpen }, icon('external')) : null));
    wrap.append(...[row, it.ex && feat('exercises') ? exStrip(it) : null, noteSlot, filesBox].filter(Boolean));
    if (feat('itemNotes')) updPeek();
    return wrap;
  }

  function guessType(name) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    if (ext === 'pdf') return 'pdf';
    if (/^pptx?$|^odp$/.test(ext)) return 'powerpoint';
    if (/^docx?$|^odt$|^rtf$/.test(ext)) return 'document';
    if (/^xlsx?$|^ods$|^csv$/.test(ext)) return 'spreadsheet';
    if (/^(zip|rar|7z|tar|gz)$/.test(ext)) return 'archive';
    if (/^(png|jpe?g|gif|webp|svg)$/.test(ext)) return 'image';
    if (/^(mp4|mkv|mov|webm|avi)$/.test(ext)) return 'video';
    if (/^(mp3|wav|ogg|m4a)$/.test(ext)) return 'audio';
    if (/^(txt|md)$/.test(ext)) return 'text';
    if (/^(py|c|cpp|h|java|js|ts|cs|html|css)$/.test(ext)) return 'sourcecode';
    return 'unknown';
  }

  function announcementsBlock(forum) {
    const body = h('div', null, skeleton(2));
    const block = h('section', { class: 't-block t-panel', style: { padding: '14px 8px 8px' } },
      h('div', { class: 't-blockhead', style: { padding: '0 12px', marginBottom: '4px' } },
        h('h2', { class: 't-h2' }, t('announcements')),
        h('a', { class: 't-btn ghost', href: forum.url }, t('moreInMoodle'))),
      body);
    fetchDoc(forum.url).then((doc) => {
      const posts = parseForumDoc(doc).slice(0, 4);
      body.replaceChildren(posts.length ? h('div', { class: 't-list' }, posts.map((p) => h('div', { class: 't-row' },
        h('div', { class: 't-row-main' }, h('a', { class: 't-row-title', href: threadHref(p.url) || p.url }, p.title),
          p.date ? h('span', { class: 't-row-sub' }, fmtRel(Math.floor(new Date(p.date).getTime() / 1000))) : null)))) : h('div', { class: 't-empty' }, t('noAnnouncements')));
    }).catch(() => body.replaceChildren(h('div', { class: 't-empty' }, t('noAnnouncements'))));
    return block;
  }

  /* ------------------------------------------------------------------ *
   * Features: shared helpers
   * ------------------------------------------------------------------ */
  function fmtDur(sec) {
    const m = Math.round((sec || 0) / 60);
    const hh = Math.floor(m / 60), mm = m % 60;
    const u = (n, unit) => intl('NumberFormat', { style: 'unit', unit, unitDisplay: 'narrow' }).format(n);
    if (!hh) return u(mm, 'minute');
    return mm ? u(hh, 'hour') + ' ' + u(mm, 'minute') : u(hh, 'hour');
  }
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    const p = (n) => String(n).padStart(2, '0');
    const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    return (hh ? hh + ':' + p(mm) : p(mm)) + ':' + p(ss);
  }
  const fmtNum = (n) => intl('NumberFormat', { maximumFractionDigits: 2 }).format(n);
  function weekStart() {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return Math.floor(d.getTime() / 1000);
  }
  function dayLabel(ts) {
    const d = new Date(ts * 1000); d.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((d - today) / 86400000);
    if (diff === 0) return t('today');
    if (diff === -1) return t('yesterday');
    return intl('DateTimeFormat', { weekday: 'long', day: 'numeric', month: 'long' }).format(d);
  }
  const plainClick = (e) => e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
  function cmidFromUrl(u) { const m = /\/mod\/(?:assign|workshop|quiz)\/view\.php\?(?:[^#]*&)?id=(\d+)/.exec(u || ''); return m ? +m[1] : 0; }
  function courseById(id) { return (mem.courses || []).find((c) => c.id === id) || { id, fullname: (getCached(id) || {}).title || '' }; }
  function courseLabel(id) { return id ? (courseName(courseById(id)) || '—') : t('general'); }
  function courseTag(id) {
    return h('a', { class: 't-ctag', href: id ? '#/course/' + id : '#/study', vars: { '--c': id ? courseColor(id) : 'var(--acc)' } }, h('i', { class: 't-dot' }), courseLabel(id));
  }
  function htmlLines(html) {
    const s = String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n');
    return new DOMParser().parseFromString(s, 'text/html').body.textContent.trim();
  }
  function pageHead(title, sub, actions) {
    return h('div', { class: 't-pagehead' },
      h('div', { style: { minWidth: 0 } }, h('h1', { class: 't-h1' }, title), sub ? h('p', { class: 't-sub', style: { margin: 0 } }, sub) : null),
      actions ? h('div', { class: 't-pagehead-act' }, actions) : null);
  }
  function widget(title, href, body, n) {
    return h('section', { class: 't-block t-widget' },
      h('div', { class: 't-blockhead' },
        h('h2', { class: 't-h2' }, title, n ? h('span', { class: 't-h2-n' }, n) : null),
        href ? h('a', { class: 't-btn ghost', href }, t('seeAll')) : null),
      body);
  }
  function courseData(id) { const c = getCached(id); return c ? Promise.resolve(c) : getCourseContent(id); }
  function visibleCourseIds() {
    const list = mem.courses || (storedCourses() || { list: [] }).list;
    return list.filter((c) => !hiddenCourses.has(c.id)).map((c) => c.id);
  }

  /* ------------------------------------------------------------------ *
   * What's new: feed of added and removed materials
   * ------------------------------------------------------------------ */
  const feed = store.get('feed', []).filter(isObj);
  const persistFeed = () => { if (feed.length > 300) feed.length = 300; store.set('feed', feed); };
  function unseenAll() {
    const out = [];
    visibleCourseIds().forEach((cid) => {
      const d = getCached(cid); if (!d) return;
      newItems(cid, d).forEach((it) => out.push(Object.assign({ c: cid, t: d.t }, it)));
    });
    return out;
  }
  function newsList() {
    const sets = {};
    const isSeen = (c, id) => (sets[c] = sets[c] || new Set(seen[c] || [])).has(id);
    const show = new Set(visibleCourseIds());
    const out = feed.filter((e) => show.has(e.c)).map((e) => Object.assign({}, e, { fresh: e.k === 'add' && !isSeen(e.c, e.id) }));
    const have = new Set(feed.map((e) => e.k + e.c + ':' + e.id));
    unseenAll().forEach((it) => {
      if (!have.has('add' + it.c + ':' + it.id)) out.push({ k: 'add', c: it.c, id: it.id, n: it.name, mod: it.mod, ft: it.ftype, s: it.section, u: it.url, t: it.t, fresh: true });
    });
    Object.keys(gone).forEach((c) => {
      if (!show.has(+c)) return;
      (gone[c] || []).forEach((g) => {
        if (!have.has('del' + c + ':' + g.id)) out.push({ k: 'del', c: +c, id: g.id, n: g.name, mod: g.mod, ft: g.ftype, s: g.section, u: g.url, t: g.when });
      });
    });
    return out.sort((a, b) => b.t - a.t);
  }
  function newsRow(e) {
    const open = (ev) => {
      markSeen(e.c, [e.id]);
      if (canPreviewMod(e.mod, e.ft) && plainClick(ev)) { ev.preventDefault(); openPreview({ title: e.n, item: { id: e.id, mod: e.mod, name: e.n, ftype: e.ft } }); }
      setTimeout(refreshChrome, 50);
    };
    return h('div', { class: 't-row t-news' + (e.k === 'del' ? ' del' : '') },
      typeBadge({ mod: e.mod || 'resource', ftype: e.ft }),
      h('div', { class: 't-row-main' },
        h('span', { class: 't-row-title' },
          e.k === 'del' || !e.u ? h('span', null, e.n) : h('a', { href: e.u, target: e.mod === 'resource' || e.mod === 'url' ? '_blank' : null, rel: 'noopener', onclick: open }, e.n),
          e.fresh ? h('span', { class: 't-new' }, t('newBadge')) : null,
          e.k === 'del' ? h('span', { class: 't-tag bad', style: { marginLeft: '8px' } }, t('removedL')) : null),
        h('span', { class: 't-meta' }, courseTag(e.c), e.s ? h('span', null, tidy(e.s)) : null)));
  }
  function viewNews(r, tok) {
    const filter = +(r.q.get('c') || 0);
    const status = h('span', { class: 't-faint t-small' });
    const checkBtn = h('button', {
      class: 't-btn', onclick: async () => {
        checkBtn.disabled = true;
        try {
          const list = (await getCourses()).filter((c) => !hiddenCourses.has(c.id));
          await pool(list, 2, (c) => getCourseContent(c.id, { force: true }), (a, b) => { if (!stale(tok)) status.textContent = t('checkingN', { a, b }); });
          store.set('lastBgCheck', NOW());
        } catch (e) { toast(t('error')); }
        if (!stale(tok)) render();
      },
    }, icon('refresh'), t('checkNow'));
    const all = newsList();
    const fresh = all.filter((e) => e.fresh);
    const markAll = fresh.length ? h('button', {
      class: 't-btn ghost', onclick: () => {
        const by = {}; fresh.forEach((e) => (by[e.c] = by[e.c] || []).push(e.id));
        Object.keys(by).forEach((c) => markSeen(+c, by[c])); render();
      },
    }, icon('check'), t('markAllSeen')) : null;
    main.append(topbar(t('news')), pageHead(t('news'), t('newsSub'), [status, markAll, checkBtn]));

    const ids = [...new Set(all.map((e) => e.c))];
    if (ids.length > 1) {
      main.append(h('div', { class: 't-tabs' },
        h('button', { class: 't-tab', 'aria-pressed': !filter ? 'true' : 'false', onclick: () => go('#/news') }, t('allCourses')),
        ids.map((c) => h('button', { class: 't-tab', 'aria-pressed': filter === c ? 'true' : 'false', onclick: () => go('#/news?c=' + c) },
          h('i', { class: 't-dot', vars: { '--c': courseColor(c) }, style: { display: 'inline-block', marginRight: '8px' } }), courseLabel(c)))));
    }
    const list = filter ? all.filter((e) => e.c === filter) : all;
    if (!list.length) { main.append(h('div', { class: 't-panel t-empty' }, t('newsEmpty'))); return; }
    const groups = [];
    list.slice(0, 200).forEach((e) => {
      const k = dayLabel(e.t);
      if (!groups.length || groups[groups.length - 1][0] !== k) groups.push([k, []]);
      groups[groups.length - 1][1].push(e);
    });
    groups.forEach(([k, l]) => main.append(h('section', { class: 't-block' },
      h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, k, h('span', { class: 't-h2-n' }, l.length))),
      h('div', { class: 't-panel t-list t-pad' }, l.map(newsRow)))));
  }
  function newsWidget() {
    const l = newsList().filter((e) => e.k === 'add').slice(0, 5);
    const w = widget(t('news'), '#/news',
      h('div', { class: 't-panel t-pad' }, l.length ? h('div', { class: 't-list' }, l.map(newsRow)) : h('div', { class: 't-empty' }, t('nothingNew'))),
      counts.news || null);
    w.setAttribute('data-news', '');
    return w;
  }

  /* ------------------------------------------------------------------ *
   * File preview (PDF, images, text) in a side drawer
   * ------------------------------------------------------------------ */
  const HAS_LIBS = typeof GM_getResourceText === 'function';
  const PREV_KINDS = new Set(['pdf', 'image', 'text', 'sourcecode'].concat(HAS_LIBS ? ['document', 'spreadsheet', 'powerpoint'] : []));
  function previewKind(ft, name) {
    const k = name ? guessType(name) : 'unknown';
    if (PREV_KINDS.has(k)) return k;
    if (k !== 'unknown') return '';
    if (/pdf/.test(ft || '')) return 'pdf';
    if (/image|jpeg|png|gif|bmp/.test(ft || '')) return 'image';
    if (/^text$|sourcecode/.test(ft || '')) return 'text';
    if (HAS_LIBS && /^(document|spreadsheet|powerpoint)$/.test(ft || '')) return ft;
    return '';
  }
  const canPreviewMod = (mod, ft) => feat('preview') && mod === 'resource' && !!previewKind(ft);
  let previewEl = null;
  function escClose(e) { if (e.key === 'Escape') closePreview(); }
  function closePreview() {
    if (!previewEl) return;
    const p = previewEl; previewEl = null;
    if (p.cleanup) p.cleanup();
    if (p.release) p.release();
    document.removeEventListener('keydown', escClose);
    p.classList.add('out');
    setTimeout(() => p.remove(), isLively() ? 220 : 0);
  }

  /* ------------------------------------------------------------------ *
   * Office previews. The libraries are Violentmonkey resources: stored
   * at install time and only run when such a file is opened.
   * ------------------------------------------------------------------ */
  const libCache = {};
  function loadLib(name) {
    if (!libCache[name]) {
      libCache[name] = (async () => {
        const dep = name === 'docx' ? await loadLib('jszip') : null;
        const src = GM_getResourceText(name);
        if (!src) throw new Error('Missing library ' + name);
        const module = { exports: {} };
        // Only docx-preview asks for a module (JSZip); the others would try optional Node modules
        const req = dep ? (n) => (n === 'jszip' ? dep : undefined) : undefined;
        // eslint-disable-next-line no-new-func
        new Function('module', 'exports', 'require', 'define', src + '\n//# sourceURL=tsu-' + name + '.js')(module, module.exports, req, undefined);
        return module.exports;
      })();
      libCache[name].catch(() => { delete libCache[name]; });
    }
    return libCache[name];
  }

  // Text files: follow the byte-order mark, so UTF-16 files read correctly
  function decodeText(bytes) {
    const enc = bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le' : bytes[0] === 0xFE && bytes[1] === 0xFF ? 'utf-16be' : 'utf-8';
    return new TextDecoder(enc).decode(bytes);
  }
  async function renderDocx(data, body, alive, urls) {
    const lib = await loadLib('docx');
    if (!alive()) return;
    const pages = h('div', { class: 't-docx' });
    const styles = h('div');
    body.replaceChildren(styles, pages);
    await lib.renderAsync(data, pages, styles, {
      className: 'docx', inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: true,
      renderHeaders: true, renderFooters: true, renderFootnotes: true, useBase64URL: false, experimental: false,
    });
    // Pictures and fonts come as blob: addresses; hand them back so closing the preview frees them
    if (urls) {
      pages.querySelectorAll('img[src^="blob:"]').forEach((im) => urls.push(im.getAttribute('src')));
      (styles.textContent.match(/blob:[^)"'\s]+/g) || []).forEach((u) => urls.push(u));
    }
    // A Word file can hold any link target, javascript: included, and docx-preview copies it as is.
    // Keep web and mail links (opening in a new tab) and in-document anchors; disarm everything else.
    for (const a of pages.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (/^#/.test(href)) continue;
      if (/^(https?:|mailto:)/i.test(href.replace(/[\u0000-\u0020\u007f]/g, ''))) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      else a.removeAttribute('href');
    }
    // Wide drawer: shrink whole pages to fit. Phone: drop the paper size so text reflows at full size.
    const fit = () => {
      const page = pages.querySelector('section.docx');
      if (!page) return;
      const room = body.clientWidth - 24;
      if (room < 560) { pages.classList.add('reflow'); pages.style.zoom = ''; return; }
      const z = Math.min(1, room / page.offsetWidth);
      pages.style.zoom = z < 0.99 ? String(z) : '';
    };
    requestAnimationFrame(fit);
  }

  async function renderSheet(data, body, alive) {
    const XLSX = await loadLib('xlsx');
    if (!alive()) return;
    const MAXR = 2000, MAXC = 60;
    const wb = XLSX.read(data, { type: 'array', cellDates: true, sheetRows: MAXR + 1, dense: true });
    const tabs = h('div', { class: 't-sheet-tabs', role: 'tablist' });
    const view = h('div', { class: 't-sheet-view' });
    const show = (i) => {
      tabs.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-selected', i === j ? 'true' : 'false'));
      const ws = wb.Sheets[wb.SheetNames[i]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true });
      if (!rows.length) { view.replaceChildren(h('div', { class: 't-empty' }, t('sheetEmpty'))); return; }
      const cols = Math.min(MAXC, Math.max(...rows.map((r) => r.length)));
      const shown = rows.slice(0, MAXR);
      view.replaceChildren(
        h('div', { class: 't-sheet-scroll' }, h('table', { class: 't-sheet' },
          h('thead', null, h('tr', null, h('th', { class: 'corner' }), Array.from({ length: cols }, (_, c) => h('th', null, XLSX.utils.encode_col(c))))),
          h('tbody', null, shown.map((r, ri) => h('tr', null, h('th', null, ri + 1),
            Array.from({ length: cols }, (_, c) => {
              const v = r[c] == null ? '' : String(r[c]);
              return h('td', { class: /^-?[\d\s.,%]+$/.test(v) && v.trim() ? 'num' : null }, v);
            })))))),
        ...(rows.length > MAXR ? [h('p', { class: 't-hint', style: { margin: '10px 16px' } }, t('sheetMore', { n: MAXR }))] : []));
    };
    wb.SheetNames.forEach((n, i) => tabs.append(h('button', { role: 'tab', onclick: () => show(i) }, n)));
    body.replaceChildren(...(wb.SheetNames.length > 1 ? [tabs] : []), view);
    show(0);
  }

  /* PowerPoint: a light renderer for lecture slides (text, pictures, tables) */
  async function renderPptx(data, body, urls, alive) {
    const files = fflate.unzipSync(data, { filter: (f) => /^ppt\/(presentation\.xml|_rels\/|slides\/|slideLayouts\/|slideMasters\/|media\/|theme\/)/.test(f.name) });
    const dec = new TextDecoder();
    const xmlCache = {};
    const xml = (p) => {
      if (!(p in xmlCache)) xmlCache[p] = files[p] ? new DOMParser().parseFromString(dec.decode(files[p]), 'application/xml') : null;
      return xmlCache[p];
    };
    const all = (el, name) => (el ? [...el.getElementsByTagNameNS('*', name)] : []);
    const one = (el, name) => (el ? el.getElementsByTagNameNS('*', name)[0] || null : null);
    const kids = (el, name) => (el && el.children ? [...el.children].filter((c) => c.localName === name) : []);
    const kid = (el, name) => kids(el, name)[0] || null;
    const resolve = (dir, target) => {
      if (/^\//.test(target)) return target.slice(1);
      const parts = (dir + target).split('/');
      const out = [];
      parts.forEach((x) => { if (x === '..') out.pop(); else if (x !== '.') out.push(x); });
      return out.join('/');
    };
    const relsCache = {};
    const rels = (p) => {
      if (relsCache[p]) return relsCache[p];
      const dir = p.replace(/[^/]+$/, '');
      const d = xml(dir + '_rels/' + p.split('/').pop() + '.rels');
      const m = {};
      all(d, 'Relationship').forEach((r) => {
        if (r.getAttribute('TargetMode') === 'External') return;
        m[r.getAttribute('Id')] = { target: resolve(dir, r.getAttribute('Target')), type: (r.getAttribute('Type') || '').split('/').pop() };
      });
      return (relsCache[p] = m);
    };
    const rid = (el, name) => el && (el.getAttribute('r:' + name) || el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', name));
    const relOfType = (p, type) => Object.values(rels(p)).find((r) => r.type === type);

    const pres = xml('ppt/presentation.xml');
    if (!pres) throw new Error('Not a presentation');
    const sz = one(pres, 'sldSz');
    const W = +(sz && sz.getAttribute('cx')) || 9144000, H = +(sz && sz.getAttribute('cy')) || 6858000;
    const slidePaths = all(one(pres, 'sldIdLst'), 'sldId').map((e) => (rels('ppt/presentation.xml')[rid(e, 'id')] || {}).target).filter((p) => p && files[p]);

    // Images, decoded once per presentation
    const media = {};
    const mediaUrl = (p) => {
      if (p in media) return media[p];
      const ext = (p.split('.').pop() || '').toLowerCase();
      const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' }[ext];
      media[p] = mime && files[p] ? URL.createObjectURL(new Blob([files[p]], { type: mime })) : null;
      if (media[p]) urls.push(media[p]);
      return media[p];
    };

    // Theme colours, through the master's colour map
    const themeCache = {};
    const themeFor = (masterPath) => {
      if (themeCache[masterPath]) return themeCache[masterPath];
      const th = relOfType(masterPath, 'theme');
      const scheme = {};
      const cs = one(th && xml(th.target), 'clrScheme');
      if (cs) [...cs.children].forEach((c) => {
        const v = one(c, 'srgbClr'), sys = one(c, 'sysClr');
        scheme[c.localName] = '#' + ((v && v.getAttribute('val')) || (sys && sys.getAttribute('lastClr')) || '000000');
      });
      const map = {};
      const cm = one(xml(masterPath), 'clrMap');
      if (cm) [...cm.attributes].forEach((a) => { map[a.name] = a.value; });
      const majorFont = one(one(th && xml(th.target), 'majorFont'), 'latin');
      const minorFont = one(one(th && xml(th.target), 'minorFont'), 'latin');
      return (themeCache[masterPath] = { scheme, map, major: majorFont && majorFont.getAttribute('typeface'), minor: minorFont && minorFont.getAttribute('typeface') });
    };
    const colorOf = (fillParent, theme) => {
      const sf = fillParent && (fillParent.localName === 'solidFill' ? fillParent : kid(fillParent, 'solidFill'));
      return sf ? colorFromClr(sf.firstElementChild, theme) : null;
    };
    const colorFromClr = (c, theme) => {
      if (!c) return null;
      let hex = null;
      if (c.localName === 'srgbClr') hex = '#' + c.getAttribute('val');
      else if (c.localName === 'schemeClr') {
        const v = c.getAttribute('val');
        const key = { tx1: theme.map.tx1 || 'dk1', tx2: theme.map.tx2 || 'dk2', bg1: theme.map.bg1 || 'lt1', bg2: theme.map.bg2 || 'lt2' }[v] || v;
        hex = theme.scheme[key] || null;
      } else if (c.localName === 'sysClr') hex = '#' + (c.getAttribute('lastClr') || '000000');
      else if (c.localName === 'prstClr') hex = c.getAttribute('val');
      if (!hex) return null;
      const lum = kid(c, 'lumMod'), off = kid(c, 'lumOff'), alpha = kid(c, 'alpha');
      if ((lum || off) && /^#[0-9a-f]{6}$/i.test(hex)) {
        const m = lum ? +lum.getAttribute('val') / 100000 : 1, o = off ? +off.getAttribute('val') / 100000 : 0;
        hex = '#' + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * m + 255 * o))).toString(16).padStart(2, '0')).join('');
      }
      return alpha ? `color-mix(in srgb, ${hex} ${+alpha.getAttribute('val') / 1000}%, transparent)` : hex;
    };

    const phOf = (sp) => one(kid(sp, 'nvSpPr') || kid(sp, 'nvPicPr') || kid(sp, 'nvGraphicFramePr'), 'ph');
    const phType = (ph) => {
      const tp = ph.getAttribute('type');
      if (tp === 'ctrTitle') return 'title';
      if (tp === 'subTitle') return 'body';
      return tp || 'body';
    };
    const findPh = (doc, ph) => {
      if (!doc) return null;
      const idx = ph.getAttribute('idx'), tp = phType(ph);
      const sps = all(one(doc, 'spTree'), 'sp');
      return sps.find((x) => { const p = phOf(x); return p && idx != null && p.getAttribute('idx') === idx; })
        || sps.find((x) => { const p = phOf(x); return p && phType(p) === tp; }) || null;
    };
    // Position of a shape: spPr/xfrm (shapes, pictures), grpSpPr/xfrm (groups) or xfrm (tables)
    const xfrmOf = (el) => {
      if (!el) return null;
      const pr = kid(el, 'spPr') || kid(el, 'grpSpPr');
      return pr ? kid(pr, 'xfrm') : kid(el, 'xfrm');
    };
    const box = (x) => {
      if (!x) return null;
      const off = kid(x, 'off'), ext = kid(x, 'ext');
      return off && ext ? { x: +off.getAttribute('x'), y: +off.getAttribute('y'), w: +ext.getAttribute('cx'), h: +ext.getAttribute('cy') } : null;
    };
    const pct = (v, total) => (v / total * 100).toFixed(3) + '%';
    const fs = (hundredthsPt) => 'calc(' + (hundredthsPt / 100) + ' / ' + (W / 12700) + ' * 100cqw)';

    // Wingdings/Symbol bullet characters, by their code in the font
    const BULLET_GLYPHS = { 0x6c: '●', 0x6e: '■', 0x71: '❑', 0x75: '◆', 0x76: '❖', 0xa7: '▪', 0xa8: '•', 0xa4: '•', 0x9f: '•', 0xb7: '•', 0xd8: '➢', 0xe0: '➢', 0xfc: '✓', 0xf0: '➔', 0x77: '◆' };
    function bulletGlyph(ch, font) {
      const code = ch.codePointAt(0);
      const symbolic = /wingdings|symbol|webdings/i.test(font || '') || (code >= 0xf000 && code <= 0xf0ff);
      if (!symbolic) return ch;
      return BULLET_GLYPHS[code & 0xff] || '•';
    }

    // Paragraph properties are looked up in order: the paragraph, the shape's own list style,
    // the layout placeholder, the master placeholder, then the master's text styles.
    function styleChain(kind, lvl, ppr, lists, master) {
      const name = 'lvl' + (lvl + 1) + 'pPr';
      const chain = [ppr];
      lists.forEach((ls) => chain.push(kid(ls, name)));
      const st = one(master, kind === 'title' ? 'titleStyle' : kind === 'other' ? 'otherStyle' : 'bodyStyle');
      chain.push(st && kid(st, name));
      return chain.filter(Boolean);
    }
    const pick = (chain, fn) => { for (const el of chain) { const v = fn(el); if (v != null && v !== '') return v; } return null; };
    const DEFAULT_SZ = { title: [4400], body: [3200, 2800, 2400, 2000, 2000] };

    function textBody(sp, ctx, kind, phSources) {
      const tb = kid(sp, 'txBody');
      if (!tb) return null;
      const out = h('div', { class: 't-ppt-txt' });
      const bodies = [kid(tb, 'bodyPr')].concat((phSources || []).map((s) => one(s, 'bodyPr')));
      const anchor = pick(bodies, (b) => b.getAttribute('anchor')) || (kind === 'title' ? 'ctr' : 't');
      out.style.justifyContent = { t: 'flex-start', ctr: 'center', b: 'flex-end' }[anchor] || 'flex-start';
      // Shrink-to-fit, as PowerPoint saved it
      const fit = one(kid(tb, 'bodyPr'), 'normAutofit');
      const scale = fit && fit.getAttribute('fontScale') ? +fit.getAttribute('fontScale') / 100000 : 1;
      const lineCut = fit && fit.getAttribute('lnSpcReduction') ? +fit.getAttribute('lnSpcReduction') / 100000 : 0;
      if (lineCut) out.style.lineHeight = String(1.15 * (1 - lineCut));
      const lists = [kid(tb, 'lstStyle')].concat((phSources || []).map((s) => one(s, 'lstStyle')));
      const autonum = {};
      kids(tb, 'p').forEach((p) => {
        const ppr = kid(p, 'pPr');
        const lvl = +(ppr && ppr.getAttribute('lvl')) || 0;
        const chain = styleChain(kind, lvl, ppr, lists, ctx.master);
        const defs = chain.map((c) => kid(c, 'defRPr')).filter(Boolean);
        const algn = pick(chain, (c) => c.getAttribute('algn')) || 'l';
        const para = h('p', { class: 't-ppt-p' });
        para.style.textAlign = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[algn] || 'left';
        const marL = pick(chain, (c) => c.getAttribute('marL'));
        if (marL != null) para.style.marginLeft = pct(+marL, W).replace('%', 'cqw');
        else if (lvl) para.style.marginLeft = (lvl * 4) + 'cqw';
        const baseSz = +pick(defs, (d) => d.getAttribute('sz')) || (DEFAULT_SZ[kind] ? DEFAULT_SZ[kind][Math.min(lvl, DEFAULT_SZ[kind].length - 1)] : 1800);
        const baseBold = pick(defs, (d) => d.getAttribute('b')) === '1';
        const baseColor = pick(defs, (d) => colorOf(d, ctx.theme));
        let firstSz = 0;
        [...p.children].forEach((r) => {
          if (r.localName === 'br') { para.append(h('br')); return; }
          if (r.localName !== 'r' && r.localName !== 'fld') return;
          const rp = kid(r, 'rPr');
          // Symbol-font characters typed into the text (private-use codes) become their look-alikes
          const span = h('span', null, ((kid(r, 't') || {}).textContent || '').replace(/[\uf000-\uf0ff]/g, (c) => bulletGlyph(c)));
          const size = (+(rp && rp.getAttribute('sz')) || baseSz) * scale;
          if (!firstSz) firstSz = size;
          span.style.fontSize = fs(size);
          const b = rp && rp.getAttribute('b');
          if (b != null ? b === '1' : baseBold) span.style.fontWeight = '700';
          if (rp && rp.getAttribute('i') === '1') span.style.fontStyle = 'italic';
          if (rp && rp.getAttribute('u') && rp.getAttribute('u') !== 'none') span.style.textDecoration = 'underline';
          const col = colorOf(rp, ctx.theme) || baseColor;
          if (col) span.style.color = col;
          const latin = rp && kid(rp, 'latin');
          const face = latin && latin.getAttribute('typeface');
          if (face && !/^\+/.test(face)) span.style.fontFamily = `"${face}", ${kind === 'title' ? 'var(--ppt-major)' : 'var(--ppt-minor)'}`;
          para.append(span);
        });
        // Line height and gaps follow the paragraph's own text size
        para.style.fontSize = fs(firstSz || baseSz * scale);
        if (!para.textContent.trim()) para.append('\u00a0');
        else {
          const bu = pick(chain, (c) => [...c.children].find((x) => /^bu(None|Char|AutoNum|Blip)$/.test(x.localName)) || null);
          let mark = null;
          if (bu && bu.localName === 'buChar') mark = bulletGlyph(bu.getAttribute('char') || '•', pick(chain, (c) => { const f = kid(c, 'buFont'); return f && f.getAttribute('typeface'); }));
          else if (bu && bu.localName === 'buAutoNum') { autonum[lvl] = (autonum[lvl] || 0) + 1; mark = autonum[lvl] + '.'; }
          else if (bu && bu.localName === 'buBlip') mark = '•';
          if (mark) {
            const pctSize = pick(chain, (c) => { const z = kid(c, 'buSzPct'); return z && z.getAttribute('val'); });
            const buCol = pick(chain, (c) => colorOf(kid(c, 'buClr'), ctx.theme));
            para.classList.add('bu');
            para.prepend(h('span', { class: 't-ppt-bu', style: {
              fontSize: pctSize ? (+pctSize / 1000) + '%' : null, color: buCol || null } }, mark));
          }
        }
        out.append(para);
      });
      return out;
    }

    function place(el, b, tf) {
      if (!b) return false;
      const r = tf(b);
      Object.assign(el.style, { left: pct(r.x, W), top: pct(r.y, H), width: pct(r.w, W), height: pct(r.h, H) });
      return true;
    }

    function drawTree(tree, ctx, out, tf, skipPh) {
      [...(tree ? tree.children : [])].forEach((el) => {
        const name = el.localName;
        if (name === 'grpSp') {
          const x = xfrmOf(el);
          const off = x && kid(x, 'off'), ext = x && kid(x, 'ext'), co = x && kid(x, 'chOff'), ce = x && kid(x, 'chExt');
          let sub = tf;
          if (off && ext && co && ce && +ce.getAttribute('cx') && +ce.getAttribute('cy')) {
            const sx = +ext.getAttribute('cx') / +ce.getAttribute('cx'), sy = +ext.getAttribute('cy') / +ce.getAttribute('cy');
            sub = (b) => tf({ x: +off.getAttribute('x') + (b.x - +co.getAttribute('x')) * sx, y: +off.getAttribute('y') + (b.y - +co.getAttribute('y')) * sy, w: b.w * sx, h: b.h * sy });
          }
          drawTree(el, ctx, out, sub, skipPh);
          return;
        }
        const ph = phOf(el);
        if (ph && skipPh) return;
        if (name === 'sp' || name === 'cxnSp') {
          let x = xfrmOf(el);
          const kind = ph ? phType(ph) : 'other';
          let phSources = null;
          if (ph) {
            if (/^(dt|ftr|sldNum)$/.test(ph.getAttribute('type') || '')) return;
            const lay = findPh(ctx.layout, ph), mas = findPh(ctx.masterDoc, ph);
            if (!box(x)) x = (lay && xfrmOf(lay)) || (mas && xfrmOf(mas));
            phSources = [lay, mas].filter(Boolean);
          }
          const d = h('div', { class: 't-ppt-el' });
          if (!place(d, box(x), tf)) return;
          const spPr = kid(el, 'spPr');
          // Fills and outlines only for shapes a box can draw; other geometry keeps just its text
          const geom = kid(spPr, 'prstGeom');
          const shape = geom ? geom.getAttribute('prst') : kid(spPr, 'custGeom') ? 'custom' : 'rect';
          const drawable = /^(rect|roundRect|ellipse|line|straightConnector1|snip1Rect|flowChartProcess|flowChartAlternateProcess)$/.test(shape);
          const fill = drawable ? colorOf(spPr, ctx.theme) : null;
          if (fill) d.style.background = fill;
          const ln = kid(spPr, 'ln');
          const lc = drawable && ln && !kid(ln, 'noFill') && colorOf(ln, ctx.theme);
          if (lc) d.style.border = `max(1px, calc(${(+ln.getAttribute('w') || 12700) / 12700} / ${W / 12700} * 100cqw)) solid ${lc}`;
          if (shape === 'roundRect' || shape === 'flowChartAlternateProcess') d.style.borderRadius = '8%';
          if (shape === 'ellipse') d.style.borderRadius = '50%';
          if (name === 'cxnSp') { d.style.borderWidth = '0'; d.style.borderTop = lc ? `1px solid ${lc}` : ''; d.style.height = '0'; }
          const txt = textBody(el, ctx, kind, phSources);
          if (txt) d.append(txt);
          if (txt || fill || lc) out.append(d);
        } else if (name === 'pic') {
          const blip = one(el, 'blip');
          const rel = blip && rels(ctx.path)[rid(blip, 'embed')];
          const u = rel && mediaUrl(rel.target);
          if (!u) return;
          const img = h('img', { class: 't-ppt-el t-ppt-img', src: u, alt: '', loading: 'lazy', decoding: 'async' });
          if (place(img, box(xfrmOf(el)), tf)) out.append(img);
        } else if (name === 'graphicFrame') {
          const tbl = one(el, 'tbl');
          if (!tbl) return;
          const d = h('div', { class: 't-ppt-el' });
          if (!place(d, box(kid(el, 'xfrm')), tf)) return;
          const table = h('table', { class: 't-ppt-tbl' });
          kids(tbl, 'tr').forEach((tr) => {
            const row = h('tr');
            kids(tr, 'tc').forEach((tc) => {
              if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') return;
              const cell = h('td', { colspan: tc.getAttribute('gridSpan') || null, rowspan: tc.getAttribute('rowSpan') || null });
              const tcPr = kid(tc, 'tcPr');
              const bg = colorOf(tcPr, ctx.theme);
              if (bg) cell.style.background = bg;
              const tx = textBody(tc, ctx, 'other', null);
              if (tx) cell.append(tx);
              row.append(cell);
            });
            table.append(row);
          });
          d.append(table);
          out.append(d);
        }
      });
    }

    function background(docs, theme) {
      for (const [doc, path] of docs) {
        const bg = one(doc, 'bg');
        if (!bg) continue;
        const pr = kid(bg, 'bgPr');
        if (pr) {
          const blip = one(pr, 'blip');
          const rel = blip && rels(path)[rid(blip, 'embed')];
          const u = rel && mediaUrl(rel.target);
          if (u) return { image: u };
          const c = colorOf(pr, theme);
          if (c) return { color: c };
        }
        const ref = kid(bg, 'bgRef');
        const c = ref && colorFromClr(ref.firstElementChild, theme);
        if (c) return { color: c };
      }
      return { color: '#ffffff' };
    }

    if (!alive()) return;
    const list = h('div', { class: 't-ppt' });
    body.replaceChildren(h('p', { class: 't-hint t-ppt-note' }, t('pptNote')), list);
    const ident = (b) => b;
    for (let i = 0; i < slidePaths.length; i++) {
      if (!alive()) return;
      const path = slidePaths[i];
      const doc = xml(path);
      const layRel = relOfType(path, 'slideLayout');
      const layoutPath = layRel && layRel.target;
      const layout = layoutPath && xml(layoutPath);
      const masRel = layoutPath && relOfType(layoutPath, 'slideMaster');
      const masterPath = masRel && masRel.target;
      const masterDoc = masterPath && xml(masterPath);
      const theme = masterPath ? themeFor(masterPath) : { scheme: {}, map: {} };
      const ctx = { path, layout, masterDoc, master: masterDoc, theme };
      const slide = h('div', { class: 't-ppt-slide', role: 'img', 'aria-label': t('slideN', { n: i + 1 }), style: { aspectRatio: W + ' / ' + H } });
      slide.style.setProperty('--ppt-major', `"${theme.major || 'Calibri'}", Carlito, Arial, sans-serif`);
      slide.style.setProperty('--ppt-minor', `"${theme.minor || 'Calibri'}", Carlito, Arial, sans-serif`);
      const bg = background([[doc, path], [layout, layoutPath], [masterDoc, masterPath]], theme);
      if (bg.image) { slide.style.backgroundImage = `url("${bg.image}")`; slide.style.backgroundSize = '100% 100%'; } else slide.style.background = bg.color;
      // Decorations from the master and layout (logos, bars), then the slide itself
      const showMaster = !doc || (one(doc, 'sld') || doc.documentElement).getAttribute('showMasterSp') !== '0';
      if (showMaster && masterDoc && (!layout || layout.documentElement.getAttribute('showMasterSp') !== '0')) drawTree(one(masterDoc, 'spTree'), Object.assign({}, ctx, { path: masterPath }), slide, ident, true);
      if (showMaster && layout) drawTree(one(layout, 'spTree'), Object.assign({}, ctx, { path: layoutPath }), slide, ident, true);
      drawTree(one(doc, 'spTree'), ctx, slide, ident, false);
      list.append(h('figure', { class: 't-ppt-fig' }, slide, h('figcaption', null, i + 1 + ' / ' + slidePaths.length)));
      if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
    }
  }



  /* ------------------------------------------------------------------ *
   * Offline course pack: one .html file with the course's sections,
   * notes, exercises and files, plus a PDF reader. It needs no internet
   * (the dashboard itself can't run offline, so this is a separate page).
   * ------------------------------------------------------------------ */
  const PACK_MAX_FILE = 80 * 1024 * 1024;
  const packs = cleanMap(store.get('packs', {}), isObj); // courseId -> { t, ids: [cmid] }
  const packOff = ['offTitle', 'offSaved', 'offFilter', 'offNotes', 'offOnline', 'offOpen', 'offSave', 'offBack', 'offNoView', 'offTooBig',
    'offMissing', 'offPage', 'offLoading', 'offTicks', 'offEmpty', 'offFiles', 'exPage', 'link', 'folder', 'page', 'forum', 'assign', 'quiz', 'workshop', 'file'];
  const packFileIds = (data) => data.sections.filter((s) => !s.unavailable).flatMap((s) => s.items)
    .filter((it) => it.mod === 'resource' || it.mod === 'folder').map((it) => it.id);
  const packNewCount = (id, data) => { const p = packs[id]; if (!p) return 0; const had = new Set(p.ids); return packFileIds(data).filter((x) => !had.has(x)).length; };
  function b64(bytes) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).slice(String(fr.result).indexOf(',') + 1));
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(new Blob([bytes]));
    });
  }
  const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    txt: 'text/plain', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', doc: 'application/msword', ppt: 'application/vnd.ms-powerpoint', xls: 'application/vnd.ms-excel', zip: 'application/zip' };

  async function buildPack(id, data, c) {
    const p = progressToast(t('packListing'));
    try {
      const secs = data.sections.filter((s) => !s.unavailable);
      const owners = secs.flatMap((s) => s.items).filter((it) => it.mod === 'resource' || it.mod === 'folder');
      const listed = await pool(owners, 3, (it) => resolveItem(it, ''));
      const jobs = [];
      listed.forEach((r, i) => (Array.isArray(r) ? r : []).forEach((e) => jobs.push({ owner: owners[i].id, e })));
      // Files go into the page one by one, as small Blobs, so a big course never sits in memory as one string
      const parts = [];
      let failed = 0, n = 0;
      await pool(jobs, 3, async (j) => {
        try {
          const f = await fetchFile(j.e);
          const name = (j.e.name || f.path.split('/').pop() || 'file').split('/').pop();
          if (f.data.length > PACK_MAX_FILE) { j.meta = { name, size: f.data.length, st: 'big', url: f.url }; return; }
          const ext = (name.split('.').pop() || '').toLowerCase();
          const fid = 'f' + (n++);
          j.meta = { id: fid, name, size: f.data.length, mime: MIME[ext] || 'application/octet-stream', st: 'ok' };
          parts.push(new Blob(['<script type="text/plain" id="' + fid + '">', await b64(f.data), '</script>\n']));
        } catch (e) { failed++; j.meta = { name: j.e.name || (j.e.item && j.e.item.name) || '', st: 'missing' }; }
      }, (d, total) => p.set(t('packReading', { a: d, b: total }), d / Math.max(1, total)));
      p.set(t('packBuilding'), 1);
      const filesOf = {};
      jobs.forEach((j) => { (filesOf[j.owner] = filesOf[j.owner] || []).push(j.meta); });
      const strings = {};
      packOff.forEach((k) => { strings[k] = t(k); });
      const packEx = {};
      const pack = {
        v: 1, lang: LANG, s: strings, accent: settings.accent || '#9AA8FF', saved: NOW(),
        course: { id, name: courseName(c), full: tidy(c.fullname || data.title || ''), url: ROOT + '/course/view.php?id=' + id },
        notes: notes[id] || '', exDone: packEx,
        sections: secs.map((s) => ({ name: tidy(s.name), items: s.items.map((it) => {
          const o = { id: it.id, mod: it.mod, name: it.name || '', ftype: it.ftype || '' };
          if (it.text) o.text = it.text;
          if (it.desc) o.desc = it.desc;
          if (it.ex) o.ex = it.ex;
          if (it.url && it.mod !== 'label') o.url = it.url;
          if (filesOf[it.id]) o.files = filesOf[it.id];
          if (itemNotes[it.id] && itemNotes[it.id].x) o.note = itemNotes[it.id].x;
          if (exDone[it.id]) packEx[it.id] = exDone[it.id];
          return o;
        }) })),
      };
      // Libraries as base64, so no "</script>" inside them can end the tag early
      const lib = async (name) => b64(new TextEncoder().encode(GM_getResourceText(name) || ''));
      const json = JSON.stringify(pack).replace(/</g, '\\u003c');
      const esc = (x) => String(x).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
      const blob = new Blob([
        '<!DOCTYPE html>\n<html lang="', esc(pack.lang), '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
        '<meta name="color-scheme" content="dark"><title>', esc(pack.course.name), ' · ', esc(t('offTitle')), '</title><style>', PACK_CSS, '</style></head>\n<body><div id="app"></div>\n',
        '<script type="application/json" id="pack-data">', json, '</script>\n',
        '<script type="text/plain" id="lib-pdf">', await lib('pdfjs'), '</script>\n',
        '<script type="text/plain" id="lib-pdfw">', await lib('pdfworker'), '</script>\n',
        ...parts,
        '<script>', kaIntl.toString(), '\n(', packMain.toString(), ')();</script>\n</body></html>\n',
      ], { type: 'text/html' });
      const d0 = new Date();
      const day = d0.getFullYear() + '-' + String(d0.getMonth() + 1).padStart(2, '0') + '-' + String(d0.getDate()).padStart(2, '0');
      saveBlob(blob, safeName(courseName(c)) + ' (' + t('offTitle') + ' ' + day + ').html');
      packs[id] = { t: NOW(), ids: packFileIds(data) };
      store.set('packs', packs);
      p.done(failed ? t('packSome', { n: failed }) : t('packDone'));
    } catch (e) {
      console.warn('[tsu] offline copy failed', e);
      p.done(t('packFail'));
    }
  }

  function packDialog(anchor, id, data, c) {
    const old = document.querySelector('.t-pop');
    if (old) { old.remove(); return; }
    const p = packs[id];
    const fresh = packNewCount(id, data);
    const pop = h('div', { class: 't-pop t-pack-pop', role: 'dialog', 'aria-label': t('packTitle') },
      h('h3', { class: 't-h3' }, t('packTitle')),
      h('p', null, t('packWhat')),
      h('p', { class: 't-muted' }, t('packSize'), ' ', /Android/i.test(navigator.userAgent) ? t('packAndroid') : ''),
      p ? h('p', { class: 't-muted' }, t('packLast', { t: fmtRel(p.t) }), fresh ? h('b', { class: 't-pack-new' }, ' ' + t('packNew', { n: fresh })) : null) : null,
      h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '16px' } },
        h('button', { class: 't-btn primary', onclick: () => { pop.remove(); buildPack(id, data, c); } }, icon('download'), t('packGo'))));
    const rect = anchor.getBoundingClientRect();
    pop.style.top = (rect.bottom + window.scrollY + 8) + 'px';
    pop.style.left = Math.max(12, Math.min(rect.left + window.scrollX - 120, window.innerWidth - 372)) + 'px';
    document.getElementById('tsu').appendChild(pop);
    setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', off); } }), 0);
  }

  const PACK_CSS = `
:root{--bg:#14161c;--panel:#1b1e26;--raise:#232733;--line:#2c313d;--text:#e9ebf0;--muted:#a3a9b6;--faint:#8b91a0;--acc:#9AA8FF;color-scheme:dark}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Georgian",sans-serif}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
a{color:var(--acc)}
.wrap{max-width:860px;margin:0 auto;padding:32px 20px 80px}
.head h1{font-size:28px;line-height:1.2;margin:0 0 6px;letter-spacing:-.01em}
.head p{margin:0;color:var(--muted);font-size:14px}
.filter{display:block;width:100%;margin:24px 0 8px;height:44px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:var(--text);padding:0 14px;font:inherit}
.notes{margin:24px 0 0;padding:16px 18px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}
.notes h2,.sec h2{font-size:13px;font-weight:600;color:var(--muted);margin:0 0 8px}
.notes pre{margin:0;white-space:pre-wrap;font:inherit;color:var(--text)}
.sec{margin-top:32px}
.row{display:flex;gap:12px;align-items:flex-start;padding:12px 4px;border-top:1px solid var(--line)}
.row:first-of-type{border-top:0}
.badge{flex:none;min-width:40px;height:22px;padding:0 6px;border-radius:6px;font-size:11px;font-weight:700;display:grid;place-items:center;background:color-mix(in srgb,var(--tc) 16%,transparent);color:var(--tc)}
.main{flex:1;min-width:0}
.title{display:block;font-weight:500;overflow-wrap:anywhere}
button.title{text-align:left;padding:0}
button.title:hover{text-decoration:underline}
.sub{display:block;color:var(--muted);font-size:13px;white-space:pre-line;margin-top:2px}
.label{white-space:pre-line;color:var(--muted);font-size:14px;padding:10px 4px;border-top:1px solid var(--line)}
.files{display:flex;flex-direction:column;gap:2px;margin-top:6px}
.files button{text-align:left;color:var(--acc);font-size:14px;padding:2px 0}
.dim{color:var(--faint);font-size:13px}
.note{display:block;margin-top:6px;padding:8px 10px;border-left:2px solid var(--acc);background:var(--panel);border-radius:0 8px 8px 0;font-size:13px;white-space:normal}
.ex{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px}
.ex .pg{font-size:12px;color:var(--muted);margin-right:2px}
.ex button{min-width:34px;height:30px;padding:0 8px;border-radius:8px;box-shadow:inset 0 0 0 1px var(--line);font-size:13px;font-variant-numeric:tabular-nums}
.ex button[aria-pressed=true]{background:var(--acc);color:#111;box-shadow:none;text-decoration:line-through}
.vtext{margin:0;padding:20px;font:13px/1.55 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text)}
.md h3,.md h4{margin:12px 0 4px;font-size:15px}.md p{margin:0 0 8px}.md ul{margin:0 0 8px;padding-left:20px}.md li.ck{list-style:none;margin-left:-18px}
.viewer{position:fixed;inset:0;background:var(--bg);display:flex;flex-direction:column;z-index:10}
.vbar{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--line);background:var(--panel)}
.vbar b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.vbar button{height:36px;min-width:36px;padding:0 10px;border-radius:8px}
.vbar button:hover{background:var(--raise)}
.vbar .pgn{color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
.vbody{flex:1;min-height:0;overflow:auto}
.pages{display:flex;flex-direction:column;align-items:safe center;gap:12px;padding:12px}
.slot{background:#fff;box-shadow:0 6px 18px rgba(0,0,0,.4);max-width:none}
.slot canvas{display:block;width:100%;height:100%}
.vimg{display:grid;place-items:center;padding:16px}.vimg img{max-width:100%}
.msg{padding:32px 20px;color:var(--muted);max-width:560px}
.save{display:inline-flex;align-items:center;height:40px;padding:0 16px;border-radius:10px;background:var(--acc);color:#111;font-weight:600;margin-top:12px}
iframe.pdf{flex:1;border:0;width:100%;background:#fff}
`;

  /* The pack's own script. It runs inside the saved file, so it uses nothing from the dashboard. */
  function packMain() {
    const D = JSON.parse(document.getElementById('pack-data').textContent);
    const T = (k, v) => (D.s[k] || k).replace(/\{(\w+)\}/g, (_, x) => (v && v[x] != null ? v[x] : ''));
    document.documentElement.style.setProperty('--acc', D.accent);
    const h = (tag, attrs, ...kids) => {
      const el = document.createElement(tag);
      Object.entries(attrs || {}).forEach(([k, v]) => {
        if (v == null || v === false) return;
        if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'style') Object.assign(el.style, v);
        else el.setAttribute(k, v === true ? '' : v);
      });
      kids.flat(Infinity).forEach((x) => { if (x != null && x !== false) el.append(x instanceof Node ? x : String(x)); });
      return el;
    };
    const norm = (x) => (x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    const bytesOf = async (id) => {
      const b = document.getElementById(id).textContent;
      try { return new Uint8Array(await (await fetch('data:application/octet-stream;base64,' + b)).arrayBuffer()); } catch (e) {
        const s = atob(b); const out = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
        return out;
      }
    };
    // Exercise ticks start from the dashboard's and then live in this file's storage
    const exKey = 'tsu-pack-ex-' + D.course.id + '-' + D.saved;
    let ex = D.exDone;
    try { const saved = JSON.parse(localStorage.getItem(exKey) || 'null'); if (saved && saved.saved === D.saved) ex = saved.ex; } catch (e) { /* storage may be off for local files */ }
    const saveEx = () => { try { localStorage.setItem(exKey, JSON.stringify({ saved: D.saved, ex })); } catch (e) { /* ignore */ } };

    const TYPE = { pdf: ['PDF', '#EE8B8B'], powerpoint: ['PPT', '#E8A56B'], document: ['DOC', '#7CA8F0'], spreadsheet: ['XLS', '#7FC79A'], archive: ['ZIP', '#C3A3F0'],
      image: ['IMG', '#7CC4E8'], video: ['VID', '#EE9AB0'], audio: ['AUD', '#EE9AB0'], text: ['TXT', '#A0A6B3'] };
    const MODS = { url: ['URL', '#7CC4E8', 'link'], folder: ['DIR', '#E8B86B', 'folder'], page: ['PAGE', '#A0A6B3', 'page'], forum: ['FRM', '#8FC9A3', 'forum'],
      assign: ['TASK', '#E89A7A', 'assign'], quiz: ['QUIZ', '#C3A3F0', 'quiz'], workshop: ['WKS', '#E89A7A', 'workshop'] };
    const badge = (it) => {
      const [label, color] = it.mod === 'resource' ? (TYPE[it.ftype] || ['FILE', '#A0A6B3']) : (MODS[it.mod] || [it.mod.slice(0, 4).toUpperCase(), '#A0A6B3']);
      const b = h('span', { class: 'badge' }, label);
      b.style.setProperty('--tc', color);
      return b;
    };

    let pdfP = null;
    const pdfjs = () => {
      if (!pdfP) {
        pdfP = (async () => {
          const lib = await import(URL.createObjectURL(new Blob([await bytesOf('lib-pdf')], { type: 'text/javascript' })));
          lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([await bytesOf('lib-pdfw')], { type: 'text/javascript' }));
          return lib;
        })();
        pdfP.catch(() => { pdfP = null; });
      }
      return pdfP;
    };

    function openFile(f) {
      const body = h('div', { class: 'vbody' }, h('p', { class: 'msg' }, T('offLoading')));
      const pg = h('span', { class: 'pgn' });
      const zoomBtns = h('span', { hidden: true }, h('button', { 'aria-label': '−', onclick: () => zoom(-1) }, '−'), h('button', { 'aria-label': '+', onclick: () => zoom(1) }, '+'));
      let url = null, zoom = () => {}, cleanup = () => {};
      const close = () => { cleanup(); if (url) URL.revokeObjectURL(url); v.remove(); document.removeEventListener('keydown', esc); };
      const esc = (e) => { if (e.key === 'Escape') close(); };
      const saveBtn = h('button', { onclick: () => save() }, '⤓ ', T('offSave'));
      const v = h('div', { class: 'viewer', role: 'dialog', 'aria-label': f.name },
        h('div', { class: 'vbar' }, h('button', { onclick: close, 'aria-label': T('offBack') }, '←'), h('b', null, f.name), pg, zoomBtns, saveBtn), body);
      document.body.append(v);
      document.addEventListener('keydown', esc);
      let bytes = null;
      const save = () => {
        if (!bytes) return;
        const a = h('a', { href: url || (url = URL.createObjectURL(new Blob([bytes], { type: f.mime }))), download: f.name });
        document.body.append(a); a.click(); a.remove();
      };
      (async () => {
        bytes = await bytesOf(f.id);
        if (/^image\//.test(f.mime)) {
          url = URL.createObjectURL(new Blob([bytes], { type: f.mime }));
          body.replaceChildren(h('div', { class: 'vimg' }, h('img', { src: url, alt: f.name })));
        } else if (f.mime === 'application/pdf') {
          try { await showPdf(); } catch (e) {
            // No pdf.js here: try the browser's own PDF viewer
            url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            body.replaceWith(h('iframe', { class: 'pdf', src: url, title: f.name }));
          }
        } else if (/^text\//.test(f.mime) || /\.(txt|md|csv|log|json|xml|py|js|java|c|cpp|h|cs|html|css|sql)$/i.test(f.name)) {
          const enc = bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le' : bytes[0] === 0xFE && bytes[1] === 0xFF ? 'utf-16be' : 'utf-8';
          body.replaceChildren(h('pre', { class: 'vtext' }, new TextDecoder(enc).decode(bytes.slice(0, 400000))));
        } else {
          body.replaceChildren(h('div', { class: 'msg' }, h('p', null, T('offNoView')), h('button', { class: 'save', onclick: save }, T('offSave'))));
        }
      })();

      async function showPdf() {
        const lib = await pdfjs();
        const task = lib.getDocument({ data: bytes.slice(), isEvalSupported: false });
        const doc = await task.promise;
        cleanup = () => task.destroy();
        const pages = h('div', { class: 'pages' });
        body.replaceChildren(pages);
        zoomBtns.hidden = false;
        let z = 1;
        const first = (await doc.getPage(1)).getViewport({ scale: 1 });
        const slots = [];
        const width = () => Math.min(body.clientWidth - 24, 1000) * z;
        for (let i = 1; i <= doc.numPages; i++) {
          const s = h('div', { class: 'slot', 'data-n': i });
          s.style.width = width() + 'px';
          s.style.aspectRatio = first.width + ' / ' + first.height;
          slots.push(s);
          pages.append(s);
        }
        const drawn = new Map();
        const draw = async (s) => {
          const n = +s.dataset.n;
          if (drawn.has(n)) return;
          drawn.set(n, true);
          const page = await doc.getPage(n);
          const vp0 = page.getViewport({ scale: 1 });
          s.style.aspectRatio = vp0.width + ' / ' + vp0.height;
          const w = width(), dpr = Math.min(window.devicePixelRatio || 1, 2);
          const vp = page.getViewport({ scale: (w / vp0.width) * dpr });
          const cv = h('canvas', { width: Math.floor(vp.width), height: Math.floor(vp.height) });
          await page.render({ canvasContext: cv.getContext('2d'), viewport: vp, canvas: cv }).promise.catch(() => {});
          if (drawn.get(n)) s.replaceChildren(cv);
        };
        const io = new IntersectionObserver((es) => es.forEach((e) => {
          if (e.isIntersecting) draw(e.target);
          else if (drawn.has(+e.target.dataset.n)) { drawn.delete(+e.target.dataset.n); e.target.replaceChildren(); }
        }), { root: body, rootMargin: '1500px 0px' });
        slots.forEach((s) => io.observe(s));
        const upd = () => {
          const top = body.getBoundingClientRect().top + body.clientHeight / 3;
          const cur = slots.find((s) => s.getBoundingClientRect().bottom > top) || slots[0];
          pg.textContent = T('offPage', { a: cur.dataset.n, b: doc.numPages });
        };
        body.addEventListener('scroll', upd, { passive: true });
        upd();
        zoom = (d) => {
          const keep = body.scrollTop / Math.max(1, body.scrollHeight);
          z = Math.max(0.5, Math.min(3, z + d * 0.25));
          drawn.clear();
          slots.forEach((s) => { s.style.width = width() + 'px'; s.replaceChildren(); io.unobserve(s); io.observe(s); });
          body.scrollTop = keep * body.scrollHeight;
        };
      }
    }

    // Course page
    const app = document.getElementById('app');
    const savedOn = new Date(D.saved * 1000);
    const savedAt = D.lang === 'ka' && !Intl.DateTimeFormat.supportedLocalesOf('ka').length ? kaIntl('DateTimeFormat').format(savedOn) : savedOn.toLocaleString(D.lang);
    const list = h('div');
    const filter = h('input', { class: 'filter', type: 'search', placeholder: T('offFilter'), 'aria-label': T('offFilter') });
    const total = D.sections.reduce((n, s) => n + s.items.reduce((m, it) => m + (it.files ? it.files.filter((f) => f.st === 'ok').length : 0), 0), 0);
    app.append(h('div', { class: 'wrap' },
      h('div', { class: 'head' }, h('h1', null, D.course.name),
        h('p', null, T('offTitle'), '. ', T('offSaved', { d: savedAt }), '. ', T('offFiles', { n: total }), '. ',
          h('a', { href: D.course.url }, D.course.full || D.course.name))),
      D.notes ? h('section', { class: 'notes' }, h('h2', null, T('offNotes')), md(D.notes)) : null,
      filter, list));

    // Notes are light Markdown: headings, lists, checkboxes, bold and italics
    function md(text) {
      const inline = (line) => {
        const out = []; const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g; let last = 0, m;
        while ((m = re.exec(line))) { out.push(line.slice(last, m.index)); out.push(m[0].startsWith('**') ? h('strong', null, m[0].slice(2, -2)) : h('em', null, m[0].slice(1, -1))); last = re.lastIndex; }
        out.push(line.slice(last)); return out;
      };
      const box = h('div', { class: 'md' }); let ul = null;
      String(text).split('\n').forEach((line) => {
        const head = /^(#{1,3})\s+(.*)$/.exec(line), ck = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line), li = /^\s*[-*]\s+(.*)$/.exec(line);
        if (ck || li) { if (!ul) { ul = h('ul'); box.append(ul); } ul.append(ck ? h('li', { class: 'ck' }, ck[1].trim() ? '☑ ' : '☐ ', ...inline(ck[2])) : h('li', null, ...inline(li[1]))); return; }
        ul = null;
        if (head) box.append(h(head[1].length === 1 ? 'h3' : 'h4', null, ...inline(head[2])));
        else if (line.trim()) box.append(h('p', null, ...inline(line)));
      });
      return box;
    }
    const fileList = (it) => h('div', { class: 'files' }, it.files.map((f) => (f.st === 'ok'
      ? h('button', { onclick: () => openFile(f) }, f.name, h('span', { class: 'dim' }, ' · ' + fmtSize(f.size)))
      : h('span', { class: 'dim' }, f.name ? f.name + ': ' : '', f.st === 'big' ? T('offTooBig') : T('offMissing')))));
    const exChips = (it) => h('div', { class: 'ex' }, it.ex.map((x) => [
      x.p ? h('span', { class: 'pg' }, T('exPage', { n: x.p })) : null,
      x.n.map((n) => {
        const key = x.p + ':' + n;
        const on = (ex[it.id] || []).includes(key);
        return h('button', { 'aria-pressed': on ? 'true' : 'false', title: T('offTicks'), onclick: (e) => {
          const set = new Set(ex[it.id] || []);
          const now = !set.has(key);
          now ? set.add(key) : set.delete(key);
          ex = Object.assign({}, ex, { [it.id]: [...set] });
          e.currentTarget.setAttribute('aria-pressed', now ? 'true' : 'false');
          saveEx();
        } }, n);
      }),
    ]));
    const row = (it) => {
      if (it.mod === 'label') return it.text ? h('div', { class: 'label' }, it.text) : null;
      const single = it.mod === 'resource' && it.files && it.files.length === 1 && it.files[0].st === 'ok';
      const kind = MODS[it.mod] ? T(MODS[it.mod][2]) : '';
      return h('div', { class: 'row' }, badge(it), h('div', { class: 'main' },
        single ? h('button', { class: 'title', onclick: () => openFile(it.files[0]) }, it.name)
          : it.url && !it.files ? h('a', { class: 'title', href: it.url, target: '_blank', rel: 'noopener' }, it.name) : h('span', { class: 'title' }, it.name),
        it.desc && !it.ex ? h('span', { class: 'sub' }, it.desc) : null,
        it.ex ? exChips(it) : null,
        it.files && !single ? fileList(it) : null,
        !it.files && it.mod !== 'resource' ? h('span', { class: 'dim' }, kind ? kind + ' · ' : '', T('offOnline')) : null,
        it.note ? h('div', { class: 'note' }, md(it.note)) : null));
    };
    const draw = () => {
      const q = norm(filter.value.trim());
      const match = (it) => !q || norm([it.name, it.text, it.desc, it.note, ...(it.files || []).map((f) => f.name)].join(' ')).includes(q);
      const secs = D.sections.map((s) => ({ s, items: s.items.filter(match) })).filter((x) => x.items.length || (!q && x.s.name));
      list.replaceChildren(...(secs.length ? secs.map(({ s, items }) => h('section', { class: 'sec' }, h('h2', null, s.name), items.map(row)))
        : [h('p', { class: 'dim', style: { marginTop: '24px' } }, T('offEmpty'))]));
    };
    filter.addEventListener('input', draw);
    draw();
  }

  /* ------------------------------------------------------------------ *
   * Search inside files. Text of course PDFs, slides and Word files is
   * read once and kept in IndexedDB on this site (it can be tens of MB).
   * ------------------------------------------------------------------ */
  const FS_MAX_BYTES = 80 * 1024 * 1024, FS_MAX_CHARS = 4000000, FS_MAX_PAGES = 2000;
  let fsDbP = null;
  function fsDb() {
    if (!fsDbP) {
      fsDbP = new Promise((res, rej) => {
        const r = indexedDB.open('tsu-files', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'k' });
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      fsDbP.catch(() => { fsDbP = null; });
    }
    return fsDbP;
  }
  async function fsTx(mode, fn) {
    const db = await fsDb();
    return new Promise((res, rej) => {
      const tx = db.transaction('files', mode);
      const r = fn(tx.objectStore('files'));
      tx.oncomplete = () => res(r ? r.result : undefined);
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  }
  let fsMem = null; // Map key -> record, loaded once per page
  async function fsLoad() {
    if (!fsMem) fsMem = new Map(((await fsTx('readonly', (st) => st.getAll())) || []).map((r) => [r.k, r]));
    return fsMem;
  }
  async function fsPut(rec) { await fsTx('readwrite', (st) => st.put(rec)); if (fsMem) fsMem.set(rec.k, rec); }
  async function fsDel(k) { await fsTx('readwrite', (st) => st.delete(k)); if (fsMem) fsMem.delete(k); }
  async function fsClear() { fsMem = null; await fsTx('readwrite', (st) => st.clear()); }

  let pdfLibP = null;
  function loadPdfJs() {
    if (!pdfLibP) {
      pdfLibP = (async () => {
        const src = GM_getResourceText('pdfjs'), wsrc = GM_getResourceText('pdfworker');
        if (!src || !wsrc) throw new Error('Missing library pdfjs');
        const lib = await import(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
        // pdf.js starts its own module worker from this, or reads in the page if workers are blocked
        lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([wsrc], { type: 'text/javascript' }));
        return lib;
      })();
      pdfLibP.catch(() => { pdfLibP = null; });
    }
    return pdfLibP;
  }
  async function pdfText(data) {
    const lib = await loadPdfJs();
    const task = lib.getDocument({ data, isEvalSupported: false, disableFontFace: true, stopAtErrors: false, verbosity: 0 });
    try {
      const doc = await task.promise;
      const pages = [];
      let chars = 0;
      for (let i = 1; i <= Math.min(doc.numPages, FS_MAX_PAGES) && chars < FS_MAX_CHARS; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        let text = '', prev = null;
        for (const x of tc.items) {
          const str = x.str || '';
          if (prev && str && x.transform && prev.transform) {
            const size = Math.abs(x.transform[3]) || Math.abs(x.transform[0]) || 10;
            const sameLine = Math.abs(x.transform[5] - prev.transform[5]) < size * 0.5;
            const gap = x.transform[4] - (prev.transform[4] + (prev.width || 0));
            if (!/\s$/.test(text) && !/^\s/.test(str) && (!sameLine || gap > size * 0.15)) text += sameLine ? ' ' : '\n';
          }
          text += str + (x.hasEOL ? '\n' : '');
          if (str || x.hasEOL) prev = x;
        }
        text = text.replace(/[ \t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
        pages.push(text);
        chars += text.length;
        page.cleanup();
      }
      return pages;
    } finally { task.destroy(); }
  }
  // Paragraph text of a .docx (one "page") or of each slide of a .pptx
  function ooxmlText(files, kind) {
    const dec = new TextDecoder();
    const parse = (p) => (files[p] ? new DOMParser().parseFromString(dec.decode(files[p]), 'application/xml') : null);
    const paras = (doc) => (doc ? [...doc.getElementsByTagNameNS('*', 'p')]
      .map((p) => [...p.getElementsByTagNameNS('*', 't')].map((x) => x.textContent).join(''))
      .filter((x) => x.trim()).join('\n') : '');
    if (kind === 'docx') return [paras(parse('word/document.xml'))];
    const rels = {};
    const rd = parse('ppt/_rels/presentation.xml.rels');
    if (rd) [...rd.getElementsByTagNameNS('*', 'Relationship')].forEach((r) => { rels[r.getAttribute('Id')] = 'ppt/' + r.getAttribute('Target').replace(/^\/?ppt\//, ''); });
    const pd = parse('ppt/presentation.xml');
    let order = pd ? [...pd.getElementsByTagNameNS('*', 'sldId')]
      .map((e) => rels[e.getAttribute('r:id') || e.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')])
      .filter((p) => p && files[p]) : [];
    if (!order.length) order = Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => +a.match(/(\d+)\.xml/)[1] - +b.match(/(\d+)\.xml/)[1]);
    return order.map((p) => paras(parse(p)));
  }
  async function fileText(data) {
    const head = new TextDecoder('latin1').decode(data.subarray(0, 1024));
    if (head.includes('%PDF')) return { kind: 'pdf', pages: await pdfText(data) };
    if (data[0] === 0x50 && data[1] === 0x4B) {
      const files = fflate.unzipSync(data, { filter: (f) => f.name === 'word/document.xml' || /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/slide\d+\.xml)$/.test(f.name) });
      if (files['word/document.xml']) return { kind: 'docx', pages: ooxmlText(files, 'docx') };
      if (files['ppt/presentation.xml']) return { kind: 'pptx', pages: ooxmlText(files, 'pptx') };
    }
    return { kind: '', pages: [] };
  }

  const fsState = { running: false, phase: '', done: 0, total: 0, stop: false, subs: new Set() };
  const fsEmit = () => fsState.subs.forEach((f) => f());
  async function fsIndex() {
    if (fsState.running) return;
    Object.assign(fsState, { running: true, phase: 'list', done: 0, total: 0, stop: false });
    fsEmit();
    try {
      const courses = (await getCourses()).filter((c) => !hiddenCourses.has(c.id));
      const contents = await pool(courses, 2, (c) => getCourseContent(c.id));
      const read = new Set();
      const units = [], folders = [];
      contents.forEach((data, i) => {
        if (!data || data.error) return;
        const cid = courses[i].id;
        read.add(cid);
        data.sections.forEach((s) => {
          if (s.unavailable) return;
          s.items.forEach((it) => {
            if (it.mod === 'resource' && /^(pdf|powerpoint|document)$/.test(it.ftype || '')) {
              units.push({ k: 'r:' + it.id, sig: it.name, course: cid, cmid: it.id, name: it.name, ftype: it.ftype,
                entry: { path: '', item: it, url: '/mod/resource/view.php?id=' + it.id + '&redirect=1' } });
            } else if (it.mod === 'folder') folders.push({ it, cid });
          });
        });
      });
      const listed = await pool(folders, 2, (f) => resolveItem(f.it, ''));
      listed.forEach((files, i) => {
        if (!Array.isArray(files)) return;
        files.forEach((e) => {
          if (!/\.(pdf|pptx|docx)$/i.test(e.name || '')) return;
          // Folder file links carry a revision number, so the address changes when the file does
          units.push({ k: 'f:' + folders[i].it.id + ':' + e.name, sig: e.url, course: folders[i].cid, cmid: folders[i].it.id,
            name: e.name.split('/').pop(), url: e.url, entry: e });
        });
      });
      const seen = new Set();
      units.splice(0, units.length, ...units.filter((u) => !seen.has(u.k) && seen.add(u.k)));
      const have = await fsLoad();
      const keep = new Set(units.map((u) => u.k));
      for (const [k, r] of [...have]) if (!keep.has(k) && read.has(r.course)) await fsDel(k);
      const todo = units.filter((u) => {
        const r = have.get(u.k);
        return !r || r.sig !== u.sig || (r.st === 'error' && NOW() - r.t > 86400);
      });
      Object.assign(fsState, { phase: 'read', total: todo.length });
      fsEmit();
      await pool(todo, 2, async (u) => {
        if (fsState.stop) return;
        const rec = { k: u.k, sig: u.sig, course: u.course, cmid: u.cmid, name: u.name, url: u.url || '', ftype: u.ftype || '', t: NOW(), st: 'ok', kind: '', pages: [] };
        let got = false;
        try {
          const f = await fetchFile(u.entry);
          got = true;
          if (f.data.length > FS_MAX_BYTES) rec.st = 'big';
          else {
            const r = await fileText(f.data);
            rec.kind = r.kind;
            rec.pages = r.pages;
            rec.st = !r.kind ? 'old' : r.pages.some((p) => p.trim()) ? 'ok' : 'notext';
          }
        } catch (e) {
          // Downloaded but unreadable means damaged: stays skipped until the file changes.
          // A failed download (network, logged out) is tried again next time.
          rec.st = got ? 'bad' : 'error';
          console.warn('[tsu] could not read', u.name, e);
        }
        await fsPut(rec);
        fsState.done++;
        fsEmit();
      });
      if (!fsState.stop) store.set('fsLast', NOW());
    } finally {
      Object.assign(fsState, { running: false, phase: '' });
      fsEmit();
    }
  }

  // Pages containing every word of the query
  async function fsSearch(q, limit) {
    const words = norm(q).split(/\s+/).filter((w) => w.length > 1 || /[^\x00-\x7f]/.test(w));
    if (!words.length || norm(q).trim().length < 2) return [];
    const phrase = norm(q).trim();
    const out = [];
    for (const r of (await fsLoad()).values()) {
      if (r.st !== 'ok' || hiddenCourses.has(r.course)) continue;
      if (!r.np) r.np = r.pages.map(norm);
      const pages = [];
      let phraseHit = false;
      r.np.forEach((p, i) => {
        if (!words.every((w) => p.includes(w))) return;
        const ph = p.includes(phrase);
        if (ph) phraseHit = true;
        pages.push({ n: i + 1, ph });
      });
      if (!pages.length) continue;
      // Pages with the exact phrase first, then in reading order
      pages.sort((a, b) => (b.ph - a.ph) || (a.n - b.n));
      const nameHit = words.every((w) => norm(r.name).includes(w));
      out.push({ r, pages, words, phrase, score: (phraseHit ? 100 : 0) + (nameHit ? 50 : 0) + Math.min(pages.length, 40) });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit || 30);
  }
  function hlWords(text, words) { return markMatches(text, words.filter(Boolean)); }

  function fsOpen(r, page, q) {
    const item = r.k.startsWith('r:') ? { id: r.cmid, name: r.name, mod: 'resource', ftype: r.ftype || (r.kind === 'pdf' ? 'pdf' : r.kind === 'pptx' ? 'powerpoint' : 'document') } : null;
    if (feat('preview')) openPreview({ title: r.name, item, url: r.url, name: r.name, page, find: q });
    else window.open(item ? ROOT + '/mod/resource/view.php?id=' + r.cmid : r.url, '_blank', 'noopener');
  }
  function fsHitRow(hit, q) {
    const { r, pages, words, phrase } = hit;
    const first = pages[0];
    const text = r.pages[first.n - 1] || '';
    const at = first.ph ? phrase : words[0];
    const pageLabel = (n) => (r.kind === 'pptx' ? t('fsSlide', { n }) : t('exPage', { n }));
    const courses = mem.courses || (storedCourses() || { list: [] }).list;
    const c = courses.find((x) => x.id === r.course);
    const shown = pages.slice(0, 6).sort((a, b) => a.n - b.n);
    return h('div', { class: 't-row t-fhit' },
      typeBadge({ mod: 'resource', ftype: r.kind === 'pdf' ? 'pdf' : r.kind === 'pptx' ? 'powerpoint' : 'document' }),
      h('div', { class: 't-row-main' },
        h('button', { class: 't-row-title t-linkbtn', onclick: () => fsOpen(r, first.n, q) }, hlWords(r.name, words)),
        h('span', { class: 't-fhit-snip' }, hlWords(snippet(text, at), words)),
        h('span', { class: 't-row-sub' },
          c ? h('span', null, courseName(c)) : null,
          r.kind !== 'docx' ? h('span', { class: 't-fhit-pages' },
            shown.map((p) => h('button', { class: 't-pg' + (p.n === first.n ? ' on' : ''), title: t(r.kind === 'pptx' ? 'fsOpenSlide' : 'fsOpenAt', { n: p.n }), onclick: () => fsOpen(r, p.n, q) }, pageLabel(p.n))),
            pages.length > shown.length ? h('span', { class: 't-faint' }, t('fsMorePages', { n: pages.length - shown.length })) : null) : null)));
  }
  // The "Inside files" status box on the search page
  function fsPanel(tok, onDone) {
    const box = h('div', { class: 't-fs' });
    const draw = async () => {
      if (stale(tok)) return;
      const recs = [...(await fsLoad()).values()];
      const ok = recs.filter((r) => r.st === 'ok').length;
      const skipped = recs.filter((r) => /^(notext|old|big|bad)$/.test(r.st)).length;
      const last = store.get('fsLast', 0);
      if (fsState.running) {
        const frac = fsState.total ? fsState.done / fsState.total : 0;
        box.replaceChildren(
          h('div', { class: 't-fs-line' }, h('span', null, fsState.phase === 'list' ? t('fsListing') : t('fsRunning', { a: fsState.done, b: fsState.total })),
            h('button', { class: 't-btn ghost sm', onclick: () => { fsState.stop = true; toast(t('fsStopped')); } }, t('fsStop'))),
          h('div', { class: 't-bar' }, h('i', { style: { width: Math.round(frac * 100) + '%' } })));
      } else if (!recs.length && !last) {
        box.replaceChildren(h('p', { class: 't-muted', style: { margin: '0 0 12px' } }, t('fsIntro')),
          h('button', { class: 't-btn primary', onclick: () => fsIndex() }, icon('search'), t('fsStart')));
      } else {
        box.replaceChildren(h('div', { class: 't-fs-line' },
          h('span', null, last ? t('fsStatus', { n: ok, t: fmtRel(last) }) : t('fsPartial', { n: ok }), skipped ? h('span', { class: 't-faint' }, '. ' + t('fsSkipped', { n: skipped })) : null),
          h('button', { class: 't-btn ghost sm', onclick: () => fsIndex() }, icon('refresh'), last ? t('fsUpdate') : t('fsContinue'))));
      }
    };
    let wasRunning = fsState.running;
    const onChange = () => {
      if (stale(tok)) { fsState.subs.delete(onChange); return; }
      draw();
      if (wasRunning && !fsState.running) onDone();
      wasRunning = fsState.running;
    };
    fsState.subs.add(onChange);
    onLeave(() => fsState.subs.delete(onChange));
    draw();
    return box;
  }

  async function openPreview({ title, item, url, name, page, find }) {
    closePreview();
    const body = h('div', { class: 't-drawer-body' }, skeleton(5));
    const tabBtn = h('a', {
      class: 't-icon-btn', target: '_blank', rel: 'noopener', title: t('openTab'), 'aria-label': t('openTab'),
      href: item ? ROOT + '/mod/resource/view.php?id=' + item.id : (url || '').replace(/[?&]forcedownload=1/, ''),
    }, icon('external'));
    const dlBtn = h('button', { class: 't-icon-btn', title: t('download'), 'aria-label': t('download'), disabled: true }, icon('download'));
    const closeBtn = h('button', { class: 't-icon-btn', 'aria-label': t('close'), title: t('close'), onclick: closePreview }, icon('x'));
    const wrap = h('div', { class: 't-drawer-wrap' },
      h('div', { class: 't-drawer-back', onclick: closePreview }),
      h('div', { class: 't-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('div', { class: 't-drawer-h' }, h('b', null, title), tabBtn, dlBtn, closeBtn), body));
    previewEl = wrap;
    document.getElementById('tsu').appendChild(wrap);
    wrap.release = holdFocus(wrap);
    document.addEventListener('keydown', escClose);
    closeBtn.focus();
    let blobUrl = null;
    const extraUrls = [];
    wrap.cleanup = () => { if (blobUrl) URL.revokeObjectURL(blobUrl); extraUrls.forEach((u) => URL.revokeObjectURL(u)); };
    try {
      const f = await fetchFile(item ? { path: '', item, url: '/mod/resource/view.php?id=' + item.id + '&redirect=1' } : { path: '', name, url });
      if (previewEl !== wrap) return;
      const fname = f.path.split('/').pop() || name || title;
      const kind = previewKind(item && item.ftype, fname);
      const ext = (fname.split('.').pop() || '').toLowerCase();
      dlBtn.disabled = false;
      dlBtn.onclick = () => saveBlob(new Blob([f.data]), fname);
      if (f.url && !item) tabBtn.href = f.url.replace(/[?&]forcedownload=1/, '');
      // An empty or damaged PDF opened as a blank viewer with no message
      const isPdf = kind === 'pdf' && new TextDecoder('latin1').decode(f.data.slice(0, 1024)).includes('%PDF');
      if (isPdf) {
        blobUrl = URL.createObjectURL(new Blob([f.data], { type: 'application/pdf' }));
        // pagemode=none keeps the thumbnail sidebar from covering a narrow preview
        const at = '#pagemode=none' + (page ? '&page=' + page + (find ? '&search=' + encodeURIComponent(find) : '') : '');
        const fr = h('iframe', { class: 't-drawer-frame', src: blobUrl + at, title });
        fr.addEventListener('load', () => { try { fr.contentWindow.addEventListener('keydown', escClose); } catch (e) { /* the PDF viewer may not allow it */ } });
        body.replaceChildren(fr);
      } else if (kind === 'image') {
        const mime = ext === 'svg' ? 'image/svg+xml' : 'image/' + (ext === 'jpg' ? 'jpeg' : (ext || 'png'));
        blobUrl = URL.createObjectURL(new Blob([f.data], { type: mime }));
        body.replaceChildren(h('div', { class: 't-drawer-img' }, h('img', { src: blobUrl, alt: fname })));
      } else if (kind === 'text' || kind === 'sourcecode') {
        body.replaceChildren(h('pre', { class: 't-drawer-pre' }, decodeText(f.data.slice(0, 400000))));
      } else if (kind === 'document' || kind === 'spreadsheet' || kind === 'powerpoint') {
        const isZip = f.data[0] === 0x50 && f.data[1] === 0x4B;
        const isOle = f.data[0] === 0xD0 && f.data[1] === 0xCF;
        const old = () => body.replaceChildren(h('div', { class: 't-empty' }, t('oldFormat', { ext: ext || (kind === 'document' ? 'doc' : 'ppt') })),
          h('div', { style: { padding: '0 20px' } }, h('button', { class: 't-btn primary', onclick: () => saveBlob(new Blob([f.data]), fname) }, icon('download'), t('download'))));
        const alive = () => previewEl === wrap;
        try {
          if (kind === 'spreadsheet') await renderSheet(f.data, body, alive);
          else if (isOle) old();
          else if (!isZip || /^(odt|odp|rtf)$/.test(ext)) throw new Error('Unsupported format');
          else if (kind === 'document') await renderDocx(f.data, body, alive, extraUrls);
          else {
            await renderPptx(f.data, body, extraUrls, alive);
            const fig = page && body.querySelectorAll('.t-ppt-fig')[page - 1];
            if (fig) fig.scrollIntoView({ block: 'start' });
          }
        } catch (err) {
          console.warn('[tsu] preview failed', err);
          if (!alive()) return;
          body.replaceChildren(h('div', { class: 't-empty' }, t('previewFail')),
            h('div', { style: { padding: '0 20px' } }, h('button', { class: 't-btn primary', onclick: () => saveBlob(new Blob([f.data]), fname) }, icon('download'), t('download'))));
        }
      } else {
        body.replaceChildren(h('div', { class: 't-empty' }, t('previewFail')),
          h('div', { style: { padding: '0 20px' } }, h('button', { class: 't-btn primary', onclick: () => saveBlob(new Blob([f.data]), fname) }, icon('download'), t('download'))));
      }
    } catch (e) { if (previewEl === wrap) body.replaceChildren(errorBox()); }
  }

  /* ------------------------------------------------------------------ *
   * Notes: light Markdown, checklists, per-file notes
   * ------------------------------------------------------------------ */
  const itemNotes = cleanMap(store.get('itemNotes', {}), (v) => isObj(v) && isStr(v.x));   // cmid -> {c, n, u, x, t}
  const persistItemNotes = () => store.set('itemNotes', itemNotes);
  function mdInline(s) {
    const out = [];
    const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|https?:\/\/[^\s<>()]+)/g;
    let last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith('**')) out.push(h('strong', null, tok.slice(2, -2)));
      else if (tok.startsWith('`')) out.push(h('code', null, tok.slice(1, -1)));
      else if (tok.startsWith('http')) out.push(h('a', { href: tok, target: '_blank', rel: 'noopener noreferrer' }, tok));
      else out.push(h('em', null, tok.slice(1, -1)));
      last = m.index + tok.length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  function mdRender(text, onToggle) {
    const root = h('div', { class: 't-md' });
    let list = null;
    const ensure = (tag) => { if (!list || list.tagName !== tag) { list = h(tag.toLowerCase()); root.append(list); } return list; };
    (text || '').split('\n').forEach((line, i) => {
      let m;
      if ((m = /^\s*[-*] \[( |x|X)\] ?(.*)$/.exec(line))) {
        const done = m[1] !== ' ';
        const li = h('li', { class: 't-md-task' + (done ? ' done' : '') });
        const cb = h('input', { type: 'checkbox', checked: done ? true : null, disabled: onToggle ? null : true, onchange: (e) => { li.classList.toggle('done', e.target.checked); onToggle(i, e.target.checked); } });
        li.append(h('label', null, cb, h('span', null, mdInline(m[2]))));
        ensure('UL').append(li); return;
      }
      if ((m = /^\s*[-*] (.*)$/.exec(line))) { ensure('UL').append(h('li', null, mdInline(m[1]))); return; }
      if ((m = /^\s*\d+[.)] (.*)$/.exec(line))) { ensure('OL').append(h('li', null, mdInline(m[1]))); return; }
      list = null;
      if ((m = /^(#{1,3}) (.*)$/.exec(line))) { root.append(h('h' + (m[1].length + 2), null, mdInline(m[2]))); return; }
      if (!line.trim()) return;
      root.append(h('p', null, mdInline(line)));
    });
    return root;
  }
  function toggleTaskLine(text, i, on) {
    const lines = (text || '').split('\n');
    if (lines[i] != null) lines[i] = lines[i].replace(/\[( |x|X)\]/, on ? '[x]' : '[ ]');
    return lines.join('\n');
  }
  // A note that shows rendered text and switches to an editor on demand
  function noteBox({ get, set, placeholder, edit, focus }) {
    const box = h('div', { class: 't-notebox' });
    let editing = edit || !get().trim();
    const draw = (wantFocus) => {
      if (editing) {
        const status = h('span', { class: 't-faint t-small' });
        let timer;
        const ta = h('textarea', { class: 't-notearea', placeholder: placeholder || t('notesPh'), 'aria-label': t('notes') });
        const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(640, ta.scrollHeight + 2) + 'px'; };
        ta.addEventListener('input', () => { fit(); clearTimeout(timer); timer = setTimeout(() => { set(ta.value); status.textContent = t('saved'); }, 350); });
        ta.value = get();
        box.replaceChildren(ta, h('div', { class: 't-notebar' },
          h('span', { class: 't-hint' }, t('notesHint')), status,
          h('button', { class: 't-btn', type: 'button', onclick: () => { clearTimeout(timer); set(ta.value); if (ta.value.trim()) { editing = false; draw(); } } }, icon('check'), t('done'))));
        requestAnimationFrame(fit);
        if (wantFocus) ta.focus();
      } else {
        box.replaceChildren(mdRender(get(), (i, on) => set(toggleTaskLine(get(), i, on))),
          h('div', { class: 't-notebar' }, h('button', { class: 't-btn ghost', type: 'button', onclick: () => { editing = true; draw(true); } }, icon('note'), t('edit'))));
      }
    };
    draw(focus);
    return box;
  }
  const setCourseNote = (cid, v) => { if (v.trim()) notes[cid] = v; else delete notes[cid]; persist.notes(); };
  const setItemNote = (it, cid, v) => {
    if (v.trim()) itemNotes[it.id] = { c: cid, n: it.name, u: it.url || '', x: v, t: NOW() };
    else delete itemNotes[it.id];
    persistItemNotes();
  };
  function exportNotes() {
    const lines = ['# ' + t('notesAll'), ''];
    const ids = new Set([...Object.keys(notes).map(Number), ...Object.values(itemNotes).map((n) => n.c)]);
    ids.forEach((cid) => {
      lines.push('## ' + courseLabel(cid), '');
      if (notes[cid] && notes[cid].trim()) lines.push(notes[cid].trim(), '');
      Object.values(itemNotes).filter((n) => n.c === cid && n.x.trim()).forEach((n) => lines.push('### ' + (n.n || t('itemNote')), '', n.x.trim(), ''));
    });
    saveBlob(new Blob([lines.join('\n')], { type: 'text/markdown' }), 'tsu-notes.md');
  }
  function viewNotes() {
    const q = h('input', { class: 't-input', type: 'search', placeholder: t('search'), 'aria-label': t('search') });
    main.append(topbar(t('notesAll')), pageHead(t('notesAll'), t('notesSub'), [h('button', { class: 't-btn', onclick: exportNotes }, icon('download'), t('exportNotes'))]),
      h('div', { class: 't-notes-q' }, q));
    const body = h('div');
    main.append(body);
    const draw = () => {
      const qq = norm(q.value.trim());
      const match = (s) => !qq || norm(s).includes(qq);
      const ids = new Set([...Object.keys(notes).map(Number), ...Object.values(itemNotes).map((n) => n.c)]);
      const blocks = [...ids].map((cid) => {
        const cn = (notes[cid] || '').trim();
        const files = Object.entries(itemNotes).filter(([, n]) => n.c === cid && (n.x || '').trim());
        const showCourse = cn && (match(cn) || match(courseLabel(cid)));
        const shownFiles = files.filter(([, n]) => match(n.x) || match(n.n) || match(courseLabel(cid)));
        if (!showCourse && !shownFiles.length) return null;
        return h('section', { class: 't-block', vars: { '--c': courseColor(cid) } },
          h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, courseTag(cid))),
          h('div', { class: 't-ncards' },
            showCourse ? h('div', { class: 't-panel t-ncard' }, h('div', { class: 't-ncard-h' }, icon('courses'), h('span', null, t('courseNotes'))),
              noteBox({ get: () => notes[cid] || '', set: (v) => setCourseNote(cid, v) })) : null,
            shownFiles.map(([fid, n]) => { const keepMeta = { c: n.c, n: n.n, u: n.u }; return h('div', { class: 't-panel t-ncard' },
              h('div', { class: 't-ncard-h' }, icon('note'), n.u ? h('a', { href: n.u, target: '_blank', rel: 'noopener' }, n.n) : h('span', null, n.n)),
              noteBox({ get: () => (itemNotes[fid] || {}).x || '', set: (v) => { if (v.trim()) itemNotes[fid] = Object.assign({}, keepMeta, itemNotes[fid], { x: v, t: NOW() }); else delete itemNotes[fid]; persistItemNotes(); } })); })));
      }).filter(Boolean);
      body.replaceChildren(...(blocks.length ? blocks : [h('div', { class: 't-panel t-empty' }, t('notesEmpty'))]));
    };
    let timer;
    q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(draw, 150); });
    draw();
  }

  /* ------------------------------------------------------------------ *
   * Tasks: assignments and workshops from every course
   * ------------------------------------------------------------------ */
  const tasksStore = store.get('tasks', { t: 0, items: {} });
  tasksStore.items = cleanMap(tasksStore.items, isObj); if (typeof tasksStore.t !== 'number') tasksStore.t = 0;
  const persistTasks = () => store.set('tasks', tasksStore);
  const isTodo = (x) => !hiddenCourses.has(x.c) && (x.st === 'todo' || x.st === 'draft');
  const clean = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  function numPair(txt) {
    const m = /(-?\d+(?:[.,]\d+)?)\s*(?:\/|out of|of|из|sur|-დან|მაქიმუმიდან|მაქსიმუმიდან)\s*(\d+(?:[.,]\d+)?)/i.exec(txt || '');
    if (!m) return null;
    const s = parseFloat(m[1].replace(',', '.')), mx = parseFloat(m[2].replace(',', '.'));
    return mx > 0 && s >= 0 && s <= mx * 1.5 ? { s, m: mx } : null;
  }
  function twoNums(txt) {
    const m = (txt || '').match(/-?\d+(?:[.,]\d+)?/g);
    if (!m || m.length < 2) return null;
    const s = parseFloat(m[0].replace(',', '.')), mx = parseFloat(m[1].replace(',', '.'));
    return mx > 0 && s >= 0 && s <= mx * 1.5 ? { s, m: mx } : null;
  }
  function parseQuizDoc(doc) {
    const fb = doc.querySelector('#feedback');
    let grade = fb ? numPair(fb.textContent) : null;
    const tables = [...doc.querySelectorAll('table.quizreviewsummary')];
    if (!grade) tables.forEach((tb) => tb.querySelectorAll('td').forEach((td) => { if (!grade && /%/.test(td.textContent)) grade = twoNums(td.textContent); }));
    const links = [...doc.querySelectorAll('a[href*="/mod/quiz/review.php"]')];
    const review = links.length ? links[links.length - 1].getAttribute('href') : '';
    const canStart = !!doc.querySelector('form[action*="/mod/quiz/startattempt.php"], .quizstartbuttondiv');
    const st = grade ? 'graded' : canStart ? 'todo' : tables.length ? 'submitted' : 'closed';
    return { st, grade, review, attempts: tables.length, dates: activityDates(doc) };
  }
  function activityDates(doc) {
    const d = doc.querySelector('[data-region="activity-dates"], .activity-dates');
    return d ? [...d.children].map(clean).filter(Boolean).slice(0, 3) : [];
  }
  function parseAssignDoc(doc) {
    const st = doc.querySelector('td[class*="submissionstatus"]');
    const cls = st ? st.className : '';
    const graded = doc.querySelector('td.submissiongraded, td[class*="submissiongraded"]');
    let grade = null;
    doc.querySelectorAll('.feedback td, .feedback .gradevalue, [class*="feedback"] td').forEach((td) => { if (!grade) grade = numPair(td.textContent); });
    const status = grade || graded ? 'graded' : /submitted/.test(cls) ? 'submitted' : /draft/.test(cls) ? 'draft' : 'todo';
    return { st: status, grade, dates: activityDates(doc), overdue: !!doc.querySelector('td.overdue, td[class*="overdue"]') };
  }
  function parseWorkshopDoc(doc) {
    const plan = doc.querySelector('.userplan');
    let phase = '';
    const tasks = [];
    if (plan) {
      const act = plan.querySelector('dt.active, .active');
      if (act) {
        const tl = act.querySelector('.phasetitle, h3, h4, span');
        phase = clean(tl || act);
        const holder = act.tagName === 'DT' ? act.nextElementSibling : act;
        if (holder) holder.querySelectorAll('li').forEach((li) => {
          const tx = clean(li); if (!tx) return;
          tasks.push({ tx: tx.slice(0, 140), done: /completed/.test(li.className), info: /info/.test(li.className) });
        });
      }
    }
    let grade = null;
    doc.querySelectorAll('.finalgrades, dl.grades, .grade, .gradevalue, .gradinggrade').forEach((el) => { if (!grade) grade = numPair(el.textContent); });
    const open = tasks.filter((x) => !x.done && !x.info).length;
    return { st: grade ? 'graded' : open ? 'todo' : 'submitted', grade, phase, tasks: tasks.filter((x) => !x.info).map(({ tx, done }) => ({ tx, done })), dates: activityDates(doc) };
  }
  // While tasks load for the first time, listeners get the list so far: items not yet checked
  // carry st 'checking'. Lets Home show upcoming work before every page has been read.
  const tasksPreviewSubs = new Set();
  let tasksPreview = null;
  const onTasksPreview = (fn) => { tasksPreviewSubs.add(fn); if (tasksPreview) fn(tasksPreview); return () => tasksPreviewSubs.delete(fn); };
  let tasksRun = null;
  function getTasks(force, onProgress) {
    if (tasksRun) return tasksRun;
    tasksRun = (async () => {
      // The calendar doesn't depend on the course pages: ask for it now
      const evsP = getDeadlines().catch(() => []);
      const courses = (await getCourses()).filter((c) => !hiddenCourses.has(c.id));
      const datas = await pool(courses, 3, (c) => courseData(c.id));
      const found = [];
      const loaded = new Set();
      if (courses.length && datas.every((d) => !d || d.error)) throw new Error('No course could be read');
      datas.forEach((d, i) => {
        if (!d || d.error || !d.sections) return;
        loaded.add(courses[i].id);
        d.sections.filter((s) => !s.unavailable).forEach((s) => s.items.forEach((it) => {
          if (it.mod === 'assign' || it.mod === 'workshop' || it.mod === 'quiz') found.push({ it, c: courses[i].id, sec: s.name });
        }));
      });
      const evs = await evsP;
      const due = {};
      const opens = {};
      evs.forEach((e) => {
        const id = cmidFromUrl(e.page) || cmidFromUrl(e.url); if (!id) return;
        // A quiz has an "opens" event and a "closes" event: only the closing one is a deadline
        if (e.kind === 'open') opens[id] = e.time; else due[id] = e.time;
      });
      const stale3h = (id) => !tasksStore.items[id] || NOW() - tasksStore.items[id].t > 3 * 3600;
      const todo = found.filter((f) => force || stale3h(f.it.id));
      const emit = () => {
        if (!tasksPreviewSubs.size) return;
        tasksPreview = found.map((f) => {
          const known = tasksStore.items[f.it.id];
          const x = known ? Object.assign({}, known) : { id: f.it.id, c: f.c, n: f.it.name, mod: f.it.mod, sec: f.sec, st: 'checking',
            url: f.it.url || (ROOT + '/mod/' + f.it.mod + '/view.php?id=' + f.it.id) };
          if (due[f.it.id]) x.due = due[f.it.id];
          return x;
        });
        tasksPreviewSubs.forEach((fn) => { try { fn(tasksPreview); } catch (e) { /* a closed page */ } });
      };
      emit();
      await pool(todo, 4, async (f) => {
        const doc = await fetchDoc('/mod/' + f.it.mod + '/view.php?id=' + f.it.id);
        const info = f.it.mod === 'assign' ? parseAssignDoc(doc) : f.it.mod === 'quiz' ? parseQuizDoc(doc) : parseWorkshopDoc(doc);
        tasksStore.items[f.it.id] = Object.assign({}, tasksStore.items[f.it.id], {
          id: f.it.id, c: f.c, n: f.it.name, mod: f.it.mod, sec: f.sec, t: NOW(),
          url: f.it.url || (ROOT + '/mod/' + f.it.mod + '/view.php?id=' + f.it.id),
        }, info);
        emit();
      }, onProgress);
      const keep = new Set(found.map((f) => f.it.id));
      Object.keys(tasksStore.items).forEach((k) => { const x = tasksStore.items[k]; if (loaded.has(x.c) && !keep.has(+k)) delete tasksStore.items[k]; });
      Object.values(tasksStore.items).forEach((x) => { if (due[x.id]) x.due = due[x.id]; if (opens[x.id]) x.opens = opens[x.id]; else delete x.opens; });
      tasksStore.t = NOW();
      persistTasks();
      return Object.values(tasksStore.items);
    })().finally(() => { tasksRun = null; tasksPreview = null; });
    return tasksRun;
  }
  function taskStatus(x) {
    if (x.st === 'checking') return [t('checkingL'), ''];
    if (x.st === 'graded') return [t('gradedL'), 'good'];
    if (x.st === 'submitted') return [t('submittedL'), 'ok'];
    if (x.st === 'draft') return [t('draftL'), 'warn'];
    if (x.st === 'closed') return x.opens && x.opens > NOW() ? [t('notOpenL'), ''] : [t('closedL'), ''];
    return [t('todo'), x.overdue || (x.due && x.due < NOW()) ? 'bad' : 'warn'];
  }
  function taskRow(x, compact) {
    const [label, tone] = taskStatus(x);
    return h('div', { class: 't-row t-task' + (compact ? ' compact' : '') },
      typeBadge({ mod: x.mod }),
      h('div', { class: 't-row-main' },
        h('a', { class: 't-row-title', href: x.mod === 'quiz' || x.mod === 'assign' ? '#/' + x.mod + '/' + x.id : x.url }, tidy(x.n)),
        h('span', { class: 't-meta' },
          courseTag(x.c),
          x.due ? h('span', { class: x.due < NOW() && tone === 'bad' ? 't-late' : null }, icon('clock'), fmtDate(x.due, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))
            : (!compact && x.dates && x.dates.length ? h('span', null, x.dates[x.dates.length - 1]) : null),
          x.mod === 'workshop' && x.phase ? h('span', null, t('phaseL') + ': ' + x.phase) : null,
          reviewHref(x) ? h('a', { class: 't-linkbtn', href: reviewHref(x) }, icon('eye'), t('review')) : null),
        !compact && x.tasks && x.tasks.length ? h('ul', { class: 't-steps' }, x.tasks.slice(0, 6).map((s) => h('li', { class: s.done ? 'done' : null }, icon(s.done ? 'check' : 'chev'), h('span', null, s.tx)))) : null),
      h('div', { class: 't-task-end' },
        x.grade ? h('b', { class: 't-grade' }, fmtNum(x.grade.s) + ' / ' + fmtNum(x.grade.m)) : null,
        h('span', { class: 't-pill ' + tone }, label)));
  }
  function richIn(src, cls) {
    const el = safeRich(src);
    if (el.nodeType === 1) { if (cls) el.classList.add(cls); return el; }
    return h('div', { class: 't-rich' + (cls ? ' ' + cls : '') }, el);
  }
  function reviewHref(x) {
    const m = /[?&]attempt=(\d+)/.exec(x.review || '');
    return m ? '#/review/' + m[1] + '?cmid=' + x.id : '';
  }
  function parseReviewDoc(doc) {
    const title = tidy(doc.title.replace(/\s*\|\s*e-learning\.tsu\.ge\s*$/, '').replace(/:\s*[^:]*$/, ''));
    const summary = [...doc.querySelectorAll('table.quizreviewsummary tr')]
      .map((tr) => [clean(tr.querySelector('th')), clean(tr.querySelector('td'))]).filter(([a, b]) => a && b);
    let total = null;
    summary.forEach(([, v]) => { if (!total && /%/.test(v)) total = twoNums(v); });
    let qn = 0;
    const qs = [...doc.querySelectorAll('.que')].map((q) => {
      // "Description" items are text between questions, not questions to number
      const isInfo = q.classList.contains('description') || q.classList.contains('informationitem');
      if (!isInfo) qn++;
      const resp = q.querySelector('.qtype_essay_response');
      // Short answer and numerical questions keep the answer in a text box
      const typed = [...q.querySelectorAll('.answer input[type=text], .ablock input[type=text], input.form-control[type=text]')]
        .map((x) => x.value || x.getAttribute('value') || '').filter((v) => v.trim());
      const pre = resp && resp.querySelector('pre');
      const options = [...q.querySelectorAll('.answer > div, .answer > .r0, .answer > .r1')].map((o) => {
        const inp = o.querySelector('input[type=radio], input[type=checkbox]');
        return { text: clean(o.querySelector('label, .flex-fill') || o), on: !!(inp && inp.checked) || !!(inp && inp.hasAttribute('checked')), ok: o.classList.contains('correct'), bad: o.classList.contains('incorrect') };
      }).filter((o) => o.text);
      let comment = null;
      const c = q.querySelector('.comment');
      if (c) {
        const cl = c.cloneNode(true);
        cl.querySelectorAll('.accesshide, h4').forEach((x) => x.remove());
        const first = cl.firstChild;
        if (first && first.nodeType === 3 && /:\s*$/.test(first.textContent) && first.textContent.trim().length < 40) first.remove();
        if (cl.textContent.trim()) comment = cl;
      }
      return {
        info: isInfo,
        no: clean(q.querySelector('.info .qno')) || String(qn),
        state: clean(q.querySelector('.info .state')),
        mark: twoNums(clean(q.querySelector('.info .grade'))),
        qtext: q.querySelector('.qtext'),
        answerPre: pre ? pre.textContent : null,
        typed: typed.join(', '),
        answerRich: !pre && resp ? resp : null,
        options: resp ? [] : options,
        right: clean(q.querySelector('.rightanswer')),
        general: q.querySelector('.generalfeedback'),
        comment,
      };
    });
    return { title, summary, total, qs };
  }
  function quizDoc(key, url) {
    if (initialQuizDoc && initialQuizDoc.key === key) { const d = initialQuizDoc.doc; initialQuizDoc = null; return Promise.resolve(d); }
    return fetchDoc(url);
  }
  function viewQuiz(r, tok) {
    const cmid = +r.arg;
    const url = ROOT + '/mod/quiz/view.php?id=' + cmid;
    const task = tasksStore.items[cmid];
    const titleEl = h('h1', { class: 't-h1' }, task ? tidy(task.n) : t('quiz'));
    const meta = h('div', { class: 't-meta' }, task ? courseTag(task.c) : null);
    main.append(topbar(t('quiz'), feat('tasks') ? '#/tasks' : '#/courses'),
      h('div', { class: 't-pagehead' }, h('div', { style: { minWidth: 0 } }, titleEl, meta),
        h('div', { class: 't-pagehead-act' }, h('a', { class: 't-btn ghost', href: url + '&classic=1' }, icon('external'), t('openMoodle')))));
    const body = h('div', null, h('div', { class: 't-panel' }, skeleton(5)));
    main.append(body);
    const load = () => quizDoc('view:' + cmid, url).then((doc) => {
      if (stale(tok)) return;
      const info = parseQuizDoc(doc);
      // keep Tasks and Grades in step with what we just saw
      const courseId = +((/course-(\d+)/.exec(doc.body.className) || [])[1] || (task && task.c) || 0);
      const name = clean(doc.querySelector('.page-header-headings h1, #page-header h1, h2')) || (task && task.n) || '';
      tasksStore.items[cmid] = Object.assign({}, tasksStore.items[cmid], { id: cmid, c: courseId, n: (task && task.n) || name, mod: 'quiz', url, t: NOW() }, info);
      persistTasks();
      if (!task && name) titleEl.textContent = tidy(name);
      if (!task && courseId) meta.replaceChildren(courseTag(courseId));

      const intro = doc.querySelector('.activity-description, #intro');
      const facts = [...doc.querySelectorAll('.quizinfo p')].map(clean).filter(Boolean);
      const attempts = [...doc.querySelectorAll('table.quizreviewsummary')].map((tb, i) => {
        const card = tb.closest('.card') || tb.parentElement;
        const head = clean(card && card.querySelector('.card-title')) || t('attemptN', { n: i + 1 });
        const rows = [...tb.querySelectorAll('tr')].map((tr) => [clean(tr.querySelector('th')), clean(tr.querySelector('td'))]).filter(([a, b]) => a && b);
        const rl = card && card.querySelector('a[href*="/mod/quiz/review.php"]');
        const m = rl && /[?&]attempt=(\d+)/.exec(rl.getAttribute('href'));
        return { head, rows, review: m ? '#/review/' + m[1] + '?cmid=' + cmid : '' };
      });
      // A real Moodle form, so starting or continuing an attempt works exactly as on the site
      let startForm = null;
      const f = doc.querySelector('form[action*="/mod/quiz/startattempt.php"], .quizstartbuttondiv form, form[action*="/mod/quiz/attempt.php"]');
      if (f) {
        const action = f.getAttribute('action') || '';
        startForm = h('form', { method: (f.getAttribute('method') || 'post').toLowerCase(), action: action.startsWith('http') ? action.replace(/^https?:\/\/[^/]+/, ROOT) : ROOT + action, class: 't-quiz-go' },
          [...f.querySelectorAll('input[type=hidden]')].map((i) => h('input', { type: 'hidden', name: i.name, value: i.value })),
          h('button', { class: 't-btn primary t-sbtn', type: 'submit' }, icon('play'), /attempt\.php/.test(action) ? t('continueAttempt') : t('startAttempt')));
      }
      const quizNote = clean(doc.querySelector('.quizattempt p, .quizattempt'));
      body.replaceChildren(...[
        h('section', { class: 't-panel t-quizhead' },
          info.grade ? ring(info.grade.s / info.grade.m, fmtNum(info.grade.s) + '/' + fmtNum(info.grade.m)) : null,
          h('div', { class: 't-quizhead-main' },
            info.grade ? h('div', null, h('div', { class: 't-faint t-small' }, t('finalGrade')), h('b', { class: 't-big' }, fmtNum(Math.round(info.grade.s / info.grade.m * 1000) / 10) + '%')) : null,
            info.dates.length ? h('ul', { class: 't-quizdates' }, info.dates.map((d) => h('li', null, icon('clock'), h('span', null, d)))) : null,
            facts.length ? h('ul', { class: 't-quizdates' }, facts.map((d) => h('li', null, icon('check'), h('span', null, d)))) : null,
            startForm || (quizNote && !attempts.length ? h('p', { class: 't-muted', style: { margin: 0 } }, quizNote) : null))),
        intro && clean(intro) ? h('section', { class: 't-block' }, h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('quizInfo'))), h('div', { class: 't-panel t-pad-l' }, richIn(intro))) : null,
        h('section', { class: 't-block' },
          h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('attemptN', { n: '' }).replace(/\s*\d*\s*$/, '').trim() || 'Attempts', attempts.length ? h('span', { class: 't-h2-n' }, attempts.length) : null)),
          attempts.length ? h('div', { class: 't-attempts' }, attempts.map((a) => h('article', { class: 't-panel t-attempt' },
            h('div', { class: 't-attempt-h' }, h('b', null, a.head), a.review ? h('a', { class: 't-btn primary', href: a.review }, icon('eye'), t('review')) : null),
            h('dl', { class: 't-rvfacts' }, a.rows.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))))))
            : h('div', { class: 't-panel t-empty' }, quizNote || t('noAttempts')))].filter(Boolean));
      refreshChrome();
    }).catch(() => { if (!stale(tok)) body.replaceChildren(errorBox(load)); });
    load();
  }
  // An assignment as a student sees it (not the grading summary teachers get)
  function isAssignPage(doc) {
    if (doc.querySelector('a[href*="action=grading"], a[href*="action=grader"]')) return false;
    return !!doc.querySelector('.submissionstatustable, td[class*="submissionstatus"], #intro, .activity-description, [data-region="activity-dates"]');
  }
  const ASSIGN_FILE = /pluginfile\.php\/.*\/(assignsubmission_\w+|assignfeedback_\w+|introattachment)\//;
  const siteUrl = (u) => (u || '').startsWith('/') ? ROOT + u : (u || '').replace(/^https?:\/\/e-learning\.tsu\.ge/, ROOT);
  function assignFiles(el) {
    const seen = new Set();
    return [...(el ? el.querySelectorAll('a[href*="pluginfile.php"]') : [])].map((a) => ({ name: clean(a), url: siteUrl(a.getAttribute('href')) }))
      .filter((f) => f.name && ASSIGN_FILE.test(f.url) && !seen.has(f.url) && seen.add(f.url));
  }
  function fileRows(files) {
    return h('div', { class: 't-list' }, files.map((f) => {
      const ty = TYPE_INFO[guessType(f.name)] || TYPE_INFO.unknown;
      const canPreview = feat('preview') && previewKind('', f.name);
      const open = () => openPreview({ title: f.name, name: f.name, url: f.url });
      return h('div', { class: 't-row' },
        h('span', { class: 't-type', vars: { '--tc': ty[1] } }, ty[0]),
        h('div', { class: 't-row-main' }, h('a', { class: 't-row-title', href: f.url.replace(/[?&]forcedownload=1/, ''), target: '_blank', rel: 'noopener',
          onclick: (e) => { if (canPreview && plainClick(e)) { e.preventDefault(); open(); } } }, f.name)),
        h('div', { class: 't-row-act' },
          canPreview ? h('button', { class: 't-icon-btn', title: t('preview'), 'aria-label': t('preview') + ': ' + f.name, onclick: open }, icon('eye')) : null,
          h('a', { class: 't-icon-btn', href: f.url, title: t('download'), 'aria-label': t('download') + ': ' + f.name }, icon('download'))));
    }));
  }
  // One row of Moodle's status or feedback table: its label, and text or files
  function assignRow(tr, url) {
    const th = tr.querySelector('th, td.c0'), td = tr.querySelector('td.c1, td.lastcol') || [...tr.querySelectorAll('td')].pop();
    const k = clean(th);
    if (!k || !td || td === th) return null;
    const talk = td.querySelector('.comment-link, .comment-ctrl');
    if (talk) {
      // Moodle draws this thread with its own scripts, so it opens there
      const n = (/\((\d+)\)/.exec(clean(td)) || [])[1];
      return { k, wide: false, el: h('a', { href: url + '&classic=1' }, t('openMoodle') + (n ? ' (' + n + ')' : '')) };
    }
    const files = assignFiles(td);
    if (files.length) return { k, wide: true, el: fileRows(files) };
    if (td.querySelector('a[href*="/user/view.php"], a[href*="/user/profile.php"]')) return clean(td) ? { k, el: clean(td) } : null;
    // Long texts come twice, shortened and in full: show the full one
    const full = [...td.querySelectorAll('.fulltext, [class*="full_assign"]')].find((x) => clean(x));
    const src = (full || td).cloneNode(true);
    src.querySelectorAll('.accesshide, .sr-only, .expandsummaryicon, script').forEach((x) => x.remove());
    if (!clean(src) && !src.querySelector('img')) return null;
    return { k, wide: !!full || clean(src).length > 90 || !!src.querySelector('p, ul, ol, pre, table, img'), el: richIn(src) };
  }
  // Moodle's own buttons (add, edit, remove, submit). They open Moodle's form, with Moodle's words on them
  function assignActions(doc, url, primary) {
    const seen = new Set(), out = [];
    const OK = /^(editsubmission|editprevioussubmission|submit|removesubmissionconfirm)$/;
    const add = (act, label, make) => {
      if (!OK.test(act) || !label || seen.has(act)) return;
      seen.add(act);
      out.push(make('t-btn' + (act === 'submit' || (act !== 'removesubmissionconfirm' && primary) ? ' primary t-sbtn' : ''), icon(act === 'removesubmissionconfirm' ? 'x' : act === 'submit' ? 'check' : 'note')));
    };
    doc.querySelectorAll('form').forEach((f) => {
      const inp = [...f.querySelectorAll('input[type=hidden]')];
      const act = (inp.find((i) => i.name === 'action') || {}).value || '';
      const b = f.querySelector('button, input[type=submit]');
      const label = b ? clean(b) || b.value || '' : '';
      // A timed assignment starts its clock here, and Moodle warns first: leave that to Moodle
      if (inp.some((i) => i.name === 'beginassignment')) { add(act, label, (cls, ic) => h('a', { class: cls, href: url + '&classic=1' }, ic, label)); return; }
      add(act, label, (cls, ic) => h('form', { class: 't-quiz-go', method: (f.getAttribute('method') || 'get').toLowerCase(), action: siteUrl(f.getAttribute('action') || url) },
        inp.map((i) => h('input', { type: 'hidden', name: i.name, value: i.value })), h('button', { class: cls, type: 'submit' }, ic, label)));
    });
    doc.querySelectorAll('a[href*="/mod/assign/view.php"][href*="action="]').forEach((a) => {
      const href = a.getAttribute('href');
      add((/[?&]action=(\w+)/.exec(href) || [])[1] || '', clean(a), (cls, ic) => h('a', { class: cls, href: /beginassignment/.test(href) ? url + '&classic=1' : siteUrl(href) }, ic, clean(a)));
    });
    return out;
  }
  function viewAssign(r, tok) {
    const cmid = +r.arg;
    const url = ROOT + '/mod/assign/view.php?id=' + cmid;
    const task = tasksStore.items[cmid];
    const titleEl = h('h1', { class: 't-h1' }, task ? tidy(task.n) : t('assign'));
    const meta = h('div', { class: 't-meta' }, task ? courseTag(task.c) : null);
    if (task) setPageTitle(tidy(task.n));
    main.append(topbar(t('assign'), feat('tasks') ? '#/tasks' : '#/courses'),
      h('div', { class: 't-pagehead' }, h('div', { style: { minWidth: 0 } }, titleEl, meta),
        h('div', { class: 't-pagehead-act' }, h('a', { class: 't-btn ghost', href: url + '&classic=1' }, icon('external'), t('openMoodle')))));
    const body = h('div', null, h('div', { class: 't-panel' }, skeleton(5)));
    main.append(body);
    const load = () => quizDoc('assign:' + cmid, url).then((doc) => {
      if (stale(tok)) return;
      if (!isAssignPage(doc)) { location.href = url; return; } // teachers get Moodle's page, see mount()
      const info = parseAssignDoc(doc);
      const courseId = +((/course-(\d+)/.exec(doc.body.className) || [])[1] || (task && task.c) || 0);
      // The tab title reads "Course: Assignment | site"
      const name = (task && task.n) || clean({ textContent: doc.title.replace(/\s*\|\s*[^|]*$/, '').replace(/^.*?:\s+/, '') });
      if (courseId && name) {
        tasksStore.items[cmid] = Object.assign({}, tasksStore.items[cmid], { id: cmid, c: courseId, n: name, mod: 'assign', url, t: NOW() }, info);
        persistTasks();
      }
      if (!task && name) { titleEl.textContent = tidy(name); setPageTitle(tidy(name)); }
      if (!task && courseId) meta.replaceChildren(courseTag(courseId));

      const intro = doc.querySelector('.activity-description, #intro');
      const attached = assignFiles(doc.body).filter((f) => /\/introattachment\//.test(f.url));
      const text = intro ? intro.cloneNode(true) : null;
      if (text) text.querySelectorAll('[id^="assign_files_tree"], .fileuploadsubmission, .fileuploadsubmissiontime').forEach((x) => x.remove());
      const hasText = text && (clean(text) || text.querySelector('img, iframe'));

      const isStatus = (tr) => tr.querySelector('td[class*="submissionstatus"]');
      const rowsOf = (sel) => [...doc.querySelectorAll(sel)];
      const fbTr = rowsOf('.feedback table tr');
      const stTr = rowsOf('.submissionstatustable table tr').filter((tr) => !fbTr.includes(tr));
      const statusTr = stTr.find(isStatus);
      const status = statusTr ? clean(isStatus(statusTr)) : '';
      const rows = stTr.filter((tr) => tr !== statusTr).map((tr) => assignRow(tr, url)).filter(Boolean);
      const fb = fbTr.map((tr) => assignRow(tr, url)).filter(Boolean);
      const facts = (list) => h('div', { class: 't-panel t-pad-l' }, h('dl', { class: 't-rvfacts t-asg' }, list.map((x) => h('div', { class: x.wide ? 'wide' : null }, h('dt', null, x.k), h('dd', null, x.el)))));
      // A saved draft isn't handed in yet, so there Submit is the one button that stands out
      const canSubmit = !!doc.querySelector('form input[name="action"][value="submit"], a[href*="/mod/assign/view.php"][href*="action=submit"]');
      const actions = assignActions(doc, url, !canSubmit && (info.st === 'todo' || info.st === 'draft'));
      const tone = info.st === 'graded' || info.st === 'submitted' ? 'good' : info.overdue ? 'bad' : 'warn';
      const news = [...doc.querySelectorAll('#user-notifications .alert')].map((a) => { const c = a.cloneNode(true); c.querySelectorAll('button, .sr-only').forEach((x) => x.remove()); return clean(c); }).filter(Boolean);
      const block = (title, el) => h('section', { class: 't-block' }, h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, title)), el);
      const head = [
        status ? h('div', null, h('span', { class: 't-pill ' + tone }, status)) : null,
        info.dates.length ? h('ul', { class: 't-quizdates' }, info.dates.map((d) => h('li', null, icon('clock'), h('span', null, d)))) : null,
        actions.length ? h('div', { class: 't-asg-act' }, actions) : null].filter(Boolean);
      body.replaceChildren(...[
        ...news.map((n) => h('div', { class: 't-panel t-asg-note', role: 'status' }, n)),
        head.length || info.grade ? h('section', { class: 't-panel t-quizhead' },
          info.grade ? ring(info.grade.s / info.grade.m, fmtNum(info.grade.s) + '/' + fmtNum(info.grade.m)) : null,
          h('div', { class: 't-quizhead-main' }, head)) : null,
        fb.length ? block(t('feedbackT'), facts(fb)) : null,
        hasText ? block(t('assignInfo'), h('div', { class: 't-panel t-pad-l' }, richIn(text))) : null,
        attached.length ? block(t('attachedF'), h('div', { class: 't-panel' }, fileRows(attached))) : null,
        rows.length ? block(t('yourWork'), facts(rows)) : null].filter(Boolean));
      refreshChrome();
    }).catch(() => { if (!stale(tok)) body.replaceChildren(errorBox(load)); });
    load();
  }
  function viewReview(r, tok) {
    const attempt = +r.arg;
    const cmid = +(r.q.get('cmid') || 0);
    const url = ROOT + '/mod/quiz/review.php?attempt=' + attempt + (cmid ? '&cmid=' + cmid : '');
    const task = tasksStore.items[cmid];
    const titleEl = h('h1', { class: 't-h1' }, task ? tidy(task.n) : t('review'));
    main.append(topbar(t('review'), feat('tasks') ? '#/tasks' : '#/courses'),
      h('div', { class: 't-pagehead' }, h('div', { style: { minWidth: 0 } }, titleEl, task ? h('div', { class: 't-meta' }, courseTag(task.c)) : null),
        h('div', { class: 't-pagehead-act' }, h('a', { class: 't-btn ghost', href: url }, icon('external'), t('openMoodle')))));
    const body = h('div', null, h('div', { class: 't-panel' }, skeleton(6)));
    main.append(body);
    const load = () => quizDoc('review:' + attempt, url).then((doc) => {
      if (stale(tok)) return;
      const rv = parseReviewDoc(doc);
      if (!task && rv.title) titleEl.textContent = rv.title;
      if (!rv.qs.length && !rv.summary.length) { body.replaceChildren(h('div', { class: 't-panel t-empty' }, t('noReview'))); return; }
      const tone = (m) => (!m ? '' : m.s >= m.m ? 'good' : m.s > 0 ? 'warn' : 'bad');
      body.replaceChildren(...[
        h('div', { class: 't-panel t-rvsum' },
          rv.total ? ring(rv.total.s / rv.total.m, fmtNum(rv.total.s) + '/' + fmtNum(rv.total.m)) : null,
          h('dl', { class: 't-rvfacts' }, rv.summary.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))))),
        rv.qs.filter((q) => !q.info).length > 1 ? h('nav', { class: 't-qjump', 'aria-label': t('jumpTo') }, rv.qs.map((q, i) => q.info ? null : h('a', {
          class: 't-qchip ' + tone(q.mark), href: '#', onclick: (e) => { e.preventDefault(); document.getElementById('tsu-q' + i).scrollIntoView({ behavior: 'smooth', block: 'start' }); },
        }, q.no, q.mark ? h('small', null, fmtNum(q.mark.s) + '/' + fmtNum(q.mark.m)) : null))) : null,
        ...rv.qs.map((q, i) => q.info ? h('article', { class: 't-panel t-q', id: 'tsu-q' + i }, q.qtext ? richIn(q.qtext, 't-q-text') : null) : h('article', { class: 't-panel t-q', id: 'tsu-q' + i },
          h('header', { class: 't-q-h' },
            h('b', null, t('questionN', { n: q.no })),
            q.state ? h('span', { class: 't-faint t-small' }, q.state) : null,
            q.mark ? h('span', { class: 't-pill ' + tone(q.mark) }, fmtNum(q.mark.s) + ' / ' + fmtNum(q.mark.m)) : null),
          q.qtext ? richIn(q.qtext, 't-q-text') : null,
          q.answerPre != null || q.answerRich || q.options.length || q.typed ? h('div', { class: 't-q-ans' },
            h('div', { class: 't-q-lab' }, t('yourAnswer')),
            q.answerPre != null ? h('pre', { class: 't-code' }, q.answerPre)
              : q.typed && !q.options.length ? h('p', { class: 't-q-typed' }, q.typed)
              : q.answerRich ? richIn(q.answerRich)
                : h('ul', { class: 't-q-opts' }, q.options.map((o) => h('li', { class: (o.on ? 'on ' : '') + (o.ok ? 'ok' : o.bad ? 'bad' : '') },
                  icon(o.on ? (o.bad ? 'x' : 'check') : 'chev'), h('span', null, o.text))))) : null,
          q.right ? h('div', { class: 't-q-right' }, q.right) : null,
          q.comment ? h('div', { class: 't-q-comment' }, h('div', { class: 't-q-lab' }, icon('msg'), t('teacherComment')), richIn(q.comment)) : null,
          q.general ? richIn(q.general, 't-q-general') : null))].filter(Boolean));
    }).catch(() => { if (!stale(tok)) body.replaceChildren(errorBox(load)); });
    load();
  }


  /* ------------------------------------------------------------------ *
   * Textbook exercises written under course files
   * e.g. "Exercises, page 256, N. 2, 4, 13, 23--28."
   * ------------------------------------------------------------------ */
  const exDone = cleanMap(store.get('exDone', {}), isArr); // cmid -> ["256:2", ...]
  // One exercise number: 12, 12a, 1.2 — but not a year (2026) or a date (15 December)
  const EX_MON = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|janv|févr|fevr|mars|avr|mai|juin|juil|août|aout|sept|déc|янв|фев|мар|апр|мая|май|июн|июл|авг|сен|окт|ноя|дек|იან|თებ|მარ|აპრ|მაი|ივნ|ივლ|აგვ|სექ|ოქტ|ნოე|დეკ)';
  const EX_NUM = '\\d{1,3}(?:\\.\\d{1,3})?[a-z]?(?!\\d|\\.\\d|\\s*' + EX_MON + ')';
  const EX_DASH = '(?:-{1,3}|–|—)';
  const EX_LIST = '((?:' + EX_NUM + '\\s*(?:' + EX_DASH + '\\s*' + EX_NUM + ')?\\s*[,;]?\\s*(?:(?:and|et|და|и)\\s+)?)+)';
  const EX_MARK = '(?:\\bN|\\bNo|\\bNr|\\bNos|\\bn°|\\bn\\u00ba|№|#)';
  const EX_PAGE = new RegExp('(?:\\bpages?|\\bpp?\\.|გვ(?:ერდი)?\\.?|(?<![а-яё])стр(?:аница)?\\.?|(?<![а-яё])с\\.)\\s*(\\d{1,4}(?:\\s*' + EX_DASH + '\\s*\\d{1,4})?)\\s*[,;:.]?\\s*' + EX_MARK + '\\.?\\s*' + EX_LIST, 'gi');
  const EX_ONLY = new RegExp(EX_MARK + '\\.?\\s*' + EX_LIST, 'i');
  function expandNums(str) {
    const out = [];
    str.split(/[,;]|\s(?:and|et|და|и)\s/).forEach((tok) => {
      tok = tok.trim();
      let r = /^(\d+)\s*(?:-{1,3}|–|—)\s*(\d+)$/.exec(tok);
      if (r) {
        let [lo, hi] = [+r[1], +r[2]];
        if (lo > hi) [lo, hi] = [hi, lo];
        // A very long range is more likely a page span than a list to tick: keep its two ends
        if (hi - lo <= 80) { for (let i = lo; i <= hi; i++) out.push(String(i)); } else out.push(String(lo), String(hi));
        return;
      }
      r = /^(\d+)([a-z])\s*(?:-{1,3}|–|—)\s*(\d+)?([a-z])$/i.exec(tok); // 5a-5c or 5a-c
      if (r && (!r[3] || r[3] === r[1])) {
        const a = r[2].toLowerCase().charCodeAt(0), z = r[4].toLowerCase().charCodeAt(0);
        for (let c = Math.min(a, z); c <= Math.max(a, z); c++) out.push(r[1] + String.fromCharCode(c));
        return;
      }
      if (/^\d+(?:\.\d+)?[a-z]?$/i.test(tok)) out.push(tok);
    });
    return [...new Set(out)];
  }
  function parseExercises(txt) {
    if (!txt) return null;
    const byPage = new Map();
    let m;
    EX_PAGE.lastIndex = 0;
    while ((m = EX_PAGE.exec(txt))) {
      const n = expandNums(m[2]);
      const p = m[1].replace(/\s*(?:-{1,3}|–|—)\s*/, '-');
      // The same page named twice is one set, so one tap ticks one chip
      if (n.length) byPage.set(p, [...new Set([...(byPage.get(p) || []), ...n])]);
    }
    const out = [...byPage].map(([p, n]) => ({ p, n }));
    if (!out.length && /exercis|problem|homework|სავარჯიშ|ამოცან|упражн|задач|exercice/i.test(txt)) {
      m = EX_ONLY.exec(txt);
      if (m) { const n = expandNums(m[1]); if (n.length > 1) out.push({ p: '', n }); }
    }
    return out.length ? out : null;
  }
  const exKeys = (it) => it.ex.flatMap((x) => x.n.map((n) => x.p + ':' + n));
  function exCount(it) {
    const done = new Set(exDone[it.id] || []);
    const keys = exKeys(it);
    const d = keys.filter((k) => done.has(k)).length;
    return { done: d, total: keys.length, left: keys.length - d };
  }
  function exSet(it, keys, on) {
    const done = new Set(exDone[it.id] || []);
    keys.forEach((k) => (on ? done.add(k) : done.delete(k)));
    if (done.size) exDone[it.id] = [...done]; else delete exDone[it.id];
    store.set('exDone', exDone);
    document.querySelectorAll('.t-exmode-n').forEach((b) => b.upd && b.upd());
  }

  // Week sections are named like "7 December - 13 December" (in any of the site's languages)
  const MONTHS = [['jan', 'янв', 'იან'], ['feb', 'fév', 'fev', 'фев', 'თებ'], ['mar', 'мар', 'მარ'], ['apr', 'avr', 'апр', 'აპრ'],
    ['may', 'mai', 'мая', 'май', 'მაი'], ['jun', 'juin', 'июн', 'ივნ'], ['jul', 'juil', 'июл', 'ივლ'], ['aug', 'aoû', 'aou', 'авг', 'აგვ'],
    ['sep', 'сен', 'სექ'], ['oct', 'окт', 'ოქტ'], ['nov', 'ноя', 'ნოე'], ['dec', 'déc', 'дек', 'დეკ']];
  function weekRange(name) {
    const re = /(\d{1,2})\s+([^\s\d,.\-–—]+)/g;
    const ds = [];
    let m;
    while ((m = re.exec(name || '')) && ds.length < 2) {
      const w = m[2].toLowerCase();
      const mi = MONTHS.findIndex((ps) => ps.some((p) => w.startsWith(p)));
      if (mi >= 0) ds.push([+m[1], mi]);
    }
    if (ds.length < 2) return null;
    const now = new Date();
    const near = (d, mi) => [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]
      .map((y) => new Date(y, mi, d)).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
    const a = near(...ds[0]);
    let b = near(...ds[1]);
    if (b < a) b = new Date(b.getFullYear() + 1, b.getMonth(), b.getDate());
    return [a, new Date(b.getFullYear(), b.getMonth(), b.getDate(), 23, 59, 59)];
  }
  function exSets(data) {
    const now = new Date();
    const out = [];
    data.sections.filter((s) => !s.unavailable).forEach((s) => {
      const wr = weekRange(s.name);
      const cur = s.current || (wr && wr[0] <= now && now <= wr[1]);
      const past = wr ? wr[0] <= now : true;
      s.items.filter((it) => it.ex).forEach((it) => out.push({ it, sec: tidy(s.name), cur: !!cur, past }));
    });
    return out;
  }

  function exChips(it, onChange) {
    return it.ex.map((x) => h('div', { class: 't-ex-set' },
      x.p ? h('span', { class: 't-ex-page' }, t('exPage', { n: x.p })) : null,
      x.n.map((n) => {
        const key = x.p + ':' + n;
        const b = h('button', {
          class: 't-ex-n', 'aria-pressed': (exDone[it.id] || []).includes(key) ? 'true' : 'false',
          title: (x.p ? t('exPage', { n: x.p }) + ', ' : '') + 'N. ' + n,
          onclick: () => {
            const on = b.getAttribute('aria-pressed') !== 'true';
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
            exSet(it, [key], on);
            if (on && isLively()) popEl(b);
            onChange();
          },
        }, n);
        return b;
      })));
  }
  function exCountEl(it) {
    const el = h('span', { class: 't-ex-count' });
    el.update = () => {
      const c = exCount(it);
      el.classList.toggle('done', !c.left);
      el.replaceChildren(...(c.left ? [t('exLeft', { n: c.left })] : [icon('check'), c.total + '/' + c.total]));
    };
    el.update();
    return el;
  }
  function exStrip(it) {
    const cnt = exCountEl(it);
    return h('div', { class: 't-exs' }, exChips(it, () => cnt.update()), cnt);
  }

  function exView(sets, onAny) {
    const total = () => sets.reduce((a, x) => { const c = exCount(x.it); a.d += c.done; a.t += c.total; return a; }, { d: 0, t: 0 });
    const txt = h('div', { class: 't-exhead-txt' });
    const bar = h('i');
    const upd = () => {
      const tt = total();
      txt.textContent = t('exProgress', { a: tt.d, b: tt.t });
      bar.style.setProperty('--p', (tt.t ? Math.round(tt.d / tt.t * 100) : 0) + '%');
      if (onAny) onAny();
    };
    let hide = sessionStorage.getItem('tsu-exhide') === '1';
    const list = h('div');
    const ordered = [...sets].reverse();
    const firstCur = ordered.findIndex((x) => x.cur);
    let scrolled = false;
    const draw = () => {
      list.replaceChildren(...ordered.map((x, i) => {
        const c = exCount(x.it);
        if (hide && !c.left) return null;
        const future = !x.past && !x.cur;
        const cnt = exCountEl(x.it);
        const card = h('article', { class: 't-panel t-exc' + (x.cur ? ' cur' : '') + (!c.left ? ' fin' : '') + (future ? ' future' : '') },
          h('header', { class: 't-exc-h' },
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('div', { class: 't-exc-week' }, x.cur ? h('b', null, t('exCurrent')) : null, h('span', null, x.sec)),
              h('div', { class: 't-exc-title' },
                h('a', { href: x.it.url, target: '_blank', rel: 'noopener', onclick: (e) => {
                  if (canPreviewMod(x.it.mod, x.it.ftype) && plainClick(e)) { e.preventDefault(); openPreview({ title: x.it.name, item: x.it }); }
                } }, x.it.name))),
            cnt),
          h('div', { class: 't-exs' }, exChips(x.it, () => { cnt.update(); upd(); card.classList.toggle('fin', !exCount(x.it).left); })),
          h('div', { class: 't-exc-foot' },
            h('button', { class: 't-btn ghost', onclick: () => { exSet(x.it, exKeys(x.it), true); draw(); upd(); } }, icon('check'), t('exMarkAll')),
            c.done ? h('button', { class: 't-btn ghost', onclick: () => { exSet(x.it, exKeys(x.it), false); draw(); upd(); } }, t('exClear')) : null));
        if (i === firstCur && !scrolled) { scrolled = true; requestAnimationFrame(() => { if (card.isConnected && !hide) card.scrollIntoView({ block: 'nearest' }); }); }
        return card;
      }).filter(Boolean));
      if (!list.childElementCount) list.append(h('div', { class: 't-panel t-empty t-done-line' }, icon('check'), t('exAllDone')));
    };
    upd(); draw();
    return h('div', null,
      h('div', { class: 't-panel t-exhead' }, h('div', { style: { flex: 1, minWidth: '220px' } }, txt, h('div', { class: 't-exbar' }, bar)),
        h('label', { class: 't-check' }, h('input', { type: 'checkbox', checked: hide ? true : null, onchange: (e) => { hide = e.target.checked; sessionStorage.setItem('tsu-exhide', hide ? '1' : '0'); draw(); } }), h('span', null, t('exHideDone')))),
      h('p', { class: 't-hint', style: { margin: '0 4px 16px' } }, t('exHint')),
      list);
  }

  // For the Tasks page: this week's sets, or the latest unfinished one, per course
  function exTasksBlock() {
    if (!feat('exercises')) return null;
    const rows = [];
    visibleCourseIds().forEach((cid) => {
      const data = getCached(cid);
      if (!data) return;
      const sets = exSets(data).filter((x) => x.past || x.cur);
      if (!sets.length) return;
      let pick = sets.filter((x) => x.cur);
      if (!pick.length) { const open = sets.filter((x) => exCount(x.it).left); pick = open.length ? [open[open.length - 1]] : []; }
      pick.forEach((x) => rows.push(Object.assign({ c: cid }, x)));
    });
    if (!rows.length) return null;
    const left = rows.reduce((n, x) => n + exCount(x.it).left, 0);
    return h('section', { class: 't-block' },
      h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('exTextbook'), left ? h('span', { class: 't-h2-n' }, left) : null)),
      h('div', { class: 't-panel t-list t-pad' }, rows.map((x) => {
        const cnt = exCountEl(x.it);
        return h('div', null,
          h('div', { class: 't-row' },
            h('span', { class: 't-type', vars: { '--tc': courseColor(x.c) } }, (BADGES[LANG] && BADGES[LANG].ex) || 'EX'),
            h('div', { class: 't-row-main' },
              h('a', { class: 't-row-title', href: '#/course/' + x.c + '?ex=1' }, x.it.name),
              h('span', { class: 't-row-sub' }, courseTag(x.c), x.cur ? ' ' + t('exCurrent') : ' ' + x.sec)),
            cnt),
          h('div', { class: 't-exs' }, exChips(x.it, () => cnt.update())));
      })));
  }

  function viewTasks(r, tok) {
    const status = h('span', { class: 't-faint t-small' }, tasksStore.t ? t('updatedAgo', { t: fmtRel(tasksStore.t) }) : '');
    const refreshBtn = h('button', { class: 't-btn', onclick: () => load(true) }, icon('refresh'), t('refresh'));
    main.append(topbar(t('tasks')), pageHead(t('tasks'), t('tasksSub'), [status, refreshBtn]));
    const body = h('div', null, h('div', { class: 't-panel' }, skeleton(5)));
    main.append(body);
    const draw = (list) => {
      list = list.filter((x) => !hiddenCourses.has(x.c));
      const exb = exTasksBlock();
      if (!list.length) { body.replaceChildren(...(exb ? [exb] : [h('div', { class: 't-panel t-empty' }, t('tasksEmpty'))])); return; }
      const byDue = (a, b) => (a.due || 9e9) - (b.due || 9e9) || a.n.localeCompare(b.n);
      const groups = [
        [t('todo'), list.filter((x) => x.st === 'todo' || x.st === 'draft').sort(byDue)],
        [t('submittedL'), list.filter((x) => x.st === 'submitted').sort(byDue)],
        [t('gradedL'), list.filter((x) => x.st === 'graded').sort(byDue)],
        // Quizzes that are closed or not open yet used to disappear from the list
        [t('closedL'), list.filter((x) => x.st === 'closed').sort(byDue)],
      ];
      const blocks = groups.filter(([, l]) => l.length).map(([title, l]) => h('section', { class: 't-block' },
        h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, title, h('span', { class: 't-h2-n' }, l.length))),
        h('div', { class: 't-panel t-list t-pad' }, l.map((x) => taskRow(x)))));
      if (exb) blocks.splice(groups[0][1].length ? 1 : 0, 0, exb);
      body.replaceChildren(...blocks);
    };
    const load = (force) => {
      refreshBtn.disabled = true;
      return getTasks(force, (a, b) => { if (!stale(tok)) status.textContent = t('checkingN', { a, b }); }).then((list) => {
        if (stale(tok)) return;
        draw(list); refreshBtn.disabled = false;
        status.textContent = t('updatedAgo', { t: fmtRel(tasksStore.t) });
        refreshChrome();
      }).catch(() => { if (!stale(tok)) { refreshBtn.disabled = false; if (!Object.keys(tasksStore.items).length) body.replaceChildren(errorBox(() => load(true))); else toast(t('error')); } });
    };
    if (Object.keys(tasksStore.items).length) draw(Object.values(tasksStore.items));
    load(false);
  }
  function tasksWidget(tok) {
    const body = h('div', { class: 't-panel t-pad' });
    // Before anything is known, list what is due soon and mark it as being checked
    const unsub = onTasksPreview((list) => {
      if (stale(tok)) { unsub(); return; }
      if (tasksStore.t) return; // the saved list is already showing
      const l = list.filter((x) => (x.st === 'checking' ? x.due && x.due > NOW() - 14 * 86400 : isTodo(x)))
        .sort((a, b) => (a.due || 9e9) - (b.due || 9e9)).slice(0, 5);
      if (l.length) body.replaceChildren(h('div', { class: 't-list' }, l.map((x) => taskRow(x, true))));
    });
    const draw = () => {
      const l = Object.values(tasksStore.items).filter(isTodo).sort((a, b) => (a.due || 9e9) - (b.due || 9e9)).slice(0, 5);
      body.replaceChildren(l.length ? h('div', { class: 't-list' }, l.map((x) => taskRow(x, true)))
        : tasksStore.t ? h('div', { class: 't-empty t-done-line' }, icon('check'), t('allDone')) : skeleton(2));
    };
    draw();
    if (!tasksStore.t || NOW() - tasksStore.t > 6 * 3600) {
      getTasks(false).then(() => { if (!stale(tok)) { draw(); refreshChrome(); } })
        .catch(() => { if (!stale(tok) && !tasksStore.t) body.replaceChildren(h('div', { class: 't-empty' }, t('error'))); });
    }
    return widget(t('tasks'), '#/tasks', body, counts.tasks || null);
  }

  /* ------------------------------------------------------------------ *
   * Grades: from Moodle (assignments, workshops) plus your own
   * ------------------------------------------------------------------ */
  const myGrades = store.get('myGrades', []).filter(isObj);
  const persistGrades = () => store.set('myGrades', myGrades);
  function allGrades() {
    return Object.values(tasksStore.items).filter((x) => x.grade && x.grade.m > 0 && !hiddenCourses.has(x.c))
      .map((x) => ({ c: x.c, n: tidy(x.n), s: x.grade.s, m: x.grade.m, src: 'moodle', url: reviewHref(x) || x.url }))
      .concat(myGrades.map((x) => Object.assign({ src: 'me' }, x)));
  }
  // Points over points, so a 2-point quiz doesn't count as much as a 50-point exam
  const avgPct = (l) => {
    const ok = l.filter((x) => x.m > 0 && x.s >= 0 && Number.isFinite(x.s / x.m));
    const m = ok.reduce((a, x) => a + x.m, 0);
    return m ? Math.min(100, ok.reduce((a, x) => a + Math.min(x.s, x.m), 0) / m * 100) : 0;
  };
  function ring(p, label) {
    const el = document.createElement('span');
    el.className = 't-ring';
    el.style.setProperty('--p', Math.max(0, Math.min(1, p)));
    el.innerHTML = '<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="bg" cx="60" cy="60" r="52"/><circle class="fg" cx="60" cy="60" r="52" pathLength="1"/></svg>';
    if (label != null) el.append(h('b', { class: 't-ring-l' }, label));
    return el;
  }
  function viewGrades(r, tok) {
    if (!mem.courses) getCourses().then(() => { if (!stale(tok)) render(); }).catch(() => {});
    main.append(topbar(t('grades')), pageHead(t('grades'), t('gradesSub')));
    const body = h('div');
    const courseSel = h('select', { class: 't-input', 'aria-label': t('pickCourse') }, h('option', { value: '0' }, t('general')),
      sortCourses((mem.courses || []).filter((c) => !hiddenCourses.has(c.id))).map((c) => h('option', { value: c.id }, courseName(c))));
    const nameIn = h('input', { class: 't-input', placeholder: t('gradeName'), 'aria-label': t('gradeName') });
    const sIn = h('input', { class: 't-input', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': t('score') });
    const mIn = h('input', { class: 't-input', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: '10', 'aria-label': t('outOf') });
    // "7,5" and "7.5" both work; anything else is not a number
    const num = (v) => (/^\s*\d+(?:[.,]\d+)?\s*$/.test(v) ? parseFloat(v.replace(',', '.')) : NaN);
    const form = h('form', {
      class: 't-panel t-gform', onsubmit: (e) => {
        e.preventDefault();
        const s = num(sIn.value), m = num(mIn.value);
        if (!nameIn.value.trim()) { nameIn.focus(); return; }
        if (!(m > 0 && m <= 100000)) { mIn.setAttribute('aria-invalid', 'true'); mIn.focus(); sfx('bad'); toast(t('gradeBad')); return; }
        if (!(s >= 0 && s <= m)) { sIn.setAttribute('aria-invalid', 'true'); sIn.focus(); sfx('bad'); toast(t('gradeBad')); return; }
        sIn.removeAttribute('aria-invalid'); mIn.removeAttribute('aria-invalid');
        myGrades.push({ id: Date.now(), c: +courseSel.value, n: nameIn.value.trim(), s, m, t: NOW() });
        persistGrades(); buzz(); sfx('good'); nameIn.value = ''; sIn.value = ''; draw(); nameIn.focus();
      },
    },
    h('label', null, h('span', null, t('pickCourse')), courseSel),
    h('label', { class: 'grow' }, h('span', null, t('gradeName')), nameIn),
    h('label', { class: 'num' }, h('span', null, t('score')), sIn),
    h('label', { class: 'num' }, h('span', null, t('outOf')), mIn),
    h('button', { class: 't-btn primary', type: 'submit' }, icon('plus'), t('addGrade')));
    const draw = () => {
      const all = allGrades();
      if (!all.length) { body.replaceChildren(h('div', { class: 't-panel t-empty' }, t('noGrades'))); return; }
      const groups = {};
      all.forEach((g) => (groups[g.c] = groups[g.c] || []).push(g));
      const overall = avgPct(all);
      body.replaceChildren(
        h('div', { class: 't-panel t-gsum' }, ring(overall / 100, fmtNum(Math.round(overall)) + '%'),
          h('div', null, h('div', { class: 't-faint t-small' }, t('overall')), h('b', { class: 't-big' }, fmtNum(Math.round(overall * 10) / 10) + '%'))),
        h('div', { class: 't-gcards' }, Object.keys(groups).map((cid) => {
          const l = groups[cid]; const p = avgPct(l);
          return h('section', { class: 't-panel t-gcard', vars: { '--c': +cid ? courseColor(+cid) : 'var(--acc)' } },
            h('div', { class: 't-gcard-h' }, courseTag(+cid), h('b', null, fmtNum(Math.round(p)) + '%')),
            h('div', { class: 't-mbar' }, h('i', { vars: { '--p': Math.min(100, p) + '%' } })),
            h('div', { class: 't-list' }, l.map((g) => h('div', { class: 't-row' },
              h('div', { class: 't-row-main' },
                g.url ? h('a', { class: 't-row-title', href: g.url }, g.n) : h('span', { class: 't-row-title' }, g.n),
                h('span', { class: 't-row-sub' }, g.src === 'me' ? t('yours') : t('fromMoodle'))),
              h('span', { class: 't-grade' }, fmtNum(g.s) + ' / ' + fmtNum(g.m)),
              g.src === 'me' ? h('button', {
                class: 't-icon-btn', 'aria-label': t('remove'), title: t('remove'),
                onclick: () => { const i = myGrades.findIndex((x) => x.id === g.id); if (i >= 0) myGrades.splice(i, 1); persistGrades(); draw(); },
              }, icon('x')) : null))));
        })));
    };
    main.append(body, h('section', { class: 't-block', style: { marginTop: '32px' } },
      h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('addGrade'))), form));
    draw();
    if (!tasksStore.t) getTasks(false).then(() => { if (!stale(tok)) draw(); }).catch(() => {});
  }

  /* ------------------------------------------------------------------ *
   * Messages: read and reply to conversations, read forum threads
   * ------------------------------------------------------------------ */
  async function getConvMessages(convid) {
    const d = await ajax('core_message_get_conversation_messages', { currentuserid: USERID, convid, newest: true, limitfrom: 0, limitnum: 80 });
    return {
      members: d.members || [],
      messages: (d.messages || []).map((m) => ({ id: m.id, from: m.useridfrom, text: htmlLines(m.text), time: m.timecreated }))
        .sort((a, b) => a.time - b.time || a.id - b.id),
    };
  }
  function initials(name) { return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join(''); }
  function viewChat(r, tok) {
    const convid = +r.arg;
    main.classList.add('chat');
    const head = h('b', { class: 't-chat-name' }, t('messages'));
    const av = h('span', { class: 't-avatar' }, '…');
    main.append(topbar(t('messages'), '#/inbox'),
      h('div', { class: 't-chat-h' },
        h('a', { class: 't-icon-btn t-hide-m', href: '#/inbox', 'aria-label': t('back') }, icon('back')), av, head,
        h('a', { class: 't-btn ghost', href: ROOT + '/message/index.php?convid=' + convid }, icon('external'), h('span', { class: 't-hide-m' }, t('openMoodle')))));
    const list = h('div', { class: 't-chat', role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions' }, skeleton(4));
    const ta = h('textarea', { class: 't-composer-in', rows: 1, placeholder: t('typeMessage'), 'aria-label': t('typeMessage') });
    const sendBtn = h('button', { class: 't-btn primary t-send', type: 'submit', 'aria-label': t('send') }, icon('send'), h('span', { class: 't-hide-m' }, t('send')));
    const form = h('form', { class: 't-composer', onsubmit: (e) => { e.preventDefault(); send(); } }, ta, sendBtn);
    main.append(list, form);
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    const toBottom = () => requestAnimationFrame(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const bubble = (m) => h('div', { class: 't-bubble' + (m.from === USERID ? ' me' : '') },
      h('div', { class: 't-bubble-t' }, m.text), h('time', null, fmtDate(m.time, { hour: '2-digit', minute: '2-digit' })));
    let lastKey = null; // null, so an empty conversation still replaces the loading skeleton
    const draw = (d) => {
      const key = d.messages.map((m) => m.id).join(',');
      if (key === lastKey) return;
      lastKey = key;
      const other = d.members.filter((m) => m.id !== USERID);
      const nm = other.map((m) => m.fullname).join(', ');
      if (nm) { head.textContent = nm; av.textContent = initials(other[0].fullname); }
      if (!d.messages.length) { list.replaceChildren(h('div', { class: 't-empty' }, t('noMessages'))); return; }
      const kids = [];
      let day = '';
      d.messages.forEach((m) => {
        const k = dayLabel(m.time);
        if (k !== day) { day = k; kids.push(h('div', { class: 't-chat-day' }, k)); }
        kids.push(bubble(m));
      });
      list.replaceChildren(...kids);
      toBottom();
    };
    const load = (first) => getConvMessages(convid).then((d) => {
      if (stale(tok)) return;
      draw(d);
      if (first) {
        ajax('core_message_mark_all_conversation_messages_as_read', { userid: USERID, conversationid: convid })
          .then(() => getUnreadMessages()).then((n) => { counts.msgs = n; refreshChrome(); }).catch(() => {});
      }
    }).catch(() => { if (!stale(tok) && first) list.replaceChildren(errorBox(() => load(true))); });
    load(true);
    const iv = setInterval(() => { if (!document.hidden) load(false); }, 15000);
    onLeave(() => clearInterval(iv));
    const send = async () => {
      const text = ta.value.trim();
      if (!text || sendBtn.disabled) return;
      sendBtn.disabled = true;
      list.querySelectorAll('.t-bubble.fail').forEach((b) => b.remove());
      const pending = bubble({ from: USERID, text, time: NOW() });
      pending.classList.add('pending');
      if (list.querySelector('.t-empty, [aria-busy]')) list.replaceChildren();
      list.append(pending); toBottom();
      ta.value = ''; ta.style.height = '';
      try {
        const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        await ajax('core_message_send_messages_to_conversation', { conversationid: convid, messages: [{ text: esc }] });
        pending.classList.remove('pending'); buzz(); sfx('good');
        load(false);
      } catch (e) {
        pending.classList.add('fail'); ta.value = text; sfx('bad'); toast(t('sendFail'));
      } finally { sendBtn.disabled = false; ta.focus(); }
    };
  }

  function parseThreadDoc(doc) {
    const title = clean(doc.querySelector('.discussionname, h3.discussionname') || doc.querySelector('.page-header-headings h1, h1, h2'));
    let cores = [...doc.querySelectorAll('[data-region-content="forum-post-core"]')];
    if (!cores.length) cores = [...doc.querySelectorAll('.forumpost')];
    const posts = cores.map((core) => {
      const post = core.closest('[data-region="post"], article') || core;
      const author = core.querySelector('[data-region="author-name"], .author a, header a[href*="/user/view.php"], a[href*="/user/view.php"]');
      const time = core.querySelector('time');
      const subj = core.querySelector('[data-region-content="forum-post-core-subject"], .subject');
      const content = core.querySelector('.post-content-container, .posting, .content');
      // The reply link from Moodle's own post controls, never one written inside the post text
      const reply = [...post.querySelectorAll('a[href*="/mod/forum/post.php?reply="]')].find((a) => !(content && content.contains(a)));
      const replyId = reply ? (/[?&]reply=(\d+)/.exec(reply.getAttribute('href')) || [])[1] : '';
      let depth = 0, p = post.parentElement;
      while (p) { if (p.matches && p.matches('[data-region="replies"], .indent')) depth++; p = p.parentElement; }
      return {
        author: clean(author), subject: clean(subj), content,
        time: time ? Math.floor(Date.parse(time.getAttribute('datetime')) / 1000) || 0 : 0,
        reply: replyId ? ROOT + '/mod/forum/post.php?reply=' + replyId : '', depth: Math.min(depth, 4),
      };
    });
    return { title, posts };
  }
  function viewThread(r, tok) {
    const d = +r.arg;
    const url = ROOT + '/mod/forum/discuss.php?d=' + d;
    const titleEl = h('h1', { class: 't-h1' }, t('thread'));
    const act = h('div', { class: 't-pagehead-act' }, h('a', { class: 't-btn ghost', href: url }, icon('external'), t('openMoodle')));
    main.append(topbar(t('thread'), '#/inbox'), h('div', { class: 't-pagehead' }, titleEl, act));
    const body = h('div', null, h('div', { class: 't-panel' }, skeleton(5)));
    main.append(body);
    const load = () => fetchDoc(url).then((doc) => {
      if (stale(tok)) return;
      const th = parseThreadDoc(doc);
      if (th.title) { titleEl.textContent = th.title; document.title = th.title + ' · e-learning'; }
      const replyUrl = (th.posts.find((p) => p.reply) || {}).reply;
      if (replyUrl) act.prepend(h('a', { class: 't-btn primary', href: replyUrl }, icon('msg'), t('replyMoodle')));
      if (!th.posts.length) { body.replaceChildren(h('div', { class: 't-panel t-empty' }, t('noAnnouncements'))); return; }
      body.replaceChildren(h('div', { class: 't-thread' }, th.posts.map((p) => h('article', { class: 't-post t-panel', vars: { '--dep': p.depth } },
        h('header', { class: 't-post-h' }, h('span', { class: 't-avatar' }, initials(p.author)),
          h('div', { class: 't-row-main' }, h('b', null, p.author || '—'), p.time ? h('span', { class: 't-row-sub' }, fmtRel(p.time)) : null)),
        p.subject && p.subject !== th.title ? h('h3', { class: 't-post-s' }, p.subject) : null,
        p.content ? richIn(p.content) : null))));
    }).catch(() => { if (!stale(tok)) body.replaceChildren(errorBox(load)); });
    load();
  }
  function threadHref(u) {
    const m = /\/mod\/forum\/discuss\.php\?d=(\d+)/.exec(u || '');
    return feat('chat') && m ? '#/thread/' + m[1] : null;
  }

  /* ------------------------------------------------------------------ *
   * Study timer
   * ------------------------------------------------------------------ */
  const study = { sessions: [], running: null };
  // Re-read what other tabs saved, so two open tabs don't overwrite each other's sessions
  function studySync() {
    const raw = store.get('study', { sessions: [], running: null });
    study.sessions = isArr(raw.sessions) ? raw.sessions.filter((x) => isObj(x) && typeof x.s === 'number' && typeof x.d === 'number') : [];
    study.running = isObj(raw.running) && typeof raw.running.s === 'number' ? raw.running : null;
    if (study.running && !studyIv) studyEnsureTick();
  }
  const persistStudy = () => store.set('study', study);
  let studyIv = null;
  studySync();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const was = JSON.stringify(study.running);
    studySync();
    if (JSON.stringify(study.running) !== was) { if (route().name === 'study') render(); else refreshChrome(); }
  });
  const inWeek = (x, ws) => Math.max(0, x.s + x.d - Math.max(x.s, ws));
  const studyWeekTotal = () => { const ws = weekStart(); return study.sessions.reduce((a, x) => a + inWeek(x, ws), 0); };
  function studyTick() {
    const r = study.running;
    if (!r) { clearInterval(studyIv); studyIv = null; return; }
    const el = NOW() - r.s;
    if (r.lim && el >= r.lim * 60) { studyStop(true); return; }
    const shown = r.lim ? r.lim * 60 - el : el;
    document.querySelectorAll('[data-clock]').forEach((x) => { x.textContent = fmtClock(shown); });
    document.querySelectorAll('[data-ring]').forEach((x) => x.style.setProperty('--p', r.lim ? el / (r.lim * 60) : (el % 3600) / 3600));
  }
  function studyEnsureTick() { if (study.running && !studyIv) { studyIv = setInterval(studyTick, 1000); studyTick(); } }
  function studyStart(c, lim) {
    studySync();
    if (study.running) studyStop(false);
    study.running = { c, s: NOW(), lim };
    persistStudy(); buzz(); studyEnsureTick(); refreshChrome();
  }
  function studyStop(finished) {
    studySync();
    const r = study.running;
    if (!r) { clearInterval(studyIv); studyIv = null; refreshChrome(); return; }
    const d = Math.min(NOW() - r.s, r.lim ? r.lim * 60 : 1e9);
    if (d >= 60) study.sessions.unshift({ c: r.c, s: r.s, d });
    if (study.sessions.length > 400) study.sessions.length = 400;
    study.running = null;
    persistStudy();
    if (finished) {
      const msg = t('focusDone', { t: fmtDur(d), c: courseLabel(r.c) });
      toast(msg, 8000); sfx('timer');
      try { if (navigator.vibrate) navigator.vibrate([90, 60, 90]); } catch (e) { /* ignore */ }
      try { if (window.Notification && Notification.permission === 'granted') new Notification('TSU', { body: msg }); } catch (e) { /* ignore */ }
    }
    refreshChrome();
    if (route().name === 'study') render();
    document.querySelectorAll('[data-study-widget]').forEach((el) => el.replaceWith(studyWidget()));
  }
  function viewStudy(r, tok) {
    if (!mem.courses) getCourses().then(() => { if (!stale(tok)) render(); }).catch(() => {});
    main.append(topbar(t('study')), pageHead(t('study'), t('studySub')));
    const run = study.running;
    let selC = run ? run.c : +(store.get('studyCourse', 0));
    let selL = run ? run.lim : +(store.get('studyLen', 25));
    const card = h('section', { class: 't-panel t-scard', vars: { '--c': selC ? courseColor(selC) : 'var(--acc)' } });
    const clock = h('div', { class: 't-sclock', 'data-clock': '' }, fmtClock(selL * 60));
    const rg = ring(0); rg.setAttribute('data-ring', ''); rg.append(clock);
    const sel = h('select', {
      class: 't-input', disabled: run ? true : null, 'aria-label': t('pickCourse'),
      onchange: (e) => { selC = +e.target.value; store.set('studyCourse', selC); card.style.setProperty('--c', selC ? courseColor(selC) : 'var(--acc)'); },
    }, h('option', { value: '0' }, t('general')),
    sortCourses((mem.courses || []).filter((c) => !hiddenCourses.has(c.id))).map((c) => h('option', { value: c.id, selected: c.id === selC ? true : null }, courseName(c))));
    const lens = [[25, t('minN', { n: 25 })], [50, t('minN', { n: 50 })], [90, t('minN', { n: 90 })], [0, t('noLimit')]];
    const seg = h('div', { class: 't-seg' }, lens.map(([v, l]) => h('button', {
      type: 'button', 'aria-pressed': selL === v ? 'true' : 'false', disabled: run ? true : null,
      onclick: (e) => { selL = v; store.set('studyLen', v); seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false')); clock.textContent = fmtClock(v * 60); },
    }, l)));
    const notify = window.Notification && Notification.permission === 'default'
      ? h('button', { class: 't-btn ghost', type: 'button', onclick: (e) => { Notification.requestPermission().catch(() => {}); e.currentTarget.remove(); } }, icon('clock'), t('notifyEnd')) : null;
    card.append(rg, h('div', { class: 't-scard-ctl' },
      run ? h('div', { class: 't-muted' }, t('studying', { c: courseLabel(run.c) })) : null,
      h('label', { class: 't-field' }, h('span', null, t('pickCourse')), sel),
      h('div', { class: 't-field' }, h('span', null, t('length')), seg),
      h('div', { class: 't-scard-go' },
        run ? h('button', { class: 't-btn t-sbtn', onclick: () => studyStop(false) }, icon('stop'), t('stop'))
          : h('button', { class: 't-btn primary t-sbtn', onclick: () => { studyStart(selC, selL); render(); } }, icon('play'), t('start')),
        notify)));
    main.append(card);
    if (run) studyTick();

    // This week
    const ws = weekStart();
    const wk = study.sessions.filter((x) => inWeek(x, ws) > 0);
    const total = wk.reduce((a, x) => a + inWeek(x, ws), 0);
    const byC = {};
    wk.forEach((x) => { byC[x.c] = (byC[x.c] || 0) + inWeek(x, ws); });
    const rows = Object.entries(byC).sort((a, b) => b[1] - a[1]);
    const max = rows.length ? rows[0][1] : 1;
    const days = Array.from({ length: 7 }, (_, i) => {
      const a = ws + i * 86400;
      return { a, d: wk.reduce((x, s) => x + Math.max(0, Math.min(s.s + s.d, a + 86400) - Math.max(s.s, a)), 0) };
    });
    const dmax = Math.max(1, ...days.map((x) => x.d));
    const todayIdx = Math.floor((NOW() - ws) / 86400);
    main.append(h('section', { class: 't-block' },
      h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('weekTotal'), h('span', { class: 't-h2-n' }, fmtDur(total)))),
      h('div', { class: 't-panel t-sweek' },
        h('div', { class: 't-wbars', 'aria-label': t('weekTotal') }, days.map((x, i) => h('div', { class: 't-wbar' + (i === todayIdx ? ' today' : ''), title: fmtDur(x.d) },
          h('i', { vars: { '--h': Math.round((x.d / dmax) * 100) + '%' } }),
          h('span', null, intl('DateTimeFormat', { weekday: 'narrow' }).format(new Date(x.a * 1000)))))),
        rows.length ? h('div', { class: 't-sbycourse' }, rows.map(([c, d]) => h('div', { class: 't-sbc', vars: { '--c': +c ? courseColor(+c) : 'var(--acc)' } },
          h('div', { class: 't-sbc-h' }, h('span', null, courseLabel(+c)), h('b', null, fmtDur(d))),
          h('div', { class: 't-mbar' }, h('i', { vars: { '--p': Math.round((d / max) * 100) + '%' } })))))
          : h('div', { class: 't-empty' }, t('noStudy')))));
    if (study.sessions.length) {
      main.append(h('section', { class: 't-block' },
        h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('sessions'))),
        h('div', { class: 't-panel t-list t-pad' }, study.sessions.slice(0, 10).map((s) => h('div', { class: 't-row' },
          h('div', { class: 't-row-main' }, h('span', { class: 't-meta' }, courseTag(s.c)), h('span', { class: 't-row-sub' }, dayLabel(s.s) + ', ' + fmtDate(s.s, { hour: '2-digit', minute: '2-digit' }))),
          h('b', { class: 't-grade' }, fmtDur(s.d)))))));
    }
  }
  function studyWidget() {
    const r = study.running;
    const body = h('div', { class: 't-panel t-swidget', vars: { '--c': r && r.c ? courseColor(r.c) : 'var(--acc)' } });
    if (r) {
      body.append(h('div', { class: 't-swidget-main' }, h('span', { class: 't-swidget-clock', 'data-clock': '' }, ''), h('span', { class: 't-muted t-small' }, t('studying', { c: courseLabel(r.c) }))),
        h('button', { class: 't-btn', onclick: () => studyStop(false) }, icon('stop'), t('stop')));
    } else {
      body.append(h('div', { class: 't-swidget-main' }, h('span', { class: 't-faint t-small' }, t('weekTotal')), h('b', { class: 't-swidget-total' }, fmtDur(studyWeekTotal()))),
        h('a', { class: 't-btn primary', href: '#/study' }, icon('play'), t('start')));
    }
    const w = widget(t('study'), null, body);
    w.setAttribute('data-study-widget', '');
    if (r) setTimeout(studyTick, 0);
    return w;
  }

  // The original Moodle page for the current view (a course stays a course)
  function classicHref() {
    const r = route();
    if (r.name === 'course' && r.arg) return ROOT + '/course/view.php?id=' + encodeURIComponent(r.arg) + '&classic=1';
    return ROOT + '/my/?classic=1';
  }

  /* ------------------------------------------------------------------ *
   * More (mobile menu)
   * ------------------------------------------------------------------ */
  function viewMore() {
    const n = navItems();
    const inTab = new Set(tabKeys());
    const items = [...n.main, ...n.tools].filter(([k]) => !inTab.has(k));
    main.append(topbar(t('more')), h('h1', { class: 't-h1', style: { marginBottom: '20px' } }, t('more')),
      h('div', { class: 't-moregrid' }, items.map(([, href, ic, label, ck]) => h('a', { class: 't-moretile', href },
        icon(ic), h('span', null, label), ck && countOf(ck) ? h('span', { class: 't-count' }, countOf(ck)) : null)),
        h('a', { class: 't-moretile', href: classicHref() }, icon('external'), h('span', null, t('classic')))));
  }

  /* ------------------------------------------------------------------ *
   * View: Search
   * ------------------------------------------------------------------ */
  function viewSearch(r, tok) {
    const q0 = r.q.get('q') || '';
    const input = h('input', { type: 'search', placeholder: t('searchPh'), value: q0, 'aria-label': t('search'), autocomplete: 'off' });
    const courseRes = h('div'), fileRes = h('div');
    const results = h('div', null, courseRes, fileRes);
    const meta = h('p', { class: 't-hint', style: { margin: '-12px 0 24px' } });
    const fsOn = feat('fileSearch') && typeof indexedDB !== 'undefined';
    main.append(topbar(t('search')), h('h1', { class: 't-h1', style: { marginBottom: '20px' } }, t('search')),
      h('label', { class: 't-search' }, icon('search'), input), meta,
      ...(fsOn ? [fsPanel(tok, () => run(input.value))] : []), results);
    // Once files have been read, catch up on new ones at most once a day
    if (fsOn && store.get('fsLast', 0) && NOW() - store.get('fsLast', 0) > 86400 && !fsState.running) fsIndex();
    let runN = 0;

    const updateMeta = () => {
      const ids = store.get('cachedCourses', []).filter(isNumOrStr);
      const times = ids.map((id) => (getCached(id) || {}).t || 0).filter(Boolean);
      const newest = times.length ? Math.max(...times) : 0;
      meta.replaceChildren(
        ids.length ? t('indexAge', { n: ids.length, t: fmtRel(newest) }) : t('indexNone'), ' ',
        h('button', { class: 't-btn ghost', style: { height: '28px', padding: '0 8px', verticalAlign: 'middle' }, onclick: reindex }, icon('refresh'), t('refreshIndex')));
    };
    const reindex = async () => {
      const list = (await getCourses().catch(() => [])).filter((c) => !hiddenCourses.has(c.id));
      const p = progressToast(t('indexing', { a: 0, b: list.length }));
      await pool(list, 2, (c) => getCourseContent(c.id, { force: true }), (d, n) => p.set(t('indexing', { a: d, b: n }), d / n));
      p.done(t('indexAge', { n: list.length, t: t('justNow') }));
      if (!stale(tok)) { updateMeta(); run(input.value); }
    };

    const run = (q) => {
      if (stale(tok)) return;
      q = q.trim();
      history.replaceState(null, '', '#/search' + (q ? '?q=' + encodeURIComponent(q) : ''));
      const my = ++runN;
      fileRes.replaceChildren();
      if (!q) {
        courseRes.replaceChildren(recentSearches.length
          ? h('div', null, h('h2', { class: 't-h2', style: { marginBottom: '12px' } }, t('recent')),
            recentSearches.map((s) => h('button', { class: 't-chip', onclick: () => { input.value = s; run(s); } }, s)))
          : h('p', { class: 't-muted' }, t('shortcuts')));
        return;
      }
      const nq = norm(q);
      const groups = [];
      const courses = mem.courses || (storedCourses() || { list: [] }).list;
      const ids = new Set([...store.get('cachedCourses', []).filter(isNumOrStr), ...courses.map((c) => c.id)]);
      ids.forEach((id) => {
        const c = courses.find((x) => x.id === id) || { id, fullname: (getCached(id) || {}).title || '' };
        const data = getCached(id);
        const hits = [];
        const nameHit = norm(courseName(c)).includes(nq) || norm(c.fullname).includes(nq);
        if (data) {
          data.sections.forEach((s) => {
            if (s.unavailable) return;
            s.items.forEach((it) => {
              const text = it.mod === 'label' ? it.text : it.name;
              if (text && norm(text).includes(nq)) hits.push({ it, s });
            });
            if (norm(s.name).includes(nq)) hits.push({ section: s });
          });
        }
        const noteHit = notes[id] && norm(notes[id]).includes(nq);
        if (nameHit || hits.length || noteHit) groups.push({ c, hits, nameHit, noteHit });
      });
      const noneYet = () => h('p', { class: 't-muted' }, t('noResults', { q }));
      if (fsOn) {
        fsSearch(q).then((hits) => {
          if (my !== runN || stale(tok)) return;
          if (hits.length) {
            fileRes.replaceChildren(h('div', { class: 't-res-group' },
              h('h3', null, icon('note'), t('fsTitle')),
              h('div', { class: 't-list' }, hits.map((hit) => fsHitRow(hit, q)))));
            if (!groups.length) courseRes.replaceChildren();
          }
        }).catch(() => {});
      }
      if (!groups.length) { courseRes.replaceChildren(noneYet()); return; }
      courseRes.replaceChildren(...groups.map((g) => h('div', { class: 't-res-group' },
        h('h3', null, h('i', { class: 't-dot', vars: { '--c': courseColor(g.c.id) } }), h('a', { href: '#/course/' + g.c.id }, highlight(courseName(g.c), q))),
        h('div', { class: 't-list' },
          g.noteHit ? h('a', { class: 't-row', href: '#/course/' + g.c.id, onclick: () => sessionStorage.setItem('tsu-notes', '1') },
            h('span', { class: 't-type', vars: { '--tc': '#E8B86B' } }, icon('note')),
            h('div', { class: 't-row-main' }, h('span', { class: 't-row-title' }, highlight(snippet(notes[g.c.id], q), q)), h('span', { class: 't-row-sub' }, t('notes')))) : null,
          g.hits.slice(0, 12).map((hit) => hit.section
            ? h('a', { class: 't-row', href: '#/course/' + g.c.id },
              h('span', { class: 't-type', vars: { '--tc': '#6E7482' } }, '§'),
              h('div', { class: 't-row-main' }, h('span', { class: 't-row-title' }, highlight(tidy(hit.section.name), q))))
            : h('div', { class: 't-row' }, typeBadge(hit.it),
              h('div', { class: 't-row-main' },
                h('a', { class: 't-row-title', href: hit.it.mod === 'label' ? '#/course/' + g.c.id : hit.it.url, target: hit.it.mod === 'resource' || hit.it.mod === 'url' ? '_blank' : null, rel: 'noopener' },
                  highlight(hit.it.mod === 'label' ? snippet(hit.it.text, q) : hit.it.name, q)),
                h('span', { class: 't-row-sub' }, tidy(hit.s.name))),
              hit.it.mod === 'resource' ? h('div', { class: 't-row-act' }, h('button', { class: 't-icon-btn', 'aria-label': t('download'), onclick: () => downloadItems([hit.it], hit.it.name) }, icon('download'))) : null))))));
    };
    let timer;
    onLeave(() => clearTimeout(timer));
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => run(input.value), 120); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && input.value.trim()) {
        const v = input.value.trim();
        const i = recentSearches.indexOf(v); if (i >= 0) recentSearches.splice(i, 1);
        recentSearches.unshift(v); recentSearches.length = Math.min(recentSearches.length, 8); persist.recent();
      }
    });
    updateMeta();
    run(q0);
    if (!mem.courses) getCourses().then(() => { if (!stale(tok)) run(input.value); }).catch(() => {});
    setTimeout(() => input.focus(), 0);
  }
  function snippet(text, q) {
    const { n, map } = normMap(text || '');
    const nq = norm(q);
    const j = n.indexOf(nq);
    if (j < 0) return text.slice(0, 120);
    const i = map[j], end = map[j + nq.length];
    let st = Math.max(0, i - 40);
    while (st > 0 && /[\u0300-\u036f]/.test(text[st])) st--; // don't start on a lone accent
    return (st ? '…' : '') + text.slice(st, end + 80).replace(/\n/g, ' ') + (end + 80 < text.length ? '…' : '');
  }

  /* ------------------------------------------------------------------ *
   * View: Inbox
   * ------------------------------------------------------------------ */
  function viewInbox(r, tok) {
    main.append(topbar(t('inbox')), h('h1', { class: 't-h1', style: { marginBottom: '28px' } }, t('inbox')));
    const nBox = h('section', { class: 't-block' },
      h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('notifications')), h('span')), skeleton(4));
    const mBox = h('section', { class: 't-block' },
      h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('messages')),
        h('a', { class: 't-btn ghost', href: ROOT + '/message/index.php' }, icon('external'), t('openMessages'))), skeleton(3));
    main.append(h('div', { class: 't-home-grid' }, nBox, mBox));

    const loadN = () => getNotifications().then((n) => {
      if (stale(tok)) return;
      counts.notif = n.unread; refreshChrome();
      nBox.firstChild.lastChild.replaceWith(n.unread ? h('button', {
        class: 't-btn ghost', onclick: () => ajax('core_message_mark_all_notifications_as_read', { useridto: USERID, useridfrom: 0 }).then(() => render()).catch(() => toast(t('error'))),
      }, icon('check'), t('markAllRead')) : h('span'));
      nBox.lastChild.replaceWith(n.list.length ? notifList(n.list) : h('div', { class: 't-empty' }, t('noNotifications')));
    }).catch(() => { if (!stale(tok)) nBox.lastChild.replaceWith(errorBox(loadN)); });
    loadN();

    const loadM = () => getConversations().then((list) => {
      if (stale(tok)) return;
      mBox.lastChild.replaceWith(list.length ? h('div', { class: 't-list' }, list.map((c) => h('a', { class: 't-row', href: feat('chat') ? '#/chat/' + c.id : ROOT + c.url },
        h('span', { class: c.unread ? 't-unread' : 't-read' }),
        h('div', { class: 't-row-main' },
          h('span', { class: 't-row-title', style: { fontWeight: c.unread ? 600 : 400 } }, c.name),
          h('span', { class: 't-row-sub', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.text)),
        c.time ? h('span', { class: 't-faint t-small' }, fmtRel(c.time)) : null))) : h('div', { class: 't-empty' }, t('noMessages')));
    }).catch(() => { if (!stale(tok)) mBox.lastChild.replaceWith(errorBox(loadM)); });
    loadM();
  }

  /* ------------------------------------------------------------------ *
   * View: Catalog (all categories and courses, expanding in place)
   * ------------------------------------------------------------------ */
  const savedCats = store.get('savedCats', []).filter(isNumOrStr);
  const persistSavedCats = () => store.set('savedCats', savedCats);

  function parseCatTree(doc) {
    const list = [];
    const byPath = {};
    doc.querySelectorAll('select[name="jump"] option').forEach((o) => {
      const m = /categoryid=(\d+)/.exec(o.value || '');
      if (!m) return;
      const parts = o.textContent.split(' / ').map((x) => x.trim());
      const path = parts.join(' / ');
      const parent = byPath[parts.slice(0, -1).join(' / ')];
      const node = { id: +m[1], name: parts[parts.length - 1], path, parent: parent ? parent.id : 0 };
      byPath[path] = node;
      list.push(node);
    });
    return list;
  }

  async function getCatTree(force) {
    const c = store.get('catTree', null);
    if (isObj(c) && isArr(c.list) && c.list.length && !force && NOW() - c.t < 7 * 86400) return c.list;
    let list = initialCatDoc ? parseCatTree(initialCatDoc) : [];
    if (!list.length) list = parseCatTree(await fetchDoc('/course/index.php'));
    if (!list.length) {
      // The root page may not carry the category menu; any category page does
      const root = await fetchDoc('/course/index.php');
      const a = root.querySelector('a[href*="categoryid="]');
      if (a) list = parseCatTree(await fetchDoc(a.getAttribute('href')));
    }
    if (list.length) store.set('catTree', { t: NOW(), list });
    return list;
  }

  function parseCourseBoxes(doc) {
    const out = [];
    const seenIds = new Set();
    const boxes = doc.querySelectorAll('.coursebox');
    const fromLink = (a, box) => {
      const m = /[?&]id=(\d+)/.exec(a.getAttribute('href') || '');
      if (!m || seenIds.has(+m[1])) return;
      seenIds.add(+m[1]);
      const teachers = box ? [...box.querySelectorAll('.teachers li, .course-contacts li, .teachers a')].map((li) => li.textContent.replace(/^[^:]*:\s*/, '').trim()).filter(Boolean) : [];
      const enrol = box ? [...box.querySelectorAll('.enrolmenticons [title], .enrolmenticons [aria-label]')].map((x) => x.getAttribute('title') || x.getAttribute('aria-label')).filter(Boolean) : [];
      const cat = box && box.querySelector('.coursecat a, .course-category a');
      out.push({ id: +m[1], name: a.textContent.replace(/\s+/g, ' ').trim(), teachers: [...new Set(teachers)], enrol: [...new Set(enrol)], cat: cat ? cat.textContent.trim() : '' });
    };
    boxes.forEach((box) => {
      const a = box.querySelector('.coursename a, h3 a[href*="/course/view.php"], a[href*="/course/view.php?id="]');
      if (a) fromLink(a, box);
    });
    if (!boxes.length) {
      const scope = doc.querySelector('[role="main"]') || doc.body;
      scope.querySelectorAll('a[href*="/course/view.php?id="]').forEach((a) => { if (a.textContent.trim()) fromLink(a, a.closest('li, div')); });
    }
    return out;
  }

  async function getCatCourses(id, force) {
    const key = 'catCourses:' + id;
    const c = store.get(key, null);
    if (isObj(c) && isArr(c.list) && !force && NOW() - c.t < 86400) return c.list;
    const doc = await fetchDoc('/course/index.php?categoryid=' + id + '&browse=courses&perpage=500&page=0');
    const list = parseCourseBoxes(doc);
    store.set(key, { t: NOW(), list });
    const ck = store.get('catKeys', []).filter(isStr);
    if (!ck.includes(key)) { ck.push(key); store.set('catKeys', ck); }
    return list;
  }

  function viewCatalog(r, tok) {
    const target = +r.arg || 0;
    const q0 = r.q.get('q') || '';
    const openSet = new Set(JSON.parse(sessionStorage.getItem('tsu-cat-open') || '[]'));
    const saveOpen = () => sessionStorage.setItem('tsu-cat-open', JSON.stringify([...openSet]));
    const enrolledIds = new Set((mem.courses || (storedCourses() || { list: [] }).list).map((c) => c.id));

    const input = h('input', { type: 'search', placeholder: t('catSearchPh'), value: q0, 'aria-label': t('catSearchPh'), autocomplete: 'off' });
    const savedBox = h('div');
    const results = h('div');
    const treeBox = h('div', null, skeleton(8));
    main.append(topbar(t('catalog'), '#/courses'),
      h('h1', { class: 't-h1' }, t('catalog')),
      h('p', { class: 't-sub' }, t('catalogSub')),
      h('label', { class: 't-search' }, icon('search'), input),
      savedBox, results, treeBox);

    let tree = [], byId = {}, kids = {};

    const courseRow = (c, depth, showCat) => {
      const isMine = enrolledIds.has(c.id);
      return h('div', { class: 't-crs', vars: { '--d': depth } },
        h('i', { class: 't-dot', vars: { '--c': isMine ? courseColor(c.id) : 'var(--line)' } }),
        h('div', { class: 't-crs-main' },
          h('a', { href: isMine ? '#/course/' + c.id : ROOT + '/course/view.php?id=' + c.id }, tidy(c.name)),
          (c.teachers.length || (showCat && c.cat)) ? h('span', { class: 't-crs-sub' }, [showCat && c.cat ? c.cat : null, c.teachers.join(', ')].filter(Boolean).join('  ·  ')) : null),
        isMine ? h('span', { class: 't-tag acc' }, t('enrolled')) : null,
        c.enrol.slice(0, 2).map((e) => h('span', { class: 't-tag', title: e }, e)));
    };

    const starBtn = (node, rerender) => {
      const on = savedCats.includes(node.id);
      return h('button', {
        class: 't-icon-btn t-star', 'aria-pressed': on ? 'true' : 'false', title: on ? t('unsaveCat') : t('saveCat'), 'aria-label': on ? t('unsaveCat') : t('saveCat'),
        onclick: (e) => { const row = e.currentTarget.parentNode; const i = savedCats.indexOf(node.id); if (i >= 0) savedCats.splice(i, 1); else savedCats.push(node.id); persistSavedCats(); renderSaved(); rerender(); popEl(row.querySelector('.t-star svg')); buzz(); },
      }, icon('star'));
    };

    function nodeEl(node, depth) {
      const wrap = h('div', { class: 't-node', 'data-cat': node.id });
      const kidsBox = h('div', { class: 't-node-kids', vars: { '--d': depth } });
      const toggle = h('button', { class: 't-node-toggle', 'aria-expanded': 'false' }, icon('chev'), h('span', { class: 't-node-name' }, node.name));
      const row = h('div', { class: 't-node-row', vars: { '--d': depth } }, toggle);
      const refreshStar = () => { const old = row.querySelector('.t-star'); const nb = starBtn(node, refreshStar); if (old) old.replaceWith(nb); else row.appendChild(nb); };
      refreshStar();
      const open = () => {
        toggle.setAttribute('aria-expanded', 'true');
        const children = kids[node.id] || [];
        const courseBox = h('div', null, h('div', { class: 't-node-note', vars: { '--d': depth } }, t('loading')));
        kidsBox.replaceChildren(...children.map((k) => nodeEl(k, depth + 1)), courseBox);
        getCatCourses(node.id).then((list) => {
          courseBox.replaceChildren(...(list.length ? list.map((c) => courseRow(c, depth)) : (children.length ? [] : [h('div', { class: 't-node-note', vars: { '--d': depth } }, t('noCoursesInCat'))])));
        }).catch(() => courseBox.replaceChildren(h('div', { class: 't-node-note', vars: { '--d': depth } }, t('error'))));
      };
      toggle.addEventListener('click', () => {
        if (toggle.getAttribute('aria-expanded') === 'true') { toggle.setAttribute('aria-expanded', 'false'); kidsBox.replaceChildren(); openSet.delete(node.id); }
        else { open(); openSet.add(node.id); }
        saveOpen();
      });
      wrap.append(row, kidsBox);
      if (openSet.has(node.id)) open();
      return wrap;
    }

    function renderTree() {
      const roots = kids[0] || [];
      treeBox.replaceChildren(
        h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('categories')),
          h('button', { class: 't-btn ghost', onclick: () => { openSet.clear(); saveOpen(); renderTree(); } }, t('collapseAll'))),
        h('div', { class: 't-tree' }, roots.map((n) => nodeEl(n, 0))));
    }

    function renderSaved() {
      const items = savedCats.map((id) => byId[id]).filter(Boolean);
      savedBox.replaceChildren(...(items.length ? [
        h('h2', { class: 't-h2', style: { marginBottom: '10px' } }, t('savedCats')),
        h('div', { class: 't-saved' }, items.map((n) => h('a', { class: 't-chip', href: '#/catalog/' + n.id, title: n.path }, icon('star'), n.name)))] : []));
    }

    function reveal(id) {
      // Open every ancestor, then scroll to and flash the category
      let n = byId[id];
      const chain = [];
      while (n) { chain.unshift(n.id); n = byId[n.parent]; }
      chain.forEach((x) => openSet.add(x));
      saveOpen();
      renderTree();
      requestAnimationFrame(() => {
        const el = treeBox.querySelector('[data-cat="' + id + '"] > .t-node-row');
        if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); }
      });
    }

    let searchTimer, searchSeq = 0;
    onLeave(() => clearTimeout(searchTimer));
    function runSearch(q, full) {
      if (stale(tok)) return;
      q = q.trim();
      history.replaceState(null, '', '#/catalog' + (q ? '?q=' + encodeURIComponent(q) : ''));
      if (!q) { results.replaceChildren(); treeBox.hidden = false; savedBox.hidden = false; return; }
      treeBox.hidden = true; savedBox.hidden = true;
      const nq = norm(q);
      const cats = tree.filter((n) => norm(n.name).includes(nq)).slice(0, 40);
      // Courses already seen in any opened category
      const local = [];
      const seenC = new Set();
      tree.forEach((n) => { const c = store.get('catCourses:' + n.id, null); if (isObj(c) && isArr(c.list)) c.list.forEach((x) => { if (!seenC.has(x.id) && norm(x.name).includes(nq)) { seenC.add(x.id); local.push(Object.assign({ cat: x.cat || n.name }, x)); } }); });
      const courseBox = h('div', { class: 't-tree' }, local.slice(0, 30).map((c) => courseRow(c, 0, true)));
      const status = h('p', { class: 't-hint' }, full ? t('searchingAll') : t('pressEnter'));
      results.replaceChildren(
        h('section', { class: 't-block' }, h('h2', { class: 't-h2', style: { marginBottom: '10px' } }, t('matchCats')),
          cats.length ? h('div', { class: 't-tree' }, cats.map((n) => h('a', { class: 't-row', href: '#/catalog/' + n.id, style: { borderRadius: 0, borderBottom: '1px solid var(--line)' } },
            icon('folder'), h('div', { class: 't-row-main' }, h('span', { class: 't-row-title' }, highlight(n.name, q)),
              n.path !== n.name ? h('span', { class: 't-crumb' }, n.path.split(' / ').slice(0, -1).join(' / ')) : null)))) : h('p', { class: 't-muted' }, t('noCatMatch'))),
        h('section', { class: 't-block' }, h('h2', { class: 't-h2', style: { marginBottom: '10px' } }, t('matchCourses')), status, courseBox));
      if (!full || q.length < 2) return;
      const seq = ++searchSeq;
      fetchDoc('/course/search.php?search=' + encodeURIComponent(q) + '&perpage=100').then((doc) => {
        if (seq !== searchSeq || stale(tok)) return;
        const found = parseCourseBoxes(doc);
        found.forEach((c) => { if (!seenC.has(c.id)) { seenC.add(c.id); local.push(c); } });
        status.remove();
        courseBox.replaceChildren(...(local.length ? local.map((c) => courseRow(c, 0, true)) : [h('p', { class: 't-muted' }, t('noCourseMatch'))]));
      }).catch(() => { if (seq === searchSeq) status.textContent = t('error'); });
    }
    input.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(input.value, input.value.trim().length >= 4), 350); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(searchTimer); runSearch(input.value, true); } });

    onLeave(() => sessionStorage.setItem('tsu-cat-scroll', String(window.scrollY)));

    const load = () => getCatTree().then((list) => {
      if (stale(tok)) return;
      tree = list; byId = {}; kids = {};
      list.forEach((n) => { byId[n.id] = n; (kids[n.parent] = kids[n.parent] || []).push(n); });
      if (!list.length) { treeBox.replaceChildren(h('div', { class: 't-empty' }, t('catEmptyTree'))); return; }
      renderSaved();
      if (target && byId[target]) reveal(target);
      else {
        renderTree();
        const y = +sessionStorage.getItem('tsu-cat-scroll') || 0;
        if (y) requestAnimationFrame(() => window.scrollTo(0, y));
      }
      if (q0) runSearch(q0, true);
      // Refresh the tree quietly once a week
    }).catch(() => { if (!stale(tok)) treeBox.replaceChildren(errorBox(load)); });
    load();
    if (!mem.courses) getCourses().catch(() => {});
  }

  /* ------------------------------------------------------------------ *
   * View: University info (site front page)
   * ------------------------------------------------------------------ */
  // Rebuild rich HTML from Moodle as safe, unstyled nodes
  function safeRich(src) {
    const out = document.createDocumentFragment();
    const BLOCK = new Set(['P', 'DIV', 'UL', 'OL', 'LI', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'BLOCKQUOTE', 'SECTION']);
    const okUrl = (u) => /^(https?:|mailto:)/i.test(u || '');
    function walk(node, parent, pre) {
      node.childNodes.forEach((n) => {
        if (n.nodeType === 3) {
          if (pre) { parent.append(n.textContent); return; }
          const tx = n.textContent.replace(/\s+/g, ' ');
          if (tx.trim() || (parent.lastChild && parent.lastChild.nodeType === 3)) parent.append(tx);
          return;
        }
        if (n.nodeType !== 1) return;
        const tag = n.tagName;
        if (/^(SCRIPT|STYLE|HR|BUTTON|INPUT|FORM|NOSCRIPT|SVG|MATH|TEMPLATE|SELECT|TEXTAREA|OBJECT|EMBED)$/i.test(tag)) return;
        // Text the original page hides as white-on-white
        if (/(^|;)\s*color\s*:\s*(#fff\b|#ffffff\b|white\b|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))/i.test(n.getAttribute('style') || '')) return;
        if (tag === 'BR') { parent.append(h('br')); return; }
        if (tag === 'IMG') {
          const src = n.getAttribute('src') || '';
          if (/^https?:\/\/e-learning\.tsu\.ge\//i.test(src) || src.startsWith(ROOT)) parent.append(h('img', { src, alt: n.getAttribute('alt') || '', loading: 'lazy' }));
          return;
        }
        if (tag === 'IFRAME') {
          const src = n.getAttribute('src') || '';
          const m = /youtube\.com\/embed\/([\w-]+)/.exec(src);
          if (m) parent.append(h('p', null, h('a', { class: 't-vid', href: 'https://www.youtube.com/watch?v=' + m[1], target: '_blank', rel: 'noopener' }, icon('play'), n.getAttribute('title') || t('video'))));
          return;
        }
        if (tag === 'A') {
          const href = n.getAttribute('href') || '';
          const a = okUrl(href) ? h('a', { href: href.replace(/^http:\/\/e-learning/, 'https://e-learning'), target: /e-learning\.tsu\.ge/.test(href) ? null : '_blank', rel: 'noopener' }) : h('span');
          walk(n, a, pre);
          if (a.textContent.trim() || a.querySelector('img')) parent.append(a);
          return;
        }
        let el;
        if (tag === 'PRE') { el = h('pre'); walk(n, el, true); if (el.textContent.trim()) parent.append(el); return; }
        if (/^(UL|OL|LI|SUB|SUP|CODE|TABLE|THEAD|TBODY|TR|TD|TH)$/.test(tag)) el = h(tag.toLowerCase());
        else if (tag === 'STRONG' || tag === 'B' || /^H[1-6]$/.test(tag)) el = h('strong');
        else if (tag === 'EM' || tag === 'I') el = h('em');
        else if (tag === 'P') el = h('p');
        else if (BLOCK.has(tag)) el = h('div');
        else el = document.createDocumentFragment();
        walk(n, el, pre);
        if (el.nodeType === 11) { parent.append(el); return; }
        if (!el.textContent.trim() && !el.querySelector('img,a') && !/^(TD|TH)$/.test(el.tagName || '')) return;
        // Flatten paragraphs nested in paragraphs
        if ((el.tagName === 'P' && parent.tagName === 'P') || (el.tagName === 'DIV' && el.childNodes.length === 1 && el.firstChild.nodeType === 1)) { parent.append(...el.childNodes); return; }
        parent.append(el);
      });
    }
    walk(src, out);
    // Trim leading/trailing <br>
    const box = h('div', { class: 't-rich' }, out);
    box.querySelectorAll('p, div').forEach((p) => {
      while (p.firstChild && p.firstChild.nodeName === 'BR') p.firstChild.remove();
      while (p.lastChild && p.lastChild.nodeName === 'BR') p.lastChild.remove();
      if (!p.textContent.trim() && !p.querySelector('img,a')) p.remove();
    });
    return box;
  }

  function parseHomeDoc(doc) {
    const tiles = [...doc.querySelectorAll('#marketblocks .service, .marketrow .service')].map((svc) => {
      const head = svc.querySelector('h1,h2,h3,h4,h5');
      const title = head ? head.textContent.replace(/\s+/g, ' ').trim() : '';
      const body = svc.cloneNode(true);
      const bh = body.querySelector('h1,h2,h3,h4,h5'); if (bh) bh.remove();
      return { title, body };
    }).filter((x) => x.title || x.body.textContent.trim());
    const cats = [...doc.querySelectorAll('#frontpage-category-names a[href*="categoryid="], #frontpage-category-names .category a')]
      .map((a) => {
        const box = a.closest('.category, .info') || a.parentElement;
        const n = box && /\((\d+)\)/.exec(box.textContent);
        return { name: a.textContent.trim(), url: a.href || a.getAttribute('href'), n: n ? n[1] : '' };
      })
      .filter((c, i, arr) => c.name && arr.findIndex((x) => x.url === c.url) === i);
    const summaries = [...doc.querySelectorAll('.sitetopic .summarytext')];
    const items = [...doc.querySelectorAll('.sitetopic li.activity[data-for="cmitem"]')].map((li) => {
      const link = li.querySelector('a.aalink, .activityname a');
      const inst = li.querySelector('.instancename');
      if (inst) inst.querySelectorAll('.accesshide').forEach((x) => x.remove());
      const m = /modtype_([a-z0-9]+)/.exec(li.className);
      const iconEl = li.querySelector('img.activityicon');
      return { id: +li.getAttribute('data-id'), mod: m ? m[1] : '', name: inst ? inst.textContent.trim() : (li.querySelector('[data-activityname]') || {}).getAttribute?.('data-activityname') || '', url: link ? link.href || link.getAttribute('href') : '', ftype: fileTypeFromIcon(iconEl && iconEl.getAttribute('src')) };
    }).filter((i) => i.name && i.url);
    return { tiles, cats, summaries, items };
  }

  function viewInfo(r, tok) {
    main.append(topbar(t('university')),
      h('h1', { class: 't-h1' }, t('university')),
      h('p', { class: 't-sub' }, t('uniSub')));
    const body = h('div', null, skeleton(6));
    main.append(body);
    const show = (doc) => {
      if (stale(tok)) return;
      const d = parseHomeDoc(doc);
      const parts = [];
      if (d.tiles.length) parts.push(h('div', { class: 't-tiles' }, d.tiles.map((x) => h('article', { class: 't-panel t-tile' }, x.title ? h('h2', null, x.title) : null, safeRich(x.body)))));
      if (d.cats.length) parts.push(h('section', { class: 't-block' },
        h('div', { class: 't-blockhead' }, h('h2', { class: 't-h2' }, t('categories'))),
        h('div', { class: 't-cats' }, d.cats.map((c) => { const m = /categoryid=(\d+)/.exec(c.url || ''); return h('a', { class: 't-chip', href: m ? '#/catalog/' + m[1] : c.url }, c.name, c.n ? h('span', { class: 'n' }, c.n) : null); }))));
      if (d.summaries.length || d.items.length) parts.push(h('details', { class: 't-details' },
        h('summary', null, icon('chev'), h('span', null, t('siteMore'))),
        h('div', { style: { padding: '0 8px 8px' } },
          d.summaries.map((sm) => safeRich(sm)),
          d.items.length ? h('div', { class: 't-list' }, d.items.map((it) => h('div', { class: 't-row' }, typeBadge(it),
            h('div', { class: 't-row-main' }, h('a', { class: 't-row-title', href: it.url, target: '_blank', rel: 'noopener' }, it.name))))) : null)));
      body.replaceChildren(...(parts.length ? parts : [h('div', { class: 't-empty' }, t('noAnnouncements'))]));
    };
    if (initialHomeDoc) { const d = initialHomeDoc; initialHomeDoc = null; show(d); return; }
    const load = () => fetchDoc('/?redirect=0').then(show).catch(() => { if (!stale(tok)) body.replaceChildren(errorBox(load)); });
    load();
  }


  /* ------------------------------------------------------------------ *
   * View: Self-check
   * Each check calls the same functions the app uses, so "Works" means
   * that part of the dashboard works on the live site right now.
   * ------------------------------------------------------------------ */
  function selfChecks() {
    const ctx = { items: {}, data: [] };
    const res = (st, msg, url) => ({ st, msg: msg || '', url: url || '' });
    const found = (n, url) => res(n ? 'pass' : 'warn', n ? t('ckFound', { n }) : t('ckEmpty'), url);
    const none = () => res('skip', t('ckNone'));
    const pick = (mod) => ctx.items[mod];
    const pageCheck = (mod, parse, judge) => async () => {
      const it = pick(mod);
      if (!it) return none();
      const doc = await fetchDoc(it.url);
      return judge(parse(doc), it.url, doc);
    };
    return [
      ['ckSession', async () => res(SESSKEY && USERID ? 'pass' : 'fail', SESSKEY && USERID ? '' : t('ckEmpty'))],
      ['ckCourses', async () => {
        const list = await getCourses(true);
        // Read every visible course, so later checks can find an assignment, quiz, folder…
        const ids = list.filter((c) => !hiddenCourses.has(c.id)).map((c) => c.id);
        const got = await pool(ids, 3, (id) => getCourseContent(id));
        got.forEach((d) => { if (d && !d.error) ctx.data.push(d); });
        ctx.data.forEach((d) => d.sections.filter((s) => !s.unavailable).forEach((s) => s.items.forEach((it) => {
          if (it.url && !ctx.items[it.mod]) ctx.items[it.mod] = Object.assign({ c: d.id }, it);
        })));
        return found(list.length);
      }],
      ['ckCourse', async () => {
        const d = ctx.data[0];
        if (!d) return none();
        const fresh = await getCourseContent(d.id, { force: true });
        const n = fresh.sections.reduce((a, s) => a + s.items.length, 0);
        return found(n, '/course/view.php?id=' + d.id);
      }],
      ['ckDeadlines', async () => res('pass', t('ckFound', { n: (await getDeadlines()).length }))],
      ['ckNotif', async () => res('pass', t('ckFound', { n: (await getNotifications()).list.length }))],
      ['ckMsgs', async () => res('pass', t('ckFound', { n: (await getConversations()).length }))],
      ['ckAssign', pageCheck('assign', parseAssignDoc, (x, url, doc) =>
        doc.querySelector('td[class*="submissionstatus"]') ? res('pass', x.st + (x.grade ? ' ' + x.grade.s + '/' + x.grade.m : ''), url) : res('warn', t('ckEmpty'), url))],
      ['ckQuiz', pageCheck('quiz', parseQuizDoc, (x, url) => {
        ctx.quiz = Object.assign({ url }, x);
        if (!x.dates.length && !x.grade && !x.attempts) ctx.quiz.attempts = 1;
        return x.dates.length || x.grade || x.attempts ? res('pass', x.st + (x.grade ? ' ' + x.grade.s + '/' + x.grade.m : ''), url) : res('warn', t('ckEmpty'), url);
      })],
      ['ckReview', async () => {
        if (!ctx.quiz) return none();
        if (!ctx.quiz.review) return ctx.quiz.st === 'graded' || ctx.quiz.attempts ? res('skip', t('ckAfter', { name: t('ckQuiz') })) : none();
        const url = ctx.quiz.review.replace(/^https?:\/\/[^/]+/, '');
        const rv = parseReviewDoc(await fetchDoc(url));
        return found(rv.qs.length, url);
      }],
      ['ckWorkshop', pageCheck('workshop', parseWorkshopDoc, (x, url) => (x.phase ? res('pass', x.phase, url) : res('warn', t('ckEmpty'), url)))],
      ['ckFolder', pageCheck('folder', parseFolderDoc, (files, url) => found(files.length, url))],
      ['ckForum', pageCheck('forum', parseForumDoc, (posts, url) => { ctx.post = posts[0]; return found(posts.length, url); })],
      ['ckThread', async () => {
        if (!ctx.post) return pick('forum') ? res('skip', t('ckAfter', { name: t('ckForum') })) : none();
        const url = ctx.post.url.replace(/^https?:\/\/[^/]+/, '');
        return found(parseThreadDoc(await fetchDoc(url)).posts.length, url);
      }],
      ['ckEx', async () => {
        const n = ctx.data.reduce((a, d) => a + exSets(d).length, 0);
        return n ? res('pass', t('ckFound', { n })) : none();
      }],
      ['ckFront', async () => {
        const d = parseHomeDoc(await fetchDoc('/?redirect=0'));
        return found(d.cats.length + d.tiles.length, '/?redirect=0');
      }],
      ['ckCatalog', async () => found((await getCatTree(true)).length, '/course/index.php')],
      ['ckZip', async () => (typeof fflate !== 'undefined' && fflate.zipSync ? res('pass') : res('fail', 'fflate'))],
      ['ckPdf', async () => {
        if (!HAS_LIBS) return res('fail', 'GM_getResourceText');
        // A one-line PDF made on the spot
        const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
          + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 50]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n'
          + '4 0 obj<</Length 36>>stream\nBT /F1 12 Tf 10 20 Td (TSU check) Tj ET\nendstream endobj\n'
          + '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
        try {
          const pages = await pdfText(new TextEncoder().encode(pdf));
          return /TSU check/.test(pages.join(' ')) ? res('pass') : res('fail', 'no text');
        } catch (e) { return res('fail', String(e && e.message || e)); }
      }],
      ['ckOffice', async () => {
        if (!HAS_LIBS) return res('fail', 'GM_getResourceText');
        const bad = [];
        for (const [name, test] of [['docx', (m) => m.renderAsync], ['xlsx', (m) => m.read && m.utils]]) {
          try { if (!test(await loadLib(name))) bad.push(name); } catch (e) { bad.push(name + ': ' + (e && e.message || e)); }
        }
        return bad.length ? res('fail', bad.join('; ')) : res('pass', 'Word, Excel, PowerPoint');
      }],
      ['ckStorage', async () => {
        const v = 'ok-' + Date.now();
        store.set('_selfcheck', v);
        const back = store.get('_selfcheck', '');
        store.del('_selfcheck');
        return back === v ? res('pass') : res('fail');
      }],
    ];
  }

  function viewCheck(r, tok) {
    const summary = h('p', { class: 't-ck-sum' });
    const again = h('button', { class: 't-btn', onclick: () => run() }, icon('refresh'), t('ckRunAgain'));
    const copy = h('button', { class: 't-btn', disabled: true, onclick: () => {
      navigator.clipboard.writeText(report()).then(() => toast(t('ckCopied')), () => toast(t('error')));
    } }, icon('note'), t('ckCopy'));
    const list = h('div', { class: 't-panel t-list t-pad' });
    main.append(topbar(t('ckTitle'), '#/settings'), pageHead(t('ckTitle'), t('ckSub'), [again, copy]),
      h('div', { class: 't-panel t-ck-head' }, summary, h('div', { class: 't-exbar' }, h('i'))), list,
      h('p', { class: 't-hint', style: { margin: '12px 4px 0' } }, t('ckReportHint')));
    const bar = main.querySelector('.t-ck-head .t-exbar i');
    let results = [];
    const LABEL = { pass: 'ckPass', warn: 'ckWarn', fail: 'ckFail', skip: 'ckSkip', run: 'ckRunning' };
    const ICON = { pass: 'check', warn: 'clock', fail: 'x', skip: 'dots' };
    const report = () => {
      const v = typeof GM_info !== 'undefined' && GM_info.script ? GM_info.script.version : '';
      return ['TSU e-learning, renovated ' + v + ' self-check, ' + new Date().toISOString().slice(0, 16).replace('T', ' '),
        navigator.userAgent, 'Site language: ' + (document.documentElement.getAttribute('lang') || '?') + ', app language: ' + LANG, '',
        ...results.map((x) => x.st.toUpperCase().padEnd(5) + ' ' + STR.en[x.key] + (x.msg ? ': ' + x.msg : '') + (x.url ? '  [' + x.url + ']' : ''))].join('\n');
    };
    const run = async () => {
      if (stale(tok)) return;
      const checks = selfChecks();
      again.disabled = true; copy.disabled = true;
      results = checks.map(([key]) => ({ key, st: 'wait' }));
      const rows = checks.map(([key]) => {
        const st = h('span', { class: 't-ck-st' }, t('ckSkip'));
        const msg = h('span', { class: 't-row-sub' });
        const link = h('a', { class: 't-icon-btn', hidden: true, target: '_blank', rel: 'noopener', title: t('openMoodle'), 'aria-label': t('openMoodle') }, icon('external'));
        const ic = h('span', { class: 't-ck-ic' });
        const row = h('div', { class: 't-row t-ck wait' }, ic, h('div', { class: 't-row-main' }, h('span', { class: 't-row-title' }, t(key)), msg), st, link);
        return { row, st, msg, link, ic };
      });
      list.replaceChildren(...rows.map((x) => x.row));
      for (let i = 0; i < checks.length; i++) {
        if (stale(tok)) return;
        const [key, fn] = checks[i];
        const ui = rows[i];
        summary.textContent = t('ckRunning', { a: i + 1, b: checks.length });
        bar.style.setProperty('--p', Math.round(i / checks.length * 100) + '%');
        ui.row.className = 't-row t-ck run';
        ui.st.textContent = '…';
        let out;
        try {
          out = await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error(t('ckTimeout', { n: 30 }))), 30000))]);
        } catch (e) { out = { st: 'fail', msg: (e && e.message) || t('error'), url: '' }; }
        results[i] = Object.assign({ key }, out);
        ui.row.className = 't-row t-ck ' + out.st;
        ui.ic.replaceChildren(icon(ICON[out.st]));
        ui.st.textContent = t(LABEL[out.st]);
        ui.msg.textContent = out.msg;
        if (out.url) { ui.link.href = out.url.startsWith('http') ? out.url : ROOT + out.url; ui.link.hidden = false; }
      }
      if (stale(tok)) return;
      const c = (st) => results.filter((x) => x.st === st).length;
      summary.textContent = t('ckSummary', { p: c('pass'), w: c('warn'), f: c('fail'), s: c('skip') });
      bar.style.setProperty('--p', '100%');
      bar.parentNode.classList.toggle('bad', c('fail') > 0);
      again.disabled = false; copy.disabled = false;
    };
    run();
  }

  /* ------------------------------------------------------------------ *
   * View: Settings
   * ------------------------------------------------------------------ */
  /* ------------------------------------------------------------------ *
   * What's new: shown once after each update, and from Settings
   * Newest first. Add an entry here with every version bump.
   * ------------------------------------------------------------------ */
  const CHANGES = [
    { v: '0.18.0', items: [{
      en: 'New page for handing in assignments: pick your files with one click, see how long is left, and Save stays in reach.',
      ka: 'დავალების ჩაბარების ახალი გვერდი: ფაილებს ერთი დაჭერით ირჩევ, ხედავ, რამდენი დრო დარჩა, შენახვის ღილაკი კი ყოველთვის ხელთ გაქვს.',
      fr: 'Nouvelle page pour rendre un devoir : choisissez vos fichiers en un clic, voyez le temps restant, et le bouton Enregistrer reste à portée.',
      ru: 'Новая страница сдачи заданий: файлы выбираются одним нажатием, видно, сколько осталось времени, а кнопка сохранения всегда под рукой.' }] },
    { v: '0.17.8', items: [{
      en: 'Fixed: the dashboard shows its own font again. Since 0.17.4, fast start had been blocking it.',
      ka: 'გასწორდა: მთავარ გვერდს ისევ თავისი შრიფტი აქვს. 0.17.4 ვერსიიდან მას სწრაფი გახსნა ბლოკავდა.',
      fr: 'Corrigé : l’accueil retrouve sa propre police. Depuis la version 0.17.4, le démarrage rapide la bloquait.',
      ru: 'Исправлено: главная снова показывается своим шрифтом. С версии 0.17.4 его блокировал быстрый запуск.' }] },
    { v: '0.17.6', items: [{
      en: 'Smoother: the menu no longer redraws on every page, and a course page no longer redraws when nothing changed, so opened sections and your place stay put.',
      ka: 'უფრო გლუვი: მენიუ აღარ იხატება თავიდან ყოველ გვერდზე, კურსის გვერდი კი აღარ იხატება, თუ არაფერი შეცვლილა, ამიტომ გახსნილი სექციები და ადგილი უცვლელი რჩება.',
      fr: 'Plus fluide : le menu ne se redessine plus à chaque page, et une page de cours ne se redessine plus si rien n’a changé : les sections ouvertes et votre position restent en place.',
      ru: 'Плавнее: меню больше не перерисовывается на каждой странице, а страница курса — если ничего не изменилось, поэтому открытые разделы и место остаются на месте.' }] },
    { v: '0.17.4', items: [{
      en: 'Fast start: the dashboard opens sooner, because the browser no longer loads Moodle’s own scripts there. You can turn it off in Settings.',
      ka: 'სწრაფი გახსნა: მთავარი გვერდი უფრო მალე იხსნება, რადგან ბრაუზერი იქ აღარ ტვირთავს Moodle-ის საკუთარ სკრიპტებს. შეგიძლია გამორთო პარამეტრებში.',
      fr: 'Démarrage rapide : l’accueil s’ouvre plus tôt, car le navigateur n’y charge plus les scripts de Moodle. Vous pouvez le désactiver dans les Réglages.',
      ru: 'Быстрый запуск: главная открывается быстрее, потому что браузер больше не загружает там собственные скрипты Moodle. Можно выключить в настройках.' }] },
    { v: '0.17.3', items: [{
      en: 'Faster: Home shows your deadlines and notifications straight away when you come back, and loads about twice as fast the first time. Upcoming tasks appear while they are still being checked.',
      ka: 'უფრო სწრაფი: დაბრუნებისას მთავარი გვერდი ვადებს და შეტყობინებებს მაშინვე აჩვენებს, პირველად კი დაახლოებით ორჯერ სწრაფად იტვირთება. მომავალი დავალებები ჩანს, სანამ ჯერ კიდევ მოწმდება.',
      fr: 'Plus rapide : l’accueil affiche tout de suite vos échéances et notifications quand vous revenez, et se charge environ deux fois plus vite la première fois. Les tâches à venir apparaissent pendant leur vérification.',
      ru: 'Быстрее: при возвращении главная сразу показывает сроки и уведомления, а в первый раз загружается примерно вдвое быстрее. Ближайшие задания видны, пока они ещё проверяются.' }, {
      en: 'Settings → Report a problem now includes loading times, so slow pages can be tracked down.',
      ka: 'პარამეტრები → პრობლემის შეტყობინება ახლა ჩატვირთვის დროსაც შეიცავს, რომ ნელი გვერდები ადვილად მოიძებნოს.',
      fr: 'Réglages → Signaler un problème inclut maintenant les temps de chargement, pour repérer les pages lentes.',
      ru: 'Настройки → «Сообщить о проблеме» теперь включает время загрузки, чтобы находить медленные страницы.' }] },
    { v: '0.17.2', items: [{
      en: 'In Georgian, dates, weekdays and times now show in Georgian in Chrome too, not in English.',
      ka: 'თარიღები, კვირის დღეები და დრო ახლა Chrome-შიც ქართულად ჩანს და არა ინგლისურად.',
      fr: 'En géorgien, les dates, les jours et les heures s’affichent maintenant en géorgien dans Chrome aussi, et non plus en anglais.',
      ru: 'На грузинском языке даты, дни недели и время теперь и в Chrome показываются по-грузински, а не по-английски.' }] },
    { v: '0.17.1', items: [{
      en: 'Assignments have their own page in the new design: status, dates, grade, feedback, instructions and your files in one place.',
      ka: 'დავალებებს ახალ დიზაინში საკუთარი გვერდი აქვს: სტატუსი, ვადები, ქულა, უკუკავშირი, პირობა და შენი ფაილები ერთ ადგილას.',
      fr: 'Les devoirs ont leur propre page dans le nouveau design : statut, dates, note, commentaires, consignes et vos fichiers au même endroit.',
      ru: 'У заданий появилась своя страница в новом дизайне: статус, сроки, оценка, отзыв, условия и ваши файлы в одном месте.' }, {
      en: 'Uploading and submitting still use Moodle’s own form, now on a cleaner page with a button back to the assignment.',
      ka: 'ატვირთვა და ჩაბარება ისევ Moodle-ის ფორმით ხდება, ოღონდ უფრო სუფთა გვერდზე, დავალებაზე დასაბრუნებელი ღილაკით.',
      fr: 'Le dépôt et la remise passent toujours par le formulaire de Moodle, sur une page plus claire avec un bouton de retour au devoir.',
      ru: 'Загрузка и отправка по-прежнему идут через форму Moodle, но на более чистой странице с кнопкой возврата к заданию.' }] },
    { v: '0.17.0', items: [{
      en: 'Short, quiet sounds for clicks, messages and timers. Turn them off in Settings → Sounds.',
      ka: 'მოკლე, ჩუმი ხმები დაჭერისას, შეტყობინებისას და ტაიმერისას. გამორთვა: პარამეტრები → ხმები.',
      fr: 'De courts sons discrets pour les clics, messages et minuteurs. Pour les couper : Réglages → Sons.',
      ru: 'Короткие тихие звуки при нажатиях, сообщениях и по таймеру. Отключить: Настройки → Звуки.' }, {
      en: 'The Original Moodle link in the side menu is now a clear button.',
      ka: 'გვერდით მენიუში ორიგინალი Moodle-ის ბმული ახლა კარგად შესამჩნევი ღილაკია.',
      fr: 'Le lien vers le Moodle d’origine dans le menu latéral est maintenant un bouton bien visible.',
      ru: 'Ссылка на исходный Moodle в боковом меню теперь заметная кнопка.' }, {
      en: 'New installs start with a welcome to choose the language and look, and the tour is down to three steps. Open either from Settings → Tour.',
      ka: 'ახალი მომხმარებელი ჯერ ენას და იერსახეს ირჩევს, გაცნობა კი სამ ნაბიჯამდე შემოკლდა. ორივე აქ არის: პარამეტრები → გაცნობა.',
      fr: 'Les nouvelles installations commencent par le choix de la langue et du look, et la visite ne fait plus que trois étapes. Les deux sont dans Réglages → Visite.',
      ru: 'При первой установке можно сразу выбрать язык и внешний вид, а знакомство сократилось до трёх шагов. И то и другое: Настройки → Знакомство.' }] },
    { v: '0.16.1', items: [{
      en: 'Stay logged in works more reliably: it no longer gives up after a brief connection drop, catches up when you return to the tab or your computer wakes, and now also works on the original Moodle pages.',
      ka: '„სისტემაში დარჩენა“ ახლა უფრო საიმედოდ მუშაობს: კავშირის მოკლე გაწყვეტის შემდეგ აღარ ჩერდება, ჩანართზე დაბრუნებისას ან კომპიუტერის გაღვიძებისას ეწევა და ორიგინალი Moodle-ის გვერდებზეც მუშაობს.',
      fr: '« Rester connecté » est plus fiable : il ne s’arrête plus après une courte coupure, se rattrape quand vous revenez sur l’onglet ou que l’ordinateur se réveille, et fonctionne aussi sur les pages du Moodle d’origine.',
      ru: '«Не выходить» работает надёжнее: больше не отключается после короткого обрыва связи, наверстывает, когда вы возвращаетесь во вкладку или компьютер выходит из сна, и теперь работает и на страницах исходного Moodle.' }] },
    { v: '0.16.0', items: [{
      en: 'A new guided tour: it lights up each button in turn and explains what it does, including how to open the original Moodle and how to come back. Play it any time from Settings → Tour.',
      ka: 'ახალი გაცნობა: რიგრიგობით ანათებს თითოეულ ღილაკს და ხსნის, რას აკეთებს, მათ შორის როგორ გახსნა ორიგინალი Moodle და როგორ დაბრუნდე. ნებისმიერ დროს ნახავ: პარამეტრები → გაცნობა.',
      fr: 'Une nouvelle visite guidée : elle éclaire chaque bouton tour à tour et explique son rôle, y compris comment ouvrir le Moodle d’origine et revenir. Relancez-la quand vous voulez : Réglages → Visite.',
      ru: 'Новая экскурсия: по очереди подсвечивает каждую кнопку и объясняет, что она делает, в том числе как открыть исходный Moodle и как вернуться. Запустить её можно в любой момент: Настройки → Знакомство.' }] },
    // Older versions: see the commit history on GitHub (link at the end of the full list)
  ];
  // The first version that had this note: anyone on an older one sees what came after it
  const FIRST_NOTED = '0.11.1';
  const scriptVersion = () => (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || CHANGES[0].v;
  const cmpVer = (a, b) => {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
  };

  function maybeWhatsNew() {
    const cur = scriptVersion();
    // A new install gets the welcome instead of a list of changes it never saw
    // The welcome comes back until it is finished or skipped, even if the tab is closed halfway
    if (FIRST_RUN) store.set('setupPending', true);
    if (FIRST_RUN || store.get('setupPending', false)) { store.set('seenVersion', cur); setTimeout(() => welcome(true), 700); return; }
    let seen = store.get('seenVersion', FIRST_NOTED);
    // A damaged value would list every version; a newer one (after going back a version)
    // would hide every note from now on. Treat both as "seen up to now".
    if (!/^\d+(\.\d+){0,3}$/.test(String(seen)) || cmpVer(seen, cur) > 0) { store.set('seenVersion', cur); return; }
    if (cmpVer(seen, cur) >= 0) return;
    if (!CHANGES.some((c) => cmpVer(c.v, seen) > 0 && cmpVer(c.v, cur) <= 0)) { store.set('seenVersion', cur); return; }
    setTimeout(() => whatsNew(seen), 700);
  }

  // since: show versions after this one (an update); none: the whole list (from Settings)
  // While a dialog is open the rest of the app is inert, so Tab stays inside it;
  // closing gives focus back to whatever opened it
  function holdFocus(wrap) {
    const back = document.activeElement;
    const others = [...document.getElementById('tsu').children].filter((el) => el !== wrap && !el.inert);
    others.forEach((el) => { el.inert = true; });
    // The menu may be redrawn while the dialog is open: lock the new one too
    const watch = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((el) => {
      if (el.nodeType !== 1 || el === wrap || el.inert || el.matches('.t-wn-wrap, .t-tour, .t-wel')) return;
      el.inert = true; others.push(el);
    })));
    watch.observe(document.getElementById('tsu'), { childList: true });
    return () => {
      watch.disconnect();
      others.forEach((el) => { el.inert = false; });
      if (back && back.isConnected && typeof back.focus === 'function') back.focus({ preventScroll: true });
    };
  }
  function whatsNew(since) {
    if (document.querySelector('.t-wn-wrap, .t-tour, .t-wel.on')) return;
    const cur = scriptVersion();
    const list = CHANGES.filter((c) => cmpVer(c.v, cur) <= 0 && (!since || cmpVer(c.v, since) > 0));
    const fresh = since ? list : list.slice(0, 1);
    const older = since ? [] : list.slice(1);
    const say = (it) => it[LANG] || it.en;
    const group = (c, head) => h('section', { class: 't-wn-g' },
      head ? h('h3', null, c.v) : null,
      h('ul', null, c.items.map((it) => h('li', null, say(it)))));
    const close = () => {
      store.set('seenVersion', cur);
      wrap.remove();
      document.removeEventListener('keydown', onKey);
      release();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const ok = h('button', { class: 't-btn primary', onclick: close }, t('wnOk'));
    const wrap = h('div', { class: 't-wn-wrap' },
      h('div', { class: 't-wn-back', onclick: close }),
      h('div', { class: 't-wn', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 't-wn-h' },
        h('span', { class: 't-wn-v' }, t('version') + ' ' + cur),
        h('h2', { id: 't-wn-h' }, t('wnTitle', { v: cur })),
        h('div', { class: 't-wn-body' },
          fresh.map((c) => group(c, fresh.length > 1)),
          older.length ? h('details', { class: 't-wn-old' }, h('summary', null, t('wnEarlier')), older.map((c) => group(c, true)),
            h('p', null, h('a', { href: 'https://github.com/HasHfr/tsu-renovate/commits/main/tsu-renovate.user.js', target: '_blank', rel: 'noopener' }, t('wnAll')))) : null),
        h('p', { class: 't-wn-thanks' }, icon('heart'), h('span', null, t('wnThanks'))),
        h('div', { class: 't-wn-f' }, ok)));
    document.getElementById('tsu').appendChild(wrap);
    const release = holdFocus(wrap);
    document.addEventListener('keydown', onKey);
    ok.focus();
  }

  /* ------------------------------------------------------------------ *
   * Small dialog shell shared by the tour and the problem report
   * ------------------------------------------------------------------ */
  function dialogShell(labelId, onClose) {
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); release(); if (onClose) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const box = h('div', { class: 't-wn', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': labelId });
    const wrap = h('div', { class: 't-wn-wrap' }, h('div', { class: 't-wn-back', onclick: close }), box);
    document.getElementById('tsu').appendChild(wrap);
    const release = holdFocus(wrap);
    document.addEventListener('keydown', onKey);
    return { box, close };
  }

  /* ------------------------------------------------------------------ *
   * First-time welcome: language, look and a few habits. Every choice applies at once, so the
   * real page behind the card is the preview. Then the tour. Settings → Tour opens it again.
   * ------------------------------------------------------------------ */
  function welcome(first) {
    if (document.querySelector('.t-wn-wrap, .t-tour, .t-wel.on')) return;
    const LAST = 2;
    let i = 0, shown = -1, alive = true;
    const card = h('div', { class: 't-wel-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 't-wel-h' });
    const wrap = h('div', { class: 't-wel' }, card);
    document.getElementById('tsu').appendChild(wrap);
    const release = holdFocus(wrap);
    setTimeout(() => wrap.classList.add('on'), 30);
    const close = () => {
      if (!alive) return;
      alive = false;
      store.del('setupPending');
      document.removeEventListener('keydown', onKey);
      wrap.classList.remove('on');
      setTimeout(() => wrap.remove(), 300);
      release();
      if (first) tour();
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    document.addEventListener('keydown', onKey);
    const go = (k) => { i = k; sfx(k > shown ? 'step' : 'tap'); draw(); };
    const set = (k, v, page) => {
      settings[k] = v; saveSettings(); applyTheme();
      if (page || route().name === 'settings') render();
      draw();
    };
    const pick = (k, v, attrs, ...kids) => h('button', Object.assign({ type: 'button', 'data-k': k + v, 'aria-pressed': String(settings[k] === v) }, attrs), ...kids);
    const group = (label, ...kids) => h('div', { class: 't-wel-g', role: 'group', 'aria-label': label }, h('h3', null, label), ...kids);
    const toggle = (k, label, hint, after) => h('label', { class: 't-check t-wel-t' },
      h('input', { type: 'checkbox', 'data-k': k, checked: settings[k] ? true : null, onchange: (e) => { settings[k] = e.target.checked; saveSettings(); if (after) after(); } }),
      h('span', null, h('b', null, label), h('small', null, hint)));

    const pages = [
      () => [
        h('h2', { id: 't-wel-h' }, t('welHi')), h('p', { class: 't-tour-b' }, t('welHiB')),
        group(t('language'), h('div', { class: 't-wel-langs' },
          [['ka', 'ქართული'], ['en', 'English'], ['fr', 'Français'], ['ru', 'Русский']].map(([l, name]) =>
            h('button', { type: 'button', class: 't-wel-o', lang: l, 'data-k': 'lang' + l, 'aria-pressed': String(LANG === l), onclick: () => set('lang', l, true) }, name)))),
      ],
      () => [
        h('h2', { id: 't-wel-h' }, t('welLook')), h('p', { class: 't-tour-b' }, t('welLookB')),
        group(t('style'), h('div', { class: 't-wel-two' }, [['minimal', 'minimalHint'], ['lively', 'livelyHint']].map(([v, hint]) =>
          pick('variant', v, { class: 't-wel-o', onclick: () => set('variant', v, true) }, h('b', null, t(v)), h('small', null, t(hint)))))),
        group(t('theme'), h('div', { class: 't-wel-three' }, [['slate', 'themeSlate'], ['midnight', 'themeMidnight'], ['paper', 'themePaper']].map(([v, name]) => {
          const c = THEMES[v];
          return pick('theme', v, { class: 't-wel-o', onclick: () => set('theme', v) },
            h('span', { class: 't-wel-mini', 'aria-hidden': 'true', style: { background: c.bg, borderColor: c.line } },
              h('i', { style: { background: c.panel } }), h('i', { style: { background: settings.accent } }), h('i', { style: { background: c.muted } })),
            t(name));
        }))),
        group(t('accent'), h('div', { class: 't-swatches' }, ACCENTS.map(([, c]) =>
          pick('accent', c, { class: 't-sw', vars: { '--s': c }, title: swName(c), 'aria-label': swName(c), onclick: () => set('accent', c) })))),
        group(t('textSize'), h('div', { class: 't-seg' }, ['small', 'medium', 'large'].map((v) => pick('textSize', v, { onclick: () => set('textSize', v) }, t(v))))),
      ],
      () => [
        h('h2', { id: 't-wel-h' }, t('welUse')), h('p', { class: 't-tour-b' }, t('welUseB')),
        h('div', { class: 't-wel-ts' },
          toggle('sounds', t('sounds'), t('soundsOn')),
          toggle('keepAlive', t('keepAlive'), t('welKeep'), keepAliveSync),
          toggle('tidyNames', t('welTidy'), t('welTidyB'), render)),
      ],
    ];
    function draw() {
      const had = document.activeElement && card.contains(document.activeElement) && document.activeElement.getAttribute('data-k');
      const top = card.scrollTop, turned = shown !== i;
      shown = i;
      const next = h('button', { class: 't-btn primary', 'data-k': 'next', onclick: () => {
        if (i < LAST) go(i + 1); else { if (!first) sfx('good'); close(); }
      } }, t(i < LAST ? 'tourNext' : first ? 'welGo' : 'welDone'));
      card.setAttribute('lang', LANG);
      card.replaceChildren(
        h('div', { class: 't-tour-prog', 'aria-hidden': 'true' }, h('i', { vars: { '--p': Math.round((i + 1) / (LAST + 1) * 100) + '%' } })),
        h('div', { class: 't-wel-body' + (turned ? ' turn' : '') }, pages[i]()),
        h('div', { class: 't-wel-f' },
          h('span', { class: 't-tour-n' }, t('tourStep', { a: i + 1, b: LAST + 1 })),
          i ? h('button', { class: 't-btn ghost', 'data-k': 'back', onclick: () => go(i - 1) }, t('tourBack'))
            : h('button', { class: 't-btn ghost', 'data-k': 'skip', onclick: close }, t('tourSkip')),
          next));
      wrap.classList.toggle('side', i > 0);
      card.scrollTop = turned ? 0 : top;
      const again = !turned && had && [...card.querySelectorAll('[data-k]')].find((el) => el.getAttribute('data-k') === had);
      (again || next).focus({ preventScroll: true });
    }
    draw();
  }

  /* ------------------------------------------------------------------ *
   * Guided tour: a spotlight walks over the real buttons, a card explains each one.
   * Runs once per install; Settings → Tour plays it again.
   * ------------------------------------------------------------------ */
  function tour() {
    if (document.querySelector('.t-wn-wrap, .t-tour, .t-wel.on')) return;
    const narrow = () => matchMedia('(max-width:760px)').matches;
    const startHash = location.hash;
    let moved = false;
    // Three steps: the menu, the way to the original Moodle, and the way back
    const steps = [
      { ic: 'compass', title: t('tourMenuT'), body: () => t(narrow() ? 'tourMenuBm' : 'tourMenuB'),
        at: () => [...document.querySelectorAll(narrow() ? '.t-tabbar a' : '.t-rail .t-nav')] },
      { ic: 'external', title: t('tourMoodleT'), body: () => t('tourMoodleB'), key: true, path: true, page: () => (narrow() ? '#/more' : null),
        at: () => [narrow() ? document.querySelector('.t-moretile[href*="classic=1"]') : document.querySelector('.t-rail-foot a[href*="classic=1"]')] },
      { ic: 'back', title: t('tourBackT'), body: () => t('tourBackB'), key: true, pill: true, at: () => [pill] },
    ];

    let i = 0, alive = true, drawN = 0;
    const hole = h('div', { class: 't-tour-hole' });
    const card = h('div', { class: 't-tour-card still', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 't-tour-h', 'aria-describedby': 't-tour-d' });
    const say = h('div', { class: 't-sr', 'aria-live': 'polite' });
    // The same button, in the same corner, as on Moodle's own pages
    const pill = h('span', { class: 't-tour-pill', 'aria-hidden': 'true' }, icon('sparkle'), t('backToNew'));
    const wrap = h('div', { class: 't-tour' }, h('div', { class: 't-tour-block' }), pill, hole, card, say);
    document.getElementById('tsu').appendChild(wrap);
    const release = holdFocus(wrap);
    requestAnimationFrame(() => wrap.classList.add('on'));
    setTimeout(() => wrap.classList.add('on'), 50);

    const close = () => {
      if (!alive) return;
      alive = false;
      store.set('tourDone', true);
      document.removeEventListener('keydown', onKey);
      removeEventListener('resize', onResize);
      wrap.classList.remove('on');
      setTimeout(() => wrap.remove(), 250);
      release();
      if (moved && location.hash !== startHash) location.hash = startHash;
      // If the button that opened the tour was redrawn, give focus to the page instead of nowhere
      setTimeout(() => {
        const a = document.activeElement;
        if (a && a !== document.body && a.getClientRects().length && !a.closest('.t-rail, .t-tabbar')) return;
        const m = document.querySelector('#tsu-main h1') || document.getElementById('tsu-main');
        if (m) { m.tabIndex = -1; m.focus({ preventScroll: true }); }
      }, 400);
    };
    const go = (d) => { const k = i + d; if (k < 0) return; if (k >= steps.length) { sfx('hello'); close(); return; } i = k; draw(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    };
    document.addEventListener('keydown', onKey);
    let rz = 0;
    const onResize = () => { clearTimeout(rz); rz = setTimeout(() => alive && place(), 120); };
    addEventListener('resize', onResize);

    // Wait for an element to appear (after a page change), up to about two seconds
    const waitFor = (fn) => new Promise((res) => {
      let tries = 0;
      const tick = () => {
        const els = (fn() || []).filter((el) => el && el.isConnected && el.getClientRects().length);
        if (els.length || tries++ > 40) res(els); else setTimeout(tick, 50);
      };
      tick();
    });
    let lit = [];
    const rectOf = (els) => {
      const rs = els.map((el) => el.getBoundingClientRect());
      const l = Math.min(...rs.map((r) => r.left)), tp = Math.min(...rs.map((r) => r.top));
      const r = Math.max(...rs.map((x) => x.right)), bt = Math.max(...rs.map((x) => x.bottom));
      const pad = 6;
      return { left: l - pad, top: tp - pad, width: r - l + pad * 2, height: bt - tp + pad * 2 };
    };
    // Put the spotlight on the target and the card next to it, inside the screen
    function place() {
      const vw = innerWidth, vh = innerHeight, m = 12, gap = 16;
      const cw = card.offsetWidth, ch = card.offsetHeight;
      let x, y;
      if (lit.length) {
        const r = rectOf(lit);
        Object.assign(hole.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
        hole.classList.add('lit');
        if (narrow()) {
          x = Math.min(Math.max(m, r.left + r.width / 2 - cw / 2), vw - cw - m);
          y = r.top - ch - gap >= m ? r.top - ch - gap : Math.min(r.top + r.height + gap, vh - ch - m);
        } else {
          x = r.left + r.width + gap + cw <= vw - m ? r.left + r.width + gap : Math.max(m, r.left - gap - cw);
          y = Math.min(Math.max(m, r.top + r.height / 2 - ch / 2), vh - ch - m);
        }
      } else {
        Object.assign(hole.style, { left: vw / 2 + 'px', top: vh / 2 + 'px', width: '0px', height: '0px' });
        hole.classList.remove('lit');
        x = (vw - cw) / 2; y = (vh - ch) / 2;
      }
      card.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(Math.max(m, y)) + 'px)';
    }

    async function draw() {
      const my = ++drawN;
      const st = steps[i];
      const last = i === steps.length - 1;
      sfx(last || st.key ? 'key' : 'step');
      pill.classList.toggle('on', !!st.pill);
      const want = st.page && st.page();
      if (want && location.hash !== want) { moved = true; location.hash = want; }
      else if (!want && moved && location.hash !== startHash) location.hash = startHash;
      let els = st.at ? await waitFor(st.at) : [];
      if (!alive || my !== drawN) return;
      if (els.length) {
        els[0].scrollIntoView({ block: 'nearest' });
        els = els.filter((el) => el.isConnected);
      }
      lit = els;
      hole.classList.toggle('key', !!st.key);
      const next = h('button', { class: 't-btn primary', onclick: () => go(1) }, last ? t('tourDone') : t('tourNext'));
      const pct = Math.round((i + 1) / steps.length * 100);
      card.replaceChildren(
        h('div', { class: 't-tour-prog', 'aria-hidden': 'true' }, h('i', { vars: { '--p': pct + '%' } })),
        h('div', { class: 't-tour-body' },
          h('div', { class: 't-tour-top' },
            h('div', { class: 't-tour-ic' }, icon(st.ic)),
            st.key ? h('span', { class: 't-tour-key' }, t('tourImportant')) : null,
            h('span', { class: 't-tour-n' }, t('tourStep', { a: i + 1, b: steps.length }))),
          h('h2', { id: 't-tour-h' }, st.title),
          h('p', { class: 't-tour-b', id: 't-tour-d' }, st.body()),
          st.path && narrow() ? h('div', { class: 't-tour-path' },
            h('span', null, icon('menu'), t('more')), h('i', { 'aria-hidden': 'true' }, '→'), h('span', null, icon('external'), t('classic'))) : null,
          h('div', { class: 't-tour-f' },
            i ? h('button', { class: 't-btn ghost', onclick: () => go(-1) }, t('tourBack')) : h('span'),
            h('div', { class: 't-tour-btns' },
              last ? null : h('button', { class: 't-btn ghost', onclick: close }, t('tourSkip')),
              next))));
      card.classList.toggle('mid', !lit.length);
      place();
      // The first card appears in place; after that the card glides between spots
      if (card.classList.contains('still')) setTimeout(() => card.classList.remove('still'), 80);
      say.textContent = st.title + '. ' + st.body();
      next.focus({ preventScroll: true });
    }
    draw();
  }

  /* ------------------------------------------------------------------ *
   * Report a problem: a copyable summary with no personal data
   * ------------------------------------------------------------------ */
  const REPO = 'HasHfr/tsu-renovate';
  function noteError(msg) {
    // Long numbers are ids (users, courses, files): drop them, and any query strings
    const m = String(msg || '').replace(/\?[^\s)]*/g, '').replace(/\d{4,}/g, '#').slice(0, 200);
    if (m && recentErrors[recentErrors.length - 1] !== m) recentErrors.push(m);
    if (recentErrors.length > 5) recentErrors.shift();
  }
  // Only errors from this script's own file: Moodle's leftover page scripts fail once the page is replaced
  window.addEventListener('error', (e) => { if (/user\.js|-extension:\/\//.test(e.filename || '')) noteError(e.message); });
  window.addEventListener('unhandledrejection', (e) => noteError(e.reason && (e.reason.message || e.reason)));

  function speedSummary() {
    const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    const m = SPEED.marks;
    const parts = [];
    if (nav) parts.push('Moodle page loaded ' + Math.round(nav.domContentLoadedEventEnd) + ' ms');
    parts.push('script ' + m.script + ' ms');
    if (m.mount != null) parts.push('new view ' + m.mount + ' ms');
    if (m.firstReady != null) parts.push('first page ready ' + m.firstReady + ' ms');
    const byView = {};
    SPEED.views.filter((v) => !v.first).forEach((v) => (byView[v.name] = byView[v.name] || []).push(v.ms));
    const med = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const views = Object.entries(byView).map(([k, a]) => k + ' ' + med(a) + ' ms');
    return parts.join(', ') + (views.length ? '; pages: ' + views.join(', ') : '');
  }
  function speedRequests() {
    const r = SPEED.reqs;
    if (!r.length) return '-';
    const ms = r.map((x) => x.ms).sort((a, b) => a - b);
    const slow = r.slice().sort((a, b) => b.ms - a.ms).slice(0, 5).map((x) => x.what + ' ' + x.ms + ' ms' + (x.ok ? '' : ' (failed)'));
    return r.length + ', median ' + ms[Math.floor(ms.length / 2)] + ' ms; slowest: ' + slow.join(', ');
  }
  function reportDetails() {
    const gm = typeof GM_info !== 'undefined' ? GM_info : null;
    const off = Object.keys(DEFAULTS.features).filter((f) => !feat(f));
    return [
      ['Script', scriptVersion()],
      ['Extension', gm ? (gm.scriptHandler || '?') + ' ' + (gm.version || '') : '?'],
      ['Browser', navigator.userAgent],
      ['Screen', innerWidth + '×' + innerHeight],
      ['Page', (isTakeover ? (location.hash || '#/') : path).replace(/\d+/g, '#')],
      ['Language', LANG + (settings.lang === 'auto' ? ' (auto)' : '')],
      ['Look', [settings.variant, settings.theme, settings.textSize, settings.density].join(', ')],
      ['Features off', off.length ? off.join(', ') : '-'],
      ['Stay logged in', settings.keepAlive ? 'on' : 'off'],
      ['Speed', speedSummary()],
      ['Requests', speedRequests()],
      [t('repErrors'), recentErrors.length ? recentErrors.join(' | ') : t('repNone')],
    ];
  }

  function reportProblem() {
    if (document.querySelector('.t-wn-wrap')) return;
    const { box, close } = dialogShell('t-rep-h');
    const what = h('textarea', { class: 't-input t-rep-what', rows: 4, placeholder: t('repPh'), 'aria-label': t('repWhat') });
    const details = reportDetails();
    const text = () => ['TSU e-learning, renovated: problem report', '', what.value.trim() || '-', '',
      ...details.map(([k, v]) => k + ': ' + v)].join('\n');
    box.append(
      h('h2', { id: 't-rep-h' }, t('repBtn')),
      h('label', { class: 't-rep-l' }, t('repWhat')), what,
      h('details', { class: 't-wn-old t-rep-d' }, h('summary', null, t('repIncl')),
        h('dl', null, details.map(([k, v]) => [h('dt', null, k), h('dd', null, v)]))),
      h('p', { class: 't-hint' }, t('repPrivacy')),
      h('div', { class: 't-wn-f t-rep-f' },
        h('button', { class: 't-btn ghost', onclick: close }, t('repClose')),
        h('a', { class: 't-btn', target: '_blank', rel: 'noopener', href: 'https://github.com/' + REPO + '/issues/new', onclick: (e) => {
          e.currentTarget.href = 'https://github.com/' + REPO + '/issues/new?title=' + encodeURIComponent((what.value.trim().split('\n')[0] || t('repBtn')).slice(0, 80))
            + '&body=' + encodeURIComponent(text());
        } }, icon('external'), t('repGitHub')),
        h('button', { class: 't-btn primary', onclick: () => navigator.clipboard.writeText(text()).then(() => { toast(t('repCopied')); close(); }, () => toast(t('error'))) },
          icon('note'), t('repCopy'))));
    what.focus();
  }

  /* ------------------------------------------------------------------ *
   * Stay logged in (opt-in): check in with Moodle often enough that the session never times out.
   * TSU ends a session after 2 hours without activity. Browsers pause timers in background tabs
   * and while the computer sleeps, so besides a regular check-in, check in as soon as the tab
   * is back in view, online again, or a late timer shows time was lost.
   * ------------------------------------------------------------------ */
  const KEEP_EVERY = 5 * 60 * 1000;
  let keepIv = 0, keepLast = 0, keepBusy = false, keepOff = false, keepHooked = false;
  async function keepTouch() {
    if (keepBusy || keepOff || !settings.keepAlive || !SESSKEY) return;
    keepBusy = true;
    try {
      const r = await req('/lib/ajax/service.php?sesskey=' + encodeURIComponent(SESSKEY) + '&info=core_session_touch', {
        method: 'POST', data: JSON.stringify([{ index: 0, methodname: 'core_session_touch', args: {} }]), headers: { 'Content-Type': 'application/json' },
      });
      let j = null;
      try { j = JSON.parse(r.responseText); } catch (e) { /* not JSON: try again next time */ }
      const code = (j && (j.errorcode || (j[0] && j[0].exception && j[0].exception.errorcode))) || '';
      // Only a real logout ends it; anything else (network, server hiccup) is tried again
      if (/requirelogin|servicerequireslogin|invalidsesskey|sessionerr|usernotfullysetup/i.test(code)) keepStop();
      else if (j && !code) keepLast = Date.now();
    } catch (e) {
      if (lastFail === 'login') keepStop();
    } finally { keepBusy = false; }
  }
  function keepStop() { keepOff = true; clearInterval(keepIv); keepIv = 0; }
  const keepDue = () => { if (Date.now() - keepLast >= KEEP_EVERY) keepTouch(); };
  function keepAliveSync() {
    clearInterval(keepIv); keepIv = 0;
    if (!settings.keepAlive || !SESSKEY || keepOff) return;
    keepLast = Date.now();
    // A short tick that only acts when a check-in is due: a paused timer catches up when it fires again
    keepIv = setInterval(keepDue, 60 * 1000);
    if (!keepHooked) {
      keepHooked = true;
      const back = () => { if (keepIv && document.visibilityState === 'visible') keepDue(); };
      document.addEventListener('visibilitychange', back);
      addEventListener('focus', back);
      addEventListener('online', () => { if (keepIv) keepTouch(); });
      addEventListener('pageshow', back);
    }
  }

  function viewSettings() {
    const apply = () => { saveSettings(); applyTheme(); render(); };
    const seg = (key, options) => h('div', { class: 't-seg', role: 'group' }, options.map(([v, label]) =>
      h('button', { 'aria-pressed': String(settings[key]) === String(v) ? 'true' : 'false', onclick: () => { settings[key] = v; apply(); } }, label)));
    // How much text "Search inside files" keeps on this device, with a way to clear it
    const fsBox = h('div', { class: 't-fs-line' });
    const fsInfo = () => {
      if (typeof indexedDB === 'undefined') return;
      fsLoad().then((m) => {
        const recs = [...m.values()];
        const bytes = recs.reduce((a, r) => a + JSON.stringify(r).length * 2, 0);
        fsBox.replaceChildren(h('span', { class: 't-muted' }, t('fsStore', { n: recs.filter((r) => r.st === 'ok').length, mb: (bytes / 1048576).toFixed(1) })));
        if (recs.length) fsBox.append(h('button', { class: 't-btn ghost sm', onclick: () => fsClear().then(() => { store.del('fsLast'); toast(t('fsCleared')); fsInfo(); }) }, t('fsClearBtn')));
      }).catch(() => fsBox.replaceChildren());
    };
    fsInfo();
    const row = (label, ...control) => h('div', { class: 't-set' }, h('div', { class: 't-set-l' }, label), h('div', null, ...control));
    const check = (key, label) => h('label', { class: 't-check' },
      h('input', { type: 'checkbox', checked: settings[key] ? true : null, onchange: (e) => { settings[key] = e.target.checked; apply(); } }), h('span', null, label));

    const customInput = h('input', { type: 'color', value: settings.accent, 'aria-label': t('custom'), oninput: (e) => { settings.accent = e.target.value.toUpperCase(); saveSettings(); applyTheme(); }, onchange: () => render() });
    const isCustom = !ACCENTS.some(([, c]) => c === settings.accent);

    main.append(
      topbar(t('settings')),
      h('h1', { class: 't-h1', style: { marginBottom: '20px' } }, t('settings')),
      h('h2', { class: 't-h2', style: { marginTop: '8px' } }, t('appearance')),
      row(t('style'), h('div', { class: 't-variants' },
        [['minimal', t('minimal'), t('minimalHint'), '<rect x="3" y="4" width="42" height="2" rx="1"/><rect x="3" y="12" width="30" height="2" rx="1"/><rect x="3" y="20" width="36" height="2" rx="1"/><rect x="3" y="28" width="24" height="2" rx="1"/>'],
         ['lively', t('lively'), t('livelyHint'), '<rect x="2" y="2" width="44" height="12" rx="4"/><rect x="2" y="18" width="20" height="16" rx="4"/><rect x="26" y="18" width="20" height="16" rx="4"/><circle cx="9" cy="8" r="2.5" fill="currentColor"/>']]
          .map(([v, label, hint, svg]) => {
            const b = h('button', { class: 't-variant', 'aria-pressed': settings.variant === v ? 'true' : 'false', onclick: () => { settings.variant = v; apply(); } });
            const art = document.createElement('span'); art.className = 't-variant-art';
            art.innerHTML = '<svg viewBox="0 0 48 36" aria-hidden="true">' + svg + '</svg>';
            b.append(art, h('span', { class: 't-variant-txt' }, h('b', null, label), h('small', null, hint)));
            return b;
          }))),
      row(t('theme'), seg('theme', [['slate', t('themeSlate')], ['midnight', t('themeMidnight')], ['paper', t('themePaper')]])),
      row(t('accent'), h('div', { class: 't-swatches' },
        ACCENTS.map(([n, c]) => h('button', { class: 't-sw', vars: { '--s': c }, title: swName(c), 'aria-label': swName(c), 'aria-pressed': settings.accent === c ? 'true' : 'false', onclick: () => { settings.accent = c; apply(); } })),
        h('label', { class: 't-sw-custom', title: t('custom'), style: isCustom ? { background: settings.accent, borderStyle: 'solid' } : null }, isCustom ? null : '+', customInput))),
      row(t('textSize'), seg('textSize', [['small', t('small')], ['medium', t('medium')], ['large', t('large')]])),
      row(t('density'), seg('density', [['comfortable', t('comfortable')], ['compact', t('compact')]])),
      row(t('corners'), seg('corners', [['soft', t('soft')], ['square', t('square')]])),
      row(t('sounds'), h('label', { class: 't-check' },
        h('input', { type: 'checkbox', checked: settings.sounds ? true : null, onchange: (e) => { settings.sounds = e.target.checked; saveSettings(); } }), h('span', null, t('soundsOn')))),
      row(t('language'), seg('lang', [['auto', t('langAuto')], ['ka', 'ქართული'], ['en', 'English'], ['fr', 'Français'], ['ru', 'Русский']]), h('div', { class: 't-hint' }, t('langHint'))),

      h('h2', { class: 't-h2', style: { marginTop: '40px' } }, t('materials')),
      row(t('bgCheck'), seg('bgCheckHours', [[0, t('off')], [3, t('everyH', { n: 3 })], [6, t('everyH', { n: 6 })], [12, t('everyH', { n: 12 })]])),
      row(t('courses'), check('tidyNames', t('tidyNames')), check('showUnavailable', t('showUnavailable'))),

      h('h2', { class: 't-h2', style: { marginTop: '40px' } }, t('features')),
      row('', [['tasks', t('fTasks')], ['news', t('fNews')], ['preview', t('fPreview')], ['itemNotes', t('fItemNotes')], ['chat', t('fChat')], ['grades', t('fGrades')], ['study', t('fStudy')], ['exercises', t('fEx')], ['fileSearch', t('fFiles')]]
        .map(([k, label]) => h('label', { class: 't-check' },
          h('input', { type: 'checkbox', checked: feat(k) ? true : null, onchange: (e) => {
            settings.features = Object.assign({}, settings.features, { [k]: e.target.checked }); saveSettings(); refreshChrome();
            if (k === 'fileSearch' && !e.target.checked && typeof indexedDB !== 'undefined') { fsClear().then(() => { store.del('fsLast'); fsInfo(); }).catch(() => {}); }
          } }),
          h('span', null, label))), h('div', { class: 't-hint' }, t('featuresHint'))),

      h('h2', { class: 't-h2', style: { marginTop: '40px' } }, t('otherPages')),
      row('', check('restyleOther', t('restyle'))),

      h('h2', { class: 't-h2', style: { marginTop: '40px' } }, t('data')),
      row('', h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('button', { class: 't-btn', onclick: exportData }, icon('download'), t('exportData')),
        (() => {
          const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, tabindex: '-1', onchange: importData });
          return h('span', { style: { display: 'contents' } }, h('button', { class: 't-btn', type: 'button', onclick: () => file.click() }, t('importData')), file);
        })(),
        h('button', { class: 't-btn ghost', style: { color: 'var(--bad)' }, onclick: resetAll }, t('reset')))),
      typeof indexedDB !== 'undefined' ? row(t('fFiles'), fsBox) : null,
      row(t('keepAlive'), h('label', { class: 't-check' },
        h('input', { type: 'checkbox', checked: settings.keepAlive ? true : null, onchange: (e) => { settings.keepAlive = e.target.checked; saveSettings(); keepAliveSync(); } }),
        h('span', null, t('keepAliveOn'))), h('div', { class: 't-hint' }, t('keepAliveHint'))),
      row(t('fastStart'), h('label', { class: 't-check' },
        h('input', { type: 'checkbox', checked: settings.fastStart !== false ? true : null, onchange: (e) => { settings.fastStart = e.target.checked; saveSettings(); sessionStorage.removeItem('tsu-nofast'); } }),
        h('span', null, t('fastStartOn'))), h('div', { class: 't-hint' }, t('fastStartHint'))),
      row(t('ckTitle'), h('a', { class: 't-btn', href: '#/check' }, icon('check'), t('ckOpen')), h('div', { class: 't-hint' }, t('ckHint'))),
      row(t('repBtn'), h('button', { class: 't-btn', onclick: reportProblem }, icon('flag'), t('repBtn'))),
      row(t('tourRow'), h('div', { class: 't-wn-row' }, h('button', { class: 't-btn', onclick: tour }, icon('compass'), t('tourAgain')),
        h('button', { class: 't-btn', onclick: () => welcome(false) }, icon('sparkle'), t('welAgain')))),
      row(t('classic'), h('a', { class: 't-btn', href: classicHref() }, icon('external'), t('classic')), h('div', { class: 't-hint' }, t('classicHint'))),
      row(t('version'), h('div', { class: 't-wn-row' }, h('b', null, scriptVersion()),
        h('button', { class: 't-btn', onclick: () => whatsNew(null) }, icon('sparkle'), t('wnOpen')))),
    );
  }

  function exportData() {
    const data = { v: 1, settings, pins: [...pins], hiddenCourses: [...hiddenCourses], notes, courseMeta, recentSearches, itemNotes, myGrades,
      study: { sessions: study.sessions, running: null }, exDone, opened, savedCats: store.get('savedCats', []),
      studyLen: store.get('studyLen', 25), studyCourse: store.get('studyCourse', 0) };
    saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'tsu-renovate-backup.json');
  }
  function importData(e) {
    const f = e.target.files[0]; if (!f) return;
    f.text().then((txt) => {
      const d = JSON.parse(txt);
      if (!isObj(d) || d.v !== 1) throw new Error('bad');
      // Every field is checked and cleaned the same way as at startup; a field of the wrong
      // kind is skipped, so a damaged or hand-edited backup can't break the app
      const arr = (v, test) => (isArr(v) ? v.filter(test) : null);
      const fields = {
        settings: isObj(d.settings) ? cleanSettings(d.settings) : null,
        pins: arr(d.pins, isNumOrStr), hiddenCourses: arr(d.hiddenCourses, isNumOrStr),
        notes: isObj(d.notes) ? cleanMap(d.notes, isStr) : null,
        courseMeta: isObj(d.courseMeta) ? cleanMap(d.courseMeta, isObj) : null,
        recentSearches: arr(d.recentSearches, isStr),
        itemNotes: isObj(d.itemNotes) ? cleanMap(d.itemNotes, (v) => isObj(v) && isStr(v.x)) : null,
        myGrades: arr(d.myGrades, isObj),
        study: isObj(d.study) && isArr(d.study.sessions) ? { sessions: d.study.sessions.filter((x) => isObj(x) && typeof x.s === 'number' && typeof x.d === 'number'), running: null } : null,
        exDone: isObj(d.exDone) ? cleanMap(d.exDone, isArr) : null,
        opened: isObj(d.opened) ? cleanMap(d.opened, isArr) : null,
        savedCats: arr(d.savedCats, (x) => isNumOrStr(x) || isObj(x)),
        studyLen: typeof d.studyLen === 'number' && d.studyLen >= 0 && d.studyLen <= 600 ? d.studyLen : null,
        studyCourse: typeof d.studyCourse === 'number' ? d.studyCourse : null,
      };
      if (Object.values(fields).every((v) => v === null)) throw new Error('empty');
      for (const k in fields) if (fields[k] !== null) store.set(k, fields[k]);
      toast(t('importDone')); setTimeout(() => location.reload(), 800);
    }).catch(() => toast(t('importFail'))).finally(() => { e.target.value = ''; });
  }
  function resetAll() {
    if (!confirm(t('resetConfirm'))) return;
    ['settings', 'pins', 'hiddenCourses', 'notes', 'courseMeta', 'seen', 'gone', 'recentSearches', 'coursesList', 'lastBgCheck',
      'opened', 'itemNotes', 'feed', 'myGrades', 'study', 'tasks', 'studyLen', 'studyCourse', 'catTree', 'savedCats', 'exDone', 'fsLast', 'packs',
      'logoUrl', 'seenVersion', 'tourDone', 'setupPending', 'keepAlive', 'deadlinesCache', 'notifCache'].forEach(store.del);
    store.get('catKeys', []).filter(isStr).forEach(store.del);
    store.del('catKeys');
      if (typeof indexedDB !== 'undefined') fsClear().catch(() => {});
    store.get('cachedCourses', []).filter(isNumOrStr).forEach((id) => store.del(cacheKey(id)));
    store.del('cachedCourses');
    location.reload();
  }


  /* ------------------------------------------------------------------ *
   * Logged out: front page and login
   * The script never reads or stores what is typed in the password box:
   * the form posts straight to Moodle, as the original one does.
   * ------------------------------------------------------------------ */
  function guestLogo(doc) {
    const img = (doc || document).querySelector('img[src*="theme_adaptable/logo"]');
    if (img) {
      const u = new URL(img.getAttribute('src'), ROOT).href.replace(/^http:/, 'https:');
      store.set('logoUrl', u);
      return u;
    }
    return store.get('logoUrl', '') || ROOT + '/pluginfile.php/1/theme_adaptable/logo/1793648811/logo_ge.png';
  }
  function guestSeal(src, cls) {
    return h('span', { class: 'g-seal ' + (cls || '') }, h('b', null, 'TSU'),
      src ? h('img', { src, alt: '', onerror: (e) => e.target.remove() }) : null);
  }
  function guestLangs(base) {
    const cur = (document.documentElement.getAttribute('lang') || 'ka').slice(0, 2);
    return h('nav', { class: 'g-langs', 'aria-label': t('language') },
      [['ka', 'ქართული'], ['en', 'English'], ['fr', 'Français'], ['ru', 'Русский']].map(([l, n]) =>
        h('a', { href: base + '?lang=' + l, lang: l, 'aria-current': cur === l ? 'true' : null,
          onclick: () => { if (settings.lang !== 'auto') { settings.lang = l; saveSettings(); } } }, n)));
  }
  function guestLoginForm(doc) {
    const src = doc.querySelector('form#login, form.login-form');
    if (!src) return null;
    const hidden = (f) => [...f.querySelectorAll('input[type=hidden]')].map((i) => h('input', { type: 'hidden', name: i.name, value: i.value }));
    const user0 = src.querySelector('input[name=username]');
    const errEl = doc.querySelector('#loginerrormessage, .loginerrors .alert, .login-form .alert-danger, .alert-danger');
    const err = errEl ? errEl.textContent.replace(/\s+/g, ' ').trim() : '';
    const pw = h('input', { class: 'g-input', type: 'password', name: 'password', id: 'g-password', autocomplete: 'current-password', required: true });
    const caps = h('div', { class: 'g-caps', hidden: true }, t('gCaps'));
    const capsCheck = (e) => { if (e.getModifierState) caps.hidden = !e.getModifierState('CapsLock'); };
    pw.addEventListener('keydown', capsCheck); pw.addEventListener('keyup', capsCheck);
    pw.addEventListener('blur', () => { caps.hidden = true; });
    const eye = h('button', { type: 'button', class: 'g-eye', 'aria-label': t('gShowPw'), 'aria-pressed': 'false', onclick: () => {
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      eye.setAttribute('aria-pressed', String(show));
      eye.setAttribute('aria-label', t(show ? 'gHidePw' : 'gShowPw'));
      eye.replaceChildren(icon(show ? 'eyeoff' : 'eye'));
      pw.focus();
    } }, icon('eye'));
    const btn = h('button', { class: 't-btn primary g-submit', type: 'submit' }, t('gLogin'));
    const user = h('input', { class: 'g-input', type: 'text', name: 'username', id: 'g-username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true, value: user0 ? user0.value : '' });
    const form = h('form', { class: 'g-form', method: 'post', action: ROOT + '/login/index.php', onsubmit: () => {
      pw.type = 'password';
      btn.classList.add('busy'); btn.textContent = t('gLoggingIn');
      setTimeout(() => { btn.disabled = true; }, 0);
    } }, hidden(src),
      err ? h('div', { class: 'g-error', role: 'alert' }, icon('x'), h('span', null, err)) : null,
      h('div', { class: 'g-field' }, h('label', { for: 'g-username' }, t('gUser')), user),
      h('div', { class: 'g-field' },
        h('div', { class: 'g-field-row' }, h('label', { for: 'g-password' }, t('gPass')), h('a', { class: 'g-link', href: ROOT + '/login/forgot_password.php' }, t('gForgot'))),
        h('div', { class: 'g-pw' }, pw, eye), caps),
      btn);
    // Coming back with the browser's Back button must not leave the button stuck
    window.addEventListener('pageshow', () => { btn.disabled = false; btn.classList.remove('busy'); btn.textContent = t('gLogin'); });
    form.focusFirst = () => (user.value ? pw : user).focus();
    const g = doc.querySelector('form#guestlogin');
    const guest = g ? h('form', { class: 'g-guest', method: 'post', action: ROOT + '/login/index.php' }, hidden(g),
      h('button', { class: 't-btn', type: 'submit' }, t('gGuest'))) : null;
    const signup = doc.querySelector('a[href*="/login/signup.php"]') ? h('p', { class: 'g-signup' }, t('gNoAcc') + ' ', h('a', { href: ROOT + '/login/signup.php' }, t('gSignup'))) : null;
    return { form, guest, signup };
  }
  function guestCard(parts, big) {
    return h('div', { class: 'g-card' + (big ? ' big' : '') },
      h('h2', null, t('gLoginTitle')), h('p', { class: 'g-sub' }, t('gLoginSub')),
      parts.form,
      parts.guest ? h('div', { class: 'g-or' }, h('span', null, t('gOr'))) : null,
      parts.guest, parts.signup);
  }

  function mountGuest(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    document.querySelectorAll('link[rel="stylesheet"]:not(#tsu-font), style:not([id^="tsu-"])').forEach((el) => el.remove());
    applyTheme();
    addStyle('tsu-app', APP_CSS);
    addStyle('tsu-guest', GUEST_CSS);
    addStyle('tsu-lively', LIVELY_CSS);
    const logo = guestLogo(doc);
    app = h('div', { id: 'tsu', class: 'g' + (isLively() ? ' lv' : '') });
    if (path === '/login/index.php') {
      const parts = guestLoginForm(doc);
      app.append(h('div', { class: 'g-login' },
        h('aside', { class: 'g-side' },
          h('a', { class: 'g-brand', href: ROOT + '/' }, guestSeal(logo), h('span', null, 'e-learning.tsu.ge')),
          logo ? h('span', { class: 'g-water', 'aria-hidden': 'true' }, h('img', { src: logo, alt: '', onerror: (e) => e.target.parentNode.remove() })) : null,
          h('div', { class: 'g-side-txt' }, h('h1', null, t('gUni')), h('p', null, t('gTag')))),
        h('main', { class: 'g-main' },
          parts ? guestCard(parts, true) : h('div', { class: 'g-card big' }, h('p', null, t('gLoginFail')), h('a', { class: 't-btn primary', href: ROOT + '/login/index.php?classic=1' }, t('gOpenLogin'))),
          guestLangs(ROOT + '/login/index.php'))));
      document.title = t('gLoginTitle') + ' · e-learning';
      document.body.replaceChildren(app);
      document.body.className = 'tsu';
      unbootGuest();
      if (parts && matchMedia('(min-width: 861px)').matches) parts.form.focusFirst();
      return;
    }

    // Front page
    const d = parseHomeDoc(doc);
    const mail = doc.querySelector('a[href^="mailto:"]');
    const cardSlot = h('div', { class: 'g-card big g-loading' }, skeleton(4));
    const q = h('input', { class: 'g-input', type: 'search', name: 'q', placeholder: t('gSearchPh'), 'aria-label': t('gSearchPh'), autocomplete: 'off' });
    app.append(
      h('header', { class: 'g-top' },
        h('a', { class: 'g-brand', href: ROOT + '/' }, guestSeal(logo), h('span', null, 'e-learning.tsu.ge')),
        guestLangs(ROOT + '/'),
        h('a', { class: 't-btn primary g-top-login', href: ROOT + '/login/index.php' }, t('gLogin'))),
      h('div', { class: 'g-wrap' },
        h('section', { class: 'g-hero' },
          logo ? h('span', { class: 'g-water', 'aria-hidden': 'true' }, h('img', { src: logo, alt: '', onerror: (e) => e.target.parentNode.remove() })) : null,
          h('div', { class: 'g-hero-txt' },
            h('div', { class: 'g-kicker' }, t('gUni')),
            h('h1', null, t('gHeroT')),
            h('p', null, t('gHeroP')),
            h('form', { class: 'g-search', method: 'get', action: ROOT + '/course/search.php', role: 'search' },
              icon('search'), q, h('button', { class: 't-btn', type: 'submit' }, t('search')))),
          cardSlot),
        d.cats.length ? h('section', { class: 'g-sec' }, h('h2', null, t('gFaculties')),
          h('div', { class: 't-cats' }, d.cats.map((c) => h('a', { class: 't-chip', href: c.url }, c.name, c.n ? h('span', { class: 'n' }, c.n) : null)))) : null,
        d.tiles.length ? h('section', { class: 'g-sec' },
          h('div', { class: 't-tiles' }, d.tiles.map((x) => h('article', { class: 't-panel t-tile' }, x.title ? h('h2', null, x.title) : null, safeRich(x.body))))) : null,
        h('footer', { class: 'g-foot' },
          mail ? h('span', null, icon('mail'), t('gContact') + ' ', h('a', { href: mail.getAttribute('href') }, mail.textContent.trim() || 'e-learning@tsu.ge')) : null,
          h('a', { href: 'https://www.tsu.ge/', target: '_blank', rel: 'noopener' }, icon('globe'), 'tsu.ge'))));
    document.title = 'e-learning.tsu.ge';
    document.body.replaceChildren(app);
    document.body.className = 'tsu';
    unbootGuest();

    // The front page has no login form of its own: borrow the login page's, with its one-time token
    fetch(ROOT + '/login/index.php', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
      .then((txt) => {
        const ld = new DOMParser().parseFromString(txt, 'text/html');
        const parts = guestLoginForm(ld);
        if (!parts) throw new Error('no form');
        cardSlot.replaceWith(guestCard(parts, true));
      })
      .catch(() => cardSlot.replaceChildren(h('h2', null, t('gLoginTitle')), h('p', { class: 'g-sub' }, t('gLoginFail')),
        h('a', { class: 't-btn primary g-submit', href: ROOT + '/login/index.php' }, t('gOpenLogin'))));
  }
  function unbootGuest() { const b = document.getElementById('tsu-boot'); if (b) b.remove(); }

  const GUEST_CSS = `
  #tsu.g{display:block;min-height:100vh;overflow-x:clip;}
  #tsu.g svg{width:18px;height:18px;}
  .g-seal{position:relative;width:40px;height:40px;flex:none;border-radius:50%;display:grid;place-items:center;background:var(--raise);overflow:hidden;}
  .g-seal b{font-size:11px;letter-spacing:.04em;color:var(--muted);}
  .g-seal img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:0 50%;background:var(--raise);}
  .g-brand{display:inline-flex;align-items:center;gap:12px;font-weight:600;color:var(--text);}
  .g-water{position:absolute;aspect-ratio:1;overflow:hidden;pointer-events:none;user-select:none;filter:grayscale(1) contrast(1.1);opacity:.06;border-radius:50%;}
  .g-water img{height:100%;width:auto;max-width:none;display:block;}
  .g-langs{display:flex;gap:4px;flex-wrap:wrap;justify-content:center;}
  .g-langs a{padding:6px 10px;border-radius:var(--r-sm);font-size:13px;color:var(--faint);}
  .g-langs a:hover{color:var(--text);}
  .g-langs a[aria-current]{color:var(--text);background:var(--panel);}

  /* Login */
  .g-login{min-height:100vh;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(420px,1fr);}
  .g-side{position:relative;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;gap:48px;padding:40px 56px 56px;background:var(--panel);border-right:1px solid var(--line);}
  .g-side .g-water{width:min(78%,640px);right:-16%;bottom:-20%;}
  .g-side-txt{position:relative;max-width:520px;}
  .g-side h1{font-size:clamp(28px,3.2vw,44px);line-height:1.15;letter-spacing:-.02em;font-weight:600;margin:0 0 16px;text-wrap:balance;}
  .g-side p{margin:0;color:var(--muted);font-size:17px;}
  .g-main{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:32px;padding:48px 24px;}
  .g-card{width:100%;max-width:400px;}
  .g-card h2{font-size:28px;line-height:1.2;letter-spacing:-.02em;font-weight:600;margin:0 0 8px;}
  .g-sub{margin:0;color:var(--muted);}
  .g-form{display:flex;flex-direction:column;gap:20px;margin-top:32px;}
  .g-field{display:flex;flex-direction:column;gap:8px;}
  .g-field label{font-size:14px;color:var(--muted);}
  .g-field-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;}
  .g-input{width:100%;height:48px;padding:0 16px;border-radius:var(--r-sm);border:1px solid var(--line);background:var(--raise);color:var(--text);font-size:16px;transition:border-color .15s,box-shadow .15s;}
  .g-input:focus{outline:none;border-color:var(--acc);box-shadow:0 0 0 3px var(--acc-soft);}
  .g-pw{position:relative;}
  .g-pw .g-input{padding-right:52px;}
  .g-eye{position:absolute;right:4px;top:4px;width:40px;height:40px;display:grid;place-items:center;border-radius:var(--r-sm);color:var(--faint);}
  .g-eye:hover{color:var(--text);}
  .g-caps{font-size:13px;color:#E8B86B;}
  .g-caps[hidden]{display:none;}
  .g-link{font-size:14px;color:var(--acc-text);}
  .g-link:hover{text-decoration:underline;}
  .g-submit{width:100%;height:48px;justify-content:center;font-size:16px;margin-top:4px;}
  .g-submit.busy{opacity:.75;cursor:progress;}
  .g-error{display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:var(--r-sm);font-size:14px;
    background:color-mix(in srgb,#E5484D 14%,transparent);color:color-mix(in srgb,#F08C8C 75%,var(--text));}
  .g-error svg{width:16px;height:16px;margin-top:2px;}
  .g-or{display:flex;align-items:center;gap:12px;margin:24px 0;color:var(--faint);font-size:13px;}
  .g-or::before,.g-or::after{content:"";flex:1;height:1px;background:var(--line);}
  .g-guest .t-btn{width:100%;height:44px;justify-content:center;}
  .g-signup{margin:20px 0 0;text-align:center;font-size:14px;color:var(--muted);}
  .g-signup a{color:var(--acc-text);font-weight:600;}

  /* Front page */
  .g-top{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:16px;padding:12px 32px;
    background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(12px);border-bottom:1px solid var(--line);}
  .g-top .g-langs{margin-left:auto;}
  .g-top-login{height:40px;}
  .g-wrap{max-width:1180px;margin:0 auto;padding:0 32px;}
  .g-hero{position:relative;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(360px,420px);gap:64px;align-items:center;padding:80px 0 96px;}
  .g-hero .g-water{width:560px;left:-180px;top:-60px;opacity:.045;}
  .g-hero-txt{position:relative;}
  .g-kicker{color:var(--muted);font-size:15px;margin-bottom:16px;max-width:460px;}
  .g-hero h1{font-size:clamp(34px,4.6vw,56px);line-height:1.06;letter-spacing:-.03em;font-weight:600;margin:0 0 20px;text-wrap:balance;}
  .g-hero-txt > p{color:var(--muted);font-size:17px;max-width:500px;margin:0 0 32px;}
  .g-search{position:relative;display:flex;gap:8px;max-width:520px;}
  .g-search > svg{position:absolute;left:16px;top:15px;color:var(--faint);}
  .g-search .g-input{padding-left:46px;}
  .g-search .t-btn{height:48px;flex:none;}
  .g-hero .g-card{position:relative;max-width:none;padding:32px;background:var(--panel);border:1px solid var(--line);border-radius:calc(var(--r) * 1.6);
    box-shadow:0 24px 64px -32px color-mix(in srgb,var(--acc) 40%,transparent);}
  .g-hero .g-card .g-form{margin-top:24px;gap:16px;}
  .g-sec{padding:48px 0;border-top:1px solid var(--line);}
  .g-sec > h2{font-size:22px;font-weight:600;margin:0 0 24px;}
  .g-foot{display:flex;flex-wrap:wrap;gap:16px 32px;padding:32px 0 56px;border-top:1px solid var(--line);color:var(--faint);font-size:14px;}
  .g-foot span,.g-foot > a{display:inline-flex;align-items:center;gap:8px;}
  .g-foot a{color:var(--muted);}
  .g-foot a:hover{color:var(--text);}
  .g-foot svg{width:16px;height:16px;}

  @media (max-width:900px){
    .g-login{grid-template-columns:1fr;grid-template-rows:auto 1fr;}
    .g-side{gap:24px;padding:20px 20px 28px;border-right:0;border-bottom:1px solid var(--line);}
    .g-side .g-water{width:300px;right:-90px;bottom:-150px;}
    .g-side h1{font-size:22px;margin-bottom:8px;}
    .g-side p{font-size:15px;}
    .g-main{justify-content:flex-start;padding:32px 20px 24px;}
    .g-top{padding:10px 16px;}
    .g-top .g-langs{display:none;}
    .g-top-login{margin-left:auto;}
    .g-brand span{font-size:15px;}
    .g-wrap{padding:0 20px;}
    .g-hero{grid-template-columns:1fr;gap:32px;padding:32px 0 48px;}
    .g-hero .g-water{width:340px;left:auto;right:-140px;top:-40px;}
    .g-hero .g-card{padding:24px 20px;}
    .g-search .t-btn{display:none;}
    .g-sec{padding:32px 0;}
    .g-foot{flex-direction:column;}
  }

  #tsu.g.lv .g-card,#tsu.g.lv .g-hero-txt{animation:lvIn .6s var(--ease) both;}
  #tsu.g.lv .g-hero .g-card{animation-delay:.08s;}
  #tsu.g.lv .g-water{animation:gWater 1.4s var(--ease) both;}
  #tsu.g.lv .g-input,#tsu.g.lv .g-hero .g-card{border-radius:12px;}
  #tsu.g.lv .g-hero .g-card{border-radius:calc(var(--rl) + 6px);background:radial-gradient(420px 220px at 100% 0%,color-mix(in srgb,var(--acc) 12%,transparent),transparent 70%),var(--panel);}
  @keyframes gWater{from{opacity:0;transform:scale(.96) rotate(-6deg);}}
  @media (prefers-reduced-motion:reduce){ #tsu.g.lv *{animation:none!important;} }
  `;

  /* ------------------------------------------------------------------ *
   * Boot
   * ------------------------------------------------------------------ */
  function applyTheme() {
    addStyle('tsu-vars', themeVars());
    if (app) app.classList.toggle('lv', isLively());
    const docLang = (document.documentElement.getAttribute('lang') || 'en').slice(0, 2);
    LANG = settings.lang === 'auto' ? (STR[docLang] ? docLang : 'en') : settings.lang;
  }

  function readSession(html) {
    const sk = /"sesskey":"([^"]+)"/.exec(html);
    const uid = /"userId":(\d+)/.exec(html) || /data-userid="(\d+)"/.exec(html);
    SESSKEY = sk ? sk[1] : '';
    USERID = uid ? +uid[1] : 0;
    const ut = document.querySelector('.usertext');
    USERNAME = ut ? ut.textContent.trim() : '';
  }

  function mount() {
    speedMark('mount');
    const html = document.documentElement.innerHTML;
    readSession(html);
    const loggedIn = document.body && document.body.classList.contains('loggedin') && SESSKEY && USERID;
    const unboot = () => { const b = document.getElementById('tsu-boot'); if (b) b.remove(); };
    if (!loggedIn) {
      const guestPage = path === '/login/index.php' || path === '/' || path === '/index.php';
      if (guestPage && document.body && document.body.classList.contains('notloggedin')) { mountGuest(html); return; }
      unboot(); restyleOtherPage(); return;
    }
    if (path === '/login/index.php') { unboot(); restyleOtherPage(); return; }

    // Keep the course page we already have, to avoid fetching it again
    if (path === '/course/view.php') {
      const cid = +params.get('id');
      if (cid) {
        initialCourseDoc = { id: cid, doc: new DOMParser().parseFromString(html, 'text/html') };
        if (!/^#\//.test(location.hash)) courseHash(cid, params.get('section'));
      }
    } else if ((path === '/' || path === '/index.php')) {
      initialHomeDoc = new DOMParser().parseFromString(html, 'text/html');
      if (!location.hash) history.replaceState(null, '', location.pathname + location.search + '#/info');
    } else if (path === '/course/index.php' || path === '/course/search.php') {
      initialCatDoc = new DOMParser().parseFromString(html, 'text/html');
      if (!location.hash) {
        const q = params.get('search') || params.get('q');
        const cid = params.get('categoryid');
        history.replaceState(null, '', location.pathname + location.search + (q ? '#/catalog?q=' + encodeURIComponent(q) : '#/catalog' + (cid ? '/' + cid : '')));
      }
    } else if (path === '/mod/assign/view.php') {
      // Teachers' pages and anything unexpected keep Moodle's own layout
      if (!isAssignPage(document)) { unboot(); restyleOtherPage(); return; }
      initialQuizDoc = { key: 'assign:' + params.get('id'), doc: new DOMParser().parseFromString(html, 'text/html') };
      if (!/^#\//.test(location.hash)) history.replaceState(null, '', location.pathname + location.search + '#/assign/' + params.get('id'));
    } else if (path === '/mod/quiz/view.php' && params.get('id')) {
      initialQuizDoc = { key: 'view:' + params.get('id'), doc: new DOMParser().parseFromString(html, 'text/html') };
      if (!location.hash) history.replaceState(null, '', location.pathname + location.search + '#/quiz/' + params.get('id'));
    } else if (path === '/mod/quiz/review.php' && params.get('attempt')) {
      initialQuizDoc = { key: 'review:' + params.get('attempt'), doc: new DOMParser().parseFromString(html, 'text/html') };
      const cm = params.get('cmid') || (/cmid-(\d+)/.exec(document.body.className) || [])[1] || '';
      if (!location.hash) history.replaceState(null, '', location.pathname + location.search + '#/review/' + params.get('attempt') + (cm ? '?cmid=' + cm : ''));
    } else if (path === '/my/courses.php' && !location.hash) {
      history.replaceState(null, '', location.pathname + '#/courses');
    }

    // Drop Moodle's styles and content
    document.querySelectorAll('link[rel="stylesheet"]:not(#tsu-font), style:not([id^="tsu-"])').forEach((el) => el.remove());
    applyTheme();
    addStyle('tsu-app', APP_CSS);
    rail = h('nav'); tabbar = h('nav');
    main = h('main', { class: 't-main', id: 'tsu-main' });
    app = h('div', { id: 'tsu', class: isLively() ? 'lv' : '' }, rail, main, tabbar);
    addStyle('tsu-feat', FEAT_CSS);
    addStyle('tsu-lively', LIVELY_CSS);
    document.body.replaceChildren(app);
    document.body.className = 'tsu';
    document.getElementById('tsu-boot') && document.getElementById('tsu-boot').remove();

    window.addEventListener('hashchange', render);
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !document.querySelector('.t-wel, .t-tour, .t-wn-wrap') && !/input|textarea|select/i.test((e.target.tagName || '')) && !e.target.isContentEditable) { e.preventDefault(); go('#/search'); }
    });
    render();
    maybeWhatsNew();
    keepAliveSync();
    getUnreadMessages().then((n) => { counts.msgs = n; refreshChrome(); });
    getNotifications().then((n) => { counts.notif = n.unread; refreshChrome(); }).catch(() => {});
    getCourses().then(() => refreshChrome()).catch(() => {});
    studyEnsureTick();
  }

  function restyleOtherPage() {
    // Other Moodle pages (forum editor, quiz) can keep the session alive too
    if (settings.keepAlive && !SESSKEY && document.body && document.body.classList.contains('loggedin')) {
      const lo = document.querySelector('a[href*="logout.php?sesskey="]');
      const m = (lo && /sesskey=([^&]+)/.exec(lo.getAttribute('href'))) || /"sesskey":"([^"]+)"/.exec(document.documentElement.innerHTML);
      if (m) { SESSKEY = decodeURIComponent(m[1]); keepAliveSync(); }
    }
    if (!settings.restyleOther) return;
    if (!document.body || document.getElementById('tsu-back')) return;
    applyTheme();
    addFont();
    addStyle('tsu-restyle', RESTYLE_CSS);
    document.body.classList.add('tsu-restyle');
    const back = document.createElement('a');
    back.id = 'tsu-back';
    back.href = document.body.classList.contains('loggedin') ? ROOT + '/my/' : ROOT + '/';
    back.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS.back + '</svg>';
    back.appendChild(document.createTextNode(t('home')));
    // Handing in work: Moodle's own form, on a clean page that leads back to the assignment
    const form = path === '/mod/assign/view.php' && document.querySelector('input[name="action"][value="savesubmission"], input[name="action"][value="confirmsubmit"], input[name="action"][value="removesubmission"]');
    if (form && document.getElementById('region-main')) {
      const idIn = form.form && form.form.querySelector('input[name="id"]');
      const cm = +(params.get('id') || (idIn && idIn.value) || 0);
      document.body.classList.add('tsu-form');
      try { dressHandIn(form.form); } catch (e) { noteError(e && e.message); console.error('[tsu-renovate]', e); }
      if (cm) { back.href = ROOT + '/mod/assign/view.php?id=' + cm; back.lastChild.textContent = t('backToAssign'); }
    }
    const region = document.body.classList.contains('tsu-form') && document.getElementById('region-main');
    if (region) region.prepend(back); else document.body.appendChild(back);
  }

  // "Wednesday, 30 December 2026, 12:00 AM" as Moodle writes it in English or Georgian, to seconds; 0 if unsure
  function moodleDate(txt) {
    const EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    const KA = ['იანვარ', 'თებერვ', 'მარტ', 'აპრილ', 'მაის', 'ივნის', 'ივლის', 'აგვისტ', 'სექტემბ', 'ოქტომბ', 'ნოემბ', 'დეკემბ'];
    const low = (txt || '').toLowerCase();
    const mon = EN.findIndex((m, i) => low.includes(m) || low.includes(KA[i]));
    const y = /\b(20\d\d)\b/.exec(low), tm = /(\d{1,2}):(\d{2})\s*([ap]m)?/.exec(low);
    const d = /(?:^|\D)([0-3]?\d)(?![\d:])/.exec(tm ? low.replace(tm[0], ' ') : low);
    if (mon < 0 || !y || !d || !+d[1]) return 0;
    let hr = tm ? +tm[1] : 0;
    if (tm && tm[3]) hr = hr % 12 + (tm[3] === 'pm' ? 12 : 0);
    return Date.UTC(+y[1], mon, +d[1], hr - 4, tm ? +tm[2] : 0) / 1000; // Tbilisi time, UTC+4
  }

  // The page for handing in work. The form and its upload box stay Moodle's own; this arranges what is around them
  function dressHandIn(form) {
    const region = document.getElementById('region-main');
    if (region.querySelectorAll('form.mform > fieldset').length < 2) document.body.classList.add('tsu-one');

    // How long is left, next to the due date
    const dates = region.querySelector('[data-region="activity-dates"], .activity-dates');
    const rows = dates ? [...dates.children] : [];
    const due = rows.length > 1 ? rows[rows.length - 1] : rows.find((x) => /due|clos|ვადა|ჩაბარ|დასრულ|დაიხურ/i.test(clean(x)));
    const at = due ? moodleDate(clean(due)) : 0;
    if (at) {
      const left = at - NOW();
      due.append(h('span', { class: 'tsu-left' + (left < 0 ? ' late' : left < 86400 * 2 ? ' soon' : '') }, left < 0 ? t('overdue') : fmtRel(at)));
    }

    // The task text folds away; its files become rows
    const intro = region.querySelector('.activity-description');
    if (intro && (clean(intro) || intro.querySelector('img, iframe'))) {
      const files = assignFiles(intro);
      const card = h('details', { class: 'tsu-card' }, h('summary', null, t('assignInfo'), icon('chev')));
      card.open = clean(intro).length < 900;
      intro.before(card);
      card.append(intro);
      if (files.length) {
        intro.querySelectorAll('[id^="assign_files_tree"]').forEach((x) => { x.style.display = 'none'; });
        files.forEach((f) => {
          const ty = TYPE_INFO[guessType(f.name)] || TYPE_INFO.unknown;
          card.append(h('a', { class: 'tsu-file', href: f.url, title: t('download') }, h('b', { vars: { '--tc': ty[1] } }, ty[0]), h('span', null, f.name), icon('download')));
        });
      }
    }

    form.querySelectorAll('.filemanager').forEach((fm) => {
      const field = fm.closest('.felement') || fm.parentElement;
      // Accepted types: every ending once, the usual ones first
      const list = field.querySelector('.form-filetypes-descriptions');
      const ends = list ? [...new Set([...list.querySelectorAll('small')].flatMap((x) => clean(x).split(/[\s,]+/)).filter((x) => /^\.\w+$/.test(x)))] : [];
      if (ends.length) {
        const usual = ['.pdf', '.docx', '.doc', '.pptx', '.xlsx', '.zip', '.rar', '.7z'];
        const rank = (x) => (usual.includes(x) ? usual.indexOf(x) : 99);
        list.replaceWith(h('ul', { class: 'tsu-types' }, [...ends].sort((a, b) => rank(a) - rank(b)).map((x) => h('li', null, x))));
      }

      // Moodle's icon-only buttons get words
      const add = fm.querySelector('.fp-btn-add a');
      if (add) add.title = t('moreSrc');
      fm.querySelectorAll('.fp-toolbar a[title]').forEach((a) => a.append(h('span', null, a.title)));

      // One click to pick files, instead of Moodle's upload window. They are handed to Moodle's own
      // drag-and-drop upload; if it doesn't take them, Moodle's window opens as before.
      const box = fm.querySelector('.filemanager-container'), bar = fm.querySelector('.fp-toolbar'), empty = fm.querySelector('.fm-empty-container');
      if (!box || !bar || !empty || !add) return;
      const touch = matchMedia('(hover: none)').matches;
      const input = h('input', { type: 'file', multiple: true, tabindex: '-1', 'aria-hidden': 'true', style: { display: 'none' }, accept: ends.length && !touch ? ends.join(',') : null });
      document.body.append(input); // outside the form, so it is never sent with it
      input.addEventListener('change', () => {
        const dt = new DataTransfer();
        [...input.files].forEach((f) => dt.items.add(f));
        input.value = '';
        if (!dt.files.length) return;
        const taken = !box.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        if (!taken) add.click();
      });
      const pick = () => h('button', { type: 'button', class: 'btn btn-primary', onclick: () => input.click() }, icon('plus'), t('pickFiles'));
      empty.prepend(pick());
      bar.prepend(h('div', { class: 'tsu-pickw' }, pick()));
    });
  }

  if (classicMode) {
    // Original Moodle for this tab: one button, bottom-left, to come back
    const showReturn = () => {
      if (!document.body || document.getElementById('tsu-new')) return;
      if (settings.keepAlive && !SESSKEY && document.body.classList.contains('loggedin')) {
        const sk = /"sesskey":"([^"]+)"/.exec(document.documentElement.innerHTML);
        if (sk) { SESSKEY = sk[1]; keepAliveSync(); }
      }
      const docLang = (document.documentElement.getAttribute('lang') || 'en').slice(0, 2);
      LANG = settings.lang === 'auto' ? (STR[docLang] ? docLang : 'en') : settings.lang;
      const a = document.createElement('a');
      a.id = 'tsu-new';
      const u = new URL(location.href); u.searchParams.delete('classic');
      a.href = u.href;
      a.addEventListener('click', () => sessionStorage.removeItem('tsu-classic'));
      a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS.sparkle + '</svg>';
      a.appendChild(document.createTextNode(t('backToNew')));
      // Readable text on any accent colour
      const c = settings.accent.replace('#', ''), rgb = [0, 2, 4].map((i) => parseInt(c.substr(i, 2), 16) || 0);
      const dark = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 > 140;
      a.setAttribute('style', 'position:fixed;left:16px;bottom:16px;z-index:99999;display:inline-flex;align-items:center;gap:8px;height:42px;padding:0 18px;'
        + 'border-radius:21px;background:' + settings.accent + ';color:' + (dark ? '#141838' : '#fff') + ';font:600 14px system-ui,"Noto Sans Georgian",sans-serif;'
        + 'text-decoration:none;box-shadow:0 8px 24px rgba(0,0,0,.3);');
      a.querySelector('svg').setAttribute('style', 'width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;');
      document.body.appendChild(a);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showReturn, { once: true });
    else showReturn();
    return;
  }

  /* Fast start, dashboard only. The new view replaces Moodle's page, but the browser still waits
   * for Moodle's styles and five blocking scripts (one, MathJax, from another site) before the
   * script can draw. Hold them back while the page is read: script files and inline scripts get
   * a type the browser won't run (they stay in the page: the session key is read from them),
   * stylesheets a rel it won't load. Everything held is listed, in order, so it can be put back
   * if the dashboard isn't taken over after all. A failure also turns fast start off for the tab. */
  const held = [];
  let holdObs = null;
  const fastStart = isTakeover && settings.fastStart !== false && /^\/my(\/|\/index\.php|\/courses\.php)?$/.test(path)
    && sessionStorage.getItem('tsu-nofast') !== '1';
  if (fastStart) {
    const hold = (el) => {
      if (el.tagName === 'SCRIPT') {
        const src = el.getAttribute('src') || '';
        if (/\/__(shim|user)\.js$/.test(src)) return; // the test site's own loader
        if (el.type && !/^(text|application)\/(x-)?javascript$|^module$/i.test(el.type)) return; // templates, JSON
        held.push({ el, type: el.getAttribute('type') });
        el.setAttribute('type', 'text/tsu-held');
        el.addEventListener('beforescriptexecute', (e) => e.preventDefault(), { once: true }); // Firefox
      } else if (el.tagName === 'LINK' && el.id !== 'tsu-font' && /(^|\s)stylesheet(\s|$)/i.test(el.rel)) { // not our own font
        held.push({ el, rel: el.getAttribute('rel') });
        el.setAttribute('rel', 'tsu-held');
      }
    };
    holdObs = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) hold(n); })));
    holdObs.observe(document, { childList: true, subtree: true });
    document.querySelectorAll('script, link').forEach(hold);
    document.addEventListener('DOMContentLoaded', () => { holdObs.disconnect(); speedMark('parsed'); }, { once: true });
  }
  // Put back everything fast start held, in the original order (script files one after another)
  async function releaseHeld(why) {
    if (!held.length) return;
    if (holdObs) holdObs.disconnect();
    if (why) sessionStorage.setItem('tsu-nofast', '1');
    const list = held.splice(0);
    list.filter((x) => x.rel).forEach((x) => x.el.setAttribute('rel', x.rel));
    for (const x of list.filter((y) => !y.rel)) {
      const n = document.createElement('script');
      [...x.el.attributes].forEach((a) => { if (a.name !== 'type') n.setAttribute(a.name, a.value); });
      if (x.type) n.setAttribute('type', x.type);
      if (x.el.getAttribute('src')) {
        n.async = false;
        await new Promise((res) => { n.onload = n.onerror = res; x.el.replaceWith(n); });
      } else { n.textContent = x.el.textContent; x.el.replaceWith(n); }
    }
  }

  if (isTakeover) {
    // Hide Moodle immediately to avoid a flash of the old page
    applyTheme();
    addFont();
    addStyle('tsu-boot', 'html{background:' + (THEMES[settings.theme] || THEMES.slate).bg + '!important}body{visibility:hidden!important}');
    // Whatever goes wrong while starting, never leave the page hidden: a failed start falls back
    // to the ordinary Moodle page instead of a blank screen.
    const safeMount = () => {
      let failed = false;
      try { mount(); } catch (e) { failed = true; noteError(e && e.message); console.error('[tsu-renovate]', e); }
      finally {
        const b = document.getElementById('tsu-boot'); if (b) b.remove();
        // Moodle's page is staying: it needs what fast start held back
        if (held.length && (failed || !document.getElementById('tsu'))) releaseHeld(failed ? 'failed' : '');
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', safeMount, { once: true });
    else safeMount();
  } else {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', restyleOtherPage, { once: true });
    else restyleOtherPage();
  }
})();

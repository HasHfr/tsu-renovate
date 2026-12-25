// Behaviour for index.html (both the computer and the phone layout)
{
  // The one place to change if the script moves to another address
  const INSTALL_URL = 'https://raw.githubusercontent.com/HasHfr/tsu-renovate/main/tsu-renovate.user.js';
  const root = document.documentElement, ua = navigator.userAgent;
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), small = matchMedia('(max-width: 760px)');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  // Both languages are in the page; CSS shows one. Case endings stay on the same line as Latin words.
  const nw = (s) => s.replace(/TSU Rework/g, 'TSU\u00a0Rework').replace(/(?<![\w/">-])([A-Za-z][\w.]*(?:-[a-z]+)?-[ა-ჰ]+)/g, '<span class="nw">$1</span>');
  const L = (ka, en) => '<span lang="ka">' + nw(ka) + '</span><span lang="en">' + (en || ka) + '</span>';
  const icon = (p, c = 'i') => '<svg class="' + c + '" viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg>';
  const CHECK = '<path d="m6 12.500 4 4 8-8.500"/>', REPLAY = '<path d="M4.500 12a7.500 7.500 0 1 0 2.500-5.600M4.500 4v4.500H9"/>';
  const CURSOR = '<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M4 3v24l6.200-5.800 4.100 9.300 4.700-2.100-4.100-9.100H24z" fill="#14161c" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
  let lang = 'ka';
  const pic = (n) => 'img/' + n.replace('*', lang) + '.webp?v=18';

  /* ---- Scenes: what the cursor does. Each move is [picture, x, y, name of the button], x and y
   * as a share of the picture. `end` is the picture shown after the last click. An optional fifth value is how far the camera moves in. ---- */
  const ORIG = ['ორიგინალი Moodle', 'Original Moodle'], BACK = ['ახალ იერსახეზე დაბრუნება', 'Back to the new look'], NEXT = ['შემდეგი', 'Next'];
  const manage = (store1, menu) => ({ moves: [[store1, .9484, .0299, ['დამატებების ხატულა', 'Extensions icon']], [menu + '-2', .9289, .1702, ['სამი წერტილი', 'Three dots']],
    [menu + '-3', .8359, .3014, ['Manage extension']], ['pm-4', .7805, .3414, ['Allow User Scripts'], 1.12]], end: 'pm-5' });
  const SCENES = {
    ff: { moves: [['ff-1', .7156, .4397, ['Add to Firefox']], ['ff-2', .903, .2252, ['Add']]], end: 'ff-1' },
    cr: { moves: [['cr-1', .9063, .302, ['Add to Chrome'], 1.12], ['cr-2', .5987, .2252, ['Add extension']]], end: 'cr-1' },
    ed: { moves: [['ed-1', .8646, .2347, ['Get'], 1.12], ['ed-2', .6143, .2252, ['Add extension']]], end: 'ed-1' },
    allowCr: manage('cr-1', 'pm'), allowEd: manage('ed-1', 'epm'),
    vm: { moves: [['vm-1', .0897, .269, ['Install']]] },
    tm: { moves: [['tm-1', .0714, .2807, ['Install']]] },
    open: { moves: [['pc-welcome-*', .932, .8545, NEXT]], end: 'pc-home-*', alt: 'The welcome window, where you choose how the site looks' },
    play: { ph: 1, moves: [['ph-ff-1', .5, .4384, ['Install']]] },
    phVm: { ph: 1, moves: [['ph-vm-a', .5, .6671, ['Add to Firefox']], ['ph-vm-b', .7945, .9211, ['Add']]], end: 'ph-vm-a' },
    phCode: { ph: 1, moves: [['ph-vm-1', .1538, .2723, ['Install']]] },
    phOpen: { ph: 1, moves: [['ph-welcome-*', .823, .9396, NEXT]], end: 'ph-home-*', alt: 'The welcome window, where you choose how the site looks' },
    back: { moves: [['pc-home-*', .0906, .906, ORIG], ['oldb-*', .11, .9542, BACK]], end: 'pc-home-*' },
    phBack: { ph: 1, moves: [['ph-home-*', .861, .948, ['მეტი', 'More']], ['ph-more-*', .264, .705, ORIG], ['ph-oldb-*', .39, .9538, BACK]], end: 'ph-home-*' },
  };

  const scenes = [];
  function makeScene(key) {
    const s = SCENES[key], fig = document.createElement('figure');
    fig.className = 'scene' + (s.ph ? ' ph' : '');
    const names = s.moves.map((m) => m[0]).concat(s.end || []);
    fig.innerHTML = '<div class="view"><div class="cam">' + names.map((n, i) => '<img data-img="' + n + '" data-lazy width="' + (s.ph ? 390 : 1280) + '" height="' + (s.ph ? 844 : 852) + '" alt="' + (i ? '' : s.alt || s.moves[0][3].at(-1)) + '">').join('') + '</div><div class="cur"><i class="ring"></i>' + CURSOR + '</div></div>'
      + '<div class="chips">' + s.moves.map((m, i) => '<button type="button" data-i="' + i + '"><i>' + (i + 1) + '</i><span>' + L(...m[3]) + '</span></button>').join('')
      + '<button type="button" class="again">' + icon(REPLAY) + '<span>' + L('თავიდან ნახვა', 'Play again') + '</span></button></div>';
    const view = $('.view', fig), cam = $('.cam', fig), cur = $('.cur', fig), imgs = $$('img', cam), chips = $$('[data-i]', fig);
    let run = 0;
    const show = (i) => imgs.forEach((im, k) => im.classList.toggle('on', k > 0 && k === i));
    // Camera and cursor share one curve, so the cursor stays over the same spot while the picture moves
    const place = (x, y, z) => {
      const W = view.clientWidth, V = view.clientHeight, H = W * (s.ph ? 844 / 390 : 852 / 1280);
      const tx = Math.min(0, Math.max(W * (1 - z), W / 2 - x * W * z)), ty = Math.min(0, Math.max(V - H * z, V / 2 - y * H * z));
      cur.style.visibility = 'inherit';
      cam.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + z + ')';
      cur.style.transform = 'translate(' + (x * W * z + tx) + 'px,' + (y * H * z + ty) + 'px)';
    };
    const zoom = s.ph ? 1.15 : 1.6;
    const jump = (f) => { cam.style.transition = cur.style.transition = 'none'; f(); void view.offsetWidth; cam.style.transition = cur.style.transition = ''; };
    const mark = (i) => chips.forEach((c, k) => c.classList.toggle('on', k === i));
    const hold = (i) => { run++; mark(i); show(i); const m = s.moves[i]; place(m[1], m[2], m[4] || zoom); };
    async function play() {
      const me = ++run, on = () => me === run;
      load();
      if (calm.matches) { jump(() => hold(0)); return; }
      await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
      if (!on()) return;
      mark(-1); show(0); jump(() => place(.56, s.ph ? .5 : .75, 1));
      await sleep(700);
      for (let i = 0; i < s.moves.length; i++) {
        if (!on()) return;
        const [, x, y, , z] = s.moves[i];
        mark(i); place(x, y, z || zoom);
        await sleep(1250); if (!on()) return;
        cur.classList.remove('press'); void cur.offsetWidth; cur.classList.add('press');
        await sleep(260); if (!on()) { cur.classList.remove('press'); return; }
        if (imgs[i + 1]) show(i + 1);
        await sleep(400); cur.classList.remove('press');
        await sleep(500);
      }
      if (on() && s.end) { mark(-1); place(.56, s.ph ? .5 : .75, 1); }
    }
    const load = () => imgs.forEach((i) => { if (i.hasAttribute('data-lazy')) { i.removeAttribute('data-lazy'); i.src = pic(i.dataset.img); } });
    chips.forEach((c, i) => c.addEventListener('click', () => { load(); hold(i); }));
    $('.again', fig).addEventListener('click', play); view.addEventListener('click', play);
    const api = { fig, play, load, stop: () => { run++; }, seen: false };
    scenes.push(api);
    return api;
  }

  /* ---- Steps for each browser ---- */
  const VM = 'https://addons.mozilla.org/firefox/addon/violentmonkey/';
  const code = (scene, where) => ({ t: ['დააყენე TSU Rework', 'Install TSU Rework'], n: ['TSU Rework'], scene,
    p: ['ქვედა ღილაკი დაყენების გვერდს გახსნის. იქ დააჭირე <b>Install</b>-ს.', 'The button below opens an install page. Click <b>Install</b> there.'],
    a: [INSTALL_URL, 'დაყენების გვერდის გახსნა', 'Open the install page'],
    tip: ['Install არ ჩანს, მხოლოდ კოდია? ' + where[0] + ' ჯერ მზად არ არის, წინა ნაბიჯს დაუბრუნდი.', 'Only code and no Install button? ' + where[0] + ' isn’t ready yet, so go back a step.'] });
  const open = (scene) => ({ t: ['გახსენი e-learning', 'Open e-learning'], n: ['e-learning'], scene,
    p: ['შედი ჩვეულებრივ, შემდეგ აირჩიე ენა და იერსახე.', 'Log in as usual, then choose your language and look.'],
    a: ['https://e-learning.tsu.ge/login/index.php', 'e-learning-ის გახსნა', 'Open e-learning'],
    tip: ['უკვე ღია გქონდა? განაახლე გვერდი.', 'Already had it open? Reload the page.'] });
  const tamper = (scene, url, b1) => ({ t: ['დაამატე Tampermonkey', 'Add Tampermonkey'], n: ['Tampermonkey'], scene,
    p: ['უფასო დამატებაა, რომელიც TSU Rework-ს უშვებს. დააჭირე <b>' + b1 + '</b>, შემდეგ <b>Add extension</b>.', 'It’s the free add-on that runs TSU Rework. Click <b>' + b1 + '</b>, then <b>Add extension</b>.'],
    a: [url, 'Tampermonkey-ის გვერდის გახსნა', 'Open the Tampermonkey page'] });
  const allow = (scene) => ({ t: ['ჩართე ნებართვა', 'Turn on the permission'], n: ['ნებართვა', 'Permission'], scene,
    p: ['ბრაუზერის ზედა კუთხეში დააჭირე დამატებების ხატულას, Tampermonkey-ის გვერდით სამ წერტილს და <b>Manage extension</b>-ს. იქ ჩართე <b>Allow User Scripts</b>.', 'In the top corner of the browser, click the extensions icon, the three dots next to Tampermonkey, then <b>Manage extension</b>. Turn on <b>Allow User Scripts</b>.'],
    tip: ['ამის გარეშე TSU Rework არ ჩაირთვება.', 'TSU Rework won’t start without this.'] });
  const violent = (scene, url) => ({ t: ['დაამატე Violentmonkey', 'Add Violentmonkey'], n: ['Violentmonkey'], scene,
    p: ['უფასო დამატებაა, რომელიც TSU Rework-ს უშვებს. დააჭირე <b>Add to Firefox</b>, შემდეგ <b>Add</b>.', 'It’s the free add-on that runs TSU Rework. Click <b>Add to Firefox</b>, then <b>Add</b>.'],
    a: [url, 'Violentmonkey-ის გვერდის გახსნა', 'Open the Violentmonkey page'] });
  const inFx = /Firefox\//.test(ua), android = /Android/i.test(ua);
  const page = location.href.split(/[?#]/)[0];
  const B = {
    firefox: { name: 'Firefox', sub: ['კომპიუტერი', 'Computer'], steps: [violent('ff', VM), code('vm', ['Violentmonkey']), open('open')] },
    chrome: { name: 'Chrome', sub: ['კომპიუტერი', 'Computer'], steps: [tamper('cr', 'https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo', 'Add to Chrome'), allow('allowCr'), code('tm', ['Tampermonkey']), open('open')] },
    edge: { name: 'Edge', sub: ['კომპიუტერი', 'Computer'], steps: [tamper('ed', 'https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd', 'Get'), allow('allowEd'), code('tm', ['Tampermonkey']), open('open')] },
    android: { name: 'Android', sub: ['ტელეფონი', 'Phone'], steps: [
      { t: ['დააყენე Firefox', 'Install Firefox'], n: ['Firefox'], scene: 'play',
        p: ['ტელეფონზე TSU Rework მხოლოდ Firefox-ში მუშაობს. დააყენე და გახსენი ეს გვერდი იქ.', 'On a phone, TSU Rework only works in Firefox. Install it, then open this page there.'],
        a: ['https://play.google.com/store/apps/details?id=org.mozilla.firefox', 'Firefox Google Play-ში', 'Firefox on Google Play'],
        // Android can open this same page straight in Firefox, on the next step
        b: android && !inFx ? ['intent://' + page.replace(/^https?:\/\//, '') + '?step=2#Intent;scheme=https;package=org.mozilla.firefox;end', 'უკვე მაქვს, გადავიდეთ Firefox-ში', 'I have it, continue in Firefox'] : null },
      violent('phVm', 'https://addons.mozilla.org/android/addon/violentmonkey/'), code('phCode', ['Violentmonkey']), open('phOpen')] },
  };
  const ios = /iPhone|iPad|iPod/i.test(ua);
  const mine = ios ? null : android ? 'android' : /Edg\//.test(ua) ? 'edge' : inFx ? 'firefox' : /Chrome\//.test(ua) ? 'chrome' : null;
  if (ios) $('.ios').hidden = false;

  const pickBox = $('.pick'), player = $('#player');
  const saved = store.get('guide-place') || {}, asked = +new URLSearchParams(location.search).get('step');
  let now = asked && mine ? mine : B[saved.b] ? saved.b : mine || (small.matches ? 'android' : 'firefox'), at = 0, view = [];
  pickBox.innerHTML = Object.entries(B).map(([k, b]) => '<button type="button" role="radio" data-b="' + k + '">' + b.name + '<small>' + (k === mine ? L('ახლა ამას იყენებ', 'You’re using this now') : L(...b.sub)) + '</small></button>').join('');

  const blank = ' target="_blank" rel="noopener"';
  function build() {
    const steps = B[now].steps;
    for (const s of view) if (s.scene) { s.scene.stop(); scenes.splice(scenes.indexOf(s.scene), 1); eye.unobserve(s.scene.fig); }
    player.innerHTML = '<div class="dots">' + steps.map((s, i) => '<button type="button" data-to="' + i + '"><i>' + (i + 1) + '</i><span>' + L(...s.n) + '</span></button>').join('') + '</div><div class="stack"></div>';
    const stack = $('.stack', player);
    view = steps.map((s, i) => {
      const el = document.createElement('article');
      el.className = 'step';
      el.innerHTML = '<div class="txt"><div class="top-t"><h3 tabindex="-1">' + L(...s.t) + '</h3><p class="say">' + L(...s.p) + '</p>'
        + (s.a ? '<div class="act"><a class="btn pri go" href="' + s.a[0] + '"' + blank + '>' + L(s.a[1], s.a[2]) + '</a>' + (s.b ? '<a class="btn" href="' + s.b[0] + '">' + L(s.b[1], s.b[2]) + '</a>' : '') + '</div>' : '')
        + (s.tip ? '<p class="tip">' + L(...s.tip) + '</p>' : '') + '</div>'
        + '<div class="moves">' + (i ? '<button type="button" class="btn txt" data-to="' + (i - 1) + '">' + L('უკან', 'Back') + '</button>' : '')
        + '<button type="button" class="btn next' + (s.a ? '' : ' pri') + '" data-to="' + (i + 1) + '">' + (i === steps.length - 1 ? L('გამოვიდა', 'It worked') : L('გავაკეთე, შემდეგი', 'Done, next')) + '</button></div></div>';
      const scene = makeScene(s.scene); el.append(scene.fig); stack.append(el);
      // Once the page has been opened, the next thing to press is "Done, next"
      $('.go', el)?.addEventListener('click', () => setTimeout(() => { $('.go', el).classList.remove('pri'); $('.next', el).classList.add('pri'); }, 400));
      eye.observe(scene.fig);
      return { el, scene };
    });
    const end = document.createElement('article');
    end.className = 'step end';
    end.innerHTML = '<div class="txt"><div class="top-t">' + icon('<circle cx="12" cy="12" r="9"/><path d="m8 12.500 3 3 5.500-6.500"/>', 'i tickmark') + '<h3 tabindex="-1">' + L('მზადაა', 'All set') + '</h3><p class="say">' + L('განახლებები თავისით მოვა. მადლობა, რომ ჩემს კოდს იყენებ.', 'Updates arrive on their own. Thank you for using my script.')
      + '</p><div class="act"><a class="btn" href="#back">' + L('როგორ დავბრუნდე ძველ Moodle-ზე', 'How to get the original Moodle back') + '</a><button type="button" class="btn txt" data-to="0">' + L('ნაბიჯების თავიდან ნახვა', 'See the steps again') + '</button></div></div></div><figure class="scene' + (now === 'android' ? ' ph' : '') + '"><div class="view still"><div class="cam"><img data-img="' + (now === 'android' ? 'ph' : 'pc') + '-home-*" data-lazy alt=""></div></div></figure>';
    stack.append(end); view.push({ el: end });
    for (const b of $$('button', pickBox)) { const on = b.dataset.b === now; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }
  }
  function go(i, focus) {
    at = Math.max(0, Math.min(i, view.length - 1));
    view.forEach((s, k) => { s.el.classList.toggle('on', k === at); s.el.classList.toggle('past', k < at); s.el.inert = k !== at; if (k !== at) s.scene?.stop(); });
    $$('.dots button', player).forEach((d, k) => {
      d.classList.toggle('on', k === at); d.classList.toggle('ok', k < at);
      d.toggleAttribute('aria-current', k === at); d.setAttribute('aria-label', (lang === 'en' ? 'Step ' : 'ნაბიჯი ') + (k + 1));
      d.firstChild.innerHTML = k < at ? icon(CHECK) : k + 1;
    });
    store.set('guide-place', { b: now, i: at });
    const s = view[at].scene;
    if (s && s.visible) s.play();
    view[at + 1]?.scene?.load();
    if (at >= view.length - 2) for (const im of $$('.end img[data-lazy]', player)) { im.removeAttribute('data-lazy'); im.src = pic(im.dataset.img); }
    if (focus) {
      $('h3', view[at].el).focus({ preventScroll: true });
      const top = player.getBoundingClientRect().top;
      if (top < 56 || top > innerHeight * .6) player.scrollIntoView({ block: 'start' });
    }
  }
  // A scene starts when it comes into view, once
  const eye = new IntersectionObserver((es) => es.forEach((e) => {
    const s = scenes.find((x) => x.fig === e.target); if (!s) return;
    const was = s.visible; s.visible = e.isIntersecting;
    if (s.visible && !was && !s.seen && getComputedStyle(s.fig).visibility === 'visible') { s.seen = true; s.play(); }
  }), { threshold: .35 });

  player.addEventListener('click', (e) => { const b = e.target.closest('[data-to]'); if (b) go(+b.dataset.to, true); });
  const choose = (k) => { if (k === now) return; now = k; build(); go(0); };
  pickBox.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) choose(b.dataset.b); });
  pickBox.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
    e.preventDefault(); const all = Object.keys(B); choose(all[(all.indexOf(now) + d + all.length) % all.length]); $('[aria-checked=true]', pickBox).focus();
  });

  /* ---- Pictures in the reader's language; phones get the phone screens ---- */
  function pictures() {
    for (const im of $$('#cmp img, .strip img')) {
      const n = (small.matches ? 'ph-' : im.closest('.strip') || im.classList.contains('c-new') ? 'pc-' : '') + im.dataset.img;
      im.width = small.matches ? 780 : 1600; im.height = small.matches ? 1688 : 1065; im.src = pic(n);
    }
    for (const im of $$('.cam img')) if (!im.hasAttribute('data-lazy') && im.dataset.img.includes('*')) im.src = pic(im.dataset.img);
  }
  const setLang = (l) => {
    lang = l; root.dataset.l = root.lang = l;
    for (const b of $$('.lang button')) b.setAttribute('aria-pressed', String(b.dataset.set === l));
    $('#cmp input').setAttribute('aria-label', l === 'en' ? 'Compare the original Moodle with TSU Rework' : 'შეადარე ორიგინალი Moodle და TSU Rework');
    try { localStorage.setItem('guide-lang', l); } catch (e) {}
    pictures();
  };
  let was = null; try { was = localStorage.getItem('guide-lang'); } catch (e) {}
  lang = was === 'en' ? 'en' : 'ka';
  for (const b of $$('.lang button')) b.addEventListener('click', () => setLang(b.dataset.set));

  let backScene;
  const drawBack = () => {
    if (backScene) { backScene.stop(); eye.unobserve(backScene.fig); scenes.splice(scenes.indexOf(backScene), 1); }
    backScene = makeScene(small.matches ? 'phBack' : 'back'); $('#back-scene').replaceChildren(backScene.fig); eye.observe(backScene.fig);
  };

  build(); drawBack(); setLang(lang);
  go(asked ? asked - 1 : saved.b === now && saved.i ? saved.i : 0);
  if (asked) $('#install').scrollIntoView();
  small.addEventListener('change', () => { pictures(); drawBack(); });
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => scenes.forEach((s) => { if (s.visible && s.seen) s.play(); }), 250); });

  /* ---- Before and after ---- */
  const cmp = $('.cmp-v'), range = $('input', cmp);
  const setP = (v) => cmp.style.setProperty('--p', v + '%');
  let touched = false;
  range.addEventListener('input', () => { touched = true; setP(range.value); });
  range.addEventListener('pointerdown', () => { touched = true; });
  // On arrival the new look wipes across the old one, then the handle rests in the middle
  const rest = 42;
  if (calm.matches) { setP(rest); range.value = rest; } else {
    setP(100);
    Promise.all($$('img', cmp).map((i) => i.decode().catch(() => {}))).then(() => sleep(500)).then(() => {
      const t0 = performance.now(), D = 1600;
      const tick = (t) => {
        if (touched) return;
        const k = Math.min(1, (t - t0) / D), v = 100 - (100 - rest) * (k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
        setP(v); range.value = v; if (k < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  /* ---- Screens ---- */
  const strip = $('.strip'), arrows = $$('.arrows button');
  const width = () => $('figure', strip).offsetWidth + 24;
  for (const b of arrows) b.addEventListener('click', () => strip.scrollBy({ left: b.dataset.go * width(), behavior: calm.matches ? 'auto' : 'smooth' }));
  const ends = () => { arrows[0].disabled = strip.scrollLeft < 8; arrows[1].disabled = strip.scrollLeft > strip.scrollWidth - strip.clientWidth - 8; };
  strip.addEventListener('scroll', ends, { passive: true }); ends(); addEventListener('load', () => { ends(); backScene.load(); });

  /* ---- Full-size pictures ---- */
  const lb = $('#lb'), big = $('#lb-img');
  const openPic = (img) => { big.src = img.currentSrc || img.src; big.alt = img.alt; lb.classList.toggle('tall', img.naturalHeight > img.naturalWidth); lb.showModal(); };
  for (const img of $$('img.zoom')) {
    img.tabIndex = 0; img.setAttribute('role', 'button');
    img.addEventListener('click', () => openPic(img));
    img.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPic(img); } });
  }
  lb.addEventListener('click', () => lb.close());
}

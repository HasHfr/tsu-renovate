// Behaviour for index.html (both the computer and the phone layout)
{
  // The one place to change if the script moves to another address
  const INSTALL_URL = 'https://raw.githubusercontent.com/HasHfr/tsu-renovate/main/tsu-renovate.user.js';
  for (const a of document.querySelectorAll('.install-link')) a.href = INSTALL_URL;

  // Language: Georgian unless the reader picked English before
  const root = document.documentElement;
  const setLang = (l) => {
    root.dataset.l = l; root.lang = l;
    for (const b of document.querySelectorAll('.lang button')) b.setAttribute('aria-pressed', String(b.dataset.set === l));
    try { localStorage.setItem('guide-lang', l); } catch (e) {}
  };
  let saved = null;
  try { saved = localStorage.getItem('guide-lang'); } catch (e) {}
  setLang(saved === 'en' ? 'en' : 'ka');
  for (const b of document.querySelectorAll('.lang button')) b.addEventListener('click', () => setLang(b.dataset.set));

  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) document.querySelector('.ios')?.classList.add('show');

  // On an Android phone outside Firefox, say so up front: the add-on needs Firefox there.
  // Computers don't need it (Chrome and Edge have their own steps); iPhones get the .ios note.
  const ff = document.querySelector('.ff');
  if (ff && /Android/i.test(ua) && !/Firefox\//.test(ua)) {
    ff.hidden = false;
    const page = location.href.split('#')[0];
    if (/Android/i.test(ua)) {
      // Android opens the same address straight in the Firefox app
      const open = ff.querySelector('.ff-open');
      open.href = 'intent://' + page.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=org.mozilla.firefox;end';
      open.hidden = false;
    }
    const copy = ff.querySelector('.ff-copy');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(page); }
      catch (e) { prompt('Copy this link:', page); return; }
      copy.querySelector('.ff-c0').hidden = true; copy.querySelector('.ff-c1').hidden = false;
      setTimeout(() => { copy.querySelector('.ff-c0').hidden = false; copy.querySelector('.ff-c1').hidden = true; }, 2000);
    });
  }

  // Firefox / Chrome-Edge / Android steps: start on the one this visitor is using
  const devs = [...document.querySelectorAll('.dev [role=tab]')];
  const pickDev = (t, animate) => {
    for (const x of devs) {
      const on = x === t, panel = document.getElementById(x.getAttribute('aria-controls'));
      x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
      panel.hidden = !on;
      if (on && animate) { panel.classList.remove('panel-in'); void panel.offsetWidth; panel.classList.add('panel-in'); }
    }
  };
  if (devs.length) {
    const byId = (id) => devs.find((d) => d.id === id);
    const phone = /Android/i.test(ua) || matchMedia('(max-width: 760px)').matches;
    pickDev(byId(phone ? 'dev-ph' : /Firefox\//.test(ua) ? 'dev-pc' : 'dev-cr'), false);
    for (const t of devs) {
      t.addEventListener('click', () => pickDev(t, true));
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const n = devs[(devs.indexOf(t) + 1) % devs.length]; pickDev(n, true); n.focus();
      });
    }
    // Links marked data-dev="ph" open the Android steps
    for (const a of document.querySelectorAll('[data-dev=ph]')) a.addEventListener('click', () => pickDev(byId('dev-ph'), true));
  }

  // Feature list beside one big screenshot (computer layout)
  const tabs = [...document.querySelectorAll('.tour-list [role=tab]')];
  const pick = (t) => {
    for (const x of tabs) {
      const on = x === t;
      x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
      document.getElementById(x.getAttribute('aria-controls')).classList.toggle('on', on);
    }
  };
  for (const t of tabs) {
    t.addEventListener('click', () => pick(t));
    t.addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const n = tabs[(tabs.indexOf(t) + d + tabs.length) % tabs.length];
      pick(n); n.focus();
    });
  }

  // Swipeable phone screenshots with dots (phone layout)
  const sw = document.querySelector('.swipe');
  if (sw) {
    const cards = [...sw.children], dots = [...document.querySelectorAll('.dots button')];
    const goTo = (i) => cards[i] && sw.scrollTo({ left: cards[i].offsetLeft - (sw.clientWidth - cards[i].offsetWidth) / 2, behavior: 'smooth' });
    const mark = () => {
      const mid = sw.scrollLeft + sw.clientWidth / 2;
      let best = 0;
      cards.forEach((c, i) => { if (Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) < Math.abs(cards[best].offsetLeft + cards[best].offsetWidth / 2 - mid)) best = i; });
      cards.forEach((c, i) => c.classList.toggle('on', i === best));
      dots.forEach((d, i) => d.setAttribute('aria-current', String(i === best)));
      return best;
    };
    let raf = 0;
    sw.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(mark); }, { passive: true });
    dots.forEach((d, i) => d.addEventListener('click', () => goTo(i)));
    sw.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') goTo(mark() + 1); if (e.key === 'ArrowLeft') goTo(mark() - 1); });
    // A picture beside the middle one scrolls to it instead of opening big
    cards.forEach((c, i) => c.addEventListener('click', (e) => { if (!c.classList.contains('on')) { e.stopPropagation(); e.preventDefault(); goTo(i); } }, true));
    mark();
  }

  // Full-size pictures
  const lb = document.getElementById('lb'), big = document.getElementById('lb-img');
  const open = (img) => {
    big.src = img.currentSrc || img.src; big.alt = img.alt;
    lb.classList.toggle('tall', img.naturalHeight > img.naturalWidth);
    if (lb.showModal) lb.showModal(); else lb.setAttribute('open', '');
  };
  const close = () => { if (lb.close) lb.close(); else lb.removeAttribute('open'); };
  for (const img of document.querySelectorAll('img.zoom')) {
    img.tabIndex = 0; img.setAttribute('role', 'button');
    img.addEventListener('click', () => open(img));
    img.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(img); } });
  }
  document.getElementById('lb-x').addEventListener('click', close);
  big.addEventListener('click', close);
  lb.addEventListener('click', (e) => { if (e.target === lb || e.target.classList.contains('in')) close(); });
}

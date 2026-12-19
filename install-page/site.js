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

  // Outside Firefox, say so up front: steps 2 and 3 only work there.
  // iPhones get the .ios note instead, since Firefox there can't run add-ons.
  const ff = document.querySelector('.ff');
  if (ff && !/Firefox\//.test(ua) && !/iPhone|iPad|iPod|FxiOS/i.test(ua)) {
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

  // Computer / Android steps: phones start on Android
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
    const phone = /Android/i.test(ua) || matchMedia('(max-width: 760px)').matches;
    pickDev(devs[phone ? 1 : 0], false);
    for (const t of devs) {
      t.addEventListener('click', () => pickDev(t, true));
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const n = devs[(devs.indexOf(t) + 1) % devs.length]; pickDev(n, true); n.focus();
      });
    }
    // Links marked data-dev="ph" open the Android steps
    for (const a of document.querySelectorAll('[data-dev=ph]')) a.addEventListener('click', () => pickDev(devs[1], true));
  }

  // Feature gallery: one screen at a time
  const tabs = [...document.querySelectorAll('.tabs [role=tab]')];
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
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const n = tabs[(tabs.indexOf(t) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      pick(n); n.focus(); n.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  // Swipeable phone screenshots
  const sw = document.querySelector('.swipe');
  const step = (d) => sw && sw.scrollBy({ left: d * (sw.firstElementChild.getBoundingClientRect().width + 14), behavior: 'smooth' });
  document.getElementById('sw-prev')?.addEventListener('click', () => step(-1));
  document.getElementById('sw-next')?.addEventListener('click', () => step(1));
  sw?.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); });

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

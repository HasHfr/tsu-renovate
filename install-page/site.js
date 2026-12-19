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
    for (const b of document.querySelectorAll('.tick')) b.setAttribute('aria-label', (l === 'en' ? 'Step ' : 'ნაბიჯი ') + b.dataset.n);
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

  // Computer / Android steps: start on the one this visitor is using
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
    pickDev(byId(phone ? 'dev-ph' : 'dev-pc'), false);
    for (const t of devs) {
      t.addEventListener('click', () => pickDev(t, true));
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const n = devs[(devs.indexOf(t) + 1) % devs.length]; pickDev(n, true); n.focus();
      });
    }
  }

  // Step numbers you can tick, like exercises in the add-on. Remembered on this device only.
  root.classList.add('js');
  let ticked = {};
  try { ticked = JSON.parse(localStorage.getItem('guide-steps')) || {}; } catch (e) {}
  if (typeof ticked !== 'object' || Array.isArray(ticked)) ticked = {};
  const saveTicks = () => { try { localStorage.setItem('guide-steps', JSON.stringify(ticked)); } catch (e) {} };
  for (const panel of document.querySelectorAll('[role=tabpanel] .steps')) {
    const key = panel.parentElement.id;
    const done = new Set(Array.isArray(ticked[key]) ? ticked[key] : []);
    [...panel.children].forEach((li, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tick';
      b.innerHTML = '<span>' + (i + 1) + '</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
      b.dataset.n = String(i + 1);
      b.setAttribute('aria-label', (root.dataset.l === 'en' ? 'Step ' : 'ნაბიჯი ') + (i + 1));
      const set = (on) => { b.setAttribute('aria-pressed', String(on)); li.classList.toggle('done', on); };
      set(done.has(i));
      b.addEventListener('click', () => {
        done.has(i) ? done.delete(i) : done.add(i);
        set(done.has(i)); ticked[key] = [...done]; saveTicks();
      });
      li.prepend(b);
    });
  }
  const dev = document.querySelector('.dev');
  if (dev) {
    const n = document.createElement('p');
    n.className = 'ticks-note';
    n.innerHTML = '<span lang="ka">დასრულებული ნაბიჯი მონიშნე მის ნომერზე დაჭერით.</span><span lang="en">Tap a step’s number to tick it off when it’s done.</span>';
    dev.after(n);
  }

  // Screens: a list of names and one picture. On a phone the chosen name's caption
  // shows under the picture instead of inside the list.
  const tabs = [...document.querySelectorAll('.tour-list [role=tab]')];
  const gal = document.querySelector('.gal');
  const tcap = document.createElement('p');
  tcap.className = 'tour-cap m-only';
  if (gal) gal.after(tcap);
  const pick = (t) => {
    for (const x of tabs) {
      const on = x === t;
      x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
      document.getElementById(x.getAttribute('aria-controls')).classList.toggle('on', on);
    }
    tcap.replaceChildren(...[...t.querySelector('.cap').childNodes].map((n) => n.cloneNode(true)));
  };
  if (tabs.length) pick(tabs.find((x) => x.getAttribute('aria-selected') === 'true') || tabs[0]);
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

// Stand-ins for the Violentmonkey APIs, so the userscript runs on a plain local page.
// Values go to localStorage with a "gm:" prefix; requests to the real site go to the local server.
window.GM_getValue = (k, d) => { const v = localStorage.getItem('gm:' + k); return v === null ? d : JSON.parse(v); };
window.GM_setValue = (k, v) => localStorage.setItem('gm:' + k, JSON.stringify(v));
window.GM_deleteValue = (k) => localStorage.removeItem('gm:' + k);
window.GM_xmlhttpRequest = (o) => {
  const url = o.url.replace('https://e-learning.tsu.ge', location.origin);
  fetch(url, { method: o.method || 'GET', body: o.data, headers: o.headers }).then(async (r) => {
    const hdr = [...r.headers].map(([k, v]) => k + ': ' + v).join('\r\n');
    const buf = await r.arrayBuffer();
    const text = new TextDecoder().decode(buf);
    o.onload({ status: r.status, responseText: text, response: o.responseType === 'arraybuffer' ? buf : text, finalUrl: r.url, responseHeaders: hdr });
  }).catch((e) => o.onerror && o.onerror(e));
};
// @resource files: the server downloads them once from the URLs in the script header
window.GM_getResourceText = (name) => {
  const x = new XMLHttpRequest();
  x.open('GET', '/__res/' + encodeURIComponent(name), false);
  x.send();
  return x.status === 200 ? x.responseText : null;
};

// Counts site visits and video views for Director J's private stats page. Only totals are kept.
(() => {
  const local = /^(localhost|127\.)/.test(location.hostname);
  const store = { get(k){ try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v){ try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };

  // directorjmedia.com/?me stops this browser from being counted; /?me=off undoes it.
  const me = new URLSearchParams(location.search).get('me');
  if (me !== null) {
    store.set('djMe', me === 'off' ? null : '1');
    const note = document.createElement('div');
    note.setAttribute('role', 'status');
    note.textContent = me === 'off' ? 'This browser is being counted again.' : 'Got it. Your visits on this browser won’t be counted.';
    note.style.cssText = 'position:fixed;left:18px;right:18px;bottom:24px;z-index:9999;max-width:420px;margin:0 auto;background:#f3f1ec;color:#000;padding:14px 18px;font-size:15px;text-align:center';
    document.body.append(note);
    setTimeout(() => note.remove(), 6000);
    history.replaceState(null, '', location.pathname + location.hash);
  }

  const api = local ? store.get('djTest') : 'https://directorj-stats.booking-email.workers.dev/hit';   // never counts while testing on this computer
  const off = !api || store.get('djMe');
  const send = (kind, id, first) => {
    const body = JSON.stringify({ kind, id, first });
    if (!(navigator.sendBeacon && navigator.sendBeacon(api, body))) fetch(api, { method:'POST', body, keepalive:true, mode:'no-cors' }).catch(() => {});
  };

  // For unique visitors: which of these is this browser's first visit in? d = today, w = this week, m = this month, a = ever.
  function firsts(){
    const day = new Intl.DateTimeFormat('en-CA', { timeZone:'America/New_York' }).format(Date.now()), d = new Date(day + 'T12:00:00Z');
    const now = { d:day, w:new Date(d - d.getUTCDay() * 864e5).toISOString().slice(0, 10), m:day.slice(0, 7), a:'1' };
    let had = {};
    try { had = JSON.parse(store.get('djFirst')) || {}; } catch (e) {}
    store.set('djFirst', JSON.stringify(now));
    return Object.keys(now).filter(k => had[k] !== now[k]).join('');
  }

  // A visit ends after 30 minutes of nothing happening.
  let visit = { t:0, seen:[] };
  function touch(){
    try { visit = JSON.parse(store.get('djVisit')) || visit; } catch (e) {}
    const isNew = Date.now() - visit.t > 30 * 60000;
    visit = { t: Date.now(), seen: isNew ? [] : visit.seen };
    store.set('djVisit', JSON.stringify(visit));
    if (isNew) send('visit', undefined, firsts());
  }

  // Counts a view once a video has really played for 3 seconds, once per visit.
  window.djCountViews = (video, currentId) => {
    if (off) return;
    let id = null, played = 0, last = 0;
    video.addEventListener('timeupdate', () => {
      const now = video.currentTime, step = now - last, cur = currentId();
      last = now;
      if (cur !== id) { id = cur; played = 0; return; }
      if (video.paused || step <= 0 || step > 1.5) return;
      const before = played;
      played += step;
      if (before < 3 && played >= 3) {
        touch();
        if (visit.seen.includes(id)) return;
        visit.seen.push(id);
        store.set('djVisit', JSON.stringify(visit));
        send('view', id);
      } else if (played >= 3 && Math.floor(before / 60) !== Math.floor(played / 60)) touch();   // still watching
    });
  };

  if (off) return;
  if (document.prerendering) document.addEventListener('prerenderingchange', touch, { once:true });
  else touch();
})();

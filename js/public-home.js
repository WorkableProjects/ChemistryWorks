// 2027 overhaul, plan step 4: the public site is the first thing a visitor sees. Loaded before the app (plain script, so it
// runs before any module). A signed-out visitor who opens the bare app root goes to the public site (site/). Everything else
// stays in the app exactly as before: any link with a query or hash (?code=, ?admin=true, ?view=sis, ?signin=1 from the
// site's Log in page), the /Scheduler/ and /test direct links, and anyone already signed in (sessionStorage cw:user).
// window.CHEMISTRYWORKS_CONFIG = { PUBLIC_HOME: false } turns it off (the E2E suite does, except its own test of it).
(function () {
  try {
    var c = window.CHEMISTRYWORKS_CONFIG || {};
    if (c.PUBLIC_HOME === false) return;
    if (location.search || location.hash) return;
    if (/\/(scheduler|test)\/?$/i.test(location.pathname)) return;
    if (window.sessionStorage && sessionStorage.getItem('cw:user')) return;
    location.replace('site/');
  } catch (e) { /* storage blocked: stay in the app */ }
})();

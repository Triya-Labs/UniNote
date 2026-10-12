/* Browser floor check. Runs before the app bundle; must stay ES5. Shows a message instead of a blank page
   on browsers that cannot parse the bundle (Safari/iOS < 16.4, Chrome < 92, Firefox < 90). */
(function () {
  var ok = false;
  try {
    ok = new Function("return /(?<=a)b/.test('ab') && typeof structuredClone === 'function' && typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' && typeof indexedDB !== 'undefined'")();
  } catch (e) { ok = false; }
  if (ok) return;
  var root = document.getElementById('root') || document.body;
  root.innerHTML = '<div style="font:16px/1.5 system-ui,sans-serif;max-width:36em;margin:15vh auto;padding:0 20px;color:#222">' +
    '<h1 style="font-size:22px">This browser is too old for UniNote</h1>' +
    '<p>UniNote needs Safari 16.4 / iOS 16.4, Chrome 92, Edge 92 or Firefox 90 or newer. Please update your browser or open UniNote in a current one. Notes saved on this device are not affected.</p></div>';
  window.__uninoteUnsupported = true;
})();

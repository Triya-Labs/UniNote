/* Share-target handler, imported into the generated service worker (workbox importScripts).
   Other apps POST title/text/url and files to ./share-target (see the manifest). The files are parked in the app's
   own IndexedDB (meta store, key "share:<id>") and the browser is redirected to the app with ?share-target=<id>,
   where the capture card files everything into Scratch. Nothing leaves the device. Must stay plain ES2017. */
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'POST') return;
  var url = new URL(req.url);
  if (!/\/share-target$/.test(url.pathname)) return;
  var appUrl = url.pathname.replace(/share-target$/, '');
  event.respondWith((async function () {
    try {
      var fd = await req.formData();
      var files = fd.getAll('files').filter(function (f) { return f && typeof f === 'object' && typeof f.arrayBuffer === 'function'; });
      var key = 'share:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await putMeta(key, {
        title: String(fd.get('title') || ''), text: String(fd.get('text') || ''), url: String(fd.get('url') || ''),
        files: files.map(function (f) { return { name: f.name || 'shared', type: f.type || '', blob: f }; }), at: Date.now()
      });
      return Response.redirect(appUrl + '?share-target=' + encodeURIComponent(key), 303);
    } catch (e) {
      return Response.redirect(appUrl, 303);
    }
  })());
});

function putMeta(key, value) {
  return new Promise(function (resolve, reject) {
    var open = indexedDB.open('uninote');
    // The app has never run here: do not create an empty database the app would then have to migrate.
    open.onupgradeneeded = function () { open.transaction.abort(); reject(new Error('no database')); };
    open.onerror = function () { reject(open.error); };
    open.onsuccess = function () {
      var db = open.result;
      try {
        var tx = db.transaction('meta', 'readwrite');
        tx.objectStore('meta').put({ key: key, value: value });
        tx.oncomplete = function () { db.close(); resolve(); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      } catch (e) { db.close(); reject(e); }
    };
  });
}

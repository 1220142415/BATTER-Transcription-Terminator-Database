(() => {
  "use strict";
  const prefix = "bted:directory:v2:";
  const ttl = 60000;
  const key = input => {
    const url = new URL(input, location.href);
    url.searchParams.sort();
    return prefix + url.pathname + url.search;
  };
  globalThis.BTEDDirectoryCache = {
    read(input) {
      try {
        const name = key(input), entry = JSON.parse(sessionStorage.getItem(name));
        if (entry && entry.expires > Date.now()) return entry;
        sessionStorage.removeItem(name);
      } catch { /* Browsing still works when session storage is unavailable. */ }
      return null;
    },
    write(input, data) {
      try {
        const name = key(input);
        sessionStorage.removeItem(name);
        const entries = Object.keys(sessionStorage).filter(key => key.startsWith(prefix));
        while (entries.length >= 12) sessionStorage.removeItem(entries.shift());
        sessionStorage.setItem(name, JSON.stringify({ expires: Date.now() + ttl, data }));
      } catch { /* A full or disabled session cache must not block results. */ }
    },
  };
})();

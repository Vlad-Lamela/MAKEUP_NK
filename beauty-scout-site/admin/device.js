"use strict";
const trustedDevice = (() => {
  const encode = (value) => new TextEncoder().encode(value);
  function store(mode, action) {
    return new Promise((resolve, reject) => {
      let expired = false,
        active;
      const timer = setTimeout(() => {
        expired = true;
        reject(new Error("Хранилище не отвечает"));
        try {
          active?.abort();
        } catch {}
      }, 2000);
      const open = indexedDB.open("bs-owner", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("keys");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        if (expired) return db.close();
        const tx = (active = db.transaction("keys", mode));
        tx.onabort = () => reject(tx.error);
        try {
          const request = action(tx.objectStore("keys"));
          tx.oncomplete = () => {
            clearTimeout(timer);
            resolve(request.result);
          };
        } catch (e) {
          reject(e);
        } finally {
          db.close();
        }
      };
    });
  }
  const forget = () => store("readwrite", (s) => s.delete("current"));
  async function remember({ device, secret, expires }) {
    const bytes = Uint8Array.from(secret.match(/../g), (h) => parseInt(h, 16));
    const key = await crypto.subtle.importKey(
      "raw",
      bytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const record = { device, key, expires };
    try {
      await store("readwrite", (s) => s.put(record, "current"));
    } catch {
      record.temporary = true;
    }
    return record;
  }
  async function read() {
    const record = await store("readonly", (s) => s.get("current"));
    if (record && Date.now() >= record.expires * 1000) {
      await forget();
      return null;
    }
    return record;
  }
  async function sign(session, body, offset = 0) {
    if (typeof session === "string") return session;
    const time = Math.floor(Date.now() / 1000) + offset;
    const bytes = await crypto.subtle.sign(
      "HMAC",
      session.key,
      encode(time + ":" + body),
    );
    const hex = Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    return session.device + ":" + time + ":" + hex;
  }
  return { forget, remember, read, sign };
})();

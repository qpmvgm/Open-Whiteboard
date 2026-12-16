/* MVGM Procesbord – versleuteling met de bordcode (WebCrypto: PBKDF2 + AES-GCM) */
(function () {
  'use strict';
  const WB = (window.WB = window.WB || {});
  const U = WB.util;
  const C = (WB.crypto = {});

  C.ITER = 600000; // PBKDF2-iteraties: maakt raden van codes erg traag
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // geen 0/O en 1/I

  C.available = () => !!(window.crypto && window.crypto.subtle);

  C.normalizeCode = (code) =>
    String(code || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');

  // Willekeurige code zoals "K7QM-X2HP-9TRW" (±60 bits)
  C.generateCode = function () {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    let s = '';
    for (let i = 0; i < 12; i++) {
      s += CODE_ALPHABET[bytes[i] % 32];
      if (i % 4 === 3 && i < 11) s += '-';
    }
    return s;
  };

  C.codeStrength = function (code) {
    const n = C.normalizeCode(code);
    if (n.length < 10) return 'zwak';
    if (n.length < 12) return 'redelijk';
    return 'sterk';
  };

  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

  // Leidt uit de code een opzoek-id (om het bord te vinden) en een AES-sleutel af.
  C.deriveFromCode = async function (code, saltB64, iterations) {
    if (!C.available()) throw new Error('Deze browser ondersteunt geen versleuteling. Gebruik een recente versie van Edge, Chrome, Firefox of Safari via https.');
    const norm = C.normalizeCode(code);
    if (!norm) throw new Error('Vul een bordcode in.');
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(norm), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: U.b64ToBytes(saltB64), iterations: iterations || C.ITER }, base, 512)
    );
    const lookup = new Uint8Array(await crypto.subtle.digest('SHA-256', bits.slice(0, 32)));
    const key = await crypto.subtle.importKey('raw', bits.slice(32, 64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return { lookupId: hex(lookup).slice(0, 24), key };
  };

  async function gzip(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function gunzip(bytes) {
    if (!('DecompressionStream' in window)) throw new Error('Deze browser is te oud om het bord te openen.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  C.encryptJSON = async function (key, obj, { compress = false } = {}) {
    let data = new TextEncoder().encode(JSON.stringify(obj));
    let z = 0;
    if (compress && 'CompressionStream' in window) {
      data = await gzip(data);
      z = 1;
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
    return { v: 1, z, iv: U.bytesToB64(iv), ct: U.bytesToB64(ct) };
  };

  C.decryptJSON = async function (key, box) {
    let pt;
    try {
      pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: U.b64ToBytes(box.iv) }, key, U.b64ToBytes(box.ct)));
    } catch (e) {
      const err = new Error('Ontsleutelen mislukt: verkeerde code of beschadigde gegevens.');
      err.decrypt = true;
      throw err;
    }
    if (box.z) pt = await gunzip(pt);
    return JSON.parse(new TextDecoder().decode(pt));
  };
})();

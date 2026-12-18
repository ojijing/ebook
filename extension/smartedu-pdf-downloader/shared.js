(() => {
  "use strict";

  const AUTH_KEY_PREFIX = "ND_UC_AUTH-";
  const AUTH_KEY_SUFFIX = "&ncet-xedu&token";
  const CONTENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
  const PDF_HOST_SUFFIX = ".ykt.cbern.com.cn";
  const NONCE_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  function parseJsonChain(value) {
    let current = value;
    for (let index = 0; index < 4; index += 1) {
      if (typeof current !== "string") return current;
      const trimmed = current.trim();
      if (!trimmed) return null;
      try {
        current = JSON.parse(trimmed);
      } catch {
        return null;
      }
    }
    return current;
  }

  function stringField(object, keys) {
    if (!object || typeof object !== "object") return "";
    for (const key of keys) {
      const value = object[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  }

  function findTokenPayload(payload) {
    const queue = [payload];
    const visited = new Set();
    let fallback = null;

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || typeof current !== "object" || visited.has(current)) continue;
      visited.add(current);

      const accessToken = stringField(current, ["access_token", "accessToken"]);
      const macKey = stringField(current, ["mac_key", "macKey"]);
      const diffValue = Number(current.diff);
      const diff = Number.isFinite(diffValue) ? diffValue : 0;

      if (accessToken) {
        const token = { accessToken, macKey, diff };
        if (macKey) return token;
        if (!fallback) fallback = token;
      }

      for (const key of ["value", "token", "auth", "payload", "data", "result"]) {
        const nested = current[key];
        if (nested && typeof nested === "object") {
          queue.push(nested);
        } else if (typeof nested === "string" && nested.trim()) {
          const parsed = parseJsonChain(nested);
          if (parsed && typeof parsed === "object") queue.push(parsed);
        }
      }
    }

    return fallback;
  }

  function findAuthToken(storage) {
    if (!storage) return null;
    const exactKeys = [];
    const fallbackKeys = [];

    try {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (!key || !key.startsWith(AUTH_KEY_PREFIX)) continue;
        if (key.endsWith(AUTH_KEY_SUFFIX)) exactKeys.push(key);
        else if (key.includes("&token")) fallbackKeys.push(key);
      }

      for (const key of [...exactKeys, ...fallbackKeys]) {
        const payload = parseJsonChain(storage.getItem(key));
        const token = findTokenPayload(payload);
        if (token?.accessToken) return token;
      }
    } catch {
      return null;
    }

    return null;
  }

  function readContentId(rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (
        url.protocol !== "https:" ||
        url.hostname !== "basic.smartedu.cn" ||
        !/^\/tchMaterial\/detail\/?$/.test(url.pathname)
      ) {
        return null;
      }
      const contentId = url.searchParams.get("contentId")?.trim();
      return contentId && CONTENT_ID_PATTERN.test(contentId) ? contentId : null;
    } catch {
      return null;
    }
  }

  function isDetailPage(rawUrl) {
    return Boolean(readContentId(rawUrl));
  }

  function isAllowedPdfUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      return (
        url.protocol === "https:" &&
        (url.hostname.endsWith(PDF_HOST_SUFFIX) || url.hostname === PDF_HOST_SUFFIX.slice(1))
      );
    } catch {
      return false;
    }
  }

  function getTextbookTitle(detail, contentId) {
    const localizedTitle = detail?.global_title?.["zh-CN"];
    const anyLocalizedTitle =
      detail?.global_title && typeof detail.global_title === "object"
        ? Object.values(detail.global_title).find((value) => typeof value === "string")
        : null;
    const title = localizedTitle || anyLocalizedTitle || detail?.title;
    return typeof title === "string" && title.trim() ? title.trim() : `教材_${contentId}`;
  }

  function itemStorageUrls(item) {
    const values = Array.isArray(item?.ti_storages)
      ? item.ti_storages
      : item?.ti_storages
        ? [item.ti_storages]
        : [];
    return values.filter((value) => typeof value === "string" && value.trim());
  }

  function storageLooksLikePdf(item) {
    const storage = typeof item?.ti_storage === "string" ? item.ti_storage : "";
    return /\.pdf(?:$|[?#])/i.test(storage);
  }

  function formatLooksLikePdf(item) {
    return String(item?.ti_format || item?.lc_ti_format || "").toLowerCase() === "pdf";
  }

  function findPdfResource(detail) {
    const items = Array.isArray(detail?.ti_items) ? detail.ti_items : [];
    const candidates = items
      .map((item) => {
        const urls = itemStorageUrls(item);
        const url = urls.find(isAllowedPdfUrl);
        return { item, url };
      })
      .filter(({ url }) => Boolean(url));

    return (
      candidates.find(({ item }) => storageLooksLikePdf(item)) ||
      candidates.find(({ item }) => formatLooksLikePdf(item)) ||
      null
    );
  }

  function sanitizePdfFilename(title, contentId) {
    let name = String(title || `教材_${contentId}`)
      .replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_")
      .replace(/\s+/g, " ")
      .replace(/[. ]+$/g, "")
      .trim()
      .slice(0, 120);

    if (!name) name = `教材_${contentId}`;
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = `教材_${name}`;
    return `${name.replace(/\.pdf$/i, "")}.pdf`;
  }

  function randomNonceCode(length) {
    const bytes = new Uint8Array(length);
    if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let index = 0; index < length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes, (byte) => NONCE_ALPHABET[byte % NONCE_ALPHABET.length]).join("");
  }

  function base64FromBuffer(buffer) {
    const bytes = new Uint8Array(buffer);
    let result = "";
    for (let index = 0; index < bytes.length; index += 3) {
      const first = bytes[index];
      const second = index + 1 < bytes.length ? bytes[index + 1] : 0;
      const third = index + 2 < bytes.length ? bytes[index + 2] : 0;
      result += BASE64_ALPHABET[first >> 2];
      result += BASE64_ALPHABET[((first & 3) << 4) | (second >> 4)];
      result += index + 1 < bytes.length ? BASE64_ALPHABET[((second & 15) << 2) | (third >> 6)] : "=";
      result += index + 2 < bytes.length ? BASE64_ALPHABET[third & 63] : "=";
    }
    return result;
  }

  async function buildAuthHeader(rawUrl, method, token) {
    if (!token?.accessToken || !token?.macKey) {
      throw new Error("MISSING_AUTH");
    }
    const url = new URL(rawUrl);
    const relative = url.pathname + url.search;
    const authority = url.host;
    const diff = Number.isFinite(Number(token.diff)) ? Math.trunc(Number(token.diff)) : 0;
    const nonce = `${Date.now() + diff}:${randomNonceCode(8)}`;
    const message = `${nonce}\n${String(method || "GET").toUpperCase()}\n${relative}\n${authority}\n`;
    const encoder = new TextEncoder();
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      encoder.encode(token.macKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(message));
    return `MAC id="${token.accessToken}",nonce="${nonce}",mac="${base64FromBuffer(signature)}"`;
  }

  globalThis.NcetPdf = Object.freeze({
    buildAuthHeader,
    findAuthToken,
    findPdfResource,
    getTextbookTitle,
    isAllowedPdfUrl,
    isDetailPage,
    readContentId,
    sanitizePdfFilename
  });
})();

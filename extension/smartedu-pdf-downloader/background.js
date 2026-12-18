"use strict";

importScripts("shared.js");

const DETAIL_API_BASE =
  "https://s-file-1.ykt.cbern.com.cn/zxx/ndrv2/resources/tch_material/details";
const activeDownloads = new Map();

class DownloadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DownloadError";
    this.code = code;
  }
}

function validateContentId(contentId) {
  if (typeof contentId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(contentId)) {
    throw new DownloadError("INVALID_CONTENT_ID", "教材编号无效。");
  }
  return contentId;
}

function validateToken(token) {
  if (!token || typeof token !== "object") {
    throw new DownloadError("MISSING_AUTH", "未检测到有效的登录信息。");
  }
  const accessToken = typeof token.accessToken === "string" ? token.accessToken.trim() : "";
  const macKey = typeof token.macKey === "string" ? token.macKey.trim() : "";
  if (
    !accessToken ||
    !macKey ||
    accessToken.length < 16 ||
    accessToken.length > 8192 ||
    macKey.length > 8192 ||
    /[\r\n]/.test(accessToken) ||
    /[\r\n]/.test(macKey)
  ) {
    throw new DownloadError("MISSING_AUTH", "登录信息不完整，请刷新页面并重新登录。");
  }
  const diff = Number(token.diff);
  return { accessToken, macKey, diff: Number.isFinite(diff) ? Math.trunc(diff) : 0 };
}

function detailApiUrl(contentId) {
  return `${DETAIL_API_BASE}/${encodeURIComponent(validateContentId(contentId))}.json`;
}

function friendlyDownloadError(errorCode) {
  if (errorCode === "SERVER_UNAUTHORIZED" || errorCode === "SERVER_FORBIDDEN") {
    return "登录已失效，请重新登录后重试。";
  }
  if (errorCode === "USER_CANCELED") return "下载已取消。";
  if (errorCode === "NETWORK_FAILED" || errorCode === "NETWORK_TIMEOUT") {
    return "网络连接失败，请稍后重试。";
  }
  return "下载失败，请稍后重试。";
}

async function sendTabMessage(tabId, message) {
  if (!Number.isInteger(tabId)) return;
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // The page may have closed or navigated away before the download finished.
  }
}

async function fetchTextbookDetail(contentId, token) {
  const url = detailApiUrl(contentId);
  let authHeader;
  try {
    authHeader = await NcetPdf.buildAuthHeader(url, "GET", token);
  } catch {
    throw new DownloadError("MISSING_AUTH", "无法生成登录签名，请刷新页面并重新登录。");
  }

  let response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      headers: {
        accept: "application/json",
        "x-nd-auth": authHeader
      }
    });
  } catch {
    throw new DownloadError("DETAIL_NETWORK_ERROR", "无法连接教材服务，请检查网络。");
  }

  if (response.status === 401) throw new DownloadError("SERVER_UNAUTHORIZED", "登录已失效。");
  if (response.status === 403) throw new DownloadError("SERVER_FORBIDDEN", "没有访问权限。");
  if (!response.ok) {
    throw new DownloadError("DETAIL_REQUEST_FAILED", `教材详情请求失败（${response.status}）。`);
  }

  try {
    return await response.json();
  } catch {
    throw new DownloadError("DETAIL_INVALID", "教材详情数据格式异常。");
  }
}

async function startDownload({ contentId, token, tabId, pageUrl }) {
  if (!NcetPdf.isDetailPage(pageUrl)) {
    throw new DownloadError("UNSUPPORTED_PAGE", "当前页面不是教材详情页。");
  }

  const safeContentId = validateContentId(contentId);
  const safeToken = validateToken(token);
  const detail = await fetchTextbookDetail(safeContentId, safeToken);
  const resource = NcetPdf.findPdfResource(detail);

  if (!resource) {
    throw new DownloadError("PDF_NOT_FOUND", "当前教材没有可下载的 PDF 文件。");
  }

  let authHeader;
  try {
    authHeader = await NcetPdf.buildAuthHeader(resource.url, "GET", safeToken);
  } catch {
    throw new DownloadError("MISSING_AUTH", "无法生成下载签名，请刷新页面并重新登录。");
  }

  const title = NcetPdf.getTextbookTitle(detail, safeContentId);
  const filename = NcetPdf.sanitizePdfFilename(title, safeContentId);
  let downloadId;

  try {
    downloadId = await chrome.downloads.download({
      url: resource.url,
      filename,
      conflictAction: "uniquify",
      saveAs: false,
      headers: [
        {
          name: "x-nd-auth",
          value: authHeader
        }
      ]
    });
  } catch {
    throw new DownloadError("DOWNLOAD_START_FAILED", "浏览器无法启动下载。");
  }

  if (Number.isInteger(downloadId) && Number.isInteger(tabId)) {
    activeDownloads.set(downloadId, { tabId });
  }

  return { ok: true, downloadId, filename };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "SMARTEDU_DOWNLOAD_PDF") return false;
  if (sender.id !== chrome.runtime.id || !sender.tab) {
    sendResponse({ ok: false, error: { code: "UNTRUSTED_SENDER", message: "请求来源无效。" } });
    return false;
  }

  startDownload({
    contentId: message.contentId,
    token: message.token,
    tabId: sender.tab.id,
    pageUrl: message.pageUrl || sender.tab.url
  })
    .then(sendResponse)
    .catch((error) => {
      const code = error instanceof DownloadError ? error.code : "UNKNOWN_ERROR";
      const fallback = error instanceof DownloadError ? error.message : "下载失败，请稍后重试。";
      sendResponse({ ok: false, error: { code, message: fallback } });
    });

  return true;
});

chrome.downloads.onChanged.addListener((delta) => {
  const download = activeDownloads.get(delta.id);
  if (!download) return;
  const state = delta.state?.current;
  if (state === "complete") {
    activeDownloads.delete(delta.id);
    void sendTabMessage(download.tabId, {
      type: "SMARTEDU_DOWNLOAD_STATUS",
      status: "complete",
      message: "下载已完成。"
    });
    return;
  }
  if (state === "interrupted") {
    activeDownloads.delete(delta.id);
    void sendTabMessage(download.tabId, {
      type: "SMARTEDU_DOWNLOAD_STATUS",
      status: "error",
      message: friendlyDownloadError(delta.error?.current)
    });
  }
});

chrome.action.onClicked.addListener((tab) => {
  if (!Number.isInteger(tab.id)) return;
  void sendTabMessage(tab.id, { type: "SMARTEDU_TRIGGER_DOWNLOAD" });
});

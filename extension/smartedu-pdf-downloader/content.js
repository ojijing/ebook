(() => {
  "use strict";

  const ROOT_ID = "ncet-pdf-downloader-root";
  let isDownloading = false;
  let hideStatusTimer = null;
  let root;
  let button;
  let statusElement;

  function currentToken() {
    return (
      NcetPdf.findAuthToken(window.localStorage) ||
      NcetPdf.findAuthToken(window.sessionStorage)
    );
  }

  function setStatus(message, kind = "info", autoHide = true) {
    if (!statusElement) return;
    window.clearTimeout(hideStatusTimer);
    statusElement.textContent = message;
    statusElement.dataset.kind = kind;
    statusElement.hidden = false;
    if (autoHide) {
      hideStatusTimer = window.setTimeout(() => { statusElement.hidden = true; }, 5000);
    }
  }

  function setLoading(loading) {
    isDownloading = loading;
    button.disabled = loading;
    button.dataset.loading = String(loading);
    button.querySelector(".ncet-pdf-downloader__label").textContent = loading ? "正在获取 PDF" : "下载教材 PDF";
  }

  function friendlyError(error) {
    const code = error?.code;
    if (code === "MISSING_AUTH" || code === "MISSING_TOKEN") {
      return error?.message || "未检测到登录信息，请先登录并刷新页面。";
    }
    if (code === "UNSUPPORTED_PAGE") return "当前页面不是支持的教材详情页。";
    if (code === "PDF_NOT_FOUND") return "当前教材没有可下载的 PDF 文件。";
    if (code === "SERVER_UNAUTHORIZED" || code === "SERVER_FORBIDDEN") return "登录已失效，请重新登录后重试。";
    if (code === "DETAIL_NETWORK_ERROR" || code === "DETAIL_REQUEST_FAILED") return "教材服务暂时不可用，请稍后重试。";
    return error?.message || "下载失败，请稍后重试。";
  }

  async function triggerDownload() {
    if (isDownloading) return;
    const contentId = NcetPdf.readContentId(window.location.href);
    if (!contentId) {
      setStatus("当前页面不是支持的教材详情页。", "error");
      return;
    }
    const token = currentToken();
    if (!token?.accessToken || !token?.macKey) {
      setStatus("未检测到完整登录信息，请先登录并刷新页面。", "error", false);
      return;
    }

    setLoading(true);
    setStatus("正在解析教材文件…", "info", false);
    try {
      const response = await chrome.runtime.sendMessage({
        type: "SMARTEDU_DOWNLOAD_PDF",
        contentId,
        token,
        pageUrl: window.location.href
      });
      if (!response?.ok) throw response?.error || new Error("扩展后台没有返回有效结果。");
      setStatus("已开始下载，请留意浏览器下载列表。", "success");
    } catch (error) {
      setStatus(friendlyError(error), "error", false);
    } finally {
      setLoading(false);
    }
  }

  function createControl() {
    const existingRoot = document.getElementById(ROOT_ID);
    if (existingRoot) {
      root = existingRoot;
      button = root.querySelector(".ncet-pdf-downloader__button");
      statusElement = root.querySelector(".ncet-pdf-downloader__status");
      if (button && button.dataset.bound !== "true") {
        button.dataset.bound = "true";
        button.addEventListener("click", triggerDownload);
      }
      return;
    }

    root = document.createElement("div");
    root.id = ROOT_ID;
    root.innerHTML = `
      <div class="ncet-pdf-downloader__status" role="status" aria-live="polite" hidden></div>
      <button class="ncet-pdf-downloader__button" type="button" aria-label="下载当前教材 PDF">
        <span class="ncet-pdf-downloader__spinner" aria-hidden="true"></span>
        <svg class="ncet-pdf-downloader__icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M5 20h14" />
        </svg>
        <span class="ncet-pdf-downloader__label">下载教材 PDF</span>
      </button>
    `;
    document.documentElement.appendChild(root);
    button = root.querySelector(".ncet-pdf-downloader__button");
    statusElement = root.querySelector(".ncet-pdf-downloader__status");
    button.dataset.bound = "true";
    button.addEventListener("click", triggerDownload);
  }

  if (!NcetPdf.readContentId(window.location.href)) return;
  createControl();
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "SMARTEDU_TRIGGER_DOWNLOAD") {
      void triggerDownload();
      return false;
    }
    if (message?.type === "SMARTEDU_DOWNLOAD_STATUS") {
      setStatus(message.message, message.status === "error" ? "error" : "success", message.status !== "error");
    }
    return false;
  });
})();

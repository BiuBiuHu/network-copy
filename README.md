<div align="center">
  <img src="extension/icons/icon128.png" alt="Network Copy icon" width="96">
  <h1>Network Copy</h1>
  <p>A local-first Chrome DevTools network inspector for fast debugging.</p>
  <p><a href="https://chromewebstore.google.com/detail/inalekflnnddclikhpeglblgofceiohc"><strong>Install from Chrome Web Store</strong></a> · <a href="https://biubiuhu.github.io/network-copy/">Product website</a> · <a href="https://biubiuhu.github.io/network-copy/extension/panel.html?demo">Live demo</a></p>
  <p><a href="LICENSE">MIT License</a> · <a href="PRIVACY.md">Privacy</a> · <a href="#中文说明">简体中文</a></p>
</div>

## What it does

- Inspect recorded requests in a sortable table, waterfall and timeline.
- Filter by URL, method, status code and resource type.
- Inspect headers, payloads, JSON previews, response, initiator, timing and cookies.
- Copy a customizable selection of request and response information as JSON or Markdown, copy individual fields, or generate cURL.
- Export the current filtered network log as HAR.
- Pause, preserve or clear the log, and adjust the split pane.

## Installation

Install the free extension from the [Chrome Web Store](https://chromewebstore.google.com/detail/inalekflnnddclikhpeglblgofceiohc). Open DevTools, select **Network Copy**, consent to recording, and reload or trigger a request.

### From source

1. Clone or download this repository.
2. Open `chrome://extensions` and enable Developer mode.
3. Select **Load unpacked** and choose the `extension/` directory.
4. Open DevTools on a page, choose **Network Copy**, and reload the inspected page.

The current panel UI is in Simplified Chinese.

## Privacy and safe sharing

The extension processes DevTools network data locally, without a backend, telemetry, background worker, content script or additional host permissions. Network logs, copied text and HAR/cURL files may include credentials, personal data, cookies or private request/response contents. Review and remove sensitive values before sharing or replaying them. User-selected fields are retained only as preferences; the request log is in panel memory.

See the [privacy policy](PRIVACY.md).

## Development

No build dependencies: the extension is plain HTML, CSS and JavaScript (Manifest V3). Open `extension/panel.html?demo` via a local static server for a synthetic demo. Demo values are fictitious and use reserved example domains. Run `node --check extension/panel.js` and `node --check extension/devtools.js`; follow the installation steps for Chrome DevTools acceptance testing.

## 中文说明

Network Copy 是一个 Chrome DevTools 网络调试面板。支持瀑布图、请求筛选、请求与响应详情、一键复制可定制 JSON、Markdown、cURL，以及 HAR 导出。打开 `chrome://extensions`，启用开发者模式，加载本仓库的 `extension/` 目录，然后打开开发者工具并切换到 Network Copy 面板。

直接从 [Chrome 应用商店安装](https://chromewebstore.google.com/detail/inalekflnnddclikhpeglblgofceiohc)，也可查看 [产品官网](https://biubiuhu.github.io/network-copy/zh/) 和在线演示。

插件不上传网络数据。复制或导出时注意脱敏，特别是 Cookie、认证信息、请求载荷和响应体。

## License

MIT. Contributions and issues are welcome.

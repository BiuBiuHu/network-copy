# Network Copy — Privacy Policy

Last updated: December 28, 2026

Network Copy is a Chrome DevTools extension that lets a developer inspect and copy HTTP network information from the currently inspected page. The extension reads requests and responses via Chrome's DevTools network API only while the panel is active.

## Local processing

Request URLs, headers, methods, cookies, timing, request payloads and response bodies may contain browsing activity, authentication information, personal or other sensitive information. The extension processes this information in memory for the visible debugging panel and does not transmit it to the developer, analytics services or third parties. There is no backend, telemetry, content script, background worker or remote executable code.

The extension remembers only your selected copy-field preferences in extension-origin localStorage. It does not persist captured network logs. Clear the panel to discard its current in-memory log; closing or reloading the panel discards it as well. The preserve-log option retains entries within the current session.

## User-initiated copies and exports

When you choose Copy, information is written to your local system clipboard. When you choose HAR export, the selected network entries are downloaded locally. The extension never reads your clipboard. Copied or exported data may contain secrets or personal information; review it before sharing. The extension does not send or replay requests automatically.

## Data use and permissions

There are no additional manifest permissions or host permissions. The DevTools API is used exclusively to provide this visible network-inspection and copying feature. The use of information received through Google APIs adheres to the Chrome Web Store User Data Policy, including its Limited Use requirements. The extension does not sell user data, use it for advertising, or transfer it for unrelated purposes.

## Contact

Questions, bug reports or privacy requests: https://github.com/BiuBiuHu/network-copy/issues

Source: https://github.com/BiuBiuHu/network-copy

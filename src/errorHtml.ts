export function buildPreviewErrorHtml(title: string, details: string): string {
  const escapedTitle = escapeHtml(title);
  const escapedDetails = escapeHtml(details);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 1.5rem; color: #111; }
    h1 { font-size: 1.1rem; margin: 0 0 0.75rem; color: #b00020; }
    pre { white-space: pre-wrap; background: #f5f5f5; padding: 1rem; border-radius: 6px; font-size: 0.9rem; }
    p { line-height: 1.5; }
  </style>
</head>
<body>
  <h1>${escapedTitle}</h1>
  <p>Knotis could not render this page.</p>
  <pre>${escapedDetails}</pre>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

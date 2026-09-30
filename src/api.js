let csrfToken = '';
export function setCsrfToken(token) { csrfToken = token || ''; }

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

export async function api(path, { method = 'GET', body, blob = false, auth = true } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method, credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(!['GET', 'HEAD'].includes(method) && csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch { throw new ApiError('Cannot connect to the tracker. Check your connection and try again.', 0); }
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    if (response.status === 401 && auth) window.dispatchEvent(new CustomEvent('session-expired'));
    throw new ApiError(result.error || 'The tracker is temporarily unavailable. Try again.', response.status, result.code);
  }
  if (response.status === 204) return null;
  return blob ? response.blob() : response.json();
}

export async function downloadReport(format, departmentId, today) {
  const blob = await api(`/reports/${format}${departmentId ? `?departmentId=${encodeURIComponent(departmentId)}` : ''}`, { blob: true });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `fabriq-setup-${today}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

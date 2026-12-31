async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function loginAdmin(email, password) {
  return request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function logoutAdmin() {
  return request('/api/auth/logout', { method: 'POST' });
}

export async function fetchCurrentAdmin() {
  const res = await fetch('/api/auth/me', { credentials: 'include' });
  if (res.status === 401) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data.user;
}

export function fetchDashboardStats() {
  return request('/api/admin/stats');
}

export function fetchReports({ search = '', status = '', severity = '', page = 1, limit = 10 } = {}) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (status) params.set('status', status);
  if (severity) params.set('severity', severity);
  params.set('page', String(page));
  params.set('limit', String(limit));
  return request(`/api/admin/reports?${params.toString()}`);
}

export function fetchReportDetails(id) {
  return request(`/api/admin/reports/${id}`);
}

export function approveReport(id, edits) {
  return request(`/api/admin/reports/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify(edits || {}),
  });
}

export function createNewIssueReport(id, edits) {
  return request(`/api/admin/reports/${id}/create-new-issue`, {
    method: 'POST',
    body: JSON.stringify(edits || {}),
  });
}

export function linkMatchedIssueReport(id) {
  return request(`/api/admin/reports/${id}/link-matched-issue`, {
    method: 'POST',
  });
}

export function rejectReport(id) {
  return request(`/api/admin/reports/${id}/reject`, {
    method: 'POST',
  });
}

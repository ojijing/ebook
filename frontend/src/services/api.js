const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function request(path, options = {}) {
  const response = await fetch(path, options)
  if (!response.ok) {
    let message = `请求失败（${response.status}）`
    try {
      const data = await response.json()
      message = data.detail || message
    } catch {}
    throw new Error(message)
  }
  return response.json()
}

export function getFilters(params) {
  return request(`/api/filters?${params}`)
}

export function getTextbooks(params) {
  return request(`/api/textbooks?${params}`)
}

export function getTextbook(id) {
  return request(`/api/textbooks/${id}`)
}

export function getTextbookToc(id) {
  return request(`/api/textbooks/${id}/toc`)
}

export function getAudio(id) {
  return request(`/api/textbooks/${id}/audio`)
}

function adminHeaders(token) {
  return { ...JSON_HEADERS, 'X-Admin-Token': token }
}

export function getAdminOverview(token) {
  return request('/api/admin/overview', { headers: { 'X-Admin-Token': token } })
}

export function getAdminTextbooks(query, token) {
  return request(`/api/admin/textbooks?${query}`, { headers: { 'X-Admin-Token': token } })
}

export function toggleDimension(kind, id, visible, token) {
  return request(`/api/admin/dimensions/${kind}/${id}`, {
    method: 'PATCH',
    headers: adminHeaders(token),
    body: JSON.stringify({ is_visible: visible }),
  })
}

export function bulkToggleDimension(kind, visible, token) {
  return request('/api/admin/dimensions/bulk', {
    method: 'PATCH',
    headers: adminHeaders(token),
    body: JSON.stringify({ kind, is_visible: visible }),
  })
}

export function toggleFilterGroup(kind, visible, token) {
  return request(`/api/admin/filter-groups/${kind}`, {
    method: 'PATCH',
    headers: adminHeaders(token),
    body: JSON.stringify({ is_visible: visible }),
  })
}

export function getResourceAuth(token) {
  return request('/api/admin/resource-auth', { headers: adminHeaders(token) })
}

export function updateResourceAuth(payload, token) {
  return request('/api/admin/resource-auth', {
    method: 'PUT',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  })
}

export function getSyncStatus(token) {
  return request('/api/admin/sync/status', { headers: { 'X-Admin-Token': token } })
}

export function startTextbookSync(token) {
  return request('/api/admin/sync/textbooks', {
    method: 'POST',
    headers: { 'X-Admin-Token': token },
  })
}

export function startThumbnailSync(token) {
  return request('/api/admin/sync/thumbnails', {
    method: 'POST',
    headers: { 'X-Admin-Token': token },
  })
}

export function toggleTextbook(id, visible, token) {
  return request(`/api/admin/textbooks/${id}`, {
    method: 'PATCH',
    headers: adminHeaders(token),
    body: JSON.stringify({ is_visible: visible }),
  })
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

let accessToken = null;
let refreshPromise = null;

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(token) {
  accessToken = token || null;
}

export async function refreshSession() {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    });

    if (!res.ok) {
      setAccessToken(null);
      return null;
    }

    const data = await res.json();
    setAccessToken(data.accessToken || null);
    return data;
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

export async function apiRequest(path, options = {}, retryOnAuth = true) {
  const { headers = {}, body, isFormData = false, ...rest } = options;

  const finalHeaders = new Headers(headers);
  if (!isFormData && body !== undefined && !finalHeaders.has('Content-Type')) {
    finalHeaders.set('Content-Type', 'application/json');
  }
  if (accessToken && !finalHeaders.has('Authorization')) {
    finalHeaders.set('Authorization', `Bearer ${accessToken}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    credentials: 'include',
    headers: finalHeaders,
    body: isFormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && retryOnAuth && !path.startsWith('/api/v1/auth/')) {
    const refreshed = await refreshSession();
    if (refreshed?.accessToken) {
      return apiRequest(path, options, false);
    }
  }

  const contentType = res.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await res.json()
    : await res.text();

  if (!res.ok) {
    const message =
      (payload && typeof payload === 'object' && payload.error) ||
      `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.payload = payload;
    throw err;
  }

  return payload;
}

export function mapEnquiry(e) {
  return {
    id: e.id,
    property_id: e.propertyId ?? e.property_id ?? null,
    name: e.name,
    phone: e.phone,
    requirement: e.requirement ?? null,
    message: e.message,
    preferred_visit_date: e.preferredVisitDate ?? e.preferred_visit_date ?? null,
    source: e.source ?? 'Website',
    status: e.status ?? 'New',
    notes: e.notes ?? null,
    next_follow_up_at: e.nextFollowUpAt ?? e.next_follow_up_at ?? null,
    created_at: e.createdAt ?? e.created_at,
    updated_at: e.updatedAt ?? e.updated_at,
  };
}

export function mapSiteVisit(v) {
  return {
    id: v.id,
    property_id: v.propertyId ?? v.property_id ?? null,
    name: v.name,
    phone: v.phone,
    preferred_date: v.preferredDate ?? v.preferred_date,
    preferred_time: v.preferredTime ?? v.preferred_time,
    message: v.message ?? null,
    status: v.status ?? 'Pending',
    created_at: v.createdAt ?? v.created_at,
    properties: v.property ?? v.properties ?? null,
  };
}

export function mapPropertyImage(img) {
  return {
    id: img.id,
    property_id: img.propertyId ?? img.property_id,
    storage_path: img.storagePath ?? img.storage_path,
    public_url: img.publicUrl ?? img.public_url,
    display_order: img.displayOrder ?? img.display_order ?? 0,
    created_at: img.createdAt ?? img.created_at,
  };
}

export function mapProperty(p) {
  const images = p.images ?? p.property_images ?? [];
  return {
    id: p.id,
    title: p.title,
    slug: p.slug,
    transaction_type: p.transactionType ?? p.transaction_type,
    property_type: p.propertyType ?? p.property_type,
    location: p.location,
    city: p.city ?? 'Surat',
    price: p.price,
    area_sqft: p.areaSqft ?? p.area_sqft,
    bhk: p.bhk ?? '',
    bathrooms: p.bathrooms ?? null,
    description: p.description ?? '',
    amenities: Array.isArray(p.amenities) ? p.amenities : [],
    status: p.status ?? 'Draft',
    featured: Boolean(p.featured),
    created_at: p.createdAt ?? p.created_at,
    updated_at: p.updatedAt ?? p.updated_at,
    property_images: images.map(mapPropertyImage),
  };
}

export function mapTestimonial(t) {
  return {
    id: t.id,
    client_name: t.clientName ?? t.client_name,
    role: t.role ?? '',
    review: t.review,
    rating: t.rating ?? 5,
    approved: Boolean(t.approved),
    created_at: t.createdAt ?? t.created_at,
  };
}

export function mapArea(a) {
  return {
    id: a.id,
    name: a.name,
    slug: a.slug,
    description: a.description ?? '',
    image_url: a.imageUrl ?? a.image_url ?? null,
    featured: Boolean(a.featured),
    created_at: a.createdAt ?? a.created_at,
  };
}

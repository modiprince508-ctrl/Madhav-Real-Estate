interface Env {
  RAILWAY_API_URL: string;
  PROXY_SHARED_SECRET: string;
}

const ALLOWED_REQUEST_HEADERS = [
  'authorization',
  'content-type',
  'content-length',
  'cookie',
  'origin',
  'accept',
  'user-agent',
];

function isSafeApiPath(pathname: string): boolean {
  if (!pathname.startsWith('/api/')) return false;
  if (pathname.includes('..') || pathname.includes('//') || pathname.includes('\\')) {
    return false;
  }
  return true;
}

/**
 * Scoped Cloudflare Pages Function proxy for `/api/*`.
 * Static frontend routes (`/`, `/services`, `/about`, `/contact`, `/admin/*`) are never matched.
 */
export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  if (!env.RAILWAY_API_URL || !env.PROXY_SHARED_SECRET) {
    return new Response(
      JSON.stringify({ error: 'Proxy configuration missing' }),
      { status: 500, headers: { 'content-type': 'application/json' } }
    );
  }

  const incomingUrl = new URL(request.url);
  if (!isSafeApiPath(incomingUrl.pathname)) {
    return new Response('Not Found', { status: 404 });
  }

  const upstreamBase = env.RAILWAY_API_URL.replace(/\/+$/, '');
  const upstreamUrl = `${upstreamBase}${incomingUrl.pathname}${incomingUrl.search}`;

  const forwardHeaders = new Headers();
  for (const header of ALLOWED_REQUEST_HEADERS) {
    const value = request.headers.get(header);
    if (value !== null) {
      forwardHeaders.set(header, value);
    }
  }

  // Only trust Cloudflare's edge-verified CF-Connecting-IP for rate limiting
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) {
    forwardHeaders.set('x-client-ip', cfIp);
    forwardHeaders.set('x-forwarded-for', cfIp);
  }

  // Authenticate the proxy hop so direct Railway requests are rejected
  forwardHeaders.set('x-proxy-secret', env.PROXY_SHARED_SECRET);

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  try {
    const upstreamResponse = await fetch(upstreamUrl, {
      method,
      headers: forwardHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });

    const responseHeaders = new Headers();
    upstreamResponse.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'set-cookie') {
        responseHeaders.set(key, value);
      }
    });

    // Preserve multiple Set-Cookie headers intact
    const headersWithGetSetCookie = upstreamResponse.headers as Headers & {
      getSetCookie?: () => string[];
    };
    const setCookies =
      typeof headersWithGetSetCookie.getSetCookie === 'function'
        ? headersWithGetSetCookie.getSetCookie()
        : [];

    if (setCookies.length > 0) {
      for (const cookie of setCookies) {
        responseHeaders.append('set-cookie', cookie);
      }
    } else {
      const singleSetCookie = upstreamResponse.headers.get('set-cookie');
      if (singleSetCookie) {
        responseHeaders.append('set-cookie', singleSetCookie);
      }
    }

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  } catch {
    return new Response(
      JSON.stringify({ error: 'Upstream service unavailable' }),
      { status: 502, headers: { 'content-type': 'application/json' } }
    );
  }
};

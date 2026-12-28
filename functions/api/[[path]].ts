import { jsonResponse, type FunctionsEnv } from './lib/db';
import { handleAdminRoute } from './routes/admin';
import {
  handleAuthLogin,
  handleAuthLogout,
  handleAuthMe,
  handleAuthRefresh,
  handleAuthSetupPassword,
} from './routes/auth';
import { handleHealth } from './routes/health';
import {
  handlePublicAreasList,
  handlePublicEnquiryCreate,
  handlePublicSiteVisitCreate,
  handlePublicTestimonialsList,
} from './routes/public';

function isSafeApiPath(pathname: string): boolean {
  if (!pathname.startsWith('/api/')) return false;
  if (pathname.includes('..') || pathname.includes('//') || pathname.includes('\\')) {
    return false;
  }
  return true;
}

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Direct Cloudflare Pages Functions router for `/api/v1/*` connected to Neon PostgreSQL.
 */
export const onRequest: PagesFunction<FunctionsEnv> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const { pathname } = url;

  if (!isSafeApiPath(pathname)) {
    return withSecurityHeaders(jsonResponse({ error: 'Not Found' }, 404));
  }

  const method = request.method.toUpperCase();

  try {
    // Health
    if (method === 'GET' && pathname === '/api/v1/health') {
      return withSecurityHeaders(await handleHealth(env));
    }

    // Auth
    if (method === 'POST' && pathname === '/api/v1/auth/login') {
      return withSecurityHeaders(await handleAuthLogin(request, env));
    }
    if (method === 'POST' && pathname === '/api/v1/auth/refresh') {
      return withSecurityHeaders(await handleAuthRefresh(request, env));
    }
    if (method === 'POST' && pathname === '/api/v1/auth/setup-password') {
      return withSecurityHeaders(await handleAuthSetupPassword(request, env));
    }
    if (method === 'POST' && pathname === '/api/v1/auth/logout') {
      return withSecurityHeaders(await handleAuthLogout(request, env));
    }
    if (method === 'GET' && pathname === '/api/v1/auth/me') {
      return withSecurityHeaders(await handleAuthMe(request, env));
    }

    // Public
    if (method === 'POST' && pathname === '/api/v1/public/enquiries') {
      return withSecurityHeaders(await handlePublicEnquiryCreate(request, env));
    }
    if (method === 'POST' && pathname === '/api/v1/public/site-visits') {
      return withSecurityHeaders(await handlePublicSiteVisitCreate(request, env));
    }
    if (method === 'GET' && pathname === '/api/v1/public/areas') {
      return withSecurityHeaders(await handlePublicAreasList(env));
    }
    if (method === 'GET' && pathname === '/api/v1/public/testimonials') {
      return withSecurityHeaders(await handlePublicTestimonialsList(env));
    }

    // Admin CRM & Content
    const adminResponse = await handleAdminRoute(request, env, pathname, url);
    if (adminResponse) {
      return withSecurityHeaders(adminResponse);
    }

    return withSecurityHeaders(jsonResponse({ error: 'Not Found' }, 404));
  } catch {
    return withSecurityHeaders(jsonResponse({ error: 'Internal server error' }, 500));
  }
};

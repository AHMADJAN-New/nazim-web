/**
 * Laravel API Client
 *
 * Pagination Support:
 * - Add `page?: number` and `per_page?: number` to list method params
 * - Backend should return PaginatedResponse<T> structure when pagination params are provided
 * - Example: studentsApi.list({ organization_id: '...', page: 1, per_page: 25 })
 */

import type { PaginationParams, PaginatedResponse } from '@/types/pagination';
import { DESKTOP_IPC_CHANNELS, type DesktopIpcChannel } from '@/lib/desktop/channels';

// Use relative path in dev (via Vite proxy) or full URL in production
// In development, Vite proxy handles /api -> http://localhost:8000/api
// This eliminates CORS preflight overhead
const API_URL =
  import.meta.env.VITE_API_URL || (import.meta.env.DEV ? '/api' : 'http://localhost:8000/api');

export interface Profile {
  id: string;
  organization_id: string | null;
  role: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  is_active: boolean;
  default_school_id: string | null;
  schools_access_all?: boolean;
}

interface RequestOptions extends RequestInit {
  params?: Record<string, any>;
}

/**
 * Parse Content-Disposition filename and sanitize for <a download>.
 * Browsers silently ignore download names that start with "-" or "."
 * (common when non-Latin report titles are reduced to "-______1.xlsx").
 */
export function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;

  const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  const plainMatch = /filename\s*=\s*("?)([^";]+)\1/i.exec(header);
  let raw = utf8Match?.[1]
    ? decodeURIComponent(utf8Match[1].trim())
    : plainMatch?.[2]?.trim() || null;
  if (!raw) return null;

  raw = raw.replace(/["']/g, '').split(/[/\\]/).pop()?.trim() || raw;
  return sanitizeBrowserDownloadFilename(raw);
}

export function sanitizeBrowserDownloadFilename(filename: string, fallback = 'report'): string {
  const trimmed = filename.trim();
  const extMatch = /\.([a-zA-Z0-9]{1,10})$/.exec(trimmed);
  const extension = extMatch?.[1] || '';
  const base = extension ? trimmed.slice(0, -extension.length - 1) : trimmed;

  let safeBase = base.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '');
  if (!safeBase || !/[a-zA-Z0-9]/.test(safeBase)) {
    safeBase = fallback.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '') || 'report';
  }

  return extension ? `${safeBase}.${extension}` : safeBase;
}

class ApiClient {
  private baseUrl: string;
  private token: string | null = null;
  private lastDevToolsWarning: number = 0;
  private readonly DEVTOOLS_WARNING_THROTTLE = 30000; // 30 seconds (reduced console noise)

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
    // Load token from localStorage
    if (typeof window !== 'undefined') {
      this.token = localStorage.getItem('api_token');
    }

    // Silent initialization - no console logs
  }

  setToken(token: string | null) {
    this.token = token;
    if (token && typeof window !== 'undefined') {
      localStorage.setItem('api_token', token);
      // Dispatch custom event to notify AuthProvider
      window.dispatchEvent(new Event('auth-token-changed'));
    } else if (typeof window !== 'undefined') {
      localStorage.removeItem('api_token');
      // Dispatch custom event to notify AuthProvider
      window.dispatchEvent(new Event('auth-token-changed'));
    }
  }

  getToken(): string | null {
    return this.token;
  }

  private buildUrl(endpoint: string, params?: Record<string, any>): string {
    // Construct full URL - handles both relative (/api) and absolute (http://...) baseUrls
    // For relative URLs, URL constructor uses window.location.origin as base
    // This works perfectly with Vite proxy: /api/students -> http://localhost:5173/api/students
    const fullPath = `${this.baseUrl}${endpoint}`;
    const url = new URL(fullPath, window.location.origin);

    if (params) {
      // CRITICAL: Ensure params is a plain object, not a class instance or nested object
      if (typeof params !== 'object' || params === null || Array.isArray(params)) {
        return url.toString();
      }

      Object.entries(params).forEach(([key, value]) => {
        if (value !== null && value !== undefined) {
          if (Array.isArray(value)) {
            // Laravel expects array parameters in format: key[]=value1&key[]=value2
            value.forEach((v) => {
              // Convert booleans to 1/0 for better Laravel compatibility
              const paramValue = typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
              url.searchParams.append(`${key}[]`, paramValue);
            });
          } else if (typeof value === 'object') {
            // CRITICAL: If value is an object, stringify it (for nested objects)
            // But this should not happen for query parameters
            url.searchParams.set(key, JSON.stringify(value));
          } else {
            // Convert booleans to 1/0 for better Laravel compatibility
            const paramValue = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
            // CRITICAL: Use set() to replace any existing value, not append()
            url.searchParams.set(key, paramValue);
          }
        }
      });
    }

    return url.toString();
  }

  private async request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    // For school-scoped modules, automatically apply the selected school for users
    // who can switch school context. Org-finance is organization-only (school_id=null);
    // never add school_id to org-finance requests or the backend may 500.
    const isOrgFinanceRoute = endpoint.startsWith('/org-finance/');
    const isOrgHrRoute = endpoint.startsWith('/org-hr/');
    const isPlatformRoute = endpoint.startsWith('/platform/');
    const skipSchoolIdForOrgRoute = isOrgHrRoute && (options.method === 'GET' || !options.method);
    const shouldAutoScopeToSelectedSchool =
      !isOrgFinanceRoute && !isPlatformRoute && !skipSchoolIdForOrgRoute;

    if (
      typeof window !== 'undefined' &&
      !options.params?.school_id &&
      shouldAutoScopeToSelectedSchool
    ) {
      // Check if user has schools_access_all permission (stored in localStorage by SchoolContext)
      const hasSchoolsAccessAll = localStorage.getItem('has_schools_access_all') === 'true';
      const selectedSchoolId = localStorage.getItem('selected_school_id');

      // Only add school_id if user has schools_access_all permission
      // For other users, the backend middleware will use their default_school_id
      if (hasSchoolsAccessAll && selectedSchoolId) {
        // Add school_id to params if not already present
        if (!options.params) {
          options.params = {};
        }
        if (!options.params.school_id) {
          options.params.school_id = selectedSchoolId;
        }
      }
    }

    // Automatically add language parameter for help center endpoints
    // This ensures articles are filtered by user's language preference
    if (typeof window !== 'undefined' && endpoint.includes('/help-center/')) {
      // App default language is Pashto (ps)
      const userLanguage = localStorage.getItem('nazim-language') || 'ps';
      if (!options.params) {
        options.params = {};
      }
      if (!options.params.lang) {
        options.params.lang = userLanguage;
      }
    }

    // Public website: in dev/testing, backend resolves school from query param.
    // Pass school_id when visiting public site with ?school_id= (stored in sessionStorage by PublicLayout).
    if (
      typeof window !== 'undefined' &&
      endpoint.startsWith('/public/website/') &&
      !options.params?.school_id
    ) {
      const publicSchoolId = sessionStorage.getItem('public_website_school_id');
      if (publicSchoolId) {
        if (!options.params) {
          options.params = {};
        }
        options.params = { ...options.params, school_id: publicSchoolId };
      }
    }

    // Public website: help the backend resolve school when behind proxies or split-frontends.
    // This is safe because the backend still validates host/domain/slug mappings.
    if (typeof window !== 'undefined' && endpoint.startsWith('/public/website/')) {
      const publicHost = window.location.host;
      if (publicHost) {
        if (!options.headers) {
          options.headers = {};
        }
        const headers = options.headers as Record<string, string>;
        if (!headers['X-Public-Website-Host']) {
          options.headers = { ...headers, 'X-Public-Website-Host': publicHost };
        }
      }
    }

    // CRITICAL: Extract params BEFORE destructuring to ensure it's a plain object
    const params = options.params ? { ...options.params } : undefined;
    const { params: _, ...fetchOptions } = options;

    const url = this.buildUrl(endpoint, params);

    const headers: HeadersInit = {
      Accept: 'application/json',
      ...fetchOptions.headers,
    };

    // Only set Content-Type for JSON, not for FormData (browser will set it with boundary)
    if (!(fetchOptions.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }

    const hasToken = !!this.token;
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    try {
      const response = await fetch(url, {
        ...fetchOptions,
        headers,
      });

      if (!response.ok) {
        // Check content type before parsing
        const contentType = response.headers.get('content-type') || '';
        let error: any = { message: response.statusText };

        if (contentType.includes('application/json')) {
          // Try to parse as JSON
          try {
            error = await response.json();
          } catch (e) {
            // If JSON parsing fails, use status text
            error = { message: response.statusText };
          }
        } else {
          // If response is HTML (error page), try to extract error message
          try {
            const text = await response.text();
            // Try to extract error message from HTML if it's a PHP error
            const errorMatch =
              text.match(/<b>(.*?)<\/b>/i) || text.match(/Fatal error: (.*?)(?:\n|<)/i);
            if (errorMatch) {
              error = { message: `Server error: ${errorMatch[1]}` };
            } else {
              error = { message: `Server error (${response.status}): ${response.statusText}` };
            }
          } catch (e) {
            error = { message: `Server error (${response.status}): ${response.statusText}` };
          }
        }

        // Suppress console errors for expected 401 when no token (user not logged in)
        // This is normal behavior, not an error
        const isExpectedUnauth =
          response.status === 401 && !hasToken && endpoint.includes('/auth/');

        // Handle 429 rate limit (login and other endpoints)
        if (response.status === 429) {
          const retryAfter = response.headers.get('Retry-After');
          const minutes = retryAfter ? Math.ceil(parseInt(retryAfter, 10) / 60) : null;
          const rateLimitMsg = error.message || error.error || 'Too many requests.';
          const userMsg =
            minutes != null && !isNaN(minutes)
              ? `Too many login attempts. Please try again in ${minutes} minute(s).`
              : rateLimitMsg;
          const rateLimitError = new Error(userMsg);
          (rateLimitError as any).status = 429;
          (rateLimitError as any).retryAfter = retryAfter;
          throw rateLimitError;
        }

        // Handle 404 errors
        if (response.status === 404) {
          const errorMsg = error.message || error.error || 'Route not found';
          throw new Error(errorMsg);
        }

        // For validation errors (400 or 422), include details if available
        if (response.status === 400 || response.status === 422) {
          const validationErrors = error.details || error.errors;

          // Extract the first error message from the errors object for better frontend display
          let firstErrorMessage = '';
          if (validationErrors && typeof validationErrors === 'object') {
            const firstField = Object.keys(validationErrors)[0];
            if (firstField) {
              const messages = validationErrors[firstField];
              if (Array.isArray(messages) && messages.length > 0) {
                firstErrorMessage = messages[0];
              } else if (typeof messages === 'string') {
                firstErrorMessage = messages;
              }
            }
          }

          let errorMessage =
            firstErrorMessage || error.message || error.error || 'Validation failed';
          // Login lockout: show user-friendly message; keep backend message if it includes "minute(s)" so user sees countdown
          if (endpoint.includes('/auth/login') && error.locked_until) {
            const backendHasTime = (error.message || '').toLowerCase().includes('minute');
            if (backendHasTime) {
              errorMessage = error.message || error.error || errorMessage;
            } else {
              try {
                const until = new Date(error.locked_until);
                errorMessage = `Account locked until ${until.toLocaleString()}. Use Forgot password to reset.`;
              } catch {
                errorMessage =
                  error.message || error.error || 'Account locked. Use Forgot password to reset.';
              }
            }
          }
          const validationError = new Error(errorMessage);

          // Attach locked_until for UI (e.g. show "try again in X minutes")
          if (endpoint.includes('/auth/login') && error.locked_until) {
            (validationError as any).locked_until = error.locked_until;
          }

          // Attach errors object so hooks can access it
          (validationError as any).errors = validationErrors || {};
          (validationError as any).status = response.status;

          throw validationError;
        }

        // Handle 402 subscription errors (feature not available, limit reached, etc.)
        if (response.status === 402) {
          const subscriptionError = new Error(
            error.message || error.error || 'Subscription required',
          );
          // Attach subscription-specific data so components can handle it
          (subscriptionError as any).isSubscriptionError = true;
          (subscriptionError as any).code = error.code; // e.g., 'NO_SUBSCRIPTION', 'LIMIT_REACHED', 'FEATURE_NOT_AVAILABLE'
          (subscriptionError as any).subscriptionStatus = error.subscription_status;
          (subscriptionError as any).accessLevel = error.access_level;
          (subscriptionError as any).resourceKey = error.resource_key;
          (subscriptionError as any).featureKey = error.feature_key;
          (subscriptionError as any).missingDependencies = error.missing_dependencies;
          (subscriptionError as any).requiredPlan = error.required_plan;
          (subscriptionError as any).upgradeRequired = error.upgrade_required;
          (subscriptionError as any).current = error.current;
          (subscriptionError as any).limit = error.limit;
          (subscriptionError as any).availableAddons = error.available_addons;
          (subscriptionError as any).schoolName = error.school_name;
          (subscriptionError as any).domain = error.domain;

          // Dispatch custom event for global subscription error handling (with debouncing)
          if (typeof window !== 'undefined') {
            // Use a debounced event dispatch to prevent multiple events for the same error
            const eventKey = `${error.code}-${error.feature_key || error.resource_key || 'unknown'}`;
            const lastEventTime = (window as any).__lastSubscriptionErrorTime || {};
            const now = Date.now();

            // Only dispatch if we haven't dispatched the same error in the last 2 seconds
            if (!lastEventTime[eventKey] || now - lastEventTime[eventKey] > 2000) {
              lastEventTime[eventKey] = now;
              (window as any).__lastSubscriptionErrorTime = lastEventTime;

              window.dispatchEvent(
                new CustomEvent('subscription-error', {
                  detail: {
                    code: error.code,
                    message: error.message || error.error,
                    resourceKey: error.resource_key,
                    featureKey: error.feature_key,
                    missingDependencies: error.missing_dependencies,
                    requiredPlan: error.required_plan,
                    current: error.current,
                    limit: error.limit,
                    subscriptionStatus: error.subscription_status,
                    accessLevel: error.access_level,
                  },
                }),
              );
            }
          }

          throw subscriptionError;
        }

        // Handle 409 conflict errors (e.g. class academic year deletion blockers)
        if (response.status === 409) {
          const conflictError = new Error(error.message || error.error || 'Conflict');
          (conflictError as any).status = 409;
          if (error.blockers) {
            (conflictError as any).blockers = error.blockers;
          }
          throw conflictError;
        }

        // Handle 503 maintenance mode errors
        if (response.status === 503) {
          // Extract maintenance message from Laravel's maintenance mode response
          // Laravel returns JSON with 'message' field when Accept: application/json header is present
          const maintenanceMessage =
            error.message ||
            error.error ||
            "We are performing scheduled maintenance. We'll be back soon!";
          const retryAfter = error.retry_after || error.retry || null;
          const scheduledEnd = error.scheduled_end || error.scheduled_end_at || null;

          // Check if this is a platform admin route or login - backend should allow these through
          // But if we still get 503, it means backend didn't allow it, so we should still handle it
          const isPlatformAdminRoute = endpoint.includes('/platform/');
          const isLoginRoute = endpoint.includes('/auth/login');

          // Dispatch maintenance mode event (for showing maintenance message)
          if (typeof window !== 'undefined') {
            // Use a debounced event dispatch to prevent multiple events
            const lastEventTime = (window as any).__lastMaintenanceErrorTime || 0;
            const now = Date.now();

            // Only dispatch if we haven't dispatched in the last 2 seconds
            if (!lastEventTime || now - lastEventTime > 2000) {
              (window as any).__lastMaintenanceErrorTime = now;

              window.dispatchEvent(
                new CustomEvent('maintenance-mode', {
                  detail: {
                    message: maintenanceMessage,
                    retryAfter,
                    scheduledEnd,
                  },
                }),
              );
            }
          }

          // For platform admin routes, don't throw error - let them see the maintenance message but continue
          // The backend should allow platform admin routes through, but if it doesn't, we still show the message
          if (isPlatformAdminRoute) {
            // Platform admin routes should be allowed by backend, but if we get here,
            // we'll still show the maintenance message via the event above
            // Don't throw error - let the route handler deal with it
            const maintenanceError = new Error(maintenanceMessage);
            (maintenanceError as any).isMaintenanceMode = true;
            (maintenanceError as any).status = 503;
            (maintenanceError as any).retryAfter = retryAfter;
            (maintenanceError as any).scheduledEnd = scheduledEnd;
            throw maintenanceError;
          }

          // For login routes, backend should allow them through, but if we get 503, throw error
          // This allows login to fail gracefully and show maintenance message
          if (isLoginRoute) {
            const maintenanceError = new Error(maintenanceMessage);
            (maintenanceError as any).isMaintenanceMode = true;
            (maintenanceError as any).status = 503;
            (maintenanceError as any).retryAfter = retryAfter;
            (maintenanceError as any).scheduledEnd = scheduledEnd;
            throw maintenanceError;
          }

          // For all other routes, throw maintenance error
          const maintenanceError = new Error(maintenanceMessage);
          (maintenanceError as any).isMaintenanceMode = true;
          (maintenanceError as any).status = 503;
          (maintenanceError as any).retryAfter = retryAfter;
          (maintenanceError as any).scheduledEnd = scheduledEnd;
          throw maintenanceError;
        }

        // Create error but don't log expected 401s
        // Laravel may return error in 'error' field or 'message' field
        const errorMessage =
          error.message || error.error || `HTTP error! status: ${response.status}`;
        const errorObj = new Error(errorMessage);
        // Attach status code to error object for easier handling
        (errorObj as any).status = response.status;
        (errorObj as any).response = { status: response.status };
        if (isExpectedUnauth) {
          // Mark as expected so useAuth can handle it silently
          (errorObj as any).expected = true;
        }
        throw errorObj;
      }

      // Handle 204 No Content responses (no body)
      if (response.status === 204) {
        return null as T;
      }

      // Check content type before parsing JSON
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        // If response is not JSON, try to get text and throw meaningful error
        const text = await response.text();
        throw new Error(
          `Expected JSON response but got ${contentType}. Response: ${text.substring(0, 200)}`,
        );
      }

      return response.json();
    } catch (error: any) {
      // Detect DevTools request blocking
      const isDevToolsBlocked =
        error.message?.includes('blocked') ||
        error.message?.toLowerCase().includes('devtools') ||
        (error.name === 'TypeError' && error.message?.includes('Failed to fetch'));

      // Check if request was actually blocked by DevTools (visible in Network tab as "blocked:devtools")
      // This happens when "Disable cache" or request blocking is enabled in DevTools
      // Throttle warnings to avoid console spam (max once per 30 seconds)
      if (isDevToolsBlocked && import.meta.env.DEV) {
        const now = Date.now();
        if (now - this.lastDevToolsWarning > this.DEVTOOLS_WARNING_THROTTLE) {
          this.lastDevToolsWarning = now;
          // Only show if not in iframe (iframe errors are expected and non-critical)
          const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
        }
      }

      // Handle network errors
      if (
        error.message?.includes('Failed to fetch') ||
        error.message?.includes('NetworkError') ||
        error.message?.includes('blocked') ||
        error.name === 'TypeError'
      ) {
        // Check if it's a CORS or network issue
        const isNetworkError =
          !error.response &&
          (error.message?.includes('Failed to fetch') || error.name === 'TypeError');
        if (isNetworkError) {
          const errorMessage = `Network error: Unable to connect to API server at ${this.baseUrl}`;
          throw new Error(errorMessage);
        }
      }
      throw error;
    }
  }

  async requestFile(
    endpoint: string,
    options: RequestOptions = {},
  ): Promise<{ blob: Blob; filename: string | null }> {
    const { params, ...fetchOptions } = options;
    const url = this.buildUrl(endpoint, params);

    const headers: HeadersInit = {
      Accept: '*/*',
      ...fetchOptions.headers,
    };

    // Only set JSON Content-Type when we actually send a JSON body.
    // Setting it on GET file downloads can break proxies and is unnecessary.
    const method = (fetchOptions.method || 'GET').toUpperCase();
    const hasJsonBody =
      !(fetchOptions.body instanceof FormData) &&
      fetchOptions.body != null &&
      method !== 'GET' &&
      method !== 'HEAD';
    if (hasJsonBody) {
      headers['Content-Type'] = 'application/json';
    }

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    const response = await fetch(url, {
      ...fetchOptions,
      headers,
    });

    if (!response.ok) {
      // For file requests, try to parse JSON error, but handle binary responses gracefully
      let errorMessage = response.statusText;
      const statusCode = response.status;
      try {
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
          const error = await response.json();
          errorMessage = error.message || error.error || response.statusText;
        } else {
          // For non-JSON responses (like images), use status text
          errorMessage = `HTTP error! status: ${statusCode}`;
        }
      } catch {
        // If parsing fails, use status text
        errorMessage = `HTTP error! status: ${statusCode}`;
      }
      // Create error with status code as a property for easier checking
      const error = new Error(errorMessage) as Error & { status?: number };
      error.status = statusCode;
      throw error;
    }

    const contentDisposition = response.headers.get('content-disposition');
    const filename = parseContentDispositionFilename(contentDisposition);

    const blob = await response.blob();
    return { blob, filename };
  }

  /**
   * Fetch a private storage URL (e.g. /api/storage/download/xxx) with auth and return blob.
   * Use for <img> or file download when the URL requires Bearer token.
   */
  async getBlobForPrivateUrl(fullOrRelativeUrl: string): Promise<Blob> {
    const pathMatch = fullOrRelativeUrl.match(/\/api(\/storage\/download\/[^?#]+)/);
    const endpoint = pathMatch
      ? pathMatch[1]
      : fullOrRelativeUrl.replace(/^.*\/api/, '') || '/storage/download/';
    const { blob } = await this.requestFile(endpoint);
    return blob;
  }

  async get<T>(endpoint: string, params?: Record<string, any>): Promise<T> {
    return this.request<T>(endpoint, { method: 'GET', params });
  }

  async post<T>(endpoint: string, data?: any, options?: RequestOptions): Promise<T> {
    const headers: HeadersInit = {};

    // If data is FormData, don't stringify and don't set Content-Type (browser will set it with boundary)
    if (data instanceof FormData) {
      return this.request<T>(endpoint, {
        method: 'POST',
        body: data,
        headers: options?.headers || {},
        params: options?.params,
      });
    }

    return this.request<T>(endpoint, {
      method: 'POST',
      body: JSON.stringify(data),
      headers: options?.headers || {},
    });
  }

  async put<T>(endpoint: string, data?: any): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async patch<T>(endpoint: string, data?: any): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async delete<T>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint, { method: 'DELETE' });
  }
}

export const apiClient = new ApiClient(API_URL);

function shouldUseLocal(): boolean {
  try {
    return typeof window !== 'undefined' && window.nazimDesktop?.isOfflineMode?.() === true;
  } catch {
    return false;
  }
}

async function desktopInvoke<TResult, TPayload = unknown>(
  channel: DesktopIpcChannel,
  payload?: TPayload,
): Promise<TResult> {
  if (typeof window === 'undefined' || !window.nazimDesktop?.invoke) {
    throw new Error('Desktop bridge is not available');
  }
  return await window.nazimDesktop.invoke<TResult, TPayload>(channel, payload);
}

// Re-export user tours API
export { userToursApi } from './userTours';

// Maintenance API (public - no auth required)
export const maintenanceApi = {
  getPublicStatus: async () => {
    return apiClient.get<{
      success: boolean;
      data: {
        is_maintenance_mode: boolean;
        message: string | null;
        scheduled_end_at: string | null;
        started_at: string | null;
        affected_services: string[];
      };
    }>('/maintenance/status/public');
  },
};

// Auth API
export const authApi = {
  login: async (
    email: string,
    password: string,
    options?: { loginContext?: 'main_app' | 'platform_admin' },
  ): Promise<{ user: any; token: string; profile?: any }> => {
    const headers: Record<string, string> = {};
    if (options?.loginContext === 'platform_admin') {
      headers['X-Login-Context'] = 'platform_admin';
    }
    const response = await apiClient.post<{ user: any; token: string; profile?: any }>(
      '/auth/login',
      { email, password },
      { headers },
    );
    apiClient.setToken(response.token);
    return response;
  },

  logout: async () => {
    await apiClient.post('/auth/logout');
    apiClient.setToken(null);
  },

  getUser: async () => {
    const response = await apiClient.get<{ user: any; profile: any }>('/auth/user');
    return response;
  },

  getProfile: async () => {
    return apiClient.get<Profile>('/auth/profile');
  },

  updateProfile: async (data: any) => {
    return apiClient.put('/auth/profile', data);
  },

  changePassword: async (data: {
    current_password: string;
    new_password: string;
    new_password_confirmation: string;
  }) => {
    return apiClient.post('/auth/change-password', data);
  },

  /** Recent logins (devices) for the Security settings page. */
  getSecurityOverview: async (): Promise<{
    devices: Array<{
      id: string;
      device_name: string;
      ip_address: string | null;
      last_seen_at: string | null;
    }>;
  }> => {
    return apiClient.get('/auth/security-overview');
  },

  register: async (data: {
    email: string;
    password: string;
    password_confirmation: string;
    full_name: string;
    organization_id?: string;
  }) => {
    const response = await apiClient.post<{ user: any; token: string; profile?: any }>(
      '/auth/register',
      data,
    );
    if (response.token) {
      apiClient.setToken(response.token);
    }
    return response;
  },
};

// Organizations API
export const organizationsApi = {
  list: async (params?: { organization_id?: string }) => {
    return apiClient.get('/organizations', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/organizations/${id}`);
  },

  create: async (data: any) => {
    return apiClient.post('/organizations', data);
  },

  update: async (id: string, data: any) => {
    return apiClient.put(`/organizations/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/organizations/${id}`);
  },

  accessible: async () => {
    return apiClient.get('/organizations/accessible');
  },

  statistics: async (id: string) => {
    return apiClient.get(`/organizations/${id}/statistics`);
  },

  preview: async (data?: {
    name?: string;
    slug?: string;
    admin_email?: string;
    admin_full_name?: string;
  }) => {
    return apiClient.get('/organizations/preview', data);
  },

  permissions: async (id: string) => {
    return apiClient.get(`/organizations/${id}/permissions`);
  },

  updatePermissions: async (id: string, data: { role: string; permission_ids: string[] }) => {
    return apiClient.put(`/organizations/${id}/permissions`, data);
  },

  admins: async () => {
    return apiClient.get('/organizations/admins');
  },

  publicList: async () => {
    // Public endpoint for listing organizations (no auth required)
    // This makes a direct fetch call without authentication
    // If the endpoint doesn't exist, return empty array gracefully
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL || '/api';
      const response = await fetch(`${baseUrl}/organizations/public`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        // If endpoint doesn't exist (404) or other error, return empty array
        if (response.status === 404) {
          return [];
        }
        throw new Error(`Failed to fetch organizations: ${response.statusText}`);
      }

      return response.json();
    } catch (error) {
      // If fetch fails (network error, CORS, etc.), return empty array
      return [];
    }
  },
};

export const organizationDashboardApi = {
  overview: async () => {
    return apiClient.get('/organization-dashboard/overview');
  },
};

// Profiles API

export const orgHrApi = {
  staff: async (params?: {
    search?: string;
    school_id?: string;
    status?: string;
    per_page?: number;
  }) => {
    return apiClient.get('/org-hr/staff', params);
  },

  staffAssignments: async (staffId: string) => {
    return apiClient.get(`/org-hr/staff/${staffId}/assignments`);
  },

  assignments: async (params?: {
    staff_id?: string;
    school_id?: string;
    status?: string;
    per_page?: number;
  }) => {
    return apiClient.get('/org-hr/assignments', params);
  },

  createAssignment: async (data: {
    staff_id: string;
    school_id: string;
    role_title?: string | null;
    allocation_percent: number;
    is_primary: boolean;
    start_date: string;
    end_date?: string | null;
    status?: string;
    notes?: string | null;
  }) => {
    return apiClient.post('/org-hr/assignments', data);
  },

  updateAssignment: async (
    id: string,
    data: {
      role_title?: string | null;
      allocation_percent?: number;
      is_primary?: boolean;
      end_date?: string | null;
      status?: string;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/org-hr/assignments/${id}`, data);
  },

  deleteAssignment: async (id: string) => {
    return apiClient.delete(`/org-hr/assignments/${id}`);
  },

  compensationProfiles: async (params?: { staff_id?: string; per_page?: number }) => {
    return apiClient.get('/org-hr/compensation/profiles', params);
  },

  createCompensationProfile: async (data: {
    staff_id: string;
    base_salary: number;
    pay_frequency:
      'monthly' | 'semi_monthly' | 'semimonthly' | 'biweekly' | 'weekly' | 'daily' | 'annually';
    currency: string;
    grade?: string | null;
    step?: string | null;
    effective_from: string;
    effective_to?: string | null;
    status?: 'active' | 'inactive';
    legacy_salary_notes?: string | null;
  }) => {
    return apiClient.post('/org-hr/compensation/profiles', data);
  },

  updateCompensationProfile: async (
    id: string,
    data: {
      base_salary?: number;
      pay_frequency?:
        'monthly' | 'semi_monthly' | 'semimonthly' | 'biweekly' | 'weekly' | 'daily' | 'annually';
      currency?: string;
      grade?: string | null;
      step?: string | null;
      effective_from?: string;
      effective_to?: string | null;
      status?: 'active' | 'inactive';
      legacy_salary_notes?: string | null;
    },
  ) => {
    return apiClient.put(`/org-hr/compensation/profiles/${id}`, data);
  },

  deleteCompensationProfile: async (id: string) => {
    return apiClient.delete(`/org-hr/compensation/profiles/${id}`);
  },

  payrollPeriods: async () => {
    return apiClient.get('/org-hr/payroll/periods');
  },

  createPayrollPeriod: async (data: {
    name: string;
    period_start: string;
    period_end: string;
    pay_date?: string | null;
  }) => {
    return apiClient.post('/org-hr/payroll/periods', data);
  },

  payrollRuns: async (params?: {
    payroll_period_id?: string;
    status?: string;
    per_page?: number;
  }) => {
    return apiClient.get('/org-hr/payroll/runs', params);
  },

  createPayrollRun: async (data: { payroll_period_id: string; run_name?: string | null }) => {
    return apiClient.post('/org-hr/payroll/runs', data);
  },

  payrollRun: async (id: string) => {
    return apiClient.get(`/org-hr/payroll/runs/${id}`);
  },

  calculatePayrollRun: async (id: string) => {
    return apiClient.post(`/org-hr/payroll/runs/${id}/calculate`, {});
  },

  finalizePayrollRun: async (id: string) => {
    return apiClient.post(`/org-hr/payroll/runs/${id}/finalize`, {});
  },

  markPayrollRunPaid: async (
    id: string,
    data: { account_id: string; expense_category_id?: string },
  ) =>
    apiClient.post<{ id: string; expense_entry_id: string; paid_at: string }>(
      `/org-hr/payroll/runs/${id}/mark-paid`,
      data,
    ),

  analyticsOverview: async () => {
    return apiClient.get('/org-hr/analytics/overview');
  },
};

export const profilesApi = {
  list: async (params?: { organization_id?: string }) => {
    return apiClient.get('/profiles', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/profiles/${id}`);
  },

  me: async () => {
    return apiClient.get('/profiles/me');
  },

  update: async (id: string, data: any) => {
    return apiClient.put(`/profiles/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/profiles/${id}`);
  },
};

// Permissions API
export const permissionsApi = {
  list: async () => {
    return apiClient.get('/permissions');
  },

  create: async (data: {
    name: string;
    resource: string;
    action: string;
    description?: string | null;
  }) => {
    return apiClient.post('/permissions', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      resource?: string;
      action?: string;
      description?: string | null;
    },
  ) => {
    return apiClient.put(`/permissions/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/permissions/${id}`);
  },

  userPermissions: async () => {
    return apiClient.get('/permissions/user');
  },

  userPermissionsForUser: async (userId: string) => {
    return apiClient.get(`/permissions/user/${userId}`);
  },

  roles: async () => {
    return apiClient.get('/permissions/roles');
  },

  rolePermissions: async (roleName: string) => {
    return apiClient.get(`/permissions/roles/${roleName}`);
  },

  assignPermissionToRole: async (data: { role: string; permission_id: string | number }) => {
    return apiClient.post('/permissions/roles/assign', data);
  },

  removePermissionFromRole: async (data: { role: string; permission_id: string | number }) => {
    return apiClient.post('/permissions/roles/remove', data);
  },

  assignRoleToUser: async (data: { user_id: string; role: string }) => {
    return apiClient.post('/permissions/users/assign-role', data);
  },

  removeRoleFromUser: async (data: { user_id: string; role: string }) => {
    return apiClient.post('/permissions/users/remove-role', data);
  },

  assignPermissionToUser: async (data: { user_id: string; permission_id: string | number }) => {
    return apiClient.post('/permissions/users/assign-permission', data);
  },

  removePermissionFromUser: async (data: { user_id: string; permission_id: string | number }) => {
    return apiClient.post('/permissions/users/remove-permission', data);
  },

  userRoles: async (userId: string) => {
    return apiClient.get(`/permissions/users/${userId}/roles`);
  },
};

// Roles API
export const rolesApi = {
  list: async () => {
    return apiClient.get('/roles');
  },

  get: async (id: string) => {
    return apiClient.get(`/roles/${id}`);
  },

  create: async (data: { name: string; description?: string | null; guard_name?: string }) => {
    return apiClient.post('/roles', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      description?: string | null;
    },
  ) => {
    return apiClient.put(`/roles/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/roles/${id}`);
  },
};

// Schools API (School Branding)
export const schoolsApi = {
  list: async (params?: { organization_id?: string; is_active?: boolean }) => {
    return apiClient.get('/schools', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/schools/${id}`);
  },

  /**
   * Get a logo for a school (with HTTP caching)
   * @param id School ID
   * @param type Logo type: 'primary', 'secondary', or 'ministry'
   * @returns Blob URL string or null if logo doesn't exist
   */
  getLogo: async (
    id: string,
    type: 'primary' | 'secondary' | 'ministry',
  ): Promise<string | null> => {
    try {
      const { blob } = await apiClient.requestFile(`/schools/${id}/logos/${type}`, {
        method: 'GET',
      });
      return URL.createObjectURL(blob);
    } catch (error: any) {
      // 204 No Content means logo doesn't exist
      if (error?.status === 204 || error?.status === 404) {
        return null;
      }
      throw error;
    }
  },

  create: async (data: {
    organization_id: string;
    school_name: string;
    school_name_arabic?: string;
    school_name_pashto?: string;
    school_address?: string;
    school_phone?: string;
    school_email?: string;
    school_website?: string;
    logo_path?: string;
    header_image_path?: string;
    footer_text?: string;
    primary_color?: string;
    secondary_color?: string;
    accent_color?: string;
    font_family?: string;
    report_font_size?: string;
    primary_logo_binary?: string; // Base64 encoded
    primary_logo_mime_type?: string;
    primary_logo_filename?: string;
    primary_logo_size?: number;
    secondary_logo_binary?: string; // Base64 encoded
    secondary_logo_mime_type?: string;
    secondary_logo_filename?: string;
    secondary_logo_size?: number;
    ministry_logo_binary?: string; // Base64 encoded
    ministry_logo_mime_type?: string;
    ministry_logo_filename?: string;
    ministry_logo_size?: number;
    primary_logo_usage?: string;
    secondary_logo_usage?: string;
    ministry_logo_usage?: string;
    header_text?: string;
    table_alternating_colors?: boolean;
    show_page_numbers?: boolean;
    show_generation_date?: boolean;
    report_logo_selection?: string;
    calendar_preference?: string;
    is_active?: boolean;
  }) => {
    return apiClient.post('/schools', data);
  },

  update: async (
    id: string,
    data: {
      school_name?: string;
      school_name_arabic?: string;
      school_name_pashto?: string;
      school_address?: string;
      school_phone?: string;
      school_email?: string;
      school_website?: string;
      logo_path?: string;
      header_image_path?: string;
      footer_text?: string;
      primary_color?: string;
      secondary_color?: string;
      accent_color?: string;
      font_family?: string;
      report_font_size?: string;
      primary_logo_binary?: string; // Base64 encoded
      primary_logo_mime_type?: string;
      primary_logo_filename?: string;
      primary_logo_size?: number;
      secondary_logo_binary?: string; // Base64 encoded
      secondary_logo_mime_type?: string;
      secondary_logo_filename?: string;
      secondary_logo_size?: number;
      ministry_logo_binary?: string; // Base64 encoded
      ministry_logo_mime_type?: string;
      ministry_logo_filename?: string;
      ministry_logo_size?: number;
      primary_logo_usage?: string;
      secondary_logo_usage?: string;
      ministry_logo_usage?: string;
      header_text?: string;
      table_alternating_colors?: boolean;
      show_page_numbers?: boolean;
      show_generation_date?: boolean;
      report_logo_selection?: string;
      calendar_preference?: string;
      is_active?: boolean;
    },
  ) => {
    return apiClient.put(`/schools/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/schools/${id}`);
  },

  // School Admission Rules
  getAdmissionRules: async (schoolId: string) => {
    return apiClient.get<import('@/types/api/schoolAdmissionRules').SchoolAdmissionRules>(
      `/schools/${schoolId}/admission-rules`,
    );
  },

  updateAdmissionRules: async (
    schoolId: string,
    data: import('@/types/api/schoolAdmissionRules').SchoolAdmissionRulesUpdate,
  ) => {
    return apiClient.put<import('@/types/api/schoolAdmissionRules').SchoolAdmissionRules>(
      `/schools/${schoolId}/admission-rules`,
      data,
    );
  },
};

export const watermarksApi = {
  list: async (params: { branding_id: string }) => {
    return apiClient.get('/watermarks', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/watermarks/${id}`);
  },

  create: async (data: {
    branding_id: string;
    report_key?: string | null;
    wm_type: 'text' | 'image';
    text?: string | null;
    font_family?: string | null;
    color?: string;
    opacity?: number;
    rotation_deg?: number;
    scale?: number;
    position?: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
    pos_x?: number;
    pos_y?: number;
    repeat_pattern?: 'none' | 'repeat' | 'repeat-x' | 'repeat-y';
    sort_order?: number;
    is_active?: boolean;
    image_binary?: string; // Base64 encoded
    image_mime?: string | null;
  }) => {
    return apiClient.post('/watermarks', data);
  },

  update: async (
    id: string,
    data: {
      report_key?: string | null;
      wm_type?: 'text' | 'image';
      text?: string | null;
      font_family?: string | null;
      color?: string;
      opacity?: number;
      rotation_deg?: number;
      scale?: number;
      position?: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
      pos_x?: number;
      pos_y?: number;
      repeat_pattern?: 'none' | 'repeat' | 'repeat-x' | 'repeat-y';
      sort_order?: number;
      is_active?: boolean;
      image_binary?: string; // Base64 encoded
      image_mime?: string | null;
    },
  ) => {
    return apiClient.put(`/watermarks/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/watermarks/${id}`);
  },
};

// Users API
export const usersApi = {
  list: async (params?: {
    role?: string;
    organization_id?: string | null;
    is_active?: boolean;
    search?: string;
  }) => {
    return apiClient.get('/users', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/users/${id}`);
  },

  create: async (data: {
    email: string;
    password: string;
    full_name: string;
    role: string;
    organization_id?: string | null;
    default_school_id?: string | null;
    phone?: string;
  }) => {
    return apiClient.post('/users', data);
  },

  update: async (
    id: string,
    data: {
      full_name?: string;
      email?: string;
      role?: string;
      organization_id?: string | null;
      default_school_id?: string | null;
      phone?: string;
      is_active?: boolean;
    },
  ) => {
    return apiClient.put(`/users/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/users/${id}`);
  },

  resetPassword: async (id: string, password: string) => {
    return apiClient.post(`/users/${id}/reset-password`, { password });
  },
};

export const staffAttendanceApi = {
  list: async () => apiClient.get('/staff-attendance/sessions'),
  create: async (data: { session_date: string; method: 'manual' | 'barcode'; remarks?: string | null }) =>
    apiClient.post('/staff-attendance/sessions', data),
  roster: async (id: string) => apiClient.get(`/staff-attendance/sessions/${id}/roster`),
  mark: async (id: string, records: Array<{ staff_id: string; status: string; note?: string | null }>) =>
    apiClient.post(`/staff-attendance/sessions/${id}/records`, { records }),
  scan: async (id: string, code: string, status?: string) =>
    apiClient.post(`/staff-attendance/sessions/${id}/scan`, { code, status }),
  close: async (id: string) => apiClient.post(`/staff-attendance/sessions/${id}/close`),
  delete: async (id: string) => apiClient.delete(`/staff-attendance/sessions/${id}`),
};

export const staffApi = {
  list: async (params?: {
    organization_id?: string;
    staff_type_id?: string;
    status?: string;
    search?: string;
  }) => {
    return apiClient.get('/staff', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/staff/${id}`);
  },

  create: async (data: {
    profile_id?: string | null;
    organization_id: string;
    employee_id: string;
    staff_type?: string;
    staff_type_id?: string;
    school_id?: string | null;
    first_name: string;
    father_name: string;
    grandfather_name?: string | null;
    tazkira_number?: string | null;
    birth_year?: string | null;
    birth_date?: string | null;
    phone_number?: string | null;
    email?: string | null;
    home_address?: string | null;
    origin_province?: string | null;
    origin_district?: string | null;
    origin_village?: string | null;
    current_province?: string | null;
    current_district?: string | null;
    current_village?: string | null;
    religious_education?: string | null;
    religious_university?: string | null;
    religious_graduation_year?: string | null;
    religious_department?: string | null;
    modern_education?: string | null;
    modern_school_university?: string | null;
    modern_graduation_year?: string | null;
    modern_department?: string | null;
    teaching_section?: string | null;
    position?: string | null;
    duty?: string | null;
    salary?: string | null;
    status?: string;
    picture_url?: string | null;
    document_urls?: any[];
    notes?: string | null;
  }) => {
    return apiClient.post('/staff', data);
  },

  update: async (
    id: string,
    data: {
      profile_id?: string | null;
      employee_id?: string;
      staff_type?: string;
      staff_type_id?: string;
      school_id?: string | null;
      first_name?: string;
      father_name?: string;
      grandfather_name?: string | null;
      tazkira_number?: string | null;
      birth_year?: string | null;
      birth_date?: string | null;
      phone_number?: string | null;
      email?: string | null;
      home_address?: string | null;
      origin_province?: string | null;
      origin_district?: string | null;
      origin_village?: string | null;
      current_province?: string | null;
      current_district?: string | null;
      current_village?: string | null;
      religious_education?: string | null;
      religious_university?: string | null;
      religious_graduation_year?: string | null;
      religious_department?: string | null;
      modern_education?: string | null;
      modern_school_university?: string | null;
      modern_graduation_year?: string | null;
      modern_department?: string | null;
      teaching_section?: string | null;
      position?: string | null;
      duty?: string | null;
      salary?: string | null;
      status?: string;
      picture_url?: string | null;
      document_urls?: any[];
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/staff/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/staff/${id}`);
  },

  stats: async (params?: { organization_id?: string }) => {
    return apiClient.get('/staff/stats', params);
  },

  uploadPicture: async (id: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post(`/staff/${id}/picture`, formData, {
      headers: {}, // Let browser set Content-Type with boundary
    });
  },

  uploadDocument: async (
    id: string,
    file: File,
    documentType: string,
    description?: string | null,
  ) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('document_type', documentType);
    if (description) {
      formData.append('description', description);
    }
    return apiClient.post(`/staff/${id}/document`, formData, {
      headers: {}, // Let browser set Content-Type with boundary
    });
  },

  exportReport: async (params: {
    format: 'csv' | 'pdf' | 'xlsx';
    organization_id?: string;
    school_id?: string;
    status?: string;
    staff_type_id?: string;
    search?: string;
  }) => {
    return apiClient.requestFile('/staff/report/export', { method: 'GET', params });
  },
};

export const staffTypesApi = {
  list: async (params?: { organization_id?: string }) => {
    return apiClient.get('/staff-types', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/staff-types/${id}`);
  },

  create: async (data: {
    organization_id?: string | null;
    name: string;
    code: string;
    description?: string | null;
    is_active?: boolean;
    display_order?: number;
  }) => {
    return apiClient.post('/staff-types', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      code?: string;
      description?: string | null;
      is_active?: boolean;
      display_order?: number;
    },
  ) => {
    return apiClient.put(`/staff-types/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/staff-types/${id}`);
  },
};

export const staffDocumentsApi = {
  list: async (staffId: string) => {
    return apiClient.get(`/staff/${staffId}/documents`);
  },

  create: async (
    staffId: string,
    file: File,
    documentType: string,
    description?: string | null,
  ) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('document_type', documentType);
    if (description) {
      formData.append('description', description);
    }
    return apiClient.post(`/staff/${staffId}/documents`, formData, {
      headers: {}, // Let browser set Content-Type with boundary
    });
  },

  delete: async (id: string) => {
    return apiClient.delete(`/staff-documents/${id}`);
  },
};

export const classesApi = {
  list: async (params?: { organization_id?: string }) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.classesList, { params });
    }
    return apiClient.get('/classes', params);
  },

  get: async (id: string) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.classesGet, { id });
    }
    return apiClient.get(`/classes/${id}`);
  },

  create: async (data: {
    name: string;
    code: string;
    grade_level?: number | null;
    description?: string | null;
    default_capacity?: number;
    is_active?: boolean;
    organization_id?: string | null;
  }) => {
    return apiClient.post('/classes', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      code?: string;
      grade_level?: number | null;
      description?: string | null;
      default_capacity?: number;
      is_active?: boolean;
    },
  ) => {
    return apiClient.put(`/classes/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/classes/${id}`);
  },

  assignToYear: async (
    classId: string,
    data: {
      academic_year_id: string;
      section_name?: string | null;
      room_id?: string | null;
      capacity?: number | null;
      notes?: string | null;
    },
  ) => {
    return apiClient.post(`/classes/${classId}/assign-to-year`, data);
  },

  bulkAssignSections: async (data: {
    class_id: string;
    academic_year_id: string;
    sections: string[];
    default_room_id?: string | null;
    default_capacity?: number | null;
  }) => {
    return apiClient.post('/classes/bulk-assign-sections', data);
  },

  updateInstance: async (
    id: string,
    data: {
      section_name?: string | null;
      room_id?: string | null;
      capacity?: number | null;
      teacher_id?: string | null;
      is_active?: boolean;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/classes/academic-years/${id}`, data);
  },

  removeFromYear: async (id: string) => {
    return apiClient.delete(`/classes/academic-years/${id}`);
  },

  getDeletionCheck: async (id: string) => {
    return apiClient.get<import('@/types/api/class').ClassAcademicYearDeletionCheck>(
      `/classes/academic-years/${id}/deletion-check`,
    );
  },

  copyBetweenYears: async (data: {
    from_academic_year_id: string;
    to_academic_year_id: string;
    class_instance_ids: string[];
    copy_assignments?: boolean;
  }) => {
    return apiClient.post('/classes/copy-between-years', data);
  },

  getAcademicYears: async (classId: string) => {
    return apiClient.get(`/classes/${classId}/academic-years`);
  },

  getByAcademicYear: async (academicYearId: string, organizationId?: string) => {
    return apiClient.get('/classes/academic-years', {
      academic_year_id: academicYearId,
      organization_id: organizationId,
    });
  },
};

// Class Academic Years API
export const classAcademicYearsApi = {
  get: async (id: string) => {
    return apiClient.get(`/class-academic-years/${id}`);
  },
};

// Academic Years API
export const academicYearsApi = {
  list: async (params?: { organization_id?: string; is_current?: boolean }) => {
    return apiClient.get('/academic-years', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/academic-years/${id}`);
  },

  create: async (data: {
    name: string;
    start_date: string;
    end_date: string;
    is_current?: boolean;
    description?: string | null;
    status?: string;
    organization_id?: string | null;
  }) => {
    return apiClient.post('/academic-years', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      start_date?: string;
      end_date?: string;
      is_current?: boolean;
      description?: string | null;
      status?: string;
      organization_id?: string | null;
    },
  ) => {
    return apiClient.put(`/academic-years/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/academic-years/${id}`);
  },

  deletionCheck: async (id: string) => {
    return apiClient.get<import('@/types/api/academicYear').AcademicYearDeletionCheck>(
      `/academic-years/${id}/deletion-check`,
    );
  },

  setCurrent: async (id: string) => {
    return apiClient.put(`/academic-years/${id}`, { is_current: true });
  },
};

export const buildingsApi = {
  list: async (params?: {
    school_id?: string;
    organization_id?: string;
    page?: number;
    per_page?: number;
  }) => {
    return apiClient.get('/buildings', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/buildings/${id}`);
  },

  create: async (data: { building_name: string; school_id: string }) => {
    return apiClient.post('/buildings', data);
  },

  update: async (
    id: string,
    data: {
      building_name?: string;
      school_id?: string;
    },
  ) => {
    return apiClient.put(`/buildings/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/buildings/${id}`);
  },
};

export const roomsApi = {
  list: async (params?: {
    school_id?: string;
    building_id?: string;
    organization_id?: string;
    page?: number;
    per_page?: number;
  }) => {
    return apiClient.get('/rooms', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/rooms/${id}`);
  },

  create: async (data: {
    room_number: string;
    capacity?: number | null;
    building_id: string;
    staff_id?: string | null;
  }) => {
    return apiClient.post('/rooms', data);
  },

  update: async (
    id: string,
    data: {
      room_number?: string;
      capacity?: number | null;
      building_id?: string;
      staff_id?: string | null;
    },
  ) => {
    return apiClient.put(`/rooms/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/rooms/${id}`);
  },
};

export const hostelApi = {
  overview: async (params?: { organization_id?: string }) => {
    return apiClient.get('/hostel/overview', params);
  },
};

// Residency Types API
export const residencyTypesApi = {
  list: async (params?: { organization_id?: string }) => {
    return apiClient.get('/residency-types', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/residency-types/${id}`);
  },

  create: async (data: {
    name: string;
    code: string;
    description?: string | null;
    is_active?: boolean;
    organization_id?: string | null;
  }) => {
    return apiClient.post('/residency-types', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      code?: string;
      description?: string | null;
      is_active?: boolean;
      organization_id?: string | null;
    },
  ) => {
    return apiClient.put(`/residency-types/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/residency-types/${id}`);
  },
};

// Attendance Round Names API
export const attendanceRoundNamesApi = {
  list: async (params?: { active_only?: string }) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceRoundNamesList, { params });
    }
    return apiClient.get('/attendance-round-names', params);
  },

  create: async (data: { name: string; order_index: number; is_active?: boolean }) => {
    return apiClient.post('/attendance-round-names', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      order_index?: number;
      is_active?: boolean;
    },
  ) => {
    return apiClient.put(`/attendance-round-names/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/attendance-round-names/${id}`);
  },
};

export const assetsApi = {
  list: async (params?: {
    status?: string | string[];
    school_id?: string;
    building_id?: string;
    room_id?: string;
    search?: string;
    page?: number;
    per_page?: number;
  }) => {
    return apiClient.get('/assets', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/assets/${id}`);
  },

  create: async (data: {
    name: string;
    asset_tag: string;
    category?: string | null;
    category_id?: string | null;
    serial_number?: string | null;
    purchase_date?: string | null;
    purchase_price?: number | null;
    status?: string;
    condition?: string | null;
    vendor?: string | null;
    warranty_expiry?: string | null;
    location_notes?: string | null;
    notes?: string | null;
    school_id?: string | null;
    building_id?: string | null;
    room_id?: string | null;
  }) => {
    return apiClient.post('/assets', data);
  },

  update: async (id: string, data: any) => {
    return apiClient.put(`/assets/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/assets/${id}`);
  },

  stats: async () => {
    return apiClient.get('/assets/stats');
  },

  history: async (id: string) => {
    return apiClient.get(`/assets/${id}/history`);
  },

  listAssignments: async (assetId: string) => {
    return apiClient.get(`/assets/${assetId}/assignments`);
  },

  createAssignment: async (
    assetId: string,
    data: {
      assigned_to_type: string;
      assigned_to_id?: string | null;
      assigned_on?: string | null;
      expected_return_date?: string | null;
      notes?: string | null;
    },
  ) => {
    return apiClient.post(`/assets/${assetId}/assignments`, data);
  },

  updateAssignment: async (id: string, data: any) => {
    return apiClient.put(`/asset-assignments/${id}`, data);
  },

  deleteAssignment: async (id: string) => {
    return apiClient.delete(`/asset-assignments/${id}`);
  },

  listMaintenance: async (assetId: string) => {
    return apiClient.get(`/assets/${assetId}/maintenance`);
  },

  createMaintenance: async (
    assetId: string,
    data: {
      maintenance_type?: string | null;
      status?: string;
      performed_on?: string | null;
      next_due_date?: string | null;
      cost?: number | null;
      vendor?: string | null;
      notes?: string | null;
    },
  ) => {
    return apiClient.post(`/assets/${assetId}/maintenance`, data);
  },

  updateMaintenance: async (id: string, data: any) => {
    return apiClient.put(`/asset-maintenance/${id}`, data);
  },

  deleteMaintenance: async (id: string) => {
    return apiClient.delete(`/asset-maintenance/${id}`);
  },
};

// Report Templates API
export const reportTemplatesApi = {
  list: async (params?: { schoolId?: string }) => {
    const queryParams: Record<string, any> = {};
    if (params?.schoolId) {
      queryParams.school_id = params.schoolId;
    }
    return apiClient.get('/report-templates', queryParams);
  },

  get: async (id: string) => {
    return apiClient.get(`/report-templates/${id}`);
  },

  create: async (data: {
    template_name: string;
    template_type: string;
    school_id: string;
    header_text?: string | null;
    header_text_position?: string | null;
    footer_text?: string | null;
    footer_text_position?: string | null;
    header_html?: string | null;
    footer_html?: string | null;
    report_logo_selection?: string | null;
    show_primary_logo?: boolean;
    show_secondary_logo?: boolean;
    show_ministry_logo?: boolean;
    primary_logo_position?: string | null;
    secondary_logo_position?: string | null;
    ministry_logo_position?: string | null;
    show_page_numbers?: boolean;
    show_generation_date?: boolean;
    table_alternating_colors?: boolean;
    report_font_size?: string | null;
    is_default?: boolean;
    is_active?: boolean;
  }) => {
    return apiClient.post('/report-templates', data);
  },

  update: async (
    id: string,
    data: {
      template_name?: string;
      template_type?: string;
      school_id?: string;
      header_text?: string | null;
      header_text_position?: string | null;
      footer_text?: string | null;
      footer_text_position?: string | null;
      header_html?: string | null;
      footer_html?: string | null;
      report_logo_selection?: string | null;
      show_primary_logo?: boolean;
      show_secondary_logo?: boolean;
      show_ministry_logo?: boolean;
      primary_logo_position?: string | null;
      secondary_logo_position?: string | null;
      ministry_logo_position?: string | null;
      show_page_numbers?: boolean;
      show_generation_date?: boolean;
      table_alternating_colors?: boolean;
      report_font_size?: string | null;
      is_default?: boolean;
      is_active?: boolean;
    },
  ) => {
    return apiClient.put(`/report-templates/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/report-templates/${id}`);
  },

  bySchool: async (schoolId: string) => {
    return apiClient.get(`/report-templates/school/${schoolId}`);
  },
};

// Students API
export const studentsApi = {
  list: async (params?: {
    organization_id?: string;
    school_id?: string;
    student_status?: string;
    admission_presence?: 'with_admission' | 'without_admission';
    gender?: string;
    orig_province?: string;
    applying_grade?: string;
    is_orphan?: boolean;
    admission_fee_status?: string;
    academic_year_id?: string;
    class_id?: string;
    class_academic_year_id?: string;
    search?: string;
    page?: number;
    per_page?: number;
  }) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.studentsList, { params });
    }
    return apiClient.get('/students', params);
  },

  exportReport: async (params: {
    format: 'csv' | 'pdf' | 'xlsx';
    organization_id?: string;
    school_id?: string;
    student_status?: string;
    admission_presence?: 'with_admission' | 'without_admission';
    gender?: string;
    orig_province?: string;
    applying_grade?: string;
    is_orphan?: boolean;
    admission_fee_status?: string;
    academic_year_id?: string;
    class_id?: string;
    class_academic_year_id?: string;
    search?: string;
  }) => {
    return apiClient.requestFile('/students/report/export', { method: 'GET', params });
  },

  get: async (id: string) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.studentsGet, { id });
    }
    return apiClient.get(`/students/${id}`);
  },

  create: async (data: {
    admission_no: string;
    full_name: string;
    father_name: string;
    gender: string;
    organization_id?: string | null;
    school_id?: string | null;
    card_number?: string | null;
    grandfather_name?: string | null;
    mother_name?: string | null;
    birth_year?: string | null;
    birth_date?: string | null;
    age?: number | null;
    admission_year?: string | null;
    orig_province?: string | null;
    orig_district?: string | null;
    orig_village?: string | null;
    curr_province?: string | null;
    curr_district?: string | null;
    curr_village?: string | null;
    nationality?: string | null;
    preferred_language?: string | null;
    previous_school?: string | null;
    guardian_name?: string | null;
    guardian_relation?: string | null;
    guardian_phone?: string | null;
    guardian_tazkira?: string | null;
    guardian_picture_path?: string | null;
    home_address?: string | null;
    zamin_name?: string | null;
    zamin_phone?: string | null;
    zamin_tazkira?: string | null;
    zamin_address?: string | null;
    applying_grade?: string | null;
    is_orphan?: boolean;
    admission_fee_status?: string;
    student_status?: string;
    disability_status?: string | null;
    emergency_contact_name?: string | null;
    emergency_contact_phone?: string | null;
    family_income?: string | null;
    picture_path?: string | null;
  }) => {
    return apiClient.post('/students', data);
  },

  update: async (
    id: string,
    data: {
      admission_no?: string;
      full_name?: string;
      father_name?: string;
      gender?: string;
      school_id?: string | null;
      card_number?: string | null;
      grandfather_name?: string | null;
      mother_name?: string | null;
      birth_year?: string | null;
      birth_date?: string | null;
      age?: number | null;
      admission_year?: string | null;
      orig_province?: string | null;
      orig_district?: string | null;
      orig_village?: string | null;
      curr_province?: string | null;
      curr_district?: string | null;
      curr_village?: string | null;
      nationality?: string | null;
      preferred_language?: string | null;
      previous_school?: string | null;
      guardian_name?: string | null;
      guardian_relation?: string | null;
      guardian_phone?: string | null;
      guardian_tazkira?: string | null;
      guardian_picture_path?: string | null;
      home_address?: string | null;
      zamin_name?: string | null;
      zamin_phone?: string | null;
      zamin_tazkira?: string | null;
      zamin_address?: string | null;
      applying_grade?: string | null;
      is_orphan?: boolean;
      admission_fee_status?: string;
      student_status?: string;
      disability_status?: string | null;
      emergency_contact_name?: string | null;
      emergency_contact_phone?: string | null;
      family_income?: string | null;
      picture_path?: string | null;
    },
  ) => {
    return apiClient.put(`/students/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/students/${id}`);
  },

  stats: async (params?: { organization_id?: string }) => {
    return apiClient.get('/students/stats', params);
  },

  autocomplete: async (params?: { organization_id?: string; school_id?: string }) => {
    return apiClient.get('/students/autocomplete', params);
  },

  checkDuplicates: async (data: {
    full_name: string;
    father_name: string;
    tazkira_number?: string | null;
    card_number?: string | null;
    admission_no?: string | null;
  }) => {
    return apiClient.post('/students/check-duplicates', data);
  },

  uploadPicture: async (id: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post(`/students/${id}/picture`, formData, {
      headers: {}, // Let browser set Content-Type with boundary
    });
  },

  uploadGuardianPicture: async (id: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post(`/students/${id}/guardian-picture`, formData, {
      headers: {}, // Let browser set Content-Type with boundary
    });
  },

  printProfile: async (studentId: string) => {
    return apiClient.requestFile(`/students/${studentId}/print-profile`, { method: 'GET' });
  },
};

// Student Import (Excel templates + bulk import)
export const studentImportApi = {
  downloadTemplate: async (data: {
    student_fields: string[];
    admission_fields?: string[];
    academic_year_id?: string | null;
    class_academic_year_ids?: string[];
    class_defaults?: Array<{
      class_academic_year_id: string;
      room_id?: string | null;
      residency_type_id?: string | null;
      shift?: string | null;
      enrollment_status?: string | null;
      is_boarder?: boolean | null;
    }>;
  }) => {
    return apiClient.requestFile('/student-import/templates/download', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  validate: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/student-import/validate', formData, {
      headers: {}, // Let browser set Content-Type with boundary
    });
  },

  commit: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/student-import/commit', formData, {
      headers: {}, // Let browser set Content-Type with boundary
    });
  },

  commitStatus: async (jobId: string) => {
    return apiClient.get(`/student-import/commit/${jobId}/status`);
  },
};

// Subject Import (Excel templates + bulk import: subjects + Step 1 + Step 2)
export const subjectImportApi = {
  downloadTemplate: async (data: {
    subject_fields?: string[];
    academic_year_id: string;
    class_academic_year_ids: string[];
    class_defaults?: Array<{
      class_academic_year_id: string;
      room_id?: string | null;
      is_required?: boolean | null;
      hours_per_week?: number | null;
      credits?: number | null;
    }>;
  }) => {
    return apiClient.requestFile('/subject-import/templates/download', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  validate: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/subject-import/validate', formData, {
      headers: {},
    });
  },

  commit: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/subject-import/commit', formData, {
      headers: {},
    });
  },

  commitStatus: async (jobId: string) => {
    return apiClient.get(`/subject-import/commit/${jobId}/status`);
  },
};

// Student Documents API
export const studentDocumentsApi = {
  list: async (studentId: string) => {
    return apiClient.get(`/students/${studentId}/documents`);
  },

  create: async (
    studentId: string,
    file: File,
    documentType: string,
    description?: string | null,
  ) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('document_type', documentType);
    if (description) {
      formData.append('description', description);
    }
    return apiClient.post(`/students/${studentId}/documents`, formData, {
      headers: {}, // Let browser set Content-Type with boundary
    });
  },

  delete: async (id: string) => {
    return apiClient.delete(`/student-documents/${id}`);
  },
};

// Student Educational History API
export const studentEducationalHistoryApi = {
  list: async (studentId: string) => {
    return apiClient.get(`/students/${studentId}/educational-history`);
  },

  create: async (
    studentId: string,
    data: {
      institution_name: string;
      school_id?: string | null;
      academic_year?: string | null;
      grade_level?: string | null;
      start_date?: string | null;
      end_date?: string | null;
      achievements?: string | null;
      notes?: string | null;
    },
  ) => {
    return apiClient.post(`/students/${studentId}/educational-history`, data);
  },

  update: async (
    id: string,
    data: {
      institution_name?: string;
      school_id?: string | null;
      academic_year?: string | null;
      grade_level?: string | null;
      start_date?: string | null;
      end_date?: string | null;
      achievements?: string | null;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/student-educational-history/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/student-educational-history/${id}`);
  },
};

// Student Discipline Records API
export const studentDisciplineRecordsApi = {
  list: async (studentId: string) => {
    return apiClient.get(`/students/${studentId}/discipline-records`);
  },

  create: async (
    studentId: string,
    data: {
      incident_date: string;
      incident_type: string;
      school_id?: string | null;
      description?: string | null;
      severity?: string;
      action_taken?: string | null;
      resolved?: boolean;
      resolved_date?: string | null;
    },
  ) => {
    return apiClient.post(`/students/${studentId}/discipline-records`, data);
  },

  update: async (
    id: string,
    data: {
      incident_date?: string;
      incident_type?: string;
      school_id?: string | null;
      description?: string | null;
      severity?: string;
      action_taken?: string | null;
      resolved?: boolean;
      resolved_date?: string | null;
    },
  ) => {
    return apiClient.put(`/student-discipline-records/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/student-discipline-records/${id}`);
  },

  resolve: async (id: string) => {
    return apiClient.post(`/student-discipline-records/${id}/resolve`);
  },
};

// Student Admissions API
export const studentAdmissionsApi = {
  list: async (params?: {
    organization_id?: string;
    student_id?: string;
    academic_year_id?: string;
    class_id?: string;
    class_academic_year_id?: string;
    enrollment_status?: string;
    is_boarder?: boolean;
    residency_type_id?: string;
    orig_province?: string;
    search?: string;
    school_id?: string;
    page?: number;
    per_page?: number;
  }) => {
    return apiClient.get('/student-admissions', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/student-admissions/${id}`);
  },

  create: async (data: {
    student_id: string;
    organization_id?: string | null;
    school_id?: string | null;
    academic_year_id?: string | null;
    class_id?: string | null;
    class_academic_year_id?: string | null;
    residency_type_id?: string | null;
    room_id?: string | null;
    admission_year?: string | null;
    admission_date?: string;
    enrollment_status?: string;
    enrollment_type?: string | null;
    shift?: string | null;
    is_boarder?: boolean;
    fee_status?: string | null;
    placement_notes?: string | null;
  }) => {
    return apiClient.post('/student-admissions', data);
  },

  update: async (
    id: string,
    data: {
      student_id?: string;
      school_id?: string | null;
      academic_year_id?: string | null;
      class_id?: string | null;
      class_academic_year_id?: string | null;
      residency_type_id?: string | null;
      room_id?: string | null;
      admission_year?: string | null;
      admission_date?: string;
      enrollment_status?: string;
      enrollment_type?: string | null;
      shift?: string | null;
      is_boarder?: boolean;
      fee_status?: string | null;
      placement_notes?: string | null;
    },
  ) => {
    return apiClient.put(`/student-admissions/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/student-admissions/${id}`);
  },

  stats: async (params?: { organization_id?: string }) => {
    return apiClient.get('/student-admissions/stats', params);
  },

  report: async (params?: {
    organization_id?: string;
    school_id?: string;
    academic_year_id?: string;
    class_id?: string;
    class_academic_year_id?: string;
    enrollment_status?: string;
    admission_presence?: 'with_admission' | 'without_admission';
    residency_type_id?: string;
    is_boarder?: boolean;
    from_date?: string;
    to_date?: string;
    search?: string;
    page?: number;
    per_page?: number;
  }) => {
    return apiClient.get('/student-admissions/report', params);
  },

  export: async (params: {
    format: 'pdf' | 'xlsx';
    academic_year_id?: string;
    class_id?: string;
    class_academic_year_id?: string;
    enrollment_status?: string;
    residency_type_id?: string;
    is_boarder?: boolean;
    from_date?: string;
    to_date?: string;
    calendar_preference?: string;
    language?: string;
  }) => {
    return apiClient.post('/student-admissions/export', params);
  },

  bulkDeactivate: async (data: { admission_ids: string[] }) => {
    return apiClient.post('/student-admissions/bulk-deactivate', data);
  },

  bulkStatus: async (data: {
    admission_ids: string[];
    enrollment_status:
      'pending' | 'admitted' | 'active' | 'inactive' | 'suspended' | 'withdrawn' | 'graduated';
  }) => {
    return apiClient.post('/student-admissions/bulk-status', data);
  },

  bulkAssignPlacement: async (data: {
    student_ids?: string[];
    admission_ids?: string[];
    class_academic_year_id: string;
    is_boarder: boolean;
    residency_type_id?: string | null;
    room_id?: string | null;
    enrollment_status?:
      'pending' | 'admitted' | 'active' | 'inactive' | 'suspended' | 'withdrawn' | 'graduated';
    shift?: string | null;
    placement_notes?: string | null;
    only_without_class?: boolean;
  }) => {
    return apiClient.post<{
      message: string;
      updated_count: number;
      skipped_count: number;
      errors: Array<{
        student_id?: string;
        admission_id?: string;
        reason: string;
        message?: string;
      }>;
      total_candidates: number;
    }>('/student-admissions/bulk-assign-placement', data);
  },

  bulkDeactivateByStudentIds: async (data: {
    student_ids: string[];
    class_id: string;
    academic_year_id: string;
  }) => {
    return apiClient.post('/student-admissions/bulk-deactivate-by-student-ids', data);
  },
};

// Teacher Subject Assignments API
export const teacherSubjectAssignmentsApi = {
  list: async (params?: {
    organization_id?: string;
    teacher_id?: string;
    academic_year_id?: string;
    page?: number;
    per_page?: number;
  }) => {
    return apiClient.get('/teacher-subject-assignments', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/teacher-subject-assignments/${id}`);
  },

  create: async (data: {
    teacher_id: string;
    class_academic_year_id: string;
    subject_id: string;
    schedule_slot_ids: string[];
    school_id?: string | null;
    academic_year_id?: string | null;
    organization_id?: string;
    is_active?: boolean;
    notes?: string | null;
  }) => {
    return apiClient.post('/teacher-subject-assignments', data);
  },

  update: async (
    id: string,
    data: {
      schedule_slot_ids?: string[];
      is_active?: boolean;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/teacher-subject-assignments/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/teacher-subject-assignments/${id}`);
  },
};

// Schedule Slots API
export const scheduleSlotsApi = {
  list: async (params?: { organization_id?: string; academic_year_id?: string }) => {
    return apiClient.get('/schedule-slots', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/schedule-slots/${id}`);
  },

  create: async (data: {
    name: string;
    code: string;
    start_time: string;
    end_time: string;
    days_of_week?: (
      'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'
    )[];
    default_duration_minutes?: number;
    academic_year_id?: string | null;
    school_id?: string | null;
    sort_order?: number;
    is_active?: boolean;
    description?: string | null;
    organization_id?: string | null;
  }) => {
    return apiClient.post('/schedule-slots', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      code?: string;
      start_time?: string;
      end_time?: string;
      days_of_week?: (
        'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'
      )[];
      default_duration_minutes?: number;
      academic_year_id?: string | null;
      school_id?: string | null;
      sort_order?: number;
      is_active?: boolean;
      description?: string | null;
      organization_id?: string | null;
    },
  ) => {
    return apiClient.put(`/schedule-slots/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/schedule-slots/${id}`);
  },
};

// Timetables API
export const timetablesApi = {
  list: async (params?: { organization_id?: string; academic_year_id?: string }) => {
    return apiClient.get('/timetables', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/timetables/${id}`);
  },

  create: async (data: {
    name: string;
    timetable_type?: string;
    description?: string | null;
    organization_id?: string | null;
    academic_year_id?: string | null;
    school_id?: string | null;
    is_active?: boolean;
    entries: Array<{
      class_academic_year_id: string;
      subject_id: string;
      teacher_id: string;
      schedule_slot_id: string;
      day_name:
        | 'monday'
        | 'tuesday'
        | 'wednesday'
        | 'thursday'
        | 'friday'
        | 'saturday'
        | 'sunday'
        | 'all_year';
      period_order: number;
    }>;
  }) => {
    return apiClient.post('/timetables', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      timetable_type?: string;
      description?: string | null;
      academic_year_id?: string | null;
      school_id?: string | null;
      is_active?: boolean;
      organization_id?: string | null;
    },
  ) => {
    return apiClient.put(`/timetables/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/timetables/${id}`);
  },

  entries: async (id: string) => {
    return apiClient.get(`/timetables/${id}/entries`);
  },
};

// Teacher Timetable Preferences API
export const teacherTimetablePreferencesApi = {
  list: async (params?: {
    organization_id?: string;
    teacher_id?: string;
    academic_year_id?: string;
  }) => {
    return apiClient.get('/teacher-timetable-preferences', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/teacher-timetable-preferences/${id}`);
  },

  create: async (data: {
    teacher_id: string;
    schedule_slot_ids: string[];
    organization_id?: string | null;
    academic_year_id?: string | null;
    is_active?: boolean;
    notes?: string | null;
  }) => {
    return apiClient.post('/teacher-timetable-preferences', data);
  },

  update: async (
    id: string,
    data: {
      schedule_slot_ids?: string[];
      is_active?: boolean;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/teacher-timetable-preferences/${id}`, data);
  },

  upsert: async (data: {
    teacher_id: string;
    schedule_slot_ids: string[];
    organization_id?: string | null;
    academic_year_id?: string | null;
    is_active?: boolean;
    notes?: string | null;
  }) => {
    return apiClient.post('/teacher-timetable-preferences/upsert', data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/teacher-timetable-preferences/${id}`);
  },
};

// Subjects API
export const subjectsApi = {
  list: async (params?: {
    organization_id?: string;
    page?: number;
    per_page?: number;
    /** When true, return the full school catalog and ignore page/per_page. */
    all?: boolean;
    search?: string;
  }) => {
    return apiClient.get('/subjects', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/subjects/${id}`);
  },

  create: async (data: {
    name: string;
    code: string;
    description?: string | null;
    is_active?: boolean;
    organization_id?: string | null;
  }) => {
    return apiClient.post('/subjects', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      code?: string;
      description?: string | null;
      is_active?: boolean;
      organization_id?: string | null;
    },
  ) => {
    return apiClient.put(`/subjects/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/subjects/${id}`);
  },
};

// Class Subject Templates API
export const classSubjectTemplatesApi = {
  list: async (params?: { class_id?: string; organization_id?: string }) => {
    return apiClient.get('/class-subject-templates', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/class-subject-templates/${id}`);
  },

  create: async (data: {
    class_id: string;
    subject_id: string;
    organization_id?: string | null;
    is_required?: boolean;
    credits?: number | null;
    hours_per_week?: number | null;
  }) => {
    return apiClient.post('/class-subject-templates', data);
  },

  update: async (
    id: string,
    data: {
      is_required?: boolean;
      credits?: number | null;
      hours_per_week?: number | null;
    },
  ) => {
    return apiClient.put(`/class-subject-templates/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/class-subject-templates/${id}`);
  },
};

// Class Subjects API
export const classSubjectsApi = {
  list: async (params?: {
    class_academic_year_id?: string;
    subject_id?: string;
    organization_id?: string;
  }) => {
    return apiClient.get('/class-subjects', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/class-subjects/${id}`);
  },

  create: async (data: {
    class_subject_template_id?: string | null;
    class_academic_year_id: string;
    subject_id: string;
    organization_id?: string | null;
    teacher_id?: string | null;
    room_id?: string | null;
    credits?: number | null;
    hours_per_week?: number | null;
    is_required?: boolean;
    notes?: string | null;
  }) => {
    return apiClient.post('/class-subjects', data);
  },

  update: async (
    id: string,
    data: {
      teacher_id?: string | null;
      room_id?: string | null;
      credits?: number | null;
      hours_per_week?: number | null;
      is_required?: boolean;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/class-subjects/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/class-subjects/${id}`);
  },
};

// Attendance Sessions API
export const attendanceSessionsApi = {
  list: async (params?: {
    class_id?: string;
    method?: string;
    status?: string;
    date_from?: string;
    date_to?: string;
    school_id?: string;
    page?: number;
    per_page?: number;
  }) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsList, { params });
    }
    return apiClient.get('/attendance-sessions', params);
  },

  get: async (id: string) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsGet, { id });
    }
    return apiClient.get(`/attendance-sessions/${id}`);
  },

  create: async (data: any) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsCreate, { data });
    }
    return apiClient.post('/attendance-sessions', data);
  },

  update: async (id: string, data: any) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsUpdate, { id, data });
    }
    return apiClient.put(`/attendance-sessions/${id}`, data);
  },

  delete: async (id: string) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsDelete, { id });
    }
    return apiClient.delete(`/attendance-sessions/${id}`);
  },

  markRecords: async (id: string, data: any) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsMarkRecords, { id, data });
    }
    return apiClient.post(`/attendance-sessions/${id}/records`, data);
  },

  scan: async (id: string, data: any) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsScan, { id, data });
    }
    return apiClient.post(`/attendance-sessions/${id}/scan`, data);
  },

  combinedScan: async (data: { code: string; status?: string; note?: string }) =>
    apiClient.post<{
      code: string;
      name: string;
      father_name?: string | null;
      admission_no?: string | null;
      marks: Array<{
        kind: 'class' | 'course';
        session_id: string;
        record_id: string;
        session_label?: string | null;
        session_date: string;
        target: string;
        student_name?: string | null;
        status: string;
      }>;
    }>('/attendance/combined-scan', data),

  scanFeed: async (id: string, params?: { limit?: number }) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsScanFeed, { id, params });
    }
    return apiClient.get(`/attendance-sessions/${id}/scans`, params);
  },

  roster: async (params: {
    class_id?: string;
    class_ids?: string[];
    academic_year_id?: string;
    is_boarder?: boolean;
  }) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsRoster, { params });
    }
    return apiClient.get('/attendance-sessions/roster', params);
  },
  close: async (id: string) => {
    if (shouldUseLocal()) {
      return await desktopInvoke(DESKTOP_IPC_CHANNELS.attendanceSessionsClose, { id });
    }
    return apiClient.post(`/attendance-sessions/${id}/close`);
  },
  report: async (params?: {
    organization_id?: string;
    student_id?: string;
    class_id?: string;
    class_ids?: string[];
    school_id?: string;
    academic_year_id?: string;
    date_from?: string;
    date_to?: string;
    status?: string;
    student_type?: 'boarders' | 'day_scholars' | 'all';
    page?: number;
    per_page?: number;
    attendance_session_id?: string;
  }) => {
    return apiClient.get('/attendance-sessions/report', params);
  },
  totalsReport: async (params?: {
    organization_id?: string;
    class_id?: string;
    class_ids?: string[];
    school_id?: string;
    academic_year_id?: string;
    date_from?: string;
    date_to?: string;
    status?: string;
    student_id?: string;
    student_type?: 'boarders' | 'day_scholars' | 'all';
    attendance_session_id?: string;
    sessions_limit?: number;
    student_breakdown_page?: number;
    student_breakdown_per_page?: number;
  }) => {
    return apiClient.get('/attendance-sessions/totals-report', params);
  },
  generateReport: async (params: {
    report_type: 'pdf' | 'excel';
    report_variant: 'daily' | 'totals' | 'room_wise' | 'class_wise';
    branding_id?: string;
    calendar_preference?: 'gregorian' | 'jalali' | 'qamari';
    language?: 'en' | 'ps' | 'fa' | 'ar';
    student_id?: string;
    class_id?: string;
    class_ids?: string[];
    school_id?: string;
    status?: 'present' | 'absent' | 'late' | 'excused' | 'sick' | 'leave';
    student_type?: 'boarders' | 'day_scholars' | 'all';
    date_from?: string;
    date_to?: string;
    academic_year_id?: string;
  }) => {
    return apiClient.post('/attendance-sessions/generate-report', params);
  },
};

// Library Categories API
export const libraryCategoriesApi = {
  list: async (params?: { organization_id?: string }) => {
    return apiClient.get('/library-categories', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/library-categories/${id}`);
  },

  create: async (data: {
    name: string;
    code?: string | null;
    description?: string | null;
    is_active?: boolean;
    display_order?: number;
    organization_id?: string | null;
  }) => {
    return apiClient.post('/library-categories', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      code?: string | null;
      description?: string | null;
      is_active?: boolean;
      display_order?: number;
    },
  ) => {
    return apiClient.put(`/library-categories/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/library-categories/${id}`);
  },
};

// Asset Categories API
export const assetCategoriesApi = {
  list: async (params?: { organization_id?: string }) => {
    return apiClient.get('/asset-categories', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/asset-categories/${id}`);
  },

  create: async (data: {
    name: string;
    code?: string | null;
    description?: string | null;
    is_active?: boolean;
    display_order?: number;
    organization_id?: string | null;
  }) => {
    return apiClient.post('/asset-categories', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      code?: string | null;
      description?: string | null;
      is_active?: boolean;
      display_order?: number;
    },
  ) => {
    return apiClient.put(`/asset-categories/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/asset-categories/${id}`);
  },
};

// Library Books API
export const libraryBooksApi = {
  list: async (params?: {
    search?: string;
    page?: number;
    per_page?: number;
    organization_id?: string;
  }) => {
    return apiClient.get('/library-books', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/library-books/${id}`);
  },

  nextNumber: async () => {
    return apiClient.get<{ book_number: string }>('/library-books/next-number');
  },

  create: async (data: {
    title: string;
    author?: string | null;
    isbn?: string | null;
    book_number?: string | null;
    category?: string | null;
    category_id?: string | null;
    volume?: string | null;
    description?: string | null;
    price?: number;
    default_loan_days?: number;
    initial_copies?: number;
  }) => {
    return apiClient.post('/library-books', data);
  },

  update: async (
    id: string,
    data: {
      title?: string;
      author?: string | null;
      isbn?: string | null;
      book_number?: string | null;
      category?: string | null;
      category_id?: string | null;
      volume?: string | null;
      description?: string | null;
      price?: number;
      default_loan_days?: number;
    },
  ) => {
    return apiClient.put(`/library-books/${id}`, data);
  },

  remove: async (id: string) => {
    return apiClient.delete(`/library-books/${id}`);
  },
};

// Library Copies API
export const libraryCopiesApi = {
  create: async (data: {
    book_id: string;
    copy_code?: string | null;
    status?: string;
    acquired_at?: string | null;
  }) => {
    return apiClient.post('/library-copies', data);
  },

  update: async (
    id: string,
    data: {
      copy_code?: string | null;
      status?: string;
      acquired_at?: string | null;
    },
  ) => {
    return apiClient.put(`/library-copies/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/library-copies/${id}`);
  },
};

// Library Loans API
export const libraryLoansApi = {
  list: async (params?: { open_only?: boolean; due_before?: string }) => {
    return apiClient.get('/library-loans', params);
  },

  create: async (data: {
    book_id: string;
    book_copy_id: string;
    student_id?: string | null;
    staff_id?: string | null;
    course_student_id?: string | null;
    serial_number?: string | null;
    loan_date: string;
    due_date?: string | null;
    deposit_amount?: number;
    fee_retained?: number;
    notes?: string | null;
  }) => {
    return apiClient.post('/library-loans', data);
  },

  createGroup: async (data: {
    borrower_type: 'student' | 'staff' | 'course_student';
    student_id?: string | null;
    staff_id?: string | null;
    course_student_id?: string | null;
    loan_date: string;
    due_date?: string | null;
    currency_id?: string | null;
    notes?: string | null;
    books: Array<{
      book_id: string;
      book_copy_id: string;
      serial_number?: string | null;
      deposit_amount?: number;
    }>;
  }) => {
    return apiClient.post('/library-loans/groups', data);
  },

  updateGroup: async (
    id: string,
    data: {
      borrower_type: 'student' | 'staff' | 'course_student';
      student_id?: string | null;
      staff_id?: string | null;
      course_student_id?: string | null;
      loan_date: string;
      due_date?: string | null;
      currency_id?: string | null;
      notes?: string | null;
      books: Array<{
        id?: string | null;
        book_id: string;
        book_copy_id: string;
        serial_number?: string | null;
        deposit_amount?: number;
      }>;
    },
  ) => {
    return apiClient.put(`/library-loans/groups/${id}`, data);
  },

  update: async (
    id: string,
    data: {
      student_id?: string | null;
      staff_id?: string | null;
      course_student_id?: string | null;
      serial_number?: string | null;
      loan_date: string;
      due_date?: string | null;
      deposit_amount?: number;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/library-loans/${id}`, data);
  },

  remove: async (id: string) => {
    return apiClient.delete(`/library-loans/${id}`);
  },

  returnCopy: async (
    id: string,
    data?: {
      returned_at?: string | null;
      fee_retained?: number;
      refunded?: boolean;
      notes?: string | null;
    },
  ) => {
    return apiClient.post(`/library-loans/${id}/return`, data || {});
  },

  dueSoon: async (params?: { days?: number }) => {
    return apiClient.get('/library-loans/due-soon', params);
  },
};

// Leave Requests API
export const leaveRequestsApi = {
  list: async (params?: {
    student_id?: string;
    class_id?: string;
    school_id?: string;
    status?: string;
    month?: number;
    year?: number;
    date_from?: string;
    date_to?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/leave-requests', params),

  get: async (id: string) => apiClient.get(`/leave-requests/${id}`),

  create: async (data: any) => apiClient.post('/leave-requests', data),

  update: async (id: string, data: any) => apiClient.put(`/leave-requests/${id}`, data),

  approve: async (id: string, data?: { approval_note?: string | null }) =>
    apiClient.post(`/leave-requests/${id}/approve`, data || {}),

  reject: async (id: string, data?: { approval_note?: string | null }) =>
    apiClient.post(`/leave-requests/${id}/reject`, data || {}),

  printData: async (
    id: string,
    data?: {
      calendar_preference?: 'gregorian' | 'jalali' | 'qamari';
      language?: 'en' | 'ps' | 'fa' | 'ar';
      labels?: Record<string, string>;
    },
  ) =>
    apiClient.requestFile(`/leave-requests/${id}/print`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
    }),

  scan: async (token: string) => apiClient.get(`/leave-requests/scan/${token}`),

  generateReport: async (params: {
    report_type: 'pdf' | 'excel';
    report_variant: 'all' | 'pending' | 'approved' | 'rejected' | 'daily';
    branding_id?: string;
    calendar_preference?: 'gregorian' | 'jalali' | 'qamari';
    language?: 'en' | 'ps' | 'fa' | 'ar';
    student_id?: string;
    class_id?: string;
    school_id?: string;
    status?: 'pending' | 'approved' | 'rejected' | 'cancelled';
    date_from?: string;
    date_to?: string;
  }) => {
    return apiClient.post('/leave-requests/generate-report', params);
  },
};
// Short-term courses API
export const shortTermCoursesApi = {
  list: async (params?: {
    organization_id?: string;
    status?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/short-term-courses', params),
  get: async (id: string) => apiClient.get(`/short-term-courses/${id}`),
  create: async (data: any) => apiClient.post('/short-term-courses', data),
  update: async (id: string, data: any) => apiClient.put(`/short-term-courses/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/short-term-courses/${id}`),
  close: async (id: string) => apiClient.post(`/short-term-courses/${id}/close`),
  reopen: async (id: string) => apiClient.post(`/short-term-courses/${id}/reopen`),
  stats: async (id: string) => apiClient.get(`/short-term-courses/${id}/stats`),
};

// Course students API — callers: useCourseStudents. Existing client.
// User: "Implement the plan as specified... Don't stop until you have completed all the to-dos."
export const courseStudentsApi = {
  list: async (params?: {
    organization_id?: string;
    course_id?: string;
    status?: string;
    completion_status?: string;
    residency_type_id?: string;
    year?: number | string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/course-students', params),
  get: async (id: string) => apiClient.get(`/course-students/${id}`),
  create: async (data: any) => apiClient.post('/course-students', data),
  update: async (id: string, data: any) => apiClient.put(`/course-students/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/course-students/${id}`),
  enrollFromMain: async (data: any) => apiClient.post('/course-students/enroll-from-main', data),
  copyToMain: async (id: string, data: any) =>
    apiClient.post(`/course-students/${id}/copy-to-main`, data),
  markCompleted: async (id: string) => apiClient.post(`/course-students/${id}/complete`),
  markDropped: async (id: string) => apiClient.post(`/course-students/${id}/drop`),
  issueCertificate: async (id: string) =>
    apiClient.post(`/course-students/${id}/issue-certificate`),
  enrollToNewCourse: async (
    id: string,
    data: {
      course_id: string;
      registration_date?: string;
      fee_paid?: boolean;
      fee_amount?: number;
    },
  ) => apiClient.post(`/course-students/${id}/enroll-to-new-course`, data),
};

export const courseStudentDocumentsApi = {
  list: async (courseStudentId: string) =>
    apiClient.get(`/course-students/${courseStudentId}/documents`),

  create: async (
    courseStudentId: string,
    file: File,
    documentType: string,
    description?: string | null,
  ) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('document_type', documentType);
    if (description) {
      formData.append('description', description);
    }
    return apiClient.post(`/course-students/${courseStudentId}/documents`, formData, {
      headers: {},
    });
  },

  delete: async (id: string) => apiClient.delete(`/course-student-documents/${id}`),

  downloadUrl: (id: string) => `/api/course-student-documents/${id}/download`,
};

// Course student discipline records API
export const courseStudentDisciplineRecordsApi = {
  list: async (courseStudentId: string) =>
    apiClient.get(`/course-students/${courseStudentId}/discipline-records`),
  create: async (courseStudentId: string, data: any) =>
    apiClient.post(`/course-students/${courseStudentId}/discipline-records`, data),
  update: async (id: string, data: any) =>
    apiClient.put(`/course-student-discipline-records/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/course-student-discipline-records/${id}`),
  resolve: async (id: string) => apiClient.post(`/course-student-discipline-records/${id}/resolve`),
};

// Course Attendance Groups API
export const courseAttendanceGroupsApi = {
  list: async (params: { course_id: string }) => apiClient.get('/course-attendance-groups', params),

  create: async (data: {
    course_id: string;
    name: string;
    description?: string | null;
    student_ids: string[];
  }) => apiClient.post('/course-attendance-groups', data),

  update: async (
    id: string,
    data: {
      name?: string;
      description?: string | null;
      is_active?: boolean;
      student_ids?: string[];
    },
  ) => apiClient.put(`/course-attendance-groups/${id}`, data),

  delete: async (id: string) => apiClient.delete(`/course-attendance-groups/${id}`),
};

// Course Attendance Sessions API
export const courseAttendanceSessionsApi = {
  list: async (params?: {
    course_id?: string;
    method?: string;
    status?: string;
    date_from?: string;
    date_to?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/course-attendance-sessions', params),

  get: async (id: string) => apiClient.get(`/course-attendance-sessions/${id}`),

  create: async (data: {
    course_id: string;
    course_ids?: string[];
    attendance_group_id?: string | null;
    session_date: string;
    session_title?: string | null;
    method?: string;
    remarks?: string | null;
  }) => apiClient.post('/course-attendance-sessions', data),

  update: async (
    id: string,
    data: {
      session_date?: string;
      session_title?: string | null;
      method?: string;
      remarks?: string | null;
      course_id?: string;
      course_ids?: string[];
      attendance_group_id?: string | null;
    },
  ) => apiClient.put(`/course-attendance-sessions/${id}`, data),

  delete: async (id: string) => apiClient.delete(`/course-attendance-sessions/${id}`),

  roster: async (params: { course_id?: string; session_id?: string; attendance_group_id?: string }) =>
    apiClient.get('/course-attendance-sessions/roster', params),

  markRecords: async (
    id: string,
    data: {
      records: Array<{
        course_student_id: string;
        status: 'present' | 'absent' | 'late' | 'excused' | 'sick' | 'leave';
        note?: string | null;
      }>;
    },
  ) => apiClient.post(`/course-attendance-sessions/${id}/records`, data),

  scan: async (id: string, data: { code: string }) =>
    apiClient.post(`/course-attendance-sessions/${id}/scan`, data),

  scans: async (id: string, params?: { limit?: number }) =>
    apiClient.get(`/course-attendance-sessions/${id}/scans`, params),

  close: async (id: string) => apiClient.post(`/course-attendance-sessions/${id}/close`),

  sessionReport: async (sessionId: string) =>
    apiClient.get(`/course-attendance-sessions/${sessionId}/session-report`),

  report: async (params?: {
    course_id?: string;
    course_student_id?: string;
    completion_status?: 'enrolled' | 'completed' | 'dropped' | 'failed';
    date_from?: string;
    date_to?: string;
  }) => apiClient.get('/course-attendance-sessions/report', params),
};

// Course Documents API
export const courseDocumentsApi = {
  list: async (params?: {
    course_id?: string;
    course_student_id?: string;
    document_type?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/course-documents', params),

  get: async (id: string) => apiClient.get(`/course-documents/${id}`),

  create: async (data: FormData) => apiClient.post('/course-documents', data),

  delete: async (id: string) => apiClient.delete(`/course-documents/${id}`),

  download: async (id: string) =>
    apiClient.requestFile(`/course-documents/${id}/download`, { method: 'GET' }),
};

// Exam Documents API
export const examDocumentsApi = {
  list: async (params?: {
    exam_id?: string;
    exam_class_id?: string;
    exam_student_id?: string;
    document_type?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/exam-documents', params),

  get: async (id: string) => apiClient.get(`/exam-documents/${id}`),

  create: async (data: FormData) => apiClient.post('/exam-documents', data),

  delete: async (id: string) => apiClient.delete(`/exam-documents/${id}`),

  download: async (id: string) =>
    apiClient.requestFile(`/exam-documents/${id}/download`, { method: 'GET' }),
};

// Certificate Templates API
export const certificateTemplatesApi = {
  list: async (params?: { active_only?: boolean; type?: string; school_id?: string }) =>
    apiClient.get('/certificate-templates', params),

  get: async (id: string) => apiClient.get(`/certificate-templates/${id}`),

  create: async (data: FormData) => apiClient.post('/certificate-templates', data),

  update: async (id: string, data: FormData) => {
    // Laravel doesn't support PUT with FormData, use POST with _method
    data.append('_method', 'PUT');
    return apiClient.post(`/certificate-templates/${id}`, data);
  },

  delete: async (id: string) => apiClient.delete(`/certificate-templates/${id}`),

  setDefault: async (id: string) => apiClient.post(`/certificate-templates/${id}/set-default`),

  getBackgroundUrl: (id: string) => `${API_URL}/certificate-templates/${id}/background`,

  getBackgroundImage: async (endpoint: string) => {
    // Extract the path from the endpoint (remove /api prefix if present)
    const path = endpoint.startsWith('/api') ? endpoint.replace('/api', '') : endpoint;
    return apiClient.requestFile(path, { method: 'GET' });
  },

  generateCertificate: async (courseStudentId: string, data: { template_id: string }) =>
    apiClient.post(`/certificate-templates/generate/${courseStudentId}`, data),

  getCertificateData: async (courseStudentId: string) =>
    apiClient.get(`/certificate-templates/certificate-data/${courseStudentId}`),
};

// ID Card Templates API
export const idCardTemplatesApi = {
  list: async (params?: { active_only?: boolean; school_id?: string }) =>
    apiClient.get('/id-card-templates', params),

  get: async (id: string) => apiClient.get(`/id-card-templates/${id}`),

  create: async (data: FormData) => apiClient.post('/id-card-templates', data),

  update: async (id: string, data: FormData) => {
    // Laravel doesn't support PUT with FormData, use POST with _method
    data.append('_method', 'PUT');
    return apiClient.post(`/id-card-templates/${id}`, data);
  },

  delete: async (id: string) => apiClient.delete(`/id-card-templates/${id}`),

  setDefault: async (id: string) => apiClient.post(`/id-card-templates/${id}/set-default`),

  getBackgroundUrl: (id: string, side: 'front' | 'back') =>
    `${API_URL}/id-card-templates/${id}/background/${side}`,

  getBackgroundImage: async (id: string, side: 'front' | 'back') => {
    return apiClient.requestFile(`/id-card-templates/${id}/background/${side}`, { method: 'GET' });
  },
};

// Translations API
export const translationsApi = {
  get: async () =>
    apiClient.get<{
      en: Record<string, unknown>;
      ps: Record<string, unknown>;
      fa: Record<string, unknown>;
      ar: Record<string, unknown>;
    }>('/translations'),

  save: async (translations: {
    en: Record<string, unknown>;
    ps: Record<string, unknown>;
    fa: Record<string, unknown>;
    ar: Record<string, unknown>;
  }) => apiClient.post<{ message: string; languages: string[] }>('/translations', { translations }),

  saveChanges: async (changes: Array<{ key: string; lang: string; value: string }>) =>
    apiClient.post<{
      message: string;
      updated_files: string[];
      updated_keys_count: number;
      file_changes: Record<
        string,
        {
          file_name: string;
          language: string;
          keys_changed: number;
          changed_keys: string[];
        }
      >;
    }>('/translations/changes', { changes }),

  getChangedFiles: async () =>
    apiClient.get<{
      changed_files: Array<{
        file_name: string;
        language: string;
        keys_changed: number;
        changed_keys: string[];
        last_modified_at: string;
        modified_by: number | null;
        status?: string;
        built_at?: string;
      }>;
      pending_files?: Array<{
        file_name: string;
        language: string;
        keys_changed: number;
        changed_keys: string[];
        last_modified_at: string;
        modified_by: number | null;
        status?: string;
      }>;
      built_files?: Array<{
        file_name: string;
        language: string;
        keys_changed: number;
        changed_keys: string[];
        last_modified_at: string;
        built_at: string;
        status: string;
        modified_by: number | null;
      }>;
      total_files: number;
      total_keys_changed: number;
      total_built_files?: number;
    }>('/translations/changed-files'),

  markAsBuilt: async (fileNames?: string[], markAll?: boolean) =>
    apiClient.post<{
      message: string;
      updated_count: number;
    }>('/translations/mark-built', {
      file_names: fileNames,
      mark_all: markAll,
    }),
};
// Exam Types API
export const examTypesApi = {
  list: async (params?: { organization_id?: string; is_active?: boolean }) =>
    apiClient.get('/exam-types', params),
  get: async (id: string) => apiClient.get(`/exam-types/${id}`),
  create: async (data: {
    name: string;
    code?: string | null;
    description?: string | null;
    display_order?: number;
    is_active?: boolean;
  }) => apiClient.post('/exam-types', data),
  update: async (
    id: string,
    data: {
      name?: string;
      code?: string | null;
      description?: string | null;
      display_order?: number;
      is_active?: boolean;
    },
  ) => apiClient.put(`/exam-types/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/exam-types/${id}`),
};

// Exams API
export const examsApi = {
  list: async (params?: {
    organization_id?: string;
    academic_year_id?: string;
    status?: string;
  }) => {
    return apiClient.get('/exams', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/exams/${id}`);
  },

  create: async (data: {
    name: string;
    academic_year_id: string;
    exam_type_id?: string | null;
    description?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    status?: string;
  }) => {
    return apiClient.post('/exams', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      academic_year_id?: string;
      exam_type_id?: string | null;
      description?: string | null;
      start_date?: string | null;
      end_date?: string | null;
      status?: string;
    },
  ) => {
    return apiClient.put(`/exams/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exams/${id}`);
  },

  updateStatus: async (id: string, status: string) => {
    return apiClient.post(`/exams/${id}/status`, { status });
  },

  report: async (id: string) => {
    return apiClient.get(`/exams/${id}/report`);
  },

  summaryReport: async (id: string) => {
    return apiClient.get(`/exams/${id}/reports/summary`);
  },

  classReport: async (examId: string, classId: string) => {
    return apiClient.get(`/exams/${examId}/reports/classes/${classId}`);
  },

  studentReport: async (examId: string, studentId: string, language?: string) => {
    return apiClient.get(
      `/exams/${examId}/reports/students/${studentId}`,
      language ? { language } : undefined,
    );
  },

  exportStudentReportCardsPdf: async (
    examId: string,
    data: {
      exam_student_ids: string[];
      language?: string;
      calendar_preference?: string;
      branding_id?: string;
    },
  ) => {
    return apiClient.post<{ id: string; status: string; message?: string }>(
      `/exams/${examId}/reports/students/export/pdf`,
      data,
    );
  },

  combinedStudentReports: async (
    examId: string,
    params: {
      second_exam_id: string;
      exam_student_ids: string[];
      language?: string;
      calendar_preference?: string;
    },
  ) => {
    return apiClient.get<{ cards: unknown[] }>(
      `/exams/${examId}/reports/students/combined`,
      params,
    );
  },

  exportCombinedStudentReportCardsPdf: async (
    examId: string,
    data: {
      second_exam_id: string;
      exam_student_ids: string[];
      language?: string;
      calendar_preference?: string;
      branding_id?: string;
    },
  ) => {
    return apiClient.post<{ id: string; status: string; message?: string }>(
      `/exams/${examId}/reports/students/combined/export/pdf`,
      data,
    );
  },

  enrollmentStats: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/enrollment-stats`);
  },

  marksProgress: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/marks-progress`);
  },

  enrollAll: async (examId: string) => {
    return apiClient.post(`/exams/${examId}/enroll-all`, {});
  },

  // Exam Numbers
  studentsWithNumbers: async (examId: string, params?: { exam_class_id?: string }) => {
    return apiClient.get(`/exams/${examId}/students-with-numbers`, params);
  },

  rollNumberStartFrom: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/roll-numbers/start-from`);
  },

  previewRollNumberAssignment: async (
    examId: string,
    data: {
      exam_class_id?: string;
      start_from: string;
      scope: 'exam' | 'class';
      override_existing?: boolean;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/roll-numbers/preview-auto-assign`, data);
  },

  confirmRollNumberAssignment: async (
    examId: string,
    data: {
      items: Array<{ exam_student_id: string; new_roll_number: string }>;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/roll-numbers/confirm-auto-assign`, data);
  },

  updateRollNumber: async (
    examId: string,
    examStudentId: string,
    data: {
      exam_roll_number: string | null;
    },
  ) => {
    return apiClient.patch(`/exams/${examId}/students/${examStudentId}/roll-number`, data);
  },

  secretNumberStartFrom: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/secret-numbers/start-from`);
  },

  previewSecretNumberAssignment: async (
    examId: string,
    data: {
      exam_class_id?: string;
      start_from: string;
      scope: 'exam' | 'class';
      override_existing?: boolean;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/secret-numbers/preview-auto-assign`, data);
  },

  confirmSecretNumberAssignment: async (
    examId: string,
    data: {
      items: Array<{ exam_student_id: string; new_secret_number: string }>;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/secret-numbers/confirm-auto-assign`, data);
  },

  updateSecretNumber: async (
    examId: string,
    examStudentId: string,
    data: {
      exam_secret_number: string | null;
    },
  ) => {
    return apiClient.patch(`/exams/${examId}/students/${examStudentId}/secret-number`, data);
  },

  lookupBySecretNumber: async (examId: string, secretNumber: string) => {
    return apiClient.get(`/exams/${examId}/secret-numbers/lookup`, { secret_number: secretNumber });
  },

  rollNumberReport: async (examId: string, params?: { exam_class_id?: string }) => {
    return apiClient.get(`/exams/${examId}/reports/roll-numbers`, params);
  },

  rollSlipsHtml: async (examId: string, params?: { exam_class_id?: string; preview?: boolean }) => {
    return apiClient.get(`/exams/${examId}/reports/roll-slips`, params);
  },

  rollSlipsPdf: async (examId: string, params?: { exam_class_id?: string }) => {
    return apiClient.requestFile(`/exams/${examId}/reports/roll-slips`, {
      method: 'GET',
      params: { ...params, format: 'pdf' },
    });
  },

  secretLabelsHtml: async (
    examId: string,
    params?: { exam_class_id?: string; subject_id?: string; preview?: boolean; layout?: string },
  ) => {
    return apiClient.get(`/exams/${examId}/reports/secret-labels`, params);
  },

  secretLabelsPdf: async (
    examId: string,
    params?: { exam_class_id?: string; subject_id?: string; layout?: string },
  ) => {
    return apiClient.requestFile(`/exams/${examId}/reports/secret-labels`, {
      method: 'GET',
      params: { ...params, format: 'pdf' },
    });
  },

  // New Report Methods
  consolidatedClassReport: async (
    examId: string,
    classId: string,
    params?: {
      page?: number;
      per_page?: number;
    },
  ) => {
    return apiClient.get(`/exams/${examId}/reports/classes/${classId}/consolidated`, params);
  },

  classSubjectMarkSheet: async (
    examId: string,
    classId: string,
    subjectId: string,
    params?: {
      sort_by?: 'roll' | 'marks' | 'father_name';
      sort_order?: 'asc' | 'desc';
      show_secret_number?: boolean;
      show_rank?: boolean;
      page?: number;
      per_page?: number;
    },
  ) => {
    return apiClient.get(
      `/exams/${examId}/reports/classes/${classId}/subjects/${subjectId}`,
      params,
    );
  },
};

// Exam absence → mark penalty (per-exam settings + absences)
export const examAbsencePenaltyApi = {
  getSettings: async (examId: string) => {
    return apiClient.get<{
      id: string;
      exam_id: string;
      organization_id: string;
      school_id: string;
      is_enabled: boolean;
      exam_class_ids: string[];
      bands: Array<{
        id: string;
        min_absences: number;
        max_absences: number | null;
        marks_per_absence: number;
        sort_order: number;
      }>;
    }>('/exam-absence-penalty/settings', { exam_id: examId });
  },

  updateSettings: async (data: {
    exam_id: string;
    is_enabled: boolean;
    exam_class_ids: string[];
    bands: Array<{
      min_absences: number;
      max_absences: number | null;
      marks_per_absence: number;
    }>;
  }) => {
    return apiClient.put('/exam-absence-penalty/settings', data);
  },

  listAbsences: async (params: { exam_id: string; exam_class_id?: string }) => {
    return apiClient.get<{
      exam_id: string;
      exam_class_id: string | null;
      rows: Array<{
        student_admission_id: string;
        student_id: string;
        student_name: string | null;
        father_name: string | null;
        admission_no: string | null;
        exam_class_id: string | null;
        absence_count: number;
      }>;
    }>('/exam-absence-penalty/absences', params);
  },

  upsertAbsences: async (data: {
    exam_id: string;
    rows: Array<{ student_admission_id: string; absence_count: number }>;
  }) => {
    return apiClient.put('/exam-absence-penalty/absences', data);
  },

  downloadAbsencesTemplate: async (params: { exam_id: string; exam_class_id?: string }) => {
    return apiClient.requestFile('/exam-absence-penalty/absences/template', {
      method: 'GET',
      params,
    });
  },

  importAbsences: async (examId: string, file: File) => {
    const formData = new FormData();
    formData.append('exam_id', examId);
    formData.append('file', file);
    return apiClient.post<{
      exam_id: string;
      updated: number;
      rows: Array<{ student_admission_id: string; absence_count: number }>;
    }>('/exam-absence-penalty/absences/import', formData, {
      headers: {},
    });
  },

  copy: async (data: {
    source_exam_id: string;
    target_exam_id: string;
    copy_exam_classes?: boolean;
  }) => {
    return apiClient.post<{
      exam_id: string;
      is_enabled: boolean;
      exam_class_ids: string[];
      bands_copied: number;
      classes_copied: number;
    }>('/exam-absence-penalty/copy', data);
  },
};

// Exam Seating Maps API
export const examSeatingApi = {
  list: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/seating-maps`);
  },

  get: async (examId: string, mapId: string) => {
    return apiClient.get(`/exams/${examId}/seating-maps/${mapId}`);
  },

  create: async (
    examId: string,
    data: {
      name: string;
      rows: number;
      columns: number;
      start_seat_number?: number;
      room_id?: string | null;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/seating-maps`, data);
  },

  update: async (
    examId: string,
    mapId: string,
    data: {
      name?: string;
      rows?: number;
      columns?: number;
      start_seat_number?: number;
      room_id?: string | null;
    },
  ) => {
    return apiClient.put(`/exams/${examId}/seating-maps/${mapId}`, data);
  },

  delete: async (examId: string, mapId: string) => {
    return apiClient.delete(`/exams/${examId}/seating-maps/${mapId}`);
  },

  syncAssignments: async (
    examId: string,
    mapId: string,
    data: {
      revision: number;
      assignments: Array<{
        row_number: number;
        column_number: number;
        exam_student_id?: string | null;
        is_locked?: boolean;
        is_disabled?: boolean;
      }>;
    },
  ) => {
    return apiClient.put(`/exams/${examId}/seating-maps/${mapId}/assignments`, data);
  },

  syncClassColors: async (
    examId: string,
    mapId: string,
    data: {
      class_colors: Array<{
        exam_class_id: string;
        color_hex: string;
      }>;
    },
  ) => {
    return apiClient.put(`/exams/${examId}/seating-maps/${mapId}/class-colors`, data);
  },

  syncMapClasses: async (
    examId: string,
    mapId: string,
    data: {
      exam_class_ids: string[];
    },
  ) => {
    return apiClient.put(`/exams/${examId}/seating-maps/${mapId}/classes`, data);
  },

  solve: async (
    examId: string,
    mapId: string,
    data: {
      revision: number;
      input_checksum: string;
      strict_mode?: boolean;
      seed?: number;
      strategy?: 'default' | 'zigzag';
    },
  ) => {
    return apiClient.post(`/exams/${examId}/seating-maps/${mapId}/solve`, data);
  },

  getSolveStatus: async (examId: string, mapId: string) => {
    return apiClient.get(`/exams/${examId}/seating-maps/${mapId}/solve-status`);
  },

  finalize: async (examId: string, mapId: string, data: { revision: number }) => {
    return apiClient.post(`/exams/${examId}/seating-maps/${mapId}/finalize`, data);
  },

  reopen: async (examId: string, mapId: string) => {
    return apiClient.post(`/exams/${examId}/seating-maps/${mapId}/reopen`, {});
  },

  duplicate: async (examId: string, mapId: string) => {
    return apiClient.post(`/exams/${examId}/seating-maps/${mapId}/duplicate`, {});
  },

  getReportData: async (examId: string, mapId: string) => {
    return apiClient.get(`/exams/${examId}/seating-maps/${mapId}/report-data`);
  },

  previewMapRollNumbers: async (examId: string, mapId: string) => {
    return apiClient.post(`/exams/${examId}/seating-maps/${mapId}/roll-numbers/preview`, {});
  },

  confirmMapRollNumbers: async (
    examId: string,
    mapId: string,
    data: {
      revision: number;
      input_checksum: string;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/seating-maps/${mapId}/roll-numbers/confirm`, data);
  },
};

// Exam Classes API
export const examClassesApi = {
  list: async (params?: { exam_id?: string }) => {
    return apiClient.get('/exam-classes', params);
  },

  create: async (data: { exam_id: string; class_academic_year_id: string }) => {
    return apiClient.post('/exam-classes', data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exam-classes/${id}`);
  },
};

// Exam Times (Timetable) API
export const examTimesApi = {
  list: async (
    examId: string,
    params?: {
      exam_class_id?: string;
      date?: string;
      room_id?: string;
    },
  ) => {
    return apiClient.get(`/exams/${examId}/times`, params);
  },

  create: async (
    examId: string,
    data: {
      exam_class_id: string;
      exam_subject_id?: string;
      class_subject_id?: string;
      date: string;
      start_time: string;
      end_time: string;
      room_id?: string | null;
      invigilator_id?: string | null;
      notes?: string | null;
      sort_order?: number;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/times`, data);
  },

  bulkReplace: async (
    examId: string,
    data: {
      times: Array<{
        exam_class_id: string;
        exam_subject_id: string;
        date: string;
        start_time: string;
        end_time: string;
        room_id?: string | null;
        invigilator_id?: string | null;
        notes?: string | null;
      }>;
    },
  ) => {
    return apiClient.post<{ data: unknown[]; created_count: number }>(
      `/exams/${examId}/times/bulk-replace`,
      data,
    );
  },

  update: async (
    id: string,
    data: {
      exam_class_id?: string;
      exam_subject_id?: string;
      class_subject_id?: string;
      date?: string;
      start_time?: string;
      end_time?: string;
      room_id?: string | null;
      invigilator_id?: string | null;
      notes?: string | null;
      is_locked?: boolean;
      sort_order?: number;
      sync_slot?: boolean;
    },
  ) => {
    return apiClient.put(`/exam-times/${id}`, data);
  },

  reorder: async (examId: string, data: { exam_time_ids: string[] }) => {
    return apiClient.post(`/exams/${examId}/times/reorder`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exam-times/${id}`);
  },

  toggleLock: async (id: string) => {
    return apiClient.post(`/exam-times/${id}/toggle-lock`, {});
  },
};

// Exam Subjects API
export const examSubjectsApi = {
  list: async (params?: { exam_id?: string; exam_class_id?: string }) => {
    return apiClient.get('/exam-subjects', params);
  },

  create: async (data: {
    exam_id: string;
    exam_class_id: string;
    class_subject_id: string;
    total_marks?: number | null;
    passing_marks?: number | null;
    scheduled_at?: string | null;
  }) => {
    return apiClient.post('/exam-subjects', data);
  },

  update: async (
    id: string,
    data: {
      total_marks?: number | null;
      passing_marks?: number | null;
      scheduled_at?: string | null;
    },
  ) => {
    return apiClient.put(`/exam-subjects/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exam-subjects/${id}`);
  },

  bulkAssignAll: async (data: {
    exam_id: string;
    total_marks?: number | null;
    passing_marks?: number | null;
  }) => {
    return apiClient.post<{
      message: string;
      assigned_count: number;
      skipped_count: number;
      error_count: number;
      assigned: string[];
      skipped: Array<{ exam_class_id: string; class_subject_id: string; reason: string }>;
      errors: Array<{ exam_class_id: string; class_subject_id: string; error: string }>;
    }>('/exam-subjects/bulk-assign-all', data);
  },

  bulkUpdateMarks: async (data: {
    exam_id: string;
    total_marks: number;
    passing_marks: number;
    only_unset?: boolean;
  }) => {
    return apiClient.post<{
      message: string;
      updated_count: number;
    }>('/exam-subjects/bulk-update-marks', data);
  },
};

// Exam Students API
export const examStudentsApi = {
  list: async (params?: { exam_id?: string; exam_class_id?: string }) => {
    return apiClient.get('/exam-students', params);
  },

  create: async (data: {
    exam_id: string;
    exam_class_id: string;
    student_admission_id: string;
  }) => {
    return apiClient.post('/exam-students', data);
  },

  bulkEnroll: async (data: { exam_id: string; exam_class_id: string }) => {
    return apiClient.post('/exam-students/bulk-enroll', data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exam-students/${id}`);
  },
};

// Exam Results API
export const examResultsApi = {
  list: async (params?: {
    exam_id?: string;
    exam_subject_id?: string;
    exam_student_id?: string;
  }) => {
    return apiClient.get('/exam-results', params);
  },

  create: async (data: {
    exam_id: string;
    exam_subject_id: string;
    exam_student_id: string;
    marks_obtained?: number | null;
    is_absent?: boolean;
    remarks?: string | null;
  }) => {
    return apiClient.post('/exam-results', data);
  },

  bulkStore: async (data: {
    exam_id: string;
    exam_subject_id: string;
    results: Array<{
      exam_student_id: string;
      marks_obtained?: number | null;
      is_absent?: boolean;
      remarks?: string | null;
    }>;
  }) => {
    return apiClient.post('/exam-results/bulk-store', data);
  },

  update: async (
    id: string,
    data: {
      marks_obtained?: number | null;
      is_absent?: boolean;
      remarks?: string | null;
    },
  ) => {
    return apiClient.put(`/exam-results/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exam-results/${id}`);
  },
};

// Exam Attendance API
export const examAttendanceApi = {
  list: async (
    examId: string,
    params?: {
      exam_class_id?: string;
      exam_time_id?: string;
      exam_subject_id?: string;
      status?: string;
      date?: string;
    },
  ) => {
    return apiClient.get(`/exams/${examId}/attendance`, params);
  },

  byClass: async (examId: string, classId: string) => {
    return apiClient.get(`/exams/${examId}/attendance/class/${classId}`);
  },

  byTimeslot: async (examId: string, examTimeId: string) => {
    return apiClient.get(`/exams/${examId}/attendance/timeslot/${examTimeId}`);
  },

  getTimeslotStudents: async (examId: string, examTimeId: string) => {
    return apiClient.get(`/exams/${examId}/attendance/timeslot/${examTimeId}/students`);
  },

  timeslotSummary: async (examId: string, examTimeId: string) => {
    return apiClient.get(`/exams/${examId}/attendance/timeslot/${examTimeId}/summary`);
  },

  studentReport: async (examId: string, studentId: string) => {
    return apiClient.get(`/exams/${examId}/attendance/students/${studentId}`);
  },

  summary: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/attendance/summary`);
  },

  reportDetail: async (
    examId: string,
    params: { exam_class_id: string; exam_subject_id: string },
  ) => {
    return apiClient.get(`/exams/${examId}/attendance/report/detail`, params);
  },

  hallSessions: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/attendance/hall/sessions`);
  },

  hallSessionStudents: async (examId: string, params: { date: string; start_time: string }) => {
    return apiClient.get(`/exams/${examId}/attendance/hall/sessions/students`, params);
  },

  hallMaps: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/attendance/hall/maps`);
  },

  hallStudents: async (
    examId: string,
    mapId: string,
    params: { date: string; start_time: string },
  ) => {
    return apiClient.get(`/exams/${examId}/attendance/hall/maps/${mapId}/students`, params);
  },

  mark: async (
    examId: string,
    data: {
      exam_time_id: string;
      attendances: Array<{
        student_id: string;
        status: 'present' | 'absent' | 'late' | 'excused';
        checked_in_at?: string | null;
        seat_number?: string | null;
        notes?: string | null;
      }>;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/attendance/mark`, data);
  },

  markHall: async (
    examId: string,
    data: {
      attendances: Array<{
        student_id: string;
        exam_time_id: string;
        status: 'present' | 'absent' | 'late' | 'excused';
        checked_in_at?: string | null;
        seat_number?: string | null;
        notes?: string | null;
      }>;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/attendance/mark-hall`, data);
  },

  scan: async (
    examId: string,
    data: {
      exam_time_id: string;
      roll_number: string;
      status?: 'present' | 'absent' | 'late' | 'excused';
      notes?: string | null;
    },
  ) => {
    return apiClient.post(`/exams/${examId}/attendance/scan`, data);
  },

  scanFeed: async (examId: string, examTimeId: string, params?: { limit?: number }) => {
    return apiClient.get(`/exams/${examId}/attendance/timeslot/${examTimeId}/scans`, params);
  },

  update: async (
    id: string,
    data: {
      status?: 'present' | 'absent' | 'late' | 'excused';
      checked_in_at?: string | null;
      seat_number?: string | null;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/exam-attendance/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exam-attendance/${id}`);
  },
};

// Grades API
export const gradesApi = {
  list: async (params?: { organization_id?: string; school_id?: string }) => {
    return apiClient.get('/grades', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/grades/${id}`);
  },

  create: async (data: {
    name_en: string;
    name_ar: string;
    name_ps: string;
    name_fa: string;
    min_percentage: number;
    max_percentage: number;
    order: number;
    is_pass: boolean;
  }) => {
    return apiClient.post('/grades', data);
  },

  update: async (
    id: string,
    data: {
      name_en?: string;
      name_ar?: string;
      name_ps?: string;
      name_fa?: string;
      min_percentage?: number;
      max_percentage?: number;
      order?: number;
      is_pass?: boolean;
    },
  ) => {
    return apiClient.put(`/grades/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/grades/${id}`);
  },
};

// ============================================
// Finance Module APIs
// ============================================

// Finance Accounts API
export const financeAccountsApi = {
  list: async (params?: { school_id?: string; type?: string; is_active?: boolean }) =>
    apiClient.get('/finance-accounts', params),
  get: async (id: string) => apiClient.get(`/finance-accounts/${id}`),
  create: async (data: any) => apiClient.post('/finance-accounts', data),
  update: async (id: string, data: any) => apiClient.put(`/finance-accounts/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/finance-accounts/${id}`),
};

// Income Categories API
export const incomeCategoriesApi = {
  list: async (params?: { school_id?: string; is_active?: boolean }) =>
    apiClient.get('/income-categories', params),
  get: async (id: string) => apiClient.get(`/income-categories/${id}`),
  create: async (data: any) => apiClient.post('/income-categories', data),
  update: async (id: string, data: any) => apiClient.put(`/income-categories/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/income-categories/${id}`),
};

// Expense Categories API
export const expenseCategoriesApi = {
  list: async (params?: { school_id?: string; is_active?: boolean }) =>
    apiClient.get('/expense-categories', params),
  get: async (id: string) => apiClient.get(`/expense-categories/${id}`),
  create: async (data: any) => apiClient.post('/expense-categories', data),
  update: async (id: string, data: any) => apiClient.put(`/expense-categories/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/expense-categories/${id}`),
};

// Finance Projects API
export const financeProjectsApi = {
  list: async (params?: { school_id?: string; status?: string; is_active?: boolean }) =>
    apiClient.get('/finance-projects', params),
  get: async (id: string) => apiClient.get(`/finance-projects/${id}`),
  create: async (data: any) => apiClient.post('/finance-projects', data),
  update: async (id: string, data: any) => apiClient.put(`/finance-projects/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/finance-projects/${id}`),
  summary: async (id: string) => apiClient.get(`/finance-projects/${id}/summary`),
};

// Donors API
export const donorsApi = {
  list: async (params?: { type?: string; is_active?: boolean; search?: string }) =>
    apiClient.get('/donors', params),
  get: async (id: string) => apiClient.get(`/donors/${id}`),
  create: async (data: any) => apiClient.post('/donors', data),
  update: async (id: string, data: any) => apiClient.put(`/donors/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/donors/${id}`),
  summary: async (id: string, params?: { start_date?: string; end_date?: string }) =>
    apiClient.get(`/donors/${id}/summary`, params),
};

// Income Entries API
export const incomeEntriesApi = {
  list: async (params?: {
    school_id?: string;
    account_id?: string;
    income_category_id?: string;
    project_id?: string;
    donor_id?: string;
    date_from?: string;
    date_to?: string;
    search?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/income-entries', params),
  get: async (id: string) => apiClient.get(`/income-entries/${id}`),
  create: async (data: any) => apiClient.post('/income-entries', data),
  update: async (id: string, data: any) => apiClient.put(`/income-entries/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/income-entries/${id}`),
};

// Expense Entries API
export const expenseEntriesApi = {
  list: async (params?: {
    school_id?: string;
    account_id?: string;
    expense_category_id?: string;
    project_id?: string;
    status?: string;
    date_from?: string;
    date_to?: string;
    search?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/expense-entries', params),
  get: async (id: string) => apiClient.get(`/expense-entries/${id}`),
  create: async (data: any) => apiClient.post('/expense-entries', data),
  update: async (id: string, data: any) => apiClient.put(`/expense-entries/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/expense-entries/${id}`),
};

// Currencies API
export const currenciesApi = {
  list: async (params?: { is_active?: boolean; is_base?: boolean }) =>
    apiClient.get('/currencies', params),
  get: async (id: string) => apiClient.get(`/currencies/${id}`),
  create: async (data: any) => apiClient.post('/currencies', data),
  update: async (id: string, data: any) => apiClient.put(`/currencies/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/currencies/${id}`),
};

// Exchange Rates API
export const exchangeRatesApi = {
  list: async (params?: {
    from_currency_id?: string;
    to_currency_id?: string;
    effective_date?: string;
    is_active?: boolean;
  }) => apiClient.get('/exchange-rates', params),
  get: async (id: string) => apiClient.get(`/exchange-rates/${id}`),
  create: async (data: any) => apiClient.post('/exchange-rates', data),
  update: async (id: string, data: any) => apiClient.put(`/exchange-rates/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/exchange-rates/${id}`),
  convert: async (data: {
    from_currency_id: string;
    to_currency_id: string;
    amount: number;
    date?: string;
  }) => apiClient.post('/exchange-rates/convert', data),
};

// Finance Reports API
export const financeReportsApi = {
  dashboard: async () => apiClient.get('/finance/dashboard'),
  dailyCashbook: async (params: { date: string; account_id?: string }) =>
    apiClient.get('/finance/reports/daily-cashbook', params),
  incomeVsExpense: async (params: { start_date: string; end_date: string; school_id?: string }) =>
    apiClient.get('/finance/reports/income-vs-expense', params),
  projectSummary: async (params?: { status?: string }) =>
    apiClient.get('/finance/reports/project-summary', params),
  donorSummary: async (params?: { start_date?: string; end_date?: string }) =>
    apiClient.get('/finance/reports/donor-summary', params),
  accountBalances: async () => apiClient.get('/finance/reports/account-balances'),
};

// ============================================
// Org Finance API (org-scoped; no school_id)
// ============================================
export const orgFinanceApi = {
  accounts: {
    list: async (params?: { type?: string; is_active?: boolean }) =>
      apiClient.get('/org-finance/accounts', params),
    get: async (id: string) => apiClient.get(`/org-finance/accounts/${id}`),
    create: async (data: any) => apiClient.post('/org-finance/accounts', data),
    update: async (id: string, data: any) => apiClient.put(`/org-finance/accounts/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/accounts/${id}`),
  },
  incomeCategories: {
    list: async (params?: { is_active?: boolean }) =>
      apiClient.get('/org-finance/income-categories', params),
    get: async (id: string) => apiClient.get(`/org-finance/income-categories/${id}`),
    create: async (data: any) => apiClient.post('/org-finance/income-categories', data),
    update: async (id: string, data: any) =>
      apiClient.put(`/org-finance/income-categories/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/income-categories/${id}`),
  },
  expenseCategories: {
    list: async (params?: { is_active?: boolean }) =>
      apiClient.get('/org-finance/expense-categories', params),
    get: async (id: string) => apiClient.get(`/org-finance/expense-categories/${id}`),
    create: async (data: any) => apiClient.post('/org-finance/expense-categories', data),
    update: async (id: string, data: any) =>
      apiClient.put(`/org-finance/expense-categories/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/expense-categories/${id}`),
  },
  projects: {
    list: async (params?: { status?: string; is_active?: boolean }) =>
      apiClient.get('/org-finance/projects', params),
    get: async (id: string) => apiClient.get(`/org-finance/projects/${id}`),
    summary: async (id: string) => apiClient.get(`/org-finance/projects/${id}/summary`),
    create: async (data: any) => apiClient.post('/org-finance/projects', data),
    update: async (id: string, data: any) => apiClient.put(`/org-finance/projects/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/projects/${id}`),
  },
  donors: {
    list: async (params?: { type?: string; is_active?: boolean; search?: string }) =>
      apiClient.get('/org-finance/donors', params),
    get: async (id: string) => apiClient.get(`/org-finance/donors/${id}`),
    summary: async (id: string, params?: { start_date?: string; end_date?: string }) =>
      apiClient.get(`/org-finance/donors/${id}/summary`, params),
    create: async (data: any) => apiClient.post('/org-finance/donors', data),
    update: async (id: string, data: any) => apiClient.put(`/org-finance/donors/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/donors/${id}`),
  },
  currencies: {
    list: async (params?: { is_active?: boolean; is_base?: boolean }) =>
      apiClient.get('/org-finance/currencies', params),
    get: async (id: string) => apiClient.get(`/org-finance/currencies/${id}`),
    create: async (data: any) => apiClient.post('/org-finance/currencies', data),
    update: async (id: string, data: any) => apiClient.put(`/org-finance/currencies/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/currencies/${id}`),
  },
  exchangeRates: {
    list: async (params?: {
      from_currency_id?: string;
      to_currency_id?: string;
      effective_date?: string;
      is_active?: boolean;
    }) => apiClient.get('/org-finance/exchange-rates', params),
    get: async (id: string) => apiClient.get(`/org-finance/exchange-rates/${id}`),
    convert: async (data: {
      from_currency_id: string;
      to_currency_id: string;
      amount: number;
      date?: string;
    }) => apiClient.post('/org-finance/exchange-rates/convert', data),
    create: async (data: any) => apiClient.post('/org-finance/exchange-rates', data),
    update: async (id: string, data: any) =>
      apiClient.put(`/org-finance/exchange-rates/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/exchange-rates/${id}`),
  },
  incomeEntries: {
    list: async (params?: {
      account_id?: string;
      income_category_id?: string;
      project_id?: string;
      facility_id?: string;
      donor_id?: string;
      date_from?: string;
      date_to?: string;
      search?: string;
      page?: number;
      per_page?: number;
    }) => apiClient.get('/org-finance/income-entries', params),
    get: async (id: string) => apiClient.get(`/org-finance/income-entries/${id}`),
    create: async (data: any) => apiClient.post('/org-finance/income-entries', data),
    update: async (id: string, data: any) =>
      apiClient.put(`/org-finance/income-entries/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/income-entries/${id}`),
  },
  expenseEntries: {
    list: async (params?: {
      account_id?: string;
      expense_category_id?: string;
      project_id?: string;
      facility_id?: string;
      status?: string;
      date_from?: string;
      date_to?: string;
      search?: string;
      page?: number;
      per_page?: number;
    }) => apiClient.get('/org-finance/expense-entries', params),
    get: async (id: string) => apiClient.get(`/org-finance/expense-entries/${id}`),
    create: async (data: any) => apiClient.post('/org-finance/expense-entries', data),
    update: async (id: string, data: any) =>
      apiClient.put(`/org-finance/expense-entries/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/expense-entries/${id}`),
  },
  dashboard: async (params?: { target_currency_id?: string }) =>
    apiClient.get('/org-finance/dashboard', params),
  reports: {
    dailyCashbook: async (params: {
      date: string;
      account_id?: string;
      target_currency_id?: string;
    }) => apiClient.get('/org-finance/reports/daily-cashbook', params),
    incomeVsExpense: async (params?: {
      date_from?: string;
      date_to?: string;
      target_currency_id?: string;
    }) => apiClient.get('/org-finance/reports/income-vs-expense', params),
    projectSummary: async (params?: { status?: string; target_currency_id?: string }) =>
      apiClient.get('/org-finance/reports/project-summary', params),
    donorSummary: async (params?: {
      start_date?: string;
      end_date?: string;
      target_currency_id?: string;
    }) => apiClient.get('/org-finance/reports/donor-summary', params),
    accountBalances: async (params?: { target_currency_id?: string }) =>
      apiClient.get('/org-finance/reports/account-balances', params),
  },
  transfers: {
    list: async (params?: {
      school_id?: string;
      date_from?: string;
      date_to?: string;
      page?: number;
      per_page?: number;
    }) => apiClient.get('/org-finance/transfers', params),
    create: async (data: {
      school_id: string;
      org_account_id: string;
      school_account_id: string;
      amount: number;
      transfer_date: string;
      org_expense_category_id: string;
      school_income_category_id: string;
      reference_no?: string;
      notes?: string;
    }) => apiClient.post('/org-finance/transfers', data),
  },
  schoolFinanceAccounts: async (schoolId: string) =>
    apiClient.get<
      Array<{
        id: string;
        name: string;
        code: string | null;
        currency_id: string;
        current_balance: string;
      }>
    >(`/org-finance/schools/${schoolId}/finance-accounts`),
  schoolIncomeCategories: async (schoolId: string) =>
    apiClient.get<Array<{ id: string; name: string; code: string | null }>>(
      `/org-finance/schools/${schoolId}/income-categories`,
    ),
  facilityTypes: {
    list: async () => apiClient.get<Array<Record<string, unknown>>>('/org-finance/facility-types'),
    get: async (id: string) =>
      apiClient.get<Record<string, unknown>>(`/org-finance/facility-types/${id}`),
    create: async (data: Record<string, unknown>) =>
      apiClient.post('/org-finance/facility-types', data),
    update: async (id: string, data: Record<string, unknown>) =>
      apiClient.put(`/org-finance/facility-types/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/facility-types/${id}`),
  },
  facilities: {
    list: async (params?: { facility_type_id?: string; is_active?: boolean }) =>
      apiClient.get<Array<Record<string, unknown>>>('/org-finance/facilities', params),
    get: async (id: string) =>
      apiClient.get<Record<string, unknown>>(`/org-finance/facilities/${id}`),
    create: async (data: Record<string, unknown>) =>
      apiClient.post('/org-finance/facilities', data),
    update: async (id: string, data: Record<string, unknown>) =>
      apiClient.put(`/org-finance/facilities/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/org-finance/facilities/${id}`),
    staff: {
      list: async (facilityId: string) =>
        apiClient.get<Array<Record<string, unknown>>>(
          `/org-finance/facilities/${facilityId}/staff`,
        ),
      create: async (facilityId: string, data: Record<string, unknown>) =>
        apiClient.post(`/org-finance/facilities/${facilityId}/staff`, data),
      update: async (facilityId: string, id: string, data: Record<string, unknown>) =>
        apiClient.put(`/org-finance/facilities/${facilityId}/staff/${id}`, data),
      delete: async (facilityId: string, id: string) =>
        apiClient.delete(`/org-finance/facilities/${facilityId}/staff/${id}`),
    },
    maintenance: {
      list: async (facilityId: string) =>
        apiClient.get<Array<Record<string, unknown>>>(
          `/org-finance/facilities/${facilityId}/maintenance`,
        ),
      create: async (facilityId: string, data: Record<string, unknown>) =>
        apiClient.post(`/org-finance/facilities/${facilityId}/maintenance`, data),
      update: async (facilityId: string, id: string, data: Record<string, unknown>) =>
        apiClient.put(`/org-finance/facilities/${facilityId}/maintenance/${id}`, data),
      delete: async (facilityId: string, id: string) =>
        apiClient.delete(`/org-finance/facilities/${facilityId}/maintenance/${id}`),
    },
    documents: {
      list: async (facilityId: string) =>
        apiClient.get<Array<Record<string, unknown>>>(
          `/org-finance/facilities/${facilityId}/documents`,
        ),
      get: async (facilityId: string, id: string) =>
        apiClient.get<Record<string, unknown>>(
          `/org-finance/facilities/${facilityId}/documents/${id}`,
        ),
      create: async (facilityId: string, formData: FormData) =>
        apiClient.request<Record<string, unknown>>(
          `/org-finance/facilities/${facilityId}/documents`,
          {
            method: 'POST',
            body: formData,
          },
        ),
      delete: async (facilityId: string, id: string) =>
        apiClient.delete(`/org-finance/facilities/${facilityId}/documents/${id}`),
    },
  },
  financeDocuments: {
    list: async (params?: Record<string, string | undefined>) =>
      apiClient.get<Array<Record<string, unknown>>>('/org-finance/finance-documents', params),
    get: async (id: string) =>
      apiClient.get<Record<string, unknown>>(`/org-finance/finance-documents/${id}`),
    create: async (formData: FormData) =>
      apiClient.request<Record<string, unknown>>('/org-finance/finance-documents', {
        method: 'POST',
        body: formData,
      }),
    delete: async (id: string) =>
      apiClient.request(`/org-finance/finance-documents/${id}`, { method: 'DELETE' }),
  },
};

// Fees API
export const feeStructuresApi = {
  list: async (params?: {
    organization_id?: string;
    academic_year_id?: string;
    class_id?: string;
    class_academic_year_id?: string;
    is_active?: boolean;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/fees/structures', params),
  get: async (id: string) => apiClient.get(`/fees/structures/${id}`),
  create: async (data: any) => apiClient.post('/fees/structures', data),
  update: async (id: string, data: any) => apiClient.put(`/fees/structures/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/fees/structures/${id}`),
};

export const feeAssignmentsApi = {
  list: async (params?: {
    organization_id?: string;
    student_id?: string;
    student_admission_id?: string;
    academic_year_id?: string;
    class_academic_year_id?: string;
    status?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/fees/assignments', params),
  create: async (data: any) => apiClient.post('/fees/assignments', data),
  update: async (id: string, data: any) => apiClient.put(`/fees/assignments/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/fees/assignments/${id}`),
};

export const feePaymentsApi = {
  list: async (params?: {
    fee_assignment_id?: string;
    student_id?: string;
    payment_date_from?: string;
    payment_date_to?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/fees/payments', params),
  create: async (data: any) => apiClient.post('/fees/payments', data),
};

export const feeExceptionsApi = {
  list: async (params?: {
    organization_id?: string;
    academic_year_id?: string;
    class_academic_year_id?: string;
    student_id?: string;
    fee_assignment_id?: string;
    exception_type?: string;
    is_active?: boolean;
  }) => apiClient.get('/fees/exceptions', params),
  get: async (id: string) => apiClient.get(`/fees/exceptions/${id}`),
  create: async (data: any) => apiClient.post('/fees/exceptions', data),
  update: async (id: string, data: any) => apiClient.put(`/fees/exceptions/${id}`, data),
  delete: async (id: string) => apiClient.delete(`/fees/exceptions/${id}`),
};

export const feeReportsApi = {
  dashboard: async (params?: {
    academic_year_id?: string;
    class_academic_year_id?: string;
    school_id?: string;
  }) => apiClient.get('/fees/reports/dashboard', params),
  studentFees: async (params?: {
    academic_year_id?: string;
    class_academic_year_id?: string;
    school_id?: string;
    status?: string;
    search?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/fees/reports/students', params),
  collectionReport: async (params?: {
    academic_year_id?: string;
    class_academic_year_id?: string;
    school_id?: string;
    start_date?: string;
    end_date?: string;
  }) => apiClient.get('/fees/reports/collection', params),
  defaulters: async (params?: {
    academic_year_id?: string;
    class_academic_year_id?: string;
    school_id?: string;
    min_amount?: number;
  }) => apiClient.get('/fees/reports/defaulters', params),
};

// Document Management System API
export const dmsApi = {
  dashboard: async () => apiClient.get('/dms/dashboard'),
  distribution: async () => apiClient.get('/dms/reports/distribution'),
  archive: async (params?: Record<string, any>) => apiClient.get('/dms/archive', params),

  incoming: {
    list: async (params?: Record<string, any>) => apiClient.get('/dms/incoming', params),
    get: async (id: string) => apiClient.get(`/dms/incoming/${id}`),
    create: async (data: any) => apiClient.post('/dms/incoming', data),
    update: async (id: string, data: any) => apiClient.put(`/dms/incoming/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/dms/incoming/${id}`),
  },

  outgoing: {
    list: async (params?: Record<string, any>) => apiClient.get('/dms/outgoing', params),
    get: async (id: string) => apiClient.get(`/dms/outgoing/${id}`),
    create: async (data: any) => apiClient.post('/dms/outgoing', data),
    update: async (id: string, data: any) => apiClient.put(`/dms/outgoing/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/dms/outgoing/${id}`),
    downloadPdf: async (id: string) =>
      apiClient.requestFile(`/dms/outgoing/${id}/pdf`, { method: 'GET' }),
  },

  templates: {
    list: async (params?: Record<string, any>) => apiClient.get('/dms/templates', params),
    get: async (id: string) => apiClient.get(`/dms/templates/${id}`),
    create: async (data: any) => apiClient.post('/dms/templates', data),
    update: async (id: string, data: any) => apiClient.put(`/dms/templates/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/dms/templates/${id}`),
    duplicate: async (id: string, data?: { name?: string }) =>
      apiClient.post(`/dms/templates/${id}/duplicate`, data || {}),
    preview: async (
      id: string,
      variables?: Record<string, string>,
      options?: { recipient_type?: string; table_payload?: any },
    ) =>
      apiClient.post(`/dms/templates/${id}/preview`, {
        variables: variables || {},
        ...(options || {}),
      }),
    previewPdf: async (
      id: string,
      variables?: Record<string, string>,
      options?: { recipient_type?: string; recipient_id?: string; table_payload?: any },
    ) => {
      const result = await apiClient.requestFile(`/dms/templates/${id}/preview-pdf`, {
        method: 'POST',
        body: JSON.stringify({ variables: variables || {}, ...(options || {}) }),
      });
      return result.blob;
    },
    previewDraft: async (payload: {
      template: Record<string, any>;
      variables?: Record<string, string>;
      recipient_type?: string;
      table_payload?: any;
    }) => apiClient.post(`/dms/templates/preview-draft`, payload),
    getAvailableFields: async (recipientType: string) =>
      apiClient.get('/dms/templates/fields/available', { recipient_type: recipientType }),
  },

  letterheads: {
    list: async (params?: Record<string, any>) => apiClient.get('/dms/letterheads', params),
    get: async (id: string) => apiClient.get(`/dms/letterheads/${id}`),
    create: async (data: FormData) => apiClient.post('/dms/letterheads', data),
    update: async (id: string, data: FormData) => apiClient.put(`/dms/letterheads/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/dms/letterheads/${id}`),
    download: async (id: string) =>
      apiClient.requestFile(`/dms/letterheads/${id}/download`, { method: 'GET' }),
    downloadImage: async (id: string) =>
      apiClient.requestFile(`/dms/letterheads/${id}/serve`, {
        method: 'GET',
        params: { variant: 'image' },
      }),
    preview: async (id: string) => apiClient.get(`/dms/letterheads/${id}/preview`),
  },

  letterTypes: {
    list: async (params?: Record<string, any>) => apiClient.get('/dms/letter-types', params),
    get: async (id: string) => apiClient.get(`/dms/letter-types/${id}`),
    create: async (data: any) => apiClient.post('/dms/letter-types', data),
    update: async (id: string, data: any) => apiClient.put(`/dms/letter-types/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/dms/letter-types/${id}`),
  },

  settings: {
    get: async (params?: { school_id?: string }) => apiClient.get('/dms/settings', params),
    update: async (data: any) => apiClient.put('/dms/settings', data),
  },

  departments: {
    list: async () => apiClient.get('/dms/departments'),
    get: async (id: string) => apiClient.get(`/dms/departments/${id}`),
    create: async (data: any) => apiClient.post('/dms/departments', data),
    update: async (id: string, data: any) => apiClient.put(`/dms/departments/${id}`, data),
    delete: async (id: string) => apiClient.delete(`/dms/departments/${id}`),
    stats: async () => apiClient.get('/dms/departments/stats'),
  },

  files: {
    list: async (params: { owner_type: 'incoming' | 'outgoing'; owner_id: string }) =>
      apiClient.get('/dms/files', params),
    upload: async (data: FormData) => apiClient.post('/dms/files', data),
    download: async (id: string) =>
      apiClient.requestFile(`/dms/files/${id}/download`, { method: 'GET' }),
  },
};

// Question Bank API
export const questionsApi = {
  list: async (params?: {
    school_id?: string;
    subject_id?: string;
    class_academic_year_id?: string;
    type?: string;
    difficulty?: string;
    is_active?: boolean;
    search?: string;
    page?: number;
    per_page?: number;
  }) => {
    return apiClient.get('/exam/questions', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/exam/questions/${id}`);
  },

  create: async (data: {
    school_id: string;
    subject_id: string;
    class_academic_year_id?: string | null;
    type: string;
    difficulty?: string;
    marks?: number;
    text: string;
    text_rtl?: boolean;
    options?: Array<{ id: string; label?: string; text: string; is_correct?: boolean }> | null;
    correct_answer?: string | null;
    reference?: string | null;
    tags?: string[] | null;
    is_active?: boolean;
  }) => {
    return apiClient.post('/exam/questions', data);
  },

  update: async (
    id: string,
    data: {
      subject_id?: string;
      class_academic_year_id?: string | null;
      type?: string;
      difficulty?: string;
      marks?: number;
      text?: string;
      text_rtl?: boolean;
      options?: Array<{ id: string; label?: string; text: string; is_correct?: boolean }> | null;
      correct_answer?: string | null;
      reference?: string | null;
      tags?: string[] | null;
      is_active?: boolean;
    },
  ) => {
    return apiClient.put(`/exam/questions/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exam/questions/${id}`);
  },

  duplicate: async (id: string) => {
    return apiClient.post(`/exam/questions/${id}/duplicate`, {});
  },

  bulkUpdate: async (data: { question_ids: string[]; is_active: boolean }) => {
    return apiClient.post('/exam/questions/bulk-update', data);
  },
};

// Exam Paper Templates API
export const examPaperTemplatesApi = {
  list: async (params?: {
    school_id?: string;
    exam_id?: string;
    exam_subject_id?: string;
    subject_id?: string;
    class_academic_year_id?: string;
    is_default?: boolean;
    is_active?: boolean;
  }) => {
    return apiClient.get('/exam/paper-templates', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/exam/paper-templates/${id}`);
  },

  create: async (data: {
    school_id: string;
    exam_id?: string | null;
    exam_subject_id?: string | null;
    subject_id: string;
    class_academic_year_id?: string | null;
    title: string;
    language?: string;
    total_marks?: number | null;
    duration_minutes?: number | null;
    header_html?: string | null;
    footer_html?: string | null;
    instructions?: string | null;
    is_default_for_exam_subject?: boolean;
    is_active?: boolean;
  }) => {
    return apiClient.post('/exam/paper-templates', data);
  },

  update: async (
    id: string,
    data: {
      exam_id?: string | null;
      exam_subject_id?: string | null;
      subject_id?: string;
      class_academic_year_id?: string | null;
      title?: string;
      language?: string;
      total_marks?: number | null;
      duration_minutes?: number | null;
      header_html?: string | null;
      footer_html?: string | null;
      instructions?: string | null;
      is_default_for_exam_subject?: boolean;
      is_active?: boolean;
    },
  ) => {
    return apiClient.put(`/exam/paper-templates/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/exam/paper-templates/${id}`);
  },

  duplicate: async (id: string) => {
    return apiClient.post(`/exam/paper-templates/${id}/duplicate`, {});
  },

  // Item management
  addItem: async (
    templateId: string,
    data: {
      question_id: string;
      section_label?: string | null;
      position?: number;
      marks_override?: number | null;
      is_mandatory?: boolean;
      notes?: string | null;
    },
  ) => {
    return apiClient.post(`/exam/paper-templates/${templateId}/items`, data);
  },

  updateItem: async (
    templateId: string,
    itemId: string,
    data: {
      section_label?: string | null;
      position?: number;
      marks_override?: number | null;
      is_mandatory?: boolean;
      notes?: string | null;
    },
  ) => {
    return apiClient.put(`/exam/paper-templates/${templateId}/items/${itemId}`, data);
  },

  removeItem: async (templateId: string, itemId: string) => {
    return apiClient.delete(`/exam/paper-templates/${templateId}/items/${itemId}`);
  },

  reorderItems: async (
    templateId: string,
    items: Array<{
      id: string;
      position: number;
      section_label?: string | null;
    }>,
  ) => {
    return apiClient.post(`/exam/paper-templates/${templateId}/reorder`, { items });
  },

  // Exam paper stats
  examPaperStats: async (examId: string) => {
    return apiClient.get(`/exams/${examId}/paper-stats`);
  },

  // Print status management
  updatePrintStatus: async (
    id: string,
    data: {
      print_status?: 'not_printed' | 'printing' | 'printed' | 'cancelled';
      copies_printed?: number;
      increment?: boolean;
      print_notes?: string | null;
    },
  ) => {
    return apiClient.post(`/exam/paper-templates/${id}/print-status`, data);
  },

  // Template file management
  templateFiles: {
    list: async (params?: {
      language?: 'en' | 'ps' | 'fa' | 'ar';
      is_active?: boolean;
      is_default?: boolean;
    }) => {
      return apiClient.get('/exam/paper-template-files', params);
    },
    get: async (id: string) => {
      return apiClient.get(`/exam/paper-template-files/${id}`);
    },
    create: async (data: {
      name: string;
      description?: string | null;
      language: 'en' | 'ps' | 'fa' | 'ar';
      template_html: string;
      css_styles?: string | null;
      is_default?: boolean;
      is_active?: boolean;
    }) => {
      return apiClient.post('/exam/paper-template-files', data);
    },
    update: async (
      id: string,
      data: {
        name?: string;
        description?: string | null;
        language?: 'en' | 'ps' | 'fa' | 'ar';
        template_html?: string;
        css_styles?: string | null;
        is_default?: boolean;
        is_active?: boolean;
      },
    ) => {
      return apiClient.put(`/exam/paper-template-files/${id}`, data);
    },
    delete: async (id: string) => {
      return apiClient.delete(`/exam/paper-template-files/${id}`);
    },
    setDefault: async (id: string) => {
      return apiClient.post(`/exam/paper-template-files/${id}/set-default`);
    },
    preview: async (id: string) => {
      return apiClient.get(`/exam/paper-template-files/${id}/preview`);
    },
  },

  // Paper generation
  preview: async (id: string, variant?: number) => {
    return apiClient.get(`/exam/paper-templates/${id}/preview`, { variant });
  },
  generate: async (
    id: string,
    data: {
      variants: number[];
      page_layout?: 'A4_portrait' | 'A4_landscape';
    },
  ) => {
    return apiClient.post(`/exam/paper-templates/${id}/generate`, data);
  },
  generateHtml: async (
    id: string,
    data: {
      variant: number;
    },
  ) => {
    return apiClient.post(`/exam/paper-templates/${id}/generate-html`, data);
  },
};

// Exam Paper Preview API
export const examPaperPreviewApi = {
  studentView: async (templateId: string) => {
    return apiClient.get(`/exam/paper-preview/${templateId}/student`);
  },

  teacherView: async (templateId: string) => {
    return apiClient.get(`/exam/paper-preview/${templateId}/teacher`);
  },

  examSubjectPreview: async (examSubjectId: string, showAnswers?: boolean) => {
    return apiClient.get(`/exam-subjects/${examSubjectId}/paper-preview`, {
      show_answers: showAnswers,
    });
  },

  availableTemplates: async (examSubjectId: string) => {
    return apiClient.get(`/exam-subjects/${examSubjectId}/available-templates`);
  },

  setDefaultTemplate: async (examSubjectId: string, templateId: string) => {
    return apiClient.post(`/exam-subjects/${examSubjectId}/set-default-template`, {
      template_id: templateId,
    });
  },
};

// Graduation & Certificates MVP
export const graduationBatchesApi = {
  list: async (params?: {
    school_id?: string;
    academic_year_id?: string;
    class_id?: string;
    exam_id?: string;
  }) => apiClient.get('/graduation/batches', params),
  get: async (id: string, params?: { school_id?: string }) =>
    apiClient.get(`/graduation/batches/${id}`, params),
  create: async (data: {
    school_id: string;
    academic_year_id: string;
    class_id: string;
    exam_id?: string; // Backward compatibility
    exam_ids?: string[]; // New: multiple exams
    exam_weights?: Record<string, number>; // Exam weights (0-100, must sum to 100 if provided)
    graduation_date: string;
    graduation_type?: 'final_year' | 'promotion' | 'transfer';
    from_class_id?: string;
    to_class_id?: string;
    min_attendance_percentage?: number;
    require_attendance?: boolean;
    exclude_approved_leaves?: boolean;
  }) => apiClient.post('/graduation/batches', data),
  update: async (
    id: string,
    data: {
      academic_year_id?: string;
      class_id?: string;
      exam_id?: string;
      exam_ids?: string[];
      exam_weights?: Record<string, number>;
      graduation_date?: string;
      graduation_type?: 'final_year' | 'promotion' | 'transfer';
      from_class_id?: string;
      to_class_id?: string;
      min_attendance_percentage?: number;
      require_attendance?: boolean;
      exclude_approved_leaves?: boolean;
    },
    params?: { school_id?: string },
  ) => apiClient.put(`/graduation/batches/${id}`, { ...data, ...params }),
  delete: async (id: string, params?: { school_id?: string }) => {
    // DELETE method doesn't support params, so we need to add school_id to URL if needed
    const url = params?.school_id
      ? `/graduation/batches/${id}?school_id=${params.school_id}`
      : `/graduation/batches/${id}`;
    return apiClient.delete(url);
  },
  generateStudents: async (id: string, params?: { school_id?: string }) =>
    apiClient.post(`/graduation/batches/${id}/generate-students`, params),
  approve: async (id: string, params?: { school_id?: string }) =>
    apiClient.post(`/graduation/batches/${id}/approve`, params),
  issueCertificates: async (
    id: string,
    data: {
      template_id: string;
      school_id?: string;
      starting_number?: number;
      prefix?: string;
      certificate_type?: string;
      padding?: number;
    },
  ) => apiClient.post(`/graduation/batches/${id}/issue-certificates`, data),
};

export const certificateTemplatesV2Api = {
  list: async (params?: { school_id?: string; type?: string }) =>
    apiClient.get('/certificates/templates', params),
  get: async (id: string) => apiClient.get(`/certificates/templates/${id}`),
  create: async (
    data:
      | FormData
      | {
          school_id?: string;
          type: string;
          title: string;
          body_html?: string;
          layout_config?: any;
          background_image?: File | null;
          page_size?: 'A4' | 'A5' | 'custom';
          custom_width_mm?: number | null;
          custom_height_mm?: number | null;
          rtl?: boolean;
          font_family?: string | null;
          is_active?: boolean;
          description?: string | null;
        },
  ) => {
    // If data is FormData, use it directly; otherwise convert to FormData
    if (data instanceof FormData) {
      return apiClient.post('/certificates/templates', data);
    }
    const formData = new FormData();
    if (data.school_id) formData.append('school_id', data.school_id);
    formData.append('type', data.type);
    formData.append('title', data.title);
    // Backend also expects 'name' field - use title as name if name not provided
    if ((data as any).name) {
      formData.append('name', (data as any).name);
    } else {
      formData.append('name', data.title);
    }
    if (data.body_html) formData.append('body_html', data.body_html);
    if (data.layout_config) formData.append('layout_config', JSON.stringify(data.layout_config));
    if (data.background_image) formData.append('background_image', data.background_image);
    if (data.page_size) formData.append('page_size', data.page_size);
    if (data.custom_width_mm !== undefined)
      formData.append('custom_width_mm', String(data.custom_width_mm));
    if (data.custom_height_mm !== undefined)
      formData.append('custom_height_mm', String(data.custom_height_mm));
    if (data.rtl !== undefined) formData.append('rtl', data.rtl ? '1' : '0');
    if (data.font_family) formData.append('font_family', data.font_family);
    if (data.is_active !== undefined) formData.append('is_active', data.is_active ? '1' : '0');
    if (data.description !== undefined) formData.append('description', data.description || '');
    return apiClient.post('/certificates/templates', formData);
  },
  update: async (
    id: string,
    data:
      | FormData
      | {
          school_id?: string;
          type?: string;
          title?: string;
          body_html?: string;
          layout_config?: any;
          background_image?: File | null;
          page_size?: 'A4' | 'A5' | 'custom';
          custom_width_mm?: number | null;
          custom_height_mm?: number | null;
          rtl?: boolean;
          font_family?: string | null;
          is_active?: boolean;
          description?: string | null;
        },
  ) => {
    // If data is FormData, use it directly; otherwise convert to FormData
    if (data instanceof FormData) {
      // Laravel doesn't support PUT with FormData, use POST with _method
      data.append('_method', 'PUT');
      return apiClient.post(`/certificates/templates/${id}`, data);
    }
    const formData = new FormData();
    if (data.school_id !== undefined) formData.append('school_id', data.school_id || '');
    if (data.type) formData.append('type', data.type);
    if (data.title) {
      formData.append('title', data.title);
      // Backend also expects 'name' field - use title as name if name not provided
      if ((data as any).name) {
        formData.append('name', (data as any).name);
      } else {
        formData.append('name', data.title);
      }
    }
    if (data.body_html !== undefined) formData.append('body_html', data.body_html || '');
    if (data.layout_config !== undefined)
      formData.append('layout_config', JSON.stringify(data.layout_config));
    if (data.background_image) formData.append('background_image', data.background_image);
    if (data.page_size) formData.append('page_size', data.page_size);
    if (data.custom_width_mm !== undefined)
      formData.append('custom_width_mm', String(data.custom_width_mm));
    if (data.custom_height_mm !== undefined)
      formData.append('custom_height_mm', String(data.custom_height_mm));
    if (data.rtl !== undefined) formData.append('rtl', data.rtl ? '1' : '0');
    if (data.font_family !== undefined) formData.append('font_family', data.font_family || '');
    if (data.is_active !== undefined) formData.append('is_active', data.is_active ? '1' : '0');
    if (data.description !== undefined) formData.append('description', data.description || '');
    // Laravel doesn't support PUT with FormData, use POST with _method
    formData.append('_method', 'PUT');
    return apiClient.post(`/certificates/templates/${id}`, formData);
  },
  delete: async (id: string) => apiClient.delete(`/certificates/templates/${id}`),
  activate: async (id: string) => apiClient.post(`/certificates/templates/${id}/activate`),
  deactivate: async (id: string) => apiClient.post(`/certificates/templates/${id}/deactivate`),
  getBackgroundUrl: (id: string) => `${API_URL}/certificates/templates/${id}/background`,
};

export const issuedCertificatesApi = {
  list: async (params?: {
    school_id?: string;
    student_id?: string;
    batch_id?: string;
    type?: string;
  }) => apiClient.get('/certificates/issued', params),
  get: async (id: string) => apiClient.get(`/certificates/issued/${id}`),
  getCertificateData: async (id: string, schoolId?: string) =>
    apiClient.get(
      `/certificates/issued/${id}/data`,
      schoolId ? { school_id: schoolId } : undefined,
    ),
  revoke: async (id: string, reason: string, schoolId?: string) =>
    apiClient.post(`/certificates/issued/${id}/revoke`, {
      reason,
      ...(schoolId && { school_id: schoolId }),
    }),
  downloadPdf: async (id: string, schoolId?: string) =>
    apiClient.requestFile(`/certificates/issued/${id}/pdf`, {
      method: 'GET',
      params: schoolId ? { school_id: schoolId } : undefined,
    }),
  downloadBatch: async (batchId: string) =>
    apiClient.requestFile(`/certificates/batches/${batchId}/pdf`, { method: 'GET' }),
};

// Student ID Cards API
export const studentIdCardsApi = {
  list: async (params?: {
    academic_year_id?: string;
    class_id?: string;
    class_academic_year_id?: string;
    course_id?: string;
    course_student_id?: string;
    /** Main-school student UUID; narrows the list to that student’s cards */
    student_id?: string;
    student_type?: 'regular' | 'course' | 'all';
    enrollment_status?: string;
    id_card_template_id?: string;
    is_printed?: boolean;
    card_fee_paid?: boolean;
    search?: string;
    page?: number;
    per_page?: number;
  }) => apiClient.get('/student-id-cards', params),

  get: async (id: string) => apiClient.get(`/student-id-cards/${id}`),

  assign: async (data: {
    academic_year_id: string;
    id_card_template_id: string;
    student_admission_ids?: string[];
    course_student_ids?: string[];
    class_id?: string | null;
    class_academic_year_id?: string | null;
    card_fee?: number;
    card_fee_paid?: boolean;
    card_fee_paid_date?: string | null;
    account_id?: string | null;
    income_category_id?: string | null;
    card_number?: string | null;
    notes?: string | null;
  }) => apiClient.post('/student-id-cards/assign', data),

  update: async (
    id: string,
    data: {
      card_number?: string | null;
      card_fee?: number;
      card_fee_paid?: boolean;
      card_fee_paid_date?: string | null;
      is_printed?: boolean;
      printed_at?: string | null;
      printed_by?: string | null;
      notes?: string | null;
    },
  ) => apiClient.put(`/student-id-cards/${id}`, data),

  markPrinted: async (id: string) => apiClient.post(`/student-id-cards/${id}/mark-printed`),

  markFeePaid: async (
    id: string,
    data: {
      card_fee_paid: boolean;
      card_fee_paid_date?: string;
      account_id?: string | null;
      income_category_id?: string | null;
    },
  ) => apiClient.post(`/student-id-cards/${id}/mark-fee-paid`, data),

  delete: async (id: string) => apiClient.delete(`/student-id-cards/${id}`),
};

// ============================================
// Events & Guests API
// ============================================

import type {
  EventType,
  Event,
  EventGuest,
  EventCheckin,
  EventTypeField,
  EventTypeFieldGroup,
  EventStats,
  CheckinResponse,
  EventsQuery,
  GuestsQuery,
  CreateEventTypeRequest,
  UpdateEventTypeRequest,
  SaveFieldsRequest,
  CreateEventRequest,
  UpdateEventRequest,
  CreateGuestRequest,
  UpdateGuestRequest,
  CheckinRequest,
  EventUser,
  CreateEventUserRequest,
  UpdateEventUserRequest,
} from '@/types/events';

// Event Types API
export const eventTypesApi = {
  list: async (params?: { school_id?: string; is_active?: boolean; search?: string }) =>
    apiClient.get<EventType[]>('/event-types', params),

  get: async (id: string) => apiClient.get<EventType>(`/event-types/${id}`),

  create: async (data: CreateEventTypeRequest) => apiClient.post<EventType>('/event-types', data),

  update: async (id: string, data: UpdateEventTypeRequest) =>
    apiClient.put<EventType>(`/event-types/${id}`, data),

  delete: async (id: string) => apiClient.delete(`/event-types/${id}`),

  // Form Designer
  getFields: async (id: string) =>
    apiClient.get<{ field_groups: EventTypeFieldGroup[]; fields: EventTypeField[] }>(
      `/event-types/${id}/fields`,
    ),

  saveFields: async (id: string, data: SaveFieldsRequest) =>
    apiClient.post<{ field_groups: EventTypeFieldGroup[]; fields: EventTypeField[] }>(
      `/event-types/${id}/fields`,
      data,
    ),
};

// Events API
export const eventsApi = {
  list: async (params?: EventsQuery) => apiClient.get<PaginatedResponse<Event>>('/events', params),

  get: async (id: string) => apiClient.get<Event>(`/events/${id}`),

  create: async (data: CreateEventRequest) => apiClient.post<Event>('/events', data),

  update: async (id: string, data: UpdateEventRequest) =>
    apiClient.put<Event>(`/events/${id}`, data),

  delete: async (id: string) => apiClient.delete(`/events/${id}`),

  getStats: async (id: string) => apiClient.get<EventStats>(`/events/${id}/stats`),
};

// Event Guests API
export const eventGuestsApi = {
  list: async (eventId: string, params?: GuestsQuery) =>
    apiClient.get<PaginatedResponse<EventGuest>>(`/events/${eventId}/guests`, params),

  lookup: async (eventId: string, query: string) =>
    apiClient.get<EventGuest[]>(`/events/${eventId}/guests/lookup`, { q: query }),

  get: async (eventId: string, guestId: string) =>
    apiClient.get<EventGuest>(`/events/${eventId}/guests/${guestId}`),

  create: async (eventId: string, data: CreateGuestRequest) =>
    apiClient.post<EventGuest>(`/events/${eventId}/guests`, data),

  update: async (eventId: string, guestId: string, data: UpdateGuestRequest) =>
    apiClient.put<EventGuest>(`/events/${eventId}/guests/${guestId}`, data),

  delete: async (eventId: string, guestId: string) =>
    apiClient.delete(`/events/${eventId}/guests/${guestId}`),

  uploadPhoto: async (guestId: string, file: File) => {
    const formData = new FormData();
    // Explicitly append file with name to ensure Android Chrome compatibility
    formData.append('photo', file, file.name);

    try {
      const result = await apiClient.post<{ photo_url: string; photo_thumb_url: string }>(
        `/guests/${guestId}/photo`,
        formData,
        {
          headers: {}, // Let browser set Content-Type with boundary (important for Android Chrome)
        },
      );

      return result;
    } catch (error: any) {
      throw error;
    }
  },

  import: async (eventId: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post(`/events/${eventId}/guests/import`, formData);
  },
};

// Event Check-in API
export const eventCheckinApi = {
  checkin: async (eventId: string, data: CheckinRequest) =>
    apiClient.post<CheckinResponse>(`/events/${eventId}/checkin`, data),

  lookup: async (eventId: string, data: { qr_token?: string; guest_code?: string }) =>
    apiClient.post<{ found: boolean; guest?: EventGuest; error?: string }>(
      `/events/${eventId}/checkin/lookup`,
      data,
    ),

  history: async (eventId: string, params?: { date?: string; page?: number; per_page?: number }) =>
    apiClient.get<PaginatedResponse<EventCheckin>>(`/events/${eventId}/checkin/history`, params),

  undo: async (eventId: string, checkinId: string) =>
    apiClient.delete(`/events/${eventId}/checkin/${checkinId}`),
};

// Event Users API
export const eventUsersApi = {
  list: async (eventId: string) => apiClient.get<EventUser[]>(`/events/${eventId}/users`),

  create: async (eventId: string, data: CreateEventUserRequest) =>
    apiClient.post<EventUser>(`/events/${eventId}/users`, data),

  update: async (eventId: string, userId: string, data: UpdateEventUserRequest) =>
    apiClient.put(`/events/${eventId}/users/${userId}`, data),

  delete: async (eventId: string, userId: string) =>
    apiClient.delete(`/events/${eventId}/users/${userId}`),
};

// Phone Book API
export const phoneBookApi = {
  list: async (params?: {
    category?: 'all' | 'students' | 'staff' | 'donors' | 'guests' | 'others';
    search?: string;
    page?: number;
    per_page?: number;
  }) => {
    return apiClient.get('/phonebook', params);
  },
};

// Help Center Categories API
export const helpCenterCategoriesApi = {
  list: async (params?: { is_active?: boolean; parent_id?: string | null }) => {
    return apiClient.get('/help-center/categories', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/help-center/categories/${id}`);
  },

  getBySlug: async (slug: string) => {
    return apiClient.get(`/help-center/categories/slug/${slug}`);
  },

  create: async (data: {
    name: string;
    slug?: string | null;
    description?: string | null;
    icon?: string | null;
    color?: string | null;
    order?: number;
    is_active?: boolean;
    parent_id?: string | null;
  }) => {
    return apiClient.post('/help-center/categories', data);
  },

  update: async (
    id: string,
    data: {
      name?: string;
      slug?: string | null;
      description?: string | null;
      icon?: string | null;
      color?: string | null;
      order?: number;
      is_active?: boolean;
      parent_id?: string | null;
    },
  ) => {
    return apiClient.put(`/help-center/categories/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/help-center/categories/${id}`);
  },
};

// Help Center Articles API
export const helpCenterArticlesApi = {
  list: async (params?: {
    organization_id?: string;
    category_id?: string;
    category_slug?: string;
    status?: 'draft' | 'published' | 'archived';
    visibility?: 'public' | 'org_users' | 'staff_only';
    is_featured?: boolean;
    is_pinned?: boolean;
    tag?: string;
    search?: string;
    order_by?: 'recent' | 'views' | 'relevance';
    order_dir?: 'asc' | 'desc';
    page?: number;
    per_page?: number;
    limit?: number;
  }) => {
    return apiClient.get('/help-center/articles', params);
  },

  get: async (id: string) => {
    return apiClient.get(`/help-center/articles/${id}`);
  },

  getBySlug: async (categorySlug: string, articleSlug: string) => {
    return apiClient.get(`/help-center/s/${categorySlug}/${articleSlug}`);
  },

  getCategoryBySlug: async (categorySlug: string) => {
    return apiClient.get(`/help-center/s/${categorySlug}`);
  },

  getByContext: async (params: { route?: string; context?: string }) => {
    return apiClient.get('/help-center/articles/context', params);
  },

  featured: async (params?: { limit?: number }) => {
    return apiClient.get('/help-center/articles/featured', params);
  },

  popular: async (params?: { limit?: number }) => {
    return apiClient.get('/help-center/articles/popular', params);
  },

  create: async (data: {
    category_id: string;
    title: string;
    slug?: string | null;
    excerpt?: string | null;
    content: string;
    content_type?: 'markdown' | 'html';
    language?: 'en' | 'ps' | 'fa' | 'ar';
    featured_image_url?: string | null;
    is_published?: boolean;
    is_featured?: boolean;
    is_pinned?: boolean;
    meta_title?: string | null;
    meta_description?: string | null;
    tags?: string[];
    order?: number;
    related_article_ids?: string[];
  }) => {
    return apiClient.post('/help-center/articles', data);
  },

  update: async (
    id: string,
    data: {
      category_id?: string;
      title?: string;
      slug?: string | null;
      excerpt?: string | null;
      content?: string;
      content_type?: 'markdown' | 'html';
      language?: 'en' | 'ps' | 'fa' | 'ar';
      featured_image_url?: string | null;
      is_published?: boolean;
      is_featured?: boolean;
      is_pinned?: boolean;
      meta_title?: string | null;
      meta_description?: string | null;
      tags?: string[];
      order?: number;
      related_article_ids?: string[];
    },
  ) => {
    return apiClient.put(`/help-center/articles/${id}`, data);
  },

  delete: async (id: string) => {
    return apiClient.delete(`/help-center/articles/${id}`);
  },

  markHelpful: async (id: string) => {
    return apiClient.post(`/help-center/articles/${id}/helpful`);
  },

  markNotHelpful: async (id: string) => {
    return apiClient.post(`/help-center/articles/${id}/not-helpful`);
  },

  publish: async (id: string) => {
    return apiClient.post(`/help-center/articles/${id}/publish`);
  },

  unpublish: async (id: string) => {
    return apiClient.post(`/help-center/articles/${id}/unpublish`);
  },

  archive: async (id: string) => {
    return apiClient.post(`/help-center/articles/${id}/archive`);
  },
};

export const websiteSettingsApi = {
  get: async () => {
    return apiClient.get('/website/settings');
  },
  update: async (data: {
    school_slug: string;
    default_language: string;
    enabled_languages: string[];
    theme?: Record<string, any>;
    is_public?: boolean;
  }) => {
    return apiClient.put('/website/settings', data);
  },
};

export const websiteAuditLogsApi = {
  list: async (params?: { limit?: number; page?: number; per_page?: number }) => {
    return apiClient.get('/website/audit-logs', params);
  },
};

export const websitePagesApi = {
  list: async () => {
    return apiClient.get('/website/pages');
  },
  get: async (id: string) => {
    return apiClient.get(`/website/pages/${id}`);
  },
  create: async (data: {
    slug: string;
    title: string;
    status: string;
    content_json?: any[];
    seo_title?: string | null;
    seo_description?: string | null;
    seo_image_path?: string | null;
    published_at?: string | null;
  }) => {
    return apiClient.post('/website/pages', data);
  },
  update: async (
    id: string,
    data: {
      slug?: string;
      title?: string;
      status?: string;
      content_json?: any[];
      seo_title?: string | null;
      seo_description?: string | null;
      seo_image_path?: string | null;
      published_at?: string | null;
    },
  ) => {
    return apiClient.put(`/website/pages/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/pages/${id}`);
  },
};

export const websitePostsApi = {
  list: async (params?: { page?: number; per_page?: number }) => {
    return apiClient.get('/website/posts', params);
  },
  create: async (data: {
    slug: string;
    title: string;
    status: string;
    excerpt?: string | null;
    content_json?: any[];
    seo_title?: string | null;
    seo_description?: string | null;
    seo_image_path?: string | null;
    published_at?: string | null;
  }) => {
    return apiClient.post('/website/posts', data);
  },
  update: async (
    id: string,
    data: {
      slug?: string;
      title?: string;
      status?: string;
      excerpt?: string | null;
      content_json?: any[];
      seo_title?: string | null;
      seo_description?: string | null;
      seo_image_path?: string | null;
      published_at?: string | null;
    },
  ) => {
    return apiClient.put(`/website/posts/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/posts/${id}`);
  },
};

export const websiteEventsApi = {
  list: async () => {
    return apiClient.get('/website/events');
  },
  create: async (data: {
    title: string;
    location?: string | null;
    starts_at: string;
    ends_at?: string | null;
    is_public?: boolean;
    summary?: string | null;
    content_json?: any[];
  }) => {
    return apiClient.post('/website/events', data);
  },
  update: async (
    id: string,
    data: {
      title?: string;
      location?: string | null;
      starts_at?: string;
      ends_at?: string | null;
      is_public?: boolean;
      summary?: string | null;
      content_json?: any[];
    },
  ) => {
    return apiClient.put(`/website/events/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/events/${id}`);
  },
};

export const websiteAnnouncementsApi = {
  list: async () => {
    return apiClient.get('/website/announcements');
  },
  create: async (data: {
    title: string;
    content?: string | null;
    status: string;
    published_at?: string | null;
    expires_at?: string | null;
    is_pinned?: boolean;
  }) => {
    return apiClient.post('/website/announcements', data);
  },
  update: async (
    id: string,
    data: {
      title?: string;
      content?: string | null;
      status?: string;
      published_at?: string | null;
      expires_at?: string | null;
      is_pinned?: boolean;
    },
  ) => {
    return apiClient.put(`/website/announcements/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/announcements/${id}`);
  },
};

export const websitePublicBooksApi = {
  uploadFile: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post<{ path: string; file_size?: number }>(
      '/website/public-books/upload-file',
      formData,
    );
  },
  uploadCover: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post<{ path: string }>('/website/public-books/upload-cover', formData);
  },
};

export const websiteMediaApi = {
  list: async (params?: { page?: number; per_page?: number }) => {
    return apiClient.get('/website/media', params);
  },
  create: async (data: {
    category_id?: string | null;
    type: string;
    file_path: string;
    file_name?: string | null;
    alt_text?: string | null;
    metadata?: Record<string, any>;
  }) => {
    return apiClient.post('/website/media', data);
  },
  uploadImage: async (file: File, categoryId?: string | null) => {
    const formData = new FormData();
    formData.append('file', file);
    if (categoryId) {
      formData.append('category_id', categoryId);
    }
    return apiClient.post<{ url: string; path: string; media_id: string }>(
      '/website/media/upload-image',
      formData,
    );
  },
  update: async (
    id: string,
    data: {
      category_id?: string | null;
      type?: string;
      file_path?: string;
      file_name?: string | null;
      alt_text?: string | null;
      metadata?: Record<string, any>;
    },
  ) => {
    return apiClient.put(`/website/media/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/media/${id}`);
  },
};

export const websiteMediaCategoriesApi = {
  list: async (params?: { page?: number; per_page?: number }) => {
    return apiClient.get('/website/media-categories', params);
  },
  create: async (data: {
    name: string;
    slug?: string | null;
    description?: string | null;
    cover_image_path?: string | null;
    sort_order?: number | null;
    is_active?: boolean;
  }) => {
    return apiClient.post('/website/media-categories', data);
  },
  update: async (
    id: string,
    data: {
      name?: string;
      slug?: string | null;
      description?: string | null;
      cover_image_path?: string | null;
      sort_order?: number | null;
      is_active?: boolean;
    },
  ) => {
    return apiClient.put(`/website/media-categories/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/media-categories/${id}`);
  },
};

export const websiteAdmissionFieldsApi = {
  list: async () => {
    return apiClient.get('/website/admissions/fields');
  },
  create: async (data: {
    key: string;
    label: string;
    field_type: string;
    is_required?: boolean;
    is_enabled?: boolean;
    sort_order?: number;
    placeholder?: string | null;
    help_text?: string | null;
    validation_rules?: Record<string, unknown> | null;
    options?: Array<{ value: string; label: string }> | null;
  }) => {
    return apiClient.post('/website/admissions/fields', data);
  },
  update: async (
    id: string,
    data: {
      key?: string;
      label?: string;
      field_type?: string;
      is_required?: boolean;
      is_enabled?: boolean;
      sort_order?: number;
      placeholder?: string | null;
      help_text?: string | null;
      validation_rules?: Record<string, unknown> | null;
      options?: Array<{ value: string; label: string }> | null;
    },
  ) => {
    return apiClient.put(`/website/admissions/fields/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/admissions/fields/${id}`);
  },
};

export const websiteAdmissionsApi = {
  list: async (params?: { status?: string; search?: string; page?: number; per_page?: number }) => {
    return apiClient.get('/website/admissions', { params });
  },
  get: async (id: string) => {
    return apiClient.get(`/website/admissions/${id}`);
  },
  update: async (
    id: string,
    data: { status?: string; notes?: string | null; rejection_reason?: string | null },
  ) => {
    return apiClient.put(`/website/admissions/${id}`, data);
  },
  accept: async (id: string, data?: { admission_no?: string; admission_year?: string }) => {
    return apiClient.post(`/website/admissions/${id}/accept`, data ?? {});
  },
};

export const websiteDomainsApi = {
  list: async () => {
    return apiClient.get('/website/domains');
  },
  create: async (data: {
    domain: string;
    is_primary?: boolean;
    verification_status?: string | null;
    ssl_status?: string | null;
  }) => {
    return apiClient.post('/website/domains', data);
  },
  update: async (
    id: string,
    data: {
      domain?: string;
      is_primary?: boolean;
      verification_status?: string | null;
      ssl_status?: string | null;
    },
  ) => {
    return apiClient.put(`/website/domains/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/domains/${id}`);
  },
};

export const websiteMenusApi = {
  list: async () => {
    return apiClient.get('/website/menus');
  },
  create: async (data: {
    parent_id?: string | null;
    label: string;
    url: string;
    sort_order?: number;
    is_visible?: boolean;
  }) => {
    return apiClient.post('/website/menus', data);
  },
  update: async (
    id: string,
    data: {
      parent_id?: string | null;
      label?: string;
      url?: string;
      sort_order?: number;
      is_visible?: boolean;
    },
  ) => {
    return apiClient.put(`/website/menus/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/menus/${id}`);
  },
};

// Pagination Interface
export interface PaginatedResponse<T> {
  current_page: number;
  data: T[];
  first_page_url: string;
  from: number;
  last_page: number;
  last_page_url: string;
  links: {
    url: string | null;
    label: string;
    active: boolean;
  }[];
  next_page_url: string | null;
  path: string;
  per_page: number;
  prev_page_url: string | null;
  to: number;
  total: number;
}

export const publicWebsiteApi = {
  getSite: async (params?: { locale?: string; school_id?: string }) => {
    return apiClient.get('/public/website/site', params);
  },
  getMenus: async () => {
    return apiClient.get('/public/website/menus');
  },
  getPage: async (slug: string) => {
    return apiClient.get(`/public/website/pages/${slug}`);
  },
  getPosts: async (page = 1) => {
    return apiClient.get('/public/website/posts', { params: { page } });
  },
  getPost: async (slug: string) => {
    return apiClient.get(`/public/website/posts/${slug}`);
  },
  getAnnouncements: async (page = 1) => {
    return apiClient.get('/public/website/announcements', { params: { page } });
  },
  getAnnouncement: async (id: string) => {
    return apiClient.get(`/public/website/announcements/${id}`);
  },
  getAdmissionFields: async () => {
    return apiClient.get('/public/website/admissions/fields');
  },
  submitAdmission: async (data: FormData) => {
    return apiClient.post('/public/website/admissions', data);
  },
  getEvents: async () => {
    return apiClient.get('/public/website/events');
  },
  getMedia: async (params?: { category?: string; page?: number }) => {
    return apiClient.get('/public/website/media', { params });
  },
  getMediaCategories: async () => {
    return apiClient.get('/public/website/media', { params: { get_categories: true } });
  },
  getFatwaCategories: async () => {
    return apiClient.get('/public/website/fatwas/categories');
  },
  getFatwas: async (params?: { category?: string; search?: string; page?: number }) => {
    return apiClient.get('/public/website/fatwas', { params });
  },
  getFatwa: async (slug: string) => {
    return apiClient.get(`/public/website/fatwas/${slug}`);
  },
  submitFatwaQuestion: async (data: {
    category_id?: string | null;
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    question_text: string;
    is_anonymous?: boolean;
  }) => {
    return apiClient.post('/public/website/fatwas/questions', data);
  },
  getLibrary: async (params?: { query?: string; category?: string }) => {
    return apiClient.get('/public/website/library', params);
  },
  getLibraryBook: async (id: string) => {
    return apiClient.get(`/public/website/library/${id}`);
  },
  /** URL path for viewing or downloading a public library book file (use with same origin). */
  getLibraryBookFileUrl: (id: string, disposition: 'inline' | 'attachment' = 'inline') => {
    return `/api/public/website/library/${id}/file?disposition=${disposition}`;
  },
  getCourses: async (params?: { category?: string; level?: string; school_id?: string }) => {
    return apiClient.get('/public/website/courses', params);
  },
  getCourse: async (id: string, params?: { school_id?: string }) => {
    return apiClient.get(`/public/website/courses/${id}`, params);
  },
  getScholars: async () => {
    return apiClient.get('/public/website/scholars');
  },
  getGraduates: async (params?: { year?: number }) => {
    return apiClient.get('/public/website/graduates', params);
  },
  getDonations: async () => {
    return apiClient.get('/public/website/donations');
  },
  submitContact: async (data: any) => {
    return apiClient.post('/public/website/contact', data);
  },
  getPublicExamOptions: async () => {
    return apiClient.get('/public/website/exams/options');
  },
  searchPublicExamResults: async (params: {
    page?: number;
    exam_id: string;
    search_term: string;
  }) => {
    return apiClient.post('/public/website/exams/results/search?page=' + (params.page || 1), {
      exam_id: params.exam_id,
      search_term: params.search_term,
    });
  },
};

export const websiteFatwaCategoriesApi = {
  list: async () => {
    return apiClient.get('/website/fatwa-categories');
  },
  create: async (data: {
    name: string;
    slug: string;
    description?: string | null;
    is_active?: boolean;
    sort_order?: number;
  }) => {
    return apiClient.post('/website/fatwa-categories', data);
  },
  update: async (
    id: string,
    data: {
      name?: string;
      slug?: string;
      description?: string | null;
      is_active?: boolean;
      sort_order?: number;
    },
  ) => {
    return apiClient.put(`/website/fatwa-categories/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/fatwa-categories/${id}`);
  },
};

export const websiteFatwaQuestionsApi = {
  list: async (params?: { page?: number; per_page?: number }) => {
    return apiClient.get('/website/fatwa-questions', params);
  },
  get: async (id: string) => {
    return apiClient.get(`/website/fatwa-questions/${id}`);
  },
  update: async (
    id: string,
    data: {
      status?: string;
      assigned_to?: string | null;
      internal_notes?: string | null;
      answer_draft?: string | null;
    },
  ) => {
    return apiClient.put(`/website/fatwa-questions/${id}`, data);
  },
};

export const websiteFatwasApi = {
  list: async (params?: { page?: number; per_page?: number }) => {
    return apiClient.get('/website/fatwas', params);
  },
  create: async (data: {
    category_id?: string | null;
    slug: string;
    title: string;
    question_text?: string | null;
    answer_text?: string | null;
    references_json?: any[] | null;
    status: string;
    published_at?: string | null;
    is_featured?: boolean;
  }) => {
    return apiClient.post('/website/fatwas', data);
  },
  update: async (
    id: string,
    data: {
      category_id?: string | null;
      slug?: string;
      title?: string;
      question_text?: string | null;
      answer_text?: string | null;
      references_json?: any[] | null;
      status?: string;
      published_at?: string | null;
      is_featured?: boolean;
    },
  ) => {
    return apiClient.put(`/website/fatwas/${id}`, data);
  },
  delete: async (id: string) => {
    return apiClient.delete(`/website/fatwas/${id}`);
  },
};

// Activity Logs API (for settings/admin)
export const activityLogsApi = {
  list: async (params?: {
    page?: number;
    per_page?: number;
    log_name?: string;
    event?: string;
    subject_type?: string;
    causer_id?: string;
    start_date?: string;
    end_date?: string;
    search?: string;
  }) => {
    return apiClient.get<{
      data: import('@/types/api/activityLog').ActivityLog[];
      meta: {
        current_page: number;
        last_page: number;
        per_page: number;
        total: number;
      };
    }>('/activity-logs', params);
  },
  getLogNames: async () => {
    return apiClient.get<{ data: string[] }>('/activity-logs/log-names');
  },
  getEventTypes: async () => {
    return apiClient.get<{ data: string[] }>('/activity-logs/event-types');
  },
  getStats: async () => {
    return apiClient.get<{
      today_count: number;
      week_count: number;
      unique_users_today: number;
      top_events: Array<{ event: string; count: number }>;
    }>('/activity-logs/stats');
  },
};

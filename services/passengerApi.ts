import { ApiResponse, CreateOrderPayload, CalculatePricePayload, Order, Rating, SystemSettings } from '../types';
import { sendToBackend, initializeApiUrl, searchAddress, compareIds } from './api';
import { signOutFirebasePassenger } from './passengerAuth';

export { initializeApiUrl, sendToBackend, searchAddress, compareIds };

/**
 * Passenger-specific API service
 */
export const passengerApi = {
  /**
   * Request OTP for login
   */
  requestOTP: (phone: string): Promise<ApiResponse<any>> =>
    sendToBackend('requestOTP', { phone, type: 'passenger' }),

  /**
   * Verify OTP
   */
  verifyOTP: (phone: string, otp: string, name?: string): Promise<ApiResponse<any>> =>
    sendToBackend('verifyOTP', { phone, otp, type: 'passenger', name }),

  /**
   * Calculate ride price
   */
  calculatePrice: (payload: CalculatePricePayload): Promise<ApiResponse<any>> =>
    sendToBackend('calculatePrice', payload),

  /**
   * Create a new order
   */
  createOrder: (payload: CreateOrderPayload): Promise<ApiResponse<any>> =>
    sendToBackend('createOrder', payload),

  /**
   * Get current status of an order
   */
  getOrderStatus: (orderId: string, phone?: string): Promise<ApiResponse<Order>> =>
    sendToBackend('getOrderStatus', { orderId, phone: phone || localStorage.getItem('taxi_passenger_phone') || '' }, { token: localStorage.getItem('taxi_passenger_token') || '' }),

  /**
   * Cancel an existing order
   */
  cancelOrder: (orderId: string): Promise<ApiResponse<any>> =>
    // FE-07: Pass token explicitly for consistency; sendToBackend falls back
    // via PASSENGER_SESSION_ACTIONS but explicit is safer if the Set changes.
    sendToBackend('cancelOrder', { orderId }, { token: localStorage.getItem('taxi_passenger_token') || '' }),

  /**
   * Submit driver rating
   */
  submitRating: (rating: Partial<Rating> & { orderId: string; ratingToken: string }): Promise<ApiResponse<any>> =>
    sendToBackend('submitRating', rating),

  /**
   * Get passenger ride history (MISSING-002)
   */
  getHistory: (page: number = 1, limit: number = 10): Promise<ApiResponse<any>> => {
    const phone = localStorage.getItem('taxi_passenger_phone') || '';
    const token = localStorage.getItem('taxi_passenger_token') || '';
    return sendToBackend('getPassengerHistory', { phone, page, limit }, { token });
  },

  /**
   * Get system settings (public)
   */
  getSettings: (): Promise<ApiResponse<SystemSettings>> =>
    sendToBackend('getSystemSettings', {}, { raw: true })
};

/* ===============================
   Transport failures vs. server answers
   =============================== */

/** Messages sendToBackend returns when the request never produced a server answer. */
const TRANSPORT_ERROR_MESSAGES = new Set([
  'הבקשה ארכה מדי. אנא בדוק את החיבור לאינטרנט.',
  'בעיה בתקשורת לשרת.',
  'כתובת השרת לא הוגדרה.',
  'תגובה לא תקינה מהשרת',
]);

const TRANSPORT_ERROR_CODES = /^(HTTP_\d+|SERVER_BUSY_HTML|PARSE_ERROR|GATEWAY_OFFLINE|TIMEOUT|NETWORK_ERROR)$/;

/**
 * True when a failed response means "we could not reach the server" (offline,
 * timeout, gateway/HTML error page), as opposed to the server answering "no".
 * sendToBackend never throws, so callers need this to decide between offering
 * a retry and treating the answer as final.
 */
export const isTransportFailure = (response: ApiResponse<unknown> | null | undefined): boolean => {
  if (!response) return true;
  if (response.ok) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const code = String((response as { error_code?: string }).error_code || '');
  if (code && TRANSPORT_ERROR_CODES.test(code)) return true;
  return TRANSPORT_ERROR_MESSAGES.has(String(response.error || ''));
};

export type PassengerSessionCheck = 'valid' | 'rejected' | 'unreachable';

const SESSION_CHECK_TIMEOUT_MS = 15_000;
const SESSION_CACHE_MS = 5 * 60 * 1000;
let verifiedSession: { phone: string; token: string; at: number } | null = null;

/** A session verified a moment ago does not need another round trip on every page change. */
export const isPassengerSessionFresh = (phone: string, token: string): boolean =>
  !!verifiedSession &&
  verifiedSession.phone === phone &&
  verifiedSession.token === token &&
  Date.now() - verifiedSession.at < SESSION_CACHE_MS;

export const forgetPassengerSessionCheck = (): void => {
  verifiedSession = null;
};

/**
 * Ask the server whether the stored passenger session is still good.
 * 'unreachable' means no answer (offer a retry); 'rejected' means the server
 * explicitly refused the phone/token pair (the user must log in again).
 */
export const verifyPassengerSession = async (phone: string, token: string): Promise<PassengerSessionCheck> => {
  if (isPassengerSessionFresh(phone, token)) return 'valid';
  let response: ApiResponse<unknown>;
  try {
    response = await sendToBackend('verifyPassengerToken', { phone, token }, { timeoutMs: SESSION_CHECK_TIMEOUT_MS });
  } catch {
    return 'unreachable';
  }
  if (response.ok) {
    verifiedSession = { phone, token, at: Date.now() };
    return 'valid';
  }
  return isTransportFailure(response) ? 'unreachable' : 'rejected';
};

/** Remove everything that identifies the passenger on this device. */
export const clearPassengerSession = (): void => {
  forgetPassengerSessionCheck();
  void signOutFirebasePassenger();
  localStorage.removeItem('taxi_passenger_phone');
  localStorage.removeItem('taxi_passenger_token');
  localStorage.removeItem('taxi_passenger_profile');
  localStorage.removeItem('taxi_passenger_notifications');
  localStorage.removeItem(RECENT_ROUTES_KEY);
  try {
    sessionStorage.removeItem(ORDER_DRAFT_KEY);
  } catch {
    // Session storage can be unavailable; nothing to clear then.
  }
};

/* ===============================
   Recent routes and the order draft
   =============================== */

export interface PassengerRoute {
  pickupAddress: string;
  pickupExactAddress?: string;
  destinationAddress: string;
  destinationExactAddress?: string;
  pickupLat?: number;
  pickupLng?: number;
  destLat?: number;
  destLng?: number;
}

const RECENT_ROUTES_KEY = 'taxi_passenger_recent_routes';
export const ORDER_DRAFT_KEY = 'taxi_passenger_order_draft';
const MAX_RECENT_ROUTES = 3;

/** Statuses in which a ride is still in front of the passenger. */
export const ACTIVE_ORDER_STATUSES = [
  'pending', 'broadcasted', 'assigned', 'confirmed', 'waiting_approval', 'paid',
  'on_route', 'driver_en_route', 'arrived', 'passenger_picked_up', 'in_progress',
];

export const isActiveOrderStatus = (status: unknown): boolean =>
  ACTIVE_ORDER_STATUSES.includes(String(status || '').trim().toLowerCase());

const toFiniteNumber = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed !== 0 ? parsed : undefined;
};

const routeKey = (route: PassengerRoute): string =>
  [route.pickupAddress, route.pickupExactAddress, route.destinationAddress, route.destinationExactAddress]
    .map(part => String(part || '').trim().toLocaleLowerCase())
    .join('|');

/** The most recent distinct routes found in a ride-history list (newest first). */
export const extractRecentRoutes = (orders: Array<Partial<Order>>): PassengerRoute[] => {
  const seen = new Set<string>();
  const routes: PassengerRoute[] = [];
  for (const item of orders) {
    // History rows may carry the destination coordinates under either name.
    const order = item as Partial<Order> & { destLat?: unknown; destLng?: unknown };
    const pickupAddress = String(order?.pickupAddress || '').trim();
    const destinationAddress = String(order?.destinationAddress || '').trim();
    if (!pickupAddress || !destinationAddress) continue;
    const route: PassengerRoute = {
      pickupAddress,
      pickupExactAddress: String(order.pickupExactAddress || '').trim() || undefined,
      destinationAddress,
      destinationExactAddress: String(order.destinationExactAddress || '').trim() || undefined,
      pickupLat: toFiniteNumber(order.pickupLat),
      pickupLng: toFiniteNumber(order.pickupLng),
      destLat: toFiniteNumber(order.destinationLat ?? order.destLat),
      destLng: toFiniteNumber(order.destinationLng ?? order.destLng),
    };
    const key = routeKey(route);
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push(route);
    if (routes.length >= MAX_RECENT_ROUTES) break;
  }
  return routes;
};

/** Recent routes cached on this device for the logged-in phone (empty when none). */
export const loadRecentRoutes = (): PassengerRoute[] => {
  try {
    const raw = localStorage.getItem(RECENT_ROUTES_KEY);
    if (!raw) return [];
    const cached = JSON.parse(raw) as { phone?: string; routes?: PassengerRoute[] };
    if (cached?.phone !== localStorage.getItem('taxi_passenger_phone') || !Array.isArray(cached.routes)) return [];
    return cached.routes
      .filter(route => route && typeof route.pickupAddress === 'string' && typeof route.destinationAddress === 'string')
      .slice(0, MAX_RECENT_ROUTES);
  } catch {
    return [];
  }
};

export const saveRecentRoutes = (routes: PassengerRoute[]): void => {
  try {
    localStorage.setItem(RECENT_ROUTES_KEY, JSON.stringify({
      phone: localStorage.getItem('taxi_passenger_phone') || '',
      routes: routes.slice(0, MAX_RECENT_ROUTES),
    }));
  } catch {
    // The chips are a convenience; a full storage must not break ordering.
  }
};

/** Refresh the cached recent routes from the server; returns what is now cached. */
export const refreshRecentRoutes = async (): Promise<PassengerRoute[]> => {
  const response = await passengerApi.getHistory(1, 20);
  if (!response.ok || !response.data) return loadRecentRoutes();
  const routes = extractRecentRoutes(Array.isArray(response.data.items) ? response.data.items : []);
  saveRecentRoutes(routes);
  return routes;
};

/**
 * Pre-fill the order form with a known route (used by "order again").
 * The order page reads this draft on mount.
 */
export const saveOrderDraftRoute = (route: PassengerRoute): void => {
  try {
    sessionStorage.setItem(ORDER_DRAFT_KEY, JSON.stringify({ values: route, scheduleMode: 'now' }));
  } catch {
    // Without session storage the order page simply opens empty.
  }
};

// Re-exports for backward compatibility
export const requestOTP = passengerApi.requestOTP;
export const verifyOTP = passengerApi.verifyOTP;
export const calculatePrice = passengerApi.calculatePrice;
export const createOrder = passengerApi.createOrder;
export const getOrderStatus = passengerApi.getOrderStatus;
export const cancelOrder = passengerApi.cancelOrder;
export const submitRating = passengerApi.submitRating;
export const getPassengerHistory = passengerApi.getHistory;
export const getSystemSettings = passengerApi.getSettings;
export const getTaxiNews = () => sendToBackend<any[]>('getTaxiNews');

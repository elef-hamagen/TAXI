import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFile(path.join(root, relativePath), 'utf8');

test('passenger prices are tied to the full quote input and recalculated by GAS at creation', async () => {
  const [form, handler, creation] = await Promise.all([
    read('pages/CustomerOrder.tsx'),
    read('GS/api/ActionHandlers.Orders.gs'),
    read('GS/domain/orders/OrderCreation.gs')
  ]);

  assert.match(form, /pickupDate: values\.pickupDate,[\s\S]*pickupTime: values\.pickupTime/);
  assert.match(form, /const getPriceFingerprint = \(values: CustomerOrderForm\): string =>/);
  assert.match(form, /requestId !== priceRequestId\.current \|\| requestFingerprint !== getPriceFingerprint\(getValues\(\)\)/);
  assert.match(form, /pricedFingerprint !== submissionFingerprint \|\| basePrice <= 0/);
  assert.match(form, /price: finalPrice,[\s\S]*tipAmount,/);
  assert.match(handler, /OrderService\.create\(\{ \.\.\.p, _passengerOrder: !isAdmin \}, s\)/);
  assert.match(creation, /const shouldRecalculate = payload\._passengerOrder \|\| !priceVal \|\| priceVal <= 0/);
  assert.match(creation, /JSON\.parse\(pricingResponse\.getContent\(\)\)/);
  assert.match(creation, /priceVal = basePrice \+ tipAmount/);
});

test('passenger price calculation waits until required booking details are complete', async () => {
  const form = await read('pages/CustomerOrder.tsx');

  assert.match(form, /const hasCompletePriceInputs = \(values: CustomerOrderForm\): boolean =>/);
  assert.match(form, /values\.customerName\.trim\(\)\.length >= 2/);
  assert.match(form, /05\\d-\?\\d\{7\}/);
  assert.match(form, /if \(step !== 3 \|\| !hasCompleteOrderForPricing\) return/);
  assert.match(form, /if \(!hasCompletePriceInputs\(currentValues\)\)/);
  assert.match(form, /watchedPriceFingerprint, hasCompleteOrderForPricing, step/);
});

test('GAS order creation returns the resolved price after leaving its pricing try block', async () => {
  const creation = await read('GS/domain/orders/OrderCreation.gs');
  const orderService = {
    _validateCreatePayload: () => ({ ok: true }),
    _resolveOrderDetails: () => ({
      pickupDate: new Date('2026-12-09T10:00:00Z'),
      priceVal: 275,
      pricingRes: null,
      pricingError: ''
    }),
    _generateIdempotencyKey: () => 'request-key',
    _checkDuplicate: () => null,
    _saveOrderRow: () => ({ orderId: 'TAXI-1051' }),
    _enqueuePostCreateActions: () => ({ backend: 'script_properties' }),
    _executePostCreateActions: () => {
      throw new Error('Order creation must not wait for notification delivery');
    }
  };
  const context = vm.createContext({
    OrderService: orderService,
    CONSTANTS: { LOCK_SHORT: 1000 },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    PropertiesService: {
      getScriptProperties: () => ({ setProperty: () => {} })
    },
    Utils: {
      log: () => {},
      json: value => value,
      error: (message, code) => ({ ok: false, error: message, code })
    }
  });
  const methods = vm.runInContext(`${creation}\n_getOrderCreationMethods()`, context);

  const result = methods.create({ price: 275 }, {});

  assert.equal(result.ok, true);
  assert.equal(result.data.orderId, 'TAXI-1051');
  assert.equal(result.data.price, 275);
  assert.equal(result.data.notificationState, 'queued');
});

test('tracking uses the authenticated account phone and logout clears shared passenger state', async () => {
  const [tracking, profile, api] = await Promise.all([
    read('pages/OrderStatus.tsx'),
    read('pages/PassengerProfile.tsx'),
    read('services/passengerApi.ts')
  ]);

  assert.match(tracking, /const trackingPhone = localStorage\.getItem\('taxi_passenger_phone'\)/);
  assert.match(tracking, /setSearchParams\(\{ orderId: requestedOrderId \}\)/);
  assert.doesNotMatch(tracking, /searchParams\.get\(['"]phone['"]\)/);
  assert.match(tracking, /if \(!trackedOrderId \|\| !trackingPhone\) return/);
  assert.match(profile, /const handleLogout = \(\) => \{\s*clearPassengerSession\(\)/);
  assert.match(api, /localStorage\.removeItem\('taxi_passenger_token'\)/);
  assert.match(api, /localStorage\.removeItem\(RECENT_ROUTES_KEY\)/);
  assert.match(api, /sessionStorage\.removeItem\(ORDER_DRAFT_KEY\)/);
});

test('passenger API calls prefer and forward the stored passenger token unchanged', async () => {
  const api = await read('services/api.ts');

  assert.match(api, /const PASSENGER_SESSION_ACTIONS = new Set\(\[[\s\S]*?'verifyPassengerToken'[\s\S]*?'createOrder'[\s\S]*?'getOrderStatus'/);
  assert.match(api, /const passengerToken = localStorage\.getItem\('taxi_passenger_token'\) \|\| ''/);
  assert.match(api, /PASSENGER_SESSION_ACTIONS\.has\(action\) \? passengerToken : ''/);
  assert.match(api, /authToken:\s*token/);
  assert.doesNotMatch(api, /(?:token|authToken)\.startsWith\(/);
});

test('passenger auth uses Firebase Email/Password and Google Sign-In, and MASTER remains optional content only', async () => {
  const [app, docs] = await Promise.all([
    read('apps/PassengerApp.tsx'),
    read('docs/PASSENGER_SITE_ALGORITHM.md')
  ]);

  assert.match(app, /registerPassengerWithEmail/);
  assert.match(app, /loginPassengerWithEmail/);
  assert.match(app, /loginPassengerWithGoogle/);
  assert.match(app, /completePassengerPhoneRegistration/);
  assert.doesNotMatch(app, /completeWhatsAppLogin|startWhatsAppLogin/);
  assert.match(docs, /MASTER הוא מקור תוכן אופציונלי בלבד/);
  assert.match(docs, /VITE_MASTER_CONTENT_ENABLED=true/);
  assert.doesNotMatch(docs, /MASTER.*יש להסיר\/להשבית תלות/);
});

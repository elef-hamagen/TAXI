import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFile(path.join(root, relativePath), 'utf8');

test('payment controls default to paused with ten free rides for each new driver', async () => {
  const [defaults, settingsPage] = await Promise.all([
    read('GS/core/SettingsDefaults.gs'),
    read('pages/Settings.tsx')
  ]);

  assert.match(defaults, /\{key:\s*'PAYMENT_REQUESTS_ENABLED',\s*value:\s*'FALSE'/);
  assert.match(defaults, /\{key:\s*'FREE_RIDES_PER_NEW_DRIVER',\s*value:\s*'10'/);
  assert.match(settingsPage, /בקשות תשלום פעילות \(כבוי כברירת מחדל\)/);
  assert.match(settingsPage, /PAYMENT_REQUESTS_ENABLED = 'FALSE'/);
  assert.match(settingsPage, /מספר נסיעות חינם לכל נהג חדש/);
  assert.match(settingsPage, /Number\.isSafeInteger\(freeRides\)/);
});

test('payment settings preserve canonical keys and verify saves before reflecting them', async () => {
  const [api, adminApi, passengerApi, settingsPage, dashboard, ordersTable, orderDetails, paymentSettings] = await Promise.all([
    read('services/api.ts'),
    read('services/adminApi.ts'),
    read('services/passengerApi.ts'),
    read('pages/Settings.tsx'),
    read('pages/AdminDashboard.tsx'),
    read('components/OrdersTable.tsx'),
    read('components/OrderDetailsModal.tsx'),
    read('utils/paymentSettings.ts')
  ]);

  assert.match(api, /preservePayloadKeys\?: boolean/);
  assert.match(api, /options\.preservePayloadKeys[\s\S]*requestPayload/);
  assert.match(adminApi, /getSystemSettings[\s\S]*\{ raw: true \}/);
  assert.match(adminApi, /saveSettings[\s\S]*preservePayloadKeys: true/);
  assert.match(adminApi, /mode: 'patch' \| 'full'/);
  assert.match(passengerApi, /getSystemSettings', \{\}, \{ raw: true \}/);
  assert.match(settingsPage, /savedSettings = await getSystemSettings\(\{ force: true \}\)/);
  assert.match(settingsPage, /savedPaymentRequests !== expectedPaymentRequests/);
  assert.match(dashboard, /paymentRequestsEnabledFromServer \?\? false/);
  assert.match(dashboard, /paymentRequestsEnabled=\{paymentRequestsEnabled\}/);
  assert.match(ordersTable, /paymentRequestsEnabled &&/);
  assert.match(ordersTable, /!isOrderPaymentExempt\(order\)/);
  assert.match(orderDetails, /paymentRequestsEnabled && !isOrderPaymentExempt\(order\)/);
  assert.match(paymentSettings, /PAYMENT_REQUESTS_ENABLED[\s\S]*PAYMENTREQUESTSENABLED/);
  assert.match(paymentSettings, /GLOBAL_PAUSE[\s\S]*FREE_RIDE/);
  assert.match(paymentSettings, /value \?\? 'FALSE'/);
  assert.match(settingsPage, /renderSectionSave\('payments'/);
  assert.match(settingsPage, /renderSectionSave\('driverApproval'/);
  assert.match(settingsPage, /renderSectionSave\('vehicle'/);
  assert.match(settingsPage, /renderSectionSave\('bridge'/);
  assert.match(settingsPage, /renderSectionSave\('rawEditor'/);
  assert.match(settingsPage, /filter\(key => sectionKeys\?\.includes\(key\)\)/);
  assert.match(settingsPage, /saveSettings\(settingsToSave, isFullSave \? 'full' : 'patch', deleteKeys\)/);
  assert.match(api, /export const getBridgeHealth/);
  assert.match(api, /healthCheck/);
  assert.match(api, /: '';/);
  assert.match(settingsPage, /Render online/);
  assert.match(settingsPage, /statusReady/);
});

test('payment bypass honors the global pause without consuming promo rides and reserves free rides', async () => {
  const source = await read('GS/domain/orders/OrderAssignmentCore.gs');
  const context = vm.createContext({
    OrderStatus: { COMPLETED: 'completed', CANCELLED: 'cancelled' },
    Utils: {
      compareIds: (left, right) => String(left) === String(right),
      normalizeStatus: value => String(value || '').toLowerCase()
    }
  });
  const resolveExemption = vm.runInContext(
    `${source}\n_resolveRidePaymentExemption`,
    context
  );
  const activeFreeReservation = [{
    driver_id: 'DRV-1',
    payment_exemption: 'FREE_RIDE',
    status: 'paid'
  }];
  const completedFreeRide = [{
    driver_id: 'DRV-1',
    payment_exemption: 'FREE_RIDE',
    status: 'completed'
  }];

  assert.equal(resolveExemption({ PAYMENT_REQUESTS_ENABLED: 'FALSE' }, { free_rides_granted: 0 }, [], 'DRV-1'), 'GLOBAL_PAUSE');
  assert.equal(resolveExemption({}, { free_rides_granted: 0 }, [], 'DRV-1'), 'GLOBAL_PAUSE');
  assert.equal(resolveExemption({ PAYMENT_REQUESTS_ENABLED: 'TRUE' }, { free_rides_granted: 1 }, activeFreeReservation, 'DRV-1'), '');
  assert.equal(resolveExemption({ PAYMENT_REQUESTS_ENABLED: 'TRUE' }, { free_rides_granted: 1 }, completedFreeRide, 'DRV-1'), '');
  assert.equal(resolveExemption({ PAYMENT_REQUESTS_ENABLED: 'TRUE' }, { free_rides_granted: 2 }, completedFreeRide, 'DRV-1'), 'FREE_RIDE');
  assert.equal(resolveExemption({ PAYMENT_REQUESTS_ENABLED: 'TRUE' }, { free_rides_granted: 1 }, completedFreeRide, 'DRV-2'), 'FREE_RIDE');
  assert.equal(resolveExemption({ PAYMENT_REQUESTS_ENABLED: 'TRUE' }, { free_rides_granted: 1 }, [{
    ...activeFreeReservation[0],
    status: 'cancelled'
  }], 'DRV-1'), 'FREE_RIDE');
  assert.equal(resolveExemption({ PAYMENT_REQUESTS_ENABLED: 'TRUE' }, { free_rides_granted: 1 }, [], 'DRV-1'), 'FREE_RIDE');
});

test('driver earnings deduct commission only when an eligible commission was actually paid', async () => {
  const source = await read('GS/domain/orders/OrderCompletion.gs');
  const context = vm.createContext({
    Utils: {
      parsePrice: value => Number(String(value || '').replace(/[₪,]/g, '')) || 0
    }
  });
  const getEarnings = vm.runInContext(`${source}\ngetDriverEarningsBreakdown`, context);

  assert.deepEqual(JSON.parse(JSON.stringify(getEarnings({
    price: 100,
    commission: 10,
    driver_profit: 90,
    payment_completed: false,
    payment_exemption: 'GLOBAL_PAUSE'
  }))), {
    grossRevenue: 100,
    commission: 0,
    commissionPaid: false,
    driverProfit: 100
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getEarnings({
    price: 100,
    commission: 10,
    driver_profit: 100,
    payment_completed: 'TRUE'
  }))), {
    grossRevenue: 100,
    commission: 10,
    commissionPaid: true,
    driverProfit: 90
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getEarnings({
    price: 100,
    commission: 10,
    payment_completed: false
  }))), {
    grossRevenue: 100,
    commission: 10,
    commissionPaid: false,
    driverProfit: 100
  });
});

test('server issues the initial per-driver quota once and consumes it only on completed free rides', async () => {
  const [registration, completion, assignment] = await Promise.all([
    read('GS/domain/drivers/DriverRegistration.gs'),
    read('GS/domain/orders/OrderCompletion.gs'),
    read('GS/domain/orders/OrderAssignmentCore.gs')
  ]);

  assert.match(registration, /setVal\('free_rides_granted', freeRides\)/);
  assert.match(registration, /setVal\('free_rides_remaining', freeRides\)/);
  assert.match(assignment, /paymentRequestsEnabled[\s\S]*GLOBAL_PAUSE/);
  assert.match(completion, /!paymentBypassed && paymentCompleted !== 'true'/);
  assert.match(completion, /commission: paymentBypassed \? 0 : fullPrice \* \(commPct \/ 100\)/);
  assert.match(completion, /paymentExemption === 'FREE_RIDE'[\s\S]*completedFreeRides/);
});

test('payment exemptions unlock ride details without recording a real payment', async () => {
  const [details, schema, registrationPage, acceptPage, paymentPage] = await Promise.all([
    read('GS/domain/orders/OrderDetailQueries.gs'),
    read('GS/core/Schema.gs'),
    read('pages/DriverRegistration.tsx'),
    read('pages/AcceptRide.tsx'),
    read('pages/PaymentPortal.tsx')
  ]);

  assert.match(schema, /'payment_exemption'/);
  assert.match(details, /paymentApproved = \['true', '1', 'yes'\]\.includes\(paymentStatus\) \|\| paymentBypassed/);
  assert.match(registrationPage, /registrationOutcome\.paymentBypassed/);
  assert.match(registrationPage, /navigate\(`\/ride\//);
  assert.match(acceptPage, /res\.paymentBypassed === true/);
  assert.match(acceptPage, /navigate\(`\/ride\//);
  assert.match(paymentPage, /if \(res\.data\.paymentBypassed\)/);
  assert.match(paymentPage, /navigate\(`\/ride\//);
});

test('driver completion summary distinguishes paid commission from a bypassed commission', async () => {
  const [completionPage, invoiceCard] = await Promise.all([
    read('pages/CompleteRide.tsx'),
    read('components/complete-ride/InvoiceCard.tsx')
  ]);

  assert.match(completionPage, /reportedCommissionPaid = data\?\.commissionPaid \?\? data\?\.commission_paid/);
  assert.match(completionPage, /driverProfit: commissionPaid \? fullPrice - commission : fullPrice/);
  assert.match(invoiceCard, /commissionPaid \? 'התשלום נקלט' : 'הנסיעה הושלמה'/);
  assert.match(invoiceCard, /commissionPaid \? `−\$\{money\(financeData\?\.commission\)\}` : 'לא נגבתה'/);
  assert.match(invoiceCard, /מלוא מחיר הנסיעה, ללא ניכוי עמלה/);
});

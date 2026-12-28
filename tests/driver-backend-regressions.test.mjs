import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFile(path.join(root, relativePath), 'utf8');

test('driver Firebase and location actions pass the POST allowlist and driver-session guard', async () => {
  const entrypoints = await read('GS/entrypoints/HttpEntrypoints.gs');
  const publicActions = entrypoints.match(/const publicActions = \[([\s\S]*?)\];/)?.[1] || '';
  const driverActions = entrypoints.match(/const driverActions = \[([\s\S]*?)\];/)?.[1] || '';

  for (const action of ['getFirebaseToken', 'updateDriverLocation']) {
    assert.match(publicActions, new RegExp(`['"]${action}['"]`));
    assert.match(driverActions, new RegExp(`['"]${action}['"]`));
  }
});

test('admin driver approval lists legacy pending statuses and only approves pending drivers', async () => {
  const source = await read('GS/domain/drivers/DriverAdministration.gs');
  const rows = [
    ['driver_id', 'status'],
    ['42', 'pending_approval'],
    ['43', ' PENDING '],
    ['44', 'unverified'],
    ['45', 'blocked'],
    ['46', 'active'],
    ['47', 'pending']
  ];
  const sheet = {
    getDataRange: () => ({ getValues: () => rows }),
    getRange: (row, column) => ({
      setValue: value => { rows[row - 1][column - 1] = value; }
    })
  };
  const context = vm.createContext({
    Schema: { Sheets: { DRIVERS: 'Drivers' } },
    DriverStatus: { PENDING: 'pending_approval', ACTIVE: 'active', DELETED: 'deleted' },
    Utils: {
      getData: () => rows.slice(1).map(([driver_id, status]) => ({ driver_id, status })),
      getSS: () => ({ getSheetByName: () => sheet }),
      withLock: (_timeout, callback) => callback(),
      compareIds: (left, right) => String(left) === String(right),
      normalizeHeader: value => String(value).toLowerCase(),
      queueFirebaseRowSync: () => {},
      clearCache: () => {},
      syncFirebaseRow: () => {},
      log: () => {},
      json: value => value,
      error: (message, status) => ({ ok: false, error: message, status })
    }
  });
  const members = vm.runInContext(
    `${source}\n_getDriverAdministrationMembers()`,
    context
  );
  const pending = JSON.parse(JSON.stringify(members.getPending()));

  assert.equal(pending.ok, true);
  assert.deepEqual(pending.data.items.map(driver => driver.driver_id), ['42', '43', '44', '47']);

  const approved = JSON.parse(JSON.stringify(members.approve('42')));
  assert.equal(approved.ok, true);
  assert.equal(rows[1][1], 'active');

  const alreadyApproved = JSON.parse(JSON.stringify(members.approve('46')));
  assert.equal(alreadyApproved.ok, true);
  assert.equal(alreadyApproved.alreadyApproved, true);

  const blocked = JSON.parse(JSON.stringify(members.approve('45')));
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);
  assert.equal(rows[4][1], 'blocked');

  const activeRejection = JSON.parse(JSON.stringify(members.reject('46', 'stale request')));
  assert.equal(activeRejection.ok, false);
  assert.equal(activeRejection.status, 409);
  assert.equal(rows[5][1], 'active');

  const rejected = JSON.parse(JSON.stringify(members.reject('47', 'duplicate application')));
  assert.equal(rejected.ok, true);
  assert.equal(rows[6][1], 'deleted');
});

test('new driver registration clears cached fleet data and syncs the saved row', async () => {
  const source = await read('GS/domain/drivers/DriverRegistration.gs');
  const append = source.indexOf('if (!Utils.appendRowWithRetry(sheet, row))');
  const audit = source.indexOf("Utils.log('AUDIT', 'DriverRegistered'", append);
  assert.notEqual(append, -1);
  assert.notEqual(audit, -1);
  const persistedRegistration = source.slice(append, audit);

  assert.match(persistedRegistration, /SpreadsheetApp\.flush\(\)/);
  assert.match(persistedRegistration, /Utils\.clearCache\('Drivers'\)/);
  assert.match(persistedRegistration, /Utils\.queueFirebaseRowSync\(sheet, rowIndex\)/);
  assert.match(persistedRegistration, /Utils\.syncFirebaseRow\(sheet, rowIndex\)/);
});

test('admin pending driver UI uses camelCase keys returned by the shared API normalizer', async () => {
  const [panel, api] = await Promise.all([
    read('components/PendingDriversPanel.tsx'),
    read('services/api.ts')
  ]);
  assert.match(api, /normalizeResponseKeys\(data\)/);
  assert.match(panel, /driver\.driverId/);
  assert.match(panel, /driver\.driverName/);
  assert.doesNotMatch(panel, /driver\.driver_id|driver\.driver_name/);
});

test('getOrderDetails exposes exact passenger data after recorded payment or a payment exemption', async () => {
  const [config, source] = await Promise.all([
    read('GS/domain/orders/OrderCompletion.gs'),
    read('GS/domain/orders/OrderDetailQueries.gs')
  ]);
  const buildDetails = (paymentCompleted, paymentExemption = '', status = 'assigned') => {
    const driver = { driver_id: '42', phone: '0501234567', status: 'active' };
    const order = {
      order_id: 'TAXI-42',
      driver_id: '42',
      status,
      price: 100,
      commission: 10,
      driver_profit: 90,
      pickup_address: 'אזור איסוף',
      destination_address: 'אזור יעד',
      pickup_exact_address: 'כתובת איסוף מדויקת',
      destination_exact_address: 'כתובת יעד מדויקת',
      pickup_notes: 'הערת איסוף',
      destination_notes: 'הערת יעד',
      customer_name: 'נוסע לדוגמה',
      customer_phone: '0501234567',
      payment_completed: paymentCompleted,
      payment_exemption: paymentExemption
    };
    const context = vm.createContext({
      Schema: { Sheets: { DRIVERS: 'Drivers' }, Columns: { Orders: [] } },
      DriverStatus: { ACTIVE: 'active', DELETED: 'deleted', BLOCKED: 'blocked' },
      OrderStatus: { COMPLETED: 'completed' },
      SheetRepository: { getLite: () => [order] },
      getCommissionPct: () => 10,
      calculateCommissionAmount: () => 10,
      Utils: {
        compareIds: (left, right) => String(left).replace(/^TAXI-/i, '') === String(right).replace(/^TAXI-/i, ''),
        normalizePhone: value => String(value || '').replace(/\D/g, ''),
        checkAuth: (_token, role) => role === 'driver',
        getDataMap: () => new Map([['42', driver]]),
        getLiteData: () => status === 'completed' ? [order] : [],
        normalizeStatus: value => String(value || '').toLowerCase(),
        parsePrice: value => Number(String(value || '').replace(/[₪,]/g, '')) || 0,
        error: (message, status) => ({ ok: false, error: message, status }),
        json: value => value
      }
    });
    const getOrderDetails = vm.runInContext(
      `${config}\n${source}\n_getOrderDetailQueriesMethods().getOrderDetails`,
      context
    );
    return JSON.parse(JSON.stringify(getOrderDetails({
      orderId: 'TAXI-42',
      phone: '0501234567',
      authToken: 'drv_42_session'
    }, {})));
  };

  const waiting = buildDetails('WAITING_APPROVAL').data;
  assert.equal(waiting.payment_approved, false);
  assert.equal(waiting.manager_approved, false);
  assert.equal(waiting.destination_exact_address, null);
  assert.equal(waiting.customer_phone, null);

  const approved = buildDetails('TRUE').data;
  assert.equal(approved.payment_approved, true);
  assert.equal(approved.manager_approved, true);
  assert.equal(approved.destination_exact_address, 'כתובת יעד מדויקת');
  assert.equal(approved.customer_phone, '0501234567');

  const freeRide = buildDetails('FALSE', 'FREE_RIDE').data;
  assert.equal(freeRide.payment_approved, true);
  assert.equal(freeRide.payment_bypassed, true);
  assert.equal(freeRide.commission, 0);
  assert.equal(freeRide.driver_profit, 100);
  assert.equal(freeRide.destination_exact_address, 'כתובת יעד מדויקת');

  const pausedRideBeforeCompletion = buildDetails('FALSE', 'GLOBAL_PAUSE').data;
  assert.equal(pausedRideBeforeCompletion.commission, 0);
  assert.equal(pausedRideBeforeCompletion.driver_profit, 100);

  const pausedRide = buildDetails('FALSE', 'GLOBAL_PAUSE', 'completed').data;
  assert.equal(pausedRide.commission, 0);
  assert.equal(pausedRide.commission_paid, false);
  assert.equal(pausedRide.driver_profit, 100);
  assert.equal(pausedRide.total_revenue, 100);
  assert.equal(pausedRide.total_commission, 0);

  const paidRide = buildDetails('TRUE', '', 'completed').data;
  assert.equal(paidRide.commission, 10);
  assert.equal(paidRide.commission_paid, true);
  assert.equal(paidRide.driver_profit, 90);
  assert.equal(paidRide.total_revenue, 90);
  assert.equal(paidRide.total_commission, 10);
});

test('driver portal returns only the profile fields it needs, not the full driver record', async () => {
  const [config, source] = await Promise.all([
    read('GS/domain/orders/OrderCompletion.gs'),
    read('GS/domain/drivers/DriverPortal.gs')
  ]);
  const rides = [
    {
      driver_id: '42',
      status: 'completed',
      price: 100,
      commission: 10,
      driver_profit: 90,
      payment_completed: 'FALSE',
      payment_exemption: 'GLOBAL_PAUSE'
    },
    {
      driver_id: '42',
      status: 'completed',
      price: 100,
      commission: 10,
      driver_profit: 90,
      payment_completed: 'TRUE',
      payment_exemption: ''
    }
  ];
  const driver = {
    driver_id: '42',
    driver_name: 'נהג לדוגמה',
    phone: '0501234567',
    service_area: 'נתניה',
    license_number: 'LIC-42',
    taxi_plate_number: 'TAXI-42',
    average_rating: 4.8,
    status: 'active',
    session_secret: 'must-not-be-returned'
  };
  const context = vm.createContext({
    DriverStatus: { ACTIVE: 'active', DELETED: 'deleted' },
    OrderStatus: { COMPLETED: 'completed' },
    SettingsService: { getMap: () => ({}) },
    Utils: {
      checkAuth: () => true,
      getDataMap: () => new Map([['42', driver]]),
      getLiteData: () => rides,
      compareIds: (left, right) => String(left) === String(right),
      normalizeStatus: value => String(value || '').toLowerCase(),
      parsePrice: value => Number(value) || 0,
      toSnakeCase: value => JSON.parse(JSON.stringify(value)),
      json: value => value,
      log: () => {}
    }
  });
  const getPortalData = vm.runInContext(
    `${config}\n${source}\n_getDriverPortalMembers().getPortalData`,
    context
  );
  const response = JSON.parse(JSON.stringify(getPortalData('drv_42_session', {})));

  assert.equal(response.ok, true);
  assert.equal(response.data.driver.driver_id, '42');
  assert.equal(response.data.driver.average_rating, 4.8);
  assert.equal(Object.hasOwn(response.data.driver, 'session_secret'), false);
  assert.equal(response.data.stats.grossRevenue, 200);
  assert.equal(response.data.stats.totalEarnings, 190);
  assert.equal(response.data.stats.totalCommission, 10);
});

test('PayPal return reports payment and returns to server-authoritative ride status', async () => {
  const source = await read('pages/PaymentPortal.tsx');
  const start = source.indexOf("const urlStatus = searchParams.get('status');");
  const end = source.indexOf('let isActive = true;', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const returnFlow = source.slice(start, end);

  assert.match(returnFlow, /driverApi\.markPaymentCompleted/);
  assert.match(returnFlow, /navigate\(`\/ride\/\$\{encodeURIComponent\(orderId\)\}[\s\S]*paymentReported=true/);
  assert.doesNotMatch(returnFlow, /setStatus\('success'\)/);
});

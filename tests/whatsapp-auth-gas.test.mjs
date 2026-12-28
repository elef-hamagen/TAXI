import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gas = path.join(root, 'GS', 'security');

function makeUtils() {
  return {
    error: (error, code) => ({ ok: false, error, code }),
    json: (body) => body,
    getWhatsAppUrls: () => ['https://bridge.example'],
    getSecret: () => 'server-only-bridge-key',
    normalizePhone: (value) => String(value || '').replace(/\D/g, '').replace(/^972/, '0'),
    generateSalt: () => 'passenger-session-secret',
    getData: () => [],
    log: () => {}
  };
}

test('legacy passenger and driver OTP login endpoints are disabled', async () => {
  const requestSource = await fs.readFile(path.join(gas, 'AuthOtpRequest.gs'), 'utf8');
  const verifySource = await fs.readFile(path.join(gas, 'AuthOtpVerification.gs'), 'utf8');
  const utils = makeUtils();
  const request = new Function('Utils', `${requestSource}; return _getAuthOtpRequestMembers();`)(utils);
  const verify = new Function('Utils', `${verifySource}; return _getAuthOtpVerificationMembers();`)(utils);

  assert.equal(request.requestOTP({ phone: '0501234567', type: 'passenger' }, {}, '').code, 410);
  assert.equal(request.requestOTP({ phone: '0501234567', type: 'driver' }, {}, '').code, 410);
  assert.equal(verify.verifyOTP({ phone: '0501234567', otp: '123456', type: 'passenger' }, {}, '').code, 410);
  assert.equal(verify.verifyOTP({ phone: '0501234567', otp: '123456', type: 'driver' }, {}, '').code, 410);
});

test('GAS issues driver login only for the bridge-verified WhatsApp role and phone', async () => {
  const source = await fs.readFile(path.join(gas, 'AuthWhatsAppLogin.gs'), 'utf8');
  const utils = makeUtils();
  const calls = [];
  const service = new Function(
    'Utils',
    'UrlFetchApp',
    'authRateLimitPass',
    'DriverService',
    'CustomerService',
    `${source}; return _getAuthWhatsAppLoginMembers();`
  )(
    utils,
    {
      fetch: (url, options) => {
        calls.push({ url, options });
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            success: true,
            phone: '0501234567',
            role: 'driver'
          })
        };
      }
    },
    () => true,
    {
      login: (phone) => ({ ok: true, data: { phone, token: 'driver-session' } }),
      markPhoneVerified: () => ({ ok: true })
    },
    { updateProfile: () => { throw new Error('Passenger profile must not be modified'); } }
  );
  const sessionId = 'a'.repeat(43);
  const result = service.completeWhatsAppLogin({ sessionId, role: 'driver' }, { BRIDGE_API_KEY: 'key' });

  assert.equal(result.ok, true);
  assert.equal(result.data.token, 'driver-session');
  assert.equal(result.data.phone, '0501234567');
  assert.equal(calls[0].url, 'https://bridge.example/whatsapp-auth/claim');
  assert.equal(calls[0].options.headers['x-api-key'], 'server-only-bridge-key');
  assert.deepEqual(JSON.parse(calls[0].options.payload), {
    sessionId,
    claimId: `whatsapp-login:driver:${sessionId}`,
    expectedRole: 'driver',
    expectedPhone: ''
  });
});

test('GAS phone normalization preserves international numbers and does not truncate digits', async () => {
  const source = await fs.readFile(path.join(root, 'GS', 'core', 'UtilsPhones.gs'), 'utf8');
  const utils = {};
  const members = new Function(
    'Utils',
    `${source}; return _getUtilsPhonesMembers();`
  )(utils);
  utils.PhoneFormatter = members.PhoneFormatter;

  assert.equal(members.normalizePhone('+1 (202) 555-0123'), '12025550123');
  assert.equal(members.normalizePhone('5123456789'), '5123456789');
  assert.equal(members.normalizePhone('+972 50-123-4567'), '0501234567');
  assert.equal(members.PhoneFormatter.isValid('+1 (202) 555-0123'), true);
});

test('GAS does not issue credentials when the client role differs from the verified role', async () => {
  const source = await fs.readFile(path.join(gas, 'AuthWhatsAppLogin.gs'), 'utf8');
  const utils = makeUtils();
  let loginIssued = false;
  const service = new Function(
    'Utils',
    'UrlFetchApp',
    'authRateLimitPass',
    'DriverService',
    'CustomerService',
    `${source}; return _getAuthWhatsAppLoginMembers();`
  )(
    utils,
    {
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ success: true, phone: '0501234567', role: 'passenger' })
      })
    },
    () => true,
    {
      login: () => { loginIssued = true; return { ok: true }; },
      markPhoneVerified: () => ({ ok: true })
    },
    { updateProfile: () => { loginIssued = true; } }
  );
  const result = service.completeWhatsAppLogin({ sessionId: 'b'.repeat(43), role: 'driver' }, {});

  assert.equal(result.ok, false);
  assert.equal(loginIssued, false);
});

test('GAS rejects passenger WhatsApp login because passengers authenticate via Firebase', async () => {
  const source = await fs.readFile(path.join(gas, 'AuthWhatsAppLogin.gs'), 'utf8');
  const utils = makeUtils();
  const service = new Function(
    'Utils',
    'UrlFetchApp',
    'authRateLimitPass',
    'DriverService',
    'CustomerService',
    `${source}; return _getAuthWhatsAppLoginMembers();`
  )(
    utils,
    {
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ success: true, phone: '0501234567', role: 'passenger' })
      })
    },
    () => true,
    { login: () => { throw new Error('Driver login must not be used'); } },
    { updateProfile: () => { throw new Error('Passenger WhatsApp profile update must not be called'); } }
  );
  const result = service.completeWhatsAppLogin({ sessionId: 'd'.repeat(43), role: 'passenger' }, {});

  assert.equal(result.ok, false);
  assert.equal(result.code, 410);
});

test('new driver registration requires WhatsApp proof and follows the station approval setting', async () => {
  const source = await fs.readFile(path.join(root, 'GS', 'api', 'ActionHandlers.Drivers.gs'), 'utf8');
  const calls = [];
  const utils = {
    ...makeUtils(),
    checkAuth: () => false
  };
  const handlers = new Function(
    'Utils',
    'AuthService',
    'DriverService',
    'DriverStatus',
    'VehicleLookupService',
    'isDriverApprovalRequired',
    `${source}; return _getDriversActionHandlers();`
  )(
    utils,
    {
      claimDriverPhoneVerification: (sessionId, phone) => ({
        ok: sessionId === 'verified-session' && phone === '0501234567'
      })
    },
    {
      register: (payload, status) => {
        calls.push({ payload, status });
        return { ok: true };
      }
    },
    { ACTIVE: 'active', PENDING: 'pending_approval' },
    {
      normalizePlate: plate => String(plate || '').replace(/\D/g, ''),
      emptyResult: (status, plate) => ({ status, plate }),
      lookup: plate => ({ status: 'verified', plate }),
      isDuplicatePlate: () => false,
      registrationPolicy: (vehicle, settings, isAdmin, duplicatePlate) => {
        const approvalRequired = settings.REQUIRE_DRIVER_APPROVAL === true;
        return {
          ok: true,
          status: approvalRequired ? 'pending_approval' : 'active',
          autoApproved: !approvalRequired,
          approvalSource: approvalRequired ? '' : 'auto_vehicle',
          flags: duplicatePlate ? ['duplicate_plate'] : []
        };
      }
    },
    (settings) => settings.REQUIRE_DRIVER_APPROVAL === true
  );

  const missingProof = handlers.registerDriverSelf({ phone: '0501234567' }, {}, '');
  assert.equal(missingProof.ok, false);
  assert.equal(missingProof.code, 401);

  handlers.registerDriverSelf(
    { phone: '0501234567', whatsappSessionId: 'verified-session' },
    { REQUIRE_DRIVER_APPROVAL: false },
    ''
  );
  assert.equal(calls[0].status, 'active');
  assert.equal(calls[0].payload.phone_verified, true);

  handlers.registerDriverSelf(
    { phone: '0501234567', whatsappSessionId: 'verified-session' },
    { REQUIRE_DRIVER_APPROVAL: true },
    ''
  );
  assert.equal(calls[1].status, 'pending_approval');
});

test('legacy driver registration action is admin-only', async () => {
  const source = await fs.readFile(path.join(root, 'GS', 'api', 'ActionHandlers.Drivers.gs'), 'utf8');
  let registered = false;
  const handlers = new Function(
    'Utils',
    'DriverService',
    'DriverStatus',
    `${source}; return _getDriversActionHandlers();`
  )(
    { ...makeUtils(), checkAuth: () => false },
    { register: () => { registered = true; return { ok: true }; } },
    { ACTIVE: 'active' }
  );

  const result = handlers.registerDriver({}, {}, '');
  assert.equal(result.ok, false);
  assert.equal(result.code, 401);
  assert.equal(registered, false);
});

test('Firebase driver profile projection includes verified phone state', async () => {
  const source = await fs.readFile(path.join(root, 'GS', 'integrations', 'FirebaseLiveSync.gs'), 'utf8');
  const writes = [];
  const sync = new Function(
    'Firebase',
    'Utils',
    `${source}; return _getFirebaseLiveSyncMembers();`
  )(
    { _safeRequest: (path, method, profile) => writes.push({ path, method, profile }) },
    { log: () => {} }
  );

  sync._syncRoleViews('Drivers', {
    driver_id: 'DRV-1001',
    phone: '0501234567',
    phone_verified: true
  }, {});

  assert.equal(writes[0].path, 'driver_views/DRV-1001/profile');
  assert.equal(writes[0].profile.phone_verified, true);
});

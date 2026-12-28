import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gasRoot = path.join(repositoryRoot, 'GS');
const listGasFiles = async directory => {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async entry => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listGasFiles(entryPath);
    return entry.isFile() && entry.name.endsWith('.gs') ? [entryPath] : [];
  }));
  return nested.flat();
};
const gasFiles = (await listGasFiles(gasRoot))
  .map(file => path.relative(gasRoot, file).split(path.sep).join('/'))
  .sort();
const claspConfig = JSON.parse(await fs.readFile(path.join(gasRoot, '.clasp.json'), 'utf8'));
const pushOrder = claspConfig.filePushOrder;
const addedOperationalActions = [
  'completeWhatsAppLogin',
  'confirmDriverForOffer',
  'getManagedTriggerStatus',
  'setupManagedTriggers',
  'deleteManagedTriggers',
  'getFirebaseSyncQueueStatus',
  'retryFirebaseSyncQueue',
  'getPilotMetrics',
  'getBusinessHealthReport',
  'lookupVehicle',
  'adminRecheckVehicle'
];

test('GS retains all API action names and every source file parses', async () => {
  const handlerSources = await Promise.all(
    gasFiles
      .filter((file) => file.startsWith('api/ActionHandlers.') && !file.endsWith('ActionHandlers.gs'))
      .map((file) => fs.readFile(path.join(gasRoot, file), 'utf8'))
  );
  const migratedActionNames = handlerSources.flatMap((source) =>
    [...source.matchAll(/^  '([^']+)'\s*:/gm)].map((match) => match[1])
  );
  const registrySource = await fs.readFile(path.join(gasRoot, 'api', 'ActionHandlers.gs'), 'utf8');
  const registeredActionNames = vm.runInNewContext(
    `${handlerSources.join('\n')}\n${registrySource}\nObject.keys(ActionHandlers)`
  );
  const migratedSources = await Promise.all(gasFiles.map((file) => fs.readFile(path.join(gasRoot, file), 'utf8')));
  const architectureMap = await fs.readFile(path.join(gasRoot, 'ARCHITECTURE.md'), 'utf8');
  const documentedInventory = architectureMap
    .split('### Authentication and access', 2)[1]
    .split('## Deliberately not configured', 1)[0];
  const documentedActions = [...documentedInventory.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1]);

  assert.equal(migratedActionNames.length, 134);
  assert.equal(new Set(migratedActionNames).size, 134);
  for (const name of addedOperationalActions) assert.ok(migratedActionNames.includes(name), `${name} must be available`);
  assert.deepEqual([...registeredActionNames].sort(), [...migratedActionNames].sort());
  assert.deepEqual([...documentedActions].sort(), [...migratedActionNames].sort());
  for (const [index, relativePath] of gasFiles.entries()) {
    assert.doesNotThrow(() => new Function(migratedSources[index]), `${relativePath} must parse as JavaScript`);
  }
});

test('GS modules load together with the complete set of runtime facades', async () => {
  const sources = await Promise.all(
    pushOrder.map((file) => fs.readFile(path.join(gasRoot, file), 'utf8'))
  );
  const source = sources.join('\n');

  assert.doesNotThrow(() => new Function(source), 'All modules must parse in one shared GAS global');
  const runtime = vm.runInNewContext(
    `${source}\n({ ActionHandlers, AuthService, BotService, ConnectivityService, CustomerService, ` +
    `DashboardService, DriverService, DriverStatsService, Firebase, FirebaseSync, GraphHopperService, ` +
    `NotificationQueue, NotificationService, OrderService, SettingsService, WhatsAppService, Utils })`
  );

  assert.equal(Object.keys(runtime.ActionHandlers).length, 134);
  assert.equal(typeof runtime.AuthService.loginWithFirebaseToken, 'function');
  assert.equal(typeof runtime.NotificationService.handleTelegramMessage, 'function');
  assert.equal(typeof runtime.NotificationService.sendAdminAlert, 'function');
  assert.equal(typeof runtime.OrderService.update, 'function');
  assert.equal(typeof runtime.SettingsService.getMap, 'function');
  assert.equal(typeof runtime.Firebase.syncSheetRow, 'function');
  assert.equal(typeof runtime.WhatsAppService.sendMessage, 'function');
});

test('settings cleanup canonicalizes legacy keys and keeps runtime state out of Settings', async () => {
  const securitySource = await fs.readFile(path.join(gasRoot, 'domain', 'settings', 'SettingsSecurity.gs'), 'utf8');
  const readSource = await fs.readFile(path.join(gasRoot, 'domain', 'settings', 'SettingsRead.gs'), 'utf8');
  const writeSource = await fs.readFile(path.join(gasRoot, 'domain', 'settings', 'SettingsWrite.gs'), 'utf8');
  const setupSource = await fs.readFile(path.join(gasRoot, 'operations', 'SpreadsheetOperations.gs'), 'utf8');
  const systemSetupSource = await fs.readFile(path.join(gasRoot, 'operations', 'SystemSetup.gs'), 'utf8');
  const settingsActions = await fs.readFile(path.join(gasRoot, 'api', 'ActionHandlers.Settings.gs'), 'utf8');
  const integrationsActions = await fs.readFile(path.join(gasRoot, 'api', 'ActionHandlers.Integrations.gs'), 'utf8');

  assert.match(securitySource, /WHATSAPP_BOT_NUMBER_PASSENGER/);
  assert.match(securitySource, /WHATSAPPBOTNUMBERPASSENGER/);
  assert.match(securitySource, /normalized\.startsWith\('unassigned_order_attempt'\)/);
  assert.match(securitySource, /normalized === 'tg_alert_cooldown'/);
  assert.match(readSource, /Added missing canonical defaults only/);
  assert.match(readSource, /preserve every existing canonical value/);
  assert.match(readSource, /PAYMENT_REQUESTS_ENABLED_DEFAULT_OFF_V1/);
  assert.match(readSource, /props\.setProperty\(paymentRequestsMigrationMarker/);
  assert.match(readSource, /setValue\('FALSE'\)/);
  assert.match(securitySource, /normalized === 'payment_requests_enabled_default_off_v1'/);
  assert.match(writeSource, /canonicalKey === 'LAST_ORDER_ID' \|\| canonicalKey === 'LAST_DRIVER_ID'/);
  assert.match(writeSource, /Settings: Ignored internal runtime key submitted by client/);
  assert.match(writeSource, /saveMode === 'full'/);
  assert.doesNotMatch(writeSource, /submittedCanonicalKeys\.size >=/);
  assert.match(settingsActions, /mode: p\.mode,[\s\S]*deleteKeys: p\.deleteKeys/);
  assert.match(integrationsActions, /healthCheck \? 'health' : 'status'/);
  assert.match(integrationsActions, /healthCheck \? \{\} : \{ 'x-api-key': key \}/);
  assert.match(setupSource, /WHATSAPP_BOT_NUMBER_PASSENGER: '972549363591'/);
  assert.match(setupSource, /WHATSAPP_BOT_NUMBER_DRIVER: '972549027412'/);
  assert.match(setupSource, /WHATSAPP_BOT_NUMBER_ADMIN: '972533397519'/);
  assert.match(setupSource, /Deployment setting repaired/);
  assert.doesNotMatch(setupSource, /WHATSAPP_RENDER_URL:\s*['"]https:/);
  assert.doesNotMatch(systemSetupSource, /https:\/\/taxi-[^'"]+\.onrender\.com/);
  assert.match(systemSetupSource, /Render URL retained from canonical settings/);
});

test('payment-request rollout migration runs once and preserves a later admin edit', async () => {
  const readSource = await fs.readFile(path.join(gasRoot, 'domain', 'settings', 'SettingsRead.gs'), 'utf8');
  const rows = [
    ['key', 'value'],
    ['PAYMENT_REQUESTS_ENABLED', 'TRUE']
  ];
  const sheet = {
    getDataRange: () => ({ getValues: () => rows.map(row => [...row]) }),
    getRange: (row, column) => ({
      setValue: value => { rows[row - 1][column - 1] = value; }
    })
  };
  const properties = new Map();
  let scriptCacheValue = null;
  const context = vm.createContext({
    DEFAULT_SETTINGS: [{ key: 'PAYMENT_REQUESTS_ENABLED', value: 'FALSE' }],
    Schema: { Sheets: { SETTINGS: 'Settings' } },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) || null,
      setProperty: (key, value) => properties.set(key, value),
      getProperties: () => Object.fromEntries(properties)
    }) },
    CacheService: { getScriptCache: () => ({
      get: () => scriptCacheValue,
      remove: () => { scriptCacheValue = null; },
      put: (_key, value) => { scriptCacheValue = value; }
    }) },
    SpreadsheetApp: { flush: () => {} },
    Utils: {
      getSS: () => ({ getSheetByName: () => sheet }),
      log: () => {}
    },
    Utilities: { formatDate: value => String(value) }
  });

  context.SettingsService = {
    CACHE_TTL: 0,
    SCRIPT_CACHE_KEY: 'settings',
    _cache: null,
    _cacheTime: 0,
    _canonicalizeSettingKey: key => String(key || '').trim(),
    _isInternalKey: () => false,
    _stripInternalKeys: () => {},
    applyLegacyAliases: map => map
  };
  const members = vm.runInContext(`${readSource}\n_getSettingsReadMembers()`, context);

  const afterMigration = members.getMap(true);
  assert.equal(rows[1][1], 'FALSE');
  assert.equal(afterMigration.PAYMENT_REQUESTS_ENABLED, 'FALSE');
  assert.ok(properties.has('PAYMENT_REQUESTS_ENABLED_DEFAULT_OFF_V1'));

  rows[1][1] = 'TRUE';
  const afterAdminEdit = members.getMap(true);
  assert.equal(rows[1][1], 'TRUE');
  assert.equal(afterAdminEdit.PAYMENT_REQUESTS_ENABLED, 'TRUE');
});

test('Render WhatsApp URL defaults to the canonical host and is exposed by GAS settings', async () => {
  const [settingsDefaults, settingsViews, api, whatsappLogin] = await Promise.all([
    fs.readFile(path.join(gasRoot, 'core', 'SettingsDefaults.gs'), 'utf8'),
    fs.readFile(path.join(gasRoot, 'domain', 'settings', 'SettingsViews.gs'), 'utf8'),
    fs.readFile(path.join(repositoryRoot, 'services', 'api.ts'), 'utf8'),
    fs.readFile(path.join(repositoryRoot, 'services', 'whatsappLogin.ts'), 'utf8')
  ]);

  assert.match(settingsDefaults, /WHATSAPP_RENDER_URL', value: 'https:\/\/taxi-3f6x\.onrender\.com'/);
  assert.match(settingsViews, /'WHATSAPP_RENDER_URL'/);
  assert.match(api, /DEFAULT_RENDER_URL = 'https:\/\/taxi-3f6x\.onrender\.com'/);
  assert.match(api, /getRenderUrlFromSettings[\s\S]*getSystemSettings[\s\S]*WHATSAPP_RENDER_URL/);
  assert.match(whatsappLogin, /getRenderUrlFromSettings/);
  assert.doesNotMatch(whatsappLogin, /getRenderUrl\(\)/);
});

test('settings patch saves preserve omitted rows even when the patch is large', async () => {
  const writeSource = await fs.readFile(path.join(gasRoot, 'domain', 'settings', 'SettingsWrite.gs'), 'utf8');
  const settingKeys = Array.from({ length: 22 }, (_, index) => `SETTING_${index}`);
  const rows = [
    ['key', 'value'],
    ...settingKeys.map(key => [key, 'existing'])
  ];
  const sheet = {
    getLastRow: () => rows.length,
    getDataRange: () => ({ getValues: () => rows.map(row => [...row]) }),
    getRange: (row, column) => ({
      getValue: () => rows[row - 1][column - 1],
      setValue: value => { rows[row - 1][column - 1] = value; }
    }),
    appendRow: row => rows.push([...row]),
    deleteRow: row => rows.splice(row - 1, 1)
  };
  const properties = new Map();
  const context = vm.createContext({
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) || null,
      setProperty: (key, value) => properties.set(key, value)
    }) },
    CacheService: { getScriptCache: () => ({ remove: () => {} }) },
    SpreadsheetApp: { flush: () => {} },
    Schema: { Sheets: { SETTINGS: 'Settings' } },
    Utils: {
      getSS: () => ({ getSheetByName: () => sheet }),
      log: () => {},
      json: value => value,
      error: error => ({ ok: false, error }),
      ensureHeaders: () => {}
    },
    Firebase: { enqueueEntitySync: () => ({ ok: true, ignored: true }) }
  });
  const members = vm.runInContext(
    `${writeSource}\n_getSettingsWriteMembers()`,
    context
  );
  const defaults = settingKeys.map(key => ({ key }));
  context.SettingsService = {
    ...members,
    SCRIPT_CACHE_KEY: 'settings',
    _cache: null,
    _cacheTime: 0,
    _canonicalizeSettingKey: key => String(key || '').trim(),
    _isInternalKey: () => false,
    _isConfigKey: key => defaults.some(item => item.key === key)
  };

  const patch = Object.fromEntries(settingKeys.slice(0, 20).map(key => [key, 'existing']));
  const patchResult = context.SettingsService.save(patch, { mode: 'patch' });
  assert.equal(patchResult.ok, true);
  assert.ok(rows.some(row => row[0] === 'SETTING_20'));
  assert.ok(rows.some(row => row[0] === 'SETTING_21'));

  const fullResult = context.SettingsService.save(patch, { mode: 'full' });
  assert.equal(fullResult.ok, true);
  assert.ok(!rows.some(row => row[0] === 'SETTING_20'));
  assert.ok(!rows.some(row => row[0] === 'SETTING_21'));
});

test('managed trigger removal preserves unrelated project triggers and reports status', async () => {
  const triggerSource = await fs.readFile(path.join(gasRoot, 'operations', 'Triggers.gs'), 'utf8');
  const triggers = [
    { getHandlerFunction: () => 'hourlyMaintenance' },
    { getHandlerFunction: () => 'retryFirebaseOrderSyncQueue' },
    { getHandlerFunction: () => 'customUserTrigger' }
  ];
  const context = vm.createContext({
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      deleteTrigger: (trigger) => triggers.splice(triggers.indexOf(trigger), 1)
    },
    Utils: { log: () => {}, getSS: () => ({ getId: () => 'spreadsheet-id' }) }
  });
  const service = vm.runInContext(`${triggerSource}\nTriggersService`, context);

  const result = service.clearAll();
  assert.equal(result.ok, true);
  assert.equal(result.deleted, 2);
  assert.deepEqual(triggers.map(trigger => trigger.getHandlerFunction()), ['customUserTrigger']);
  const status = service.getStatus();
  assert.equal(status.expectedCount, service.EXPECTED_HANDLERS.length);
  assert.equal(status.missing.length, status.expectedCount);
  assert.equal(status.configuredCount, 0);
});

test('managed trigger status validates every handler event type and source', async () => {
  const triggerSource = await fs.readFile(path.join(gasRoot, 'operations', 'Triggers.gs'), 'utf8');
  const triggers = [];
  const context = vm.createContext({
    ScriptApp: { getProjectTriggers: () => triggers },
    Utils: { getSS: () => ({ getId: () => 'spreadsheet-id' }) }
  });
  const service = vm.runInContext(`${triggerSource}\nTriggersService`, context);
  service.EXPECTED_HANDLERS.forEach(handler => {
    const isEdit = handler === 'onEditInstallable';
    triggers.push({
      getHandlerFunction: () => handler,
      getEventType: () => isEdit ? 'ON_EDIT' : 'CLOCK',
      getTriggerSource: () => isEdit ? 'SPREADSHEETS' : 'CLOCK',
      getTriggerSourceId: () => isEdit ? 'spreadsheet-id' : '',
      getUniqueId: () => handler
    });
  });

  assert.equal(service.getStatus().ok, true);
  triggers.find(trigger => trigger.getHandlerFunction() === 'checkPaymentTimeouts').getEventType = () => 'ON_EDIT';
  const status = service.getStatus();
  assert.equal(status.ok, false);
  assert.deepEqual(status.invalid.map(trigger => trigger.handler), ['checkPaymentTimeouts']);
});

test('system setup orchestrates backup, schema, trigger verification, and Firebase sync in order', async () => {
  const setupSource = await fs.readFile(path.join(gasRoot, 'operations', 'SpreadsheetOperations.gs'), 'utf8');
  assert.match(setupSource, /statsResult\.ok/);
  assert.match(setupSource, /Could not initialize \$\{sheetName\} headers/);
  assert.match(setupSource, /Settings defaults were not persisted/);
  assert.match(setupSource, /NotificationQueue\.HEADERS/);
  assert.ok(setupSource.indexOf('backupSystem()') < setupSource.indexOf('_initializeSystemSchema()'));
  assert.ok(setupSource.indexOf('_initializeSystemSchema()') < setupSource.indexOf('TriggersService.setupAutomation()'));
  assert.match(setupSource, /const triggerStatus = triggerInstall\.data/);
  assert.ok(setupSource.indexOf('TriggersService.setupAutomation()') < setupSource.indexOf('forceSync()'));

  const events = [];
  const leaseProperties = new Map();
  const context = vm.createContext({
    Utils: {
      getSS: () => ({ getId: () => 'spreadsheet-id' }),
      log: () => {},
      json: result => result
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getId: () => 'spreadsheet-id' }),
      getUi: () => { throw new Error('No UI in web app context'); }
    },
    Utilities: { sleep: milliseconds => events.push(`sleep:${milliseconds}`), getUuid: () => 'setup-token' },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => leaseProperties.get(key) || null,
        setProperty: (key, value) => leaseProperties.set(key, value),
        deleteProperty: key => leaseProperties.delete(key)
      })
    },
    backupSystem: () => { events.push('backup'); return { ok: true, fileId: 'backup-id' }; },
    TriggersService: {
      setupAutomation: () => {
        events.push('installTriggers', 'verifyTriggers');
        return {
          ok: true,
          data: { ok: true, missing: [], duplicates: [], unexpected: [], invalid: [] }
        };
      },
      getStatus: () => {
        events.push('unexpectedSecondVerification');
        return { ok: false, missing: ['unexpected-trigger-change'] };
      }
    },
    backupFirebaseDataSnapshot_: () => { events.push('firebaseBackup'); return { ok: true, data: {} }; },
    forceSync: () => { events.push('firebaseSync'); return { ok: true, data: {} }; }
  });
  vm.runInContext(setupSource, context);
  context._initializeSystemSchema = () => {
    events.push('init');
    return { ok: true, data: { steps: [{ name: 'headers', ok: true }] } };
  };

  const result = context.setupSystem();
  assert.equal(result.ok, true);
  assert.deepEqual(events.filter(event => !event.startsWith('sleep:')), [
    'backup', 'init', 'installTriggers', 'verifyTriggers', 'firebaseBackup', 'firebaseSync'
  ]);
  assert.ok(result.data.steps.every(step => step.ok));
});

test('system setup stops before trigger changes and Firebase sync when Init fails', async () => {
  const setupSource = await fs.readFile(path.join(gasRoot, 'operations', 'SpreadsheetOperations.gs'), 'utf8');
  const events = [];
  const leaseProperties = new Map();
  const context = vm.createContext({
    Utils: {
      getSS: () => ({ getId: () => 'spreadsheet-id' }),
      log: () => {},
      json: result => result
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getId: () => 'spreadsheet-id' }),
      getUi: () => { throw new Error('No UI in web app context'); }
    },
    Utilities: { sleep: () => {}, getUuid: () => 'setup-token' },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => leaseProperties.get(key) || null,
        setProperty: (key, value) => leaseProperties.set(key, value),
        deleteProperty: key => leaseProperties.delete(key)
      })
    },
    backupSystem: () => { events.push('backup'); return { ok: true }; },
    TriggersService: {
      setupAutomation: () => { events.push('installTriggers'); return { ok: true }; },
      getStatus: () => ({ ok: true })
    },
    forceSync: () => { events.push('firebaseSync'); return { ok: true }; }
  });
  vm.runInContext(setupSource, context);
  context._initializeSystemSchema = () => ({
    ok: false,
    error: 'schema failure',
    data: { steps: [{ name: 'headers', ok: false }] }
  });

  const result = context.setupSystem();
  assert.equal(result.ok, false);
  assert.deepEqual(events, ['backup']);
});

test('system setup does not run Firebase sync when its pre-sync snapshot fails', async () => {
  const setupSource = await fs.readFile(path.join(gasRoot, 'operations', 'SpreadsheetOperations.gs'), 'utf8');
  const events = [];
  const leaseProperties = new Map();
  const context = vm.createContext({
    Utils: {
      getSS: () => ({ getId: () => 'spreadsheet-id' }),
      log: () => {},
      json: result => result
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getId: () => 'spreadsheet-id' }),
      getUi: () => { throw new Error('No UI in web app context'); }
    },
    Utilities: { sleep: () => {}, getUuid: () => 'setup-token' },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => leaseProperties.get(key) || null,
        setProperty: (key, value) => leaseProperties.set(key, value),
        deleteProperty: key => leaseProperties.delete(key)
      })
    },
    backupSystem: () => ({ ok: true }),
    TriggersService: {
      setupAutomation: () => { events.push('installTriggers'); return { ok: true, data: { ok: true } }; },
      getStatus: () => ({ ok: true })
    },
    backupFirebaseDataSnapshot_: () => { events.push('firebaseBackup'); return { ok: false, error: 'read failed' }; },
    forceSync: () => { events.push('firebaseSync'); return { ok: true }; }
  });
  vm.runInContext(setupSource, context);
  context._initializeSystemSchema = () => ({
    ok: true,
    data: { steps: [{ name: 'headers', ok: true }] }
  });

  const result = context.setupSystem();
  assert.equal(result.ok, false);
  assert.deepEqual(events, ['installTriggers', 'firebaseBackup']);
});

test('spreadsheet backup reports success only after Drive confirms a separate copy', async () => {
  const maintenanceSource = await fs.readFile(path.join(gasRoot, 'operations', 'MaintenanceOperations.gs'), 'utf8');
  const sourceFile = {
    getId: () => 'source-id',
    getParents: () => ({ hasNext: () => true, next: () => ({}) }),
    makeCopy: () => ({ getId: () => 'backup-id' })
  };
  const context = vm.createContext({
    Utils: {
      getSS: () => ({ getId: () => 'source-id', getName: () => 'Taxi' }),
      log: () => {}
    },
    DriveApp: { getFileById: () => sourceFile },
    Utilities: { formatDate: () => '2026-12-08_12-00-00' }
  });
  const success = vm.runInContext(`${maintenanceSource}\nbackupSystem()`, context);
  assert.equal(success.ok, true);
  assert.equal(success.fileId, 'backup-id');

  sourceFile.makeCopy = () => { throw new Error('Drive unavailable'); };
  const failureContext = vm.createContext({
    Utils: context.Utils,
    DriveApp: { getFileById: () => sourceFile },
    Utilities: { formatDate: () => '2026-12-08_12-00-00' }
  });
  const failure = vm.runInContext(`${maintenanceSource}\nbackupSystem()`, failureContext);
  assert.equal(failure.ok, false);
});

test('Firebase sync queue status reports actionable pending and failed counts', async () => {
  const queueSource = await fs.readFile(path.join(gasRoot, 'integrations', 'FirebaseSyncQueue.gs'), 'utf8');
  const headers = ['order_id', 'operation', 'queued_at', 'attempts', 'next_attempt_at', 'last_error', 'status', 'entity_type', 'entity_id', 'sync_token'];
  const rows = [
    headers,
    ['1020', 'upsert', new Date(), 0, new Date(Date.now() - 1000), '', 'pending', 'orders', '1020', 'a'],
    ['1021', 'upsert', new Date(), 3, new Date(Date.now() + 60000), 'network down', 'failed', 'orders', '1021', 'b'],
    ['1022', 'upsert', new Date(), 1, new Date(), '', 'done', 'orders', '1022', 'c']
  ];
  const sheet = {
    getLastRow: () => rows.length,
    getLastColumn: () => headers.length,
    getRange: (row, column, rowCount = 1, columnCount = headers.length) => ({
      getValues: () => rows.slice(row - 1, row - 1 + rowCount)
        .map(values => values.slice(column - 1, column - 1 + columnCount))
    })
  };
  const context = vm.createContext({
    Firebase: { _getOrderSyncQueueSheet: () => sheet },
    Utils: {
      normalizeHeader: value => String(value || '').trim().toLowerCase(),
      log: () => {}
    },
    Schema: { Sheets: { FIREBASE_SYNC_QUEUE: 'FirebaseSyncQueue' }, Columns: { FirebaseSyncQueue: headers } }
  });
  vm.runInContext(queueSource, context);

  const result = context._getFirebaseSyncQueueMembers().getOrderSyncQueueStatus();
  assert.equal(result.ok, true);
  assert.equal(result.data.total, 3);
  assert.equal(result.data.pending, 1);
  assert.equal(result.data.due, 1);
  assert.equal(result.data.failed, 1);
  assert.equal(result.data.done, 1);
  assert.equal(result.data.failures[0].lastError, 'network down');
});

test('settings save queues Firebase projection and reports queue failures', async () => {
  const source = await fs.readFile(path.join(gasRoot, 'domain', 'settings', 'SettingsWrite.gs'), 'utf8');

  assert.match(source, /Firebase\.enqueueEntitySync\('Settings', 'settings', 'upsert'\)/);
  assert.doesNotMatch(source, /FirebaseSync\.syncSettings\(\)/);
  assert.match(source, /SettingsFirebaseSyncQueueFailed/);
  assert.match(source, /Utils\.json\(\{ ok: true, message: syncMessage \}\)/);
});

test('GS failed-notification tracking uses an existing OrderService update method', async () => {
  const source = await fs.readFile(
    path.join(gasRoot, 'notifications', 'NotificationEscalation.gs'),
    'utf8'
  );
  const properties = {};
  const orderUpdates = [];
  const context = vm.createContext({
    PropertiesService: {
      getScriptProperties: () => ({
        setProperty: (key, value) => { properties[key] = value; }
      })
    },
    OrderService: { update: (...args) => { orderUpdates.push(args); } },
    SettingsService: { getMap: () => ({ configured: true }) },
    console: { error: () => {} }
  });
  vm.runInContext(`${source}\ntrackFailedNotification('TAXI-1022', 'NOTIFICATION_FAILED');`, context);

  assert.equal(JSON.parse(properties['NOTIFICATION_FAILED_TAXI-1022']).orderId, 'TAXI-1022');
  assert.equal(orderUpdates.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(orderUpdates[0][0])), {
    orderId: 'TAXI-1022',
    updates: { status: 'NOTIFICATION_FAILED' },
    skipAuth: true
  });
  assert.deepEqual(JSON.parse(JSON.stringify(orderUpdates[0][1])), { configured: true });
});

test('clasp configuration pushes every GAS source in explicit order from the GS root', async () => {
  const claspIgnore = await fs.readFile(path.join(gasRoot, '.claspignore'), 'utf8');
  assert.equal(claspConfig.rootDir, '');
  assert.ok(claspConfig.scriptId);
  assert.equal(new Set(pushOrder).size, pushOrder.length);
  assert.deepEqual([...pushOrder].sort(), gasFiles);
  assert.ok(pushOrder.every(file => file.includes('/')));
  assert.match(claspIgnore, /^\.\*$/m);
  assert.match(claspIgnore, /^!appsscript\.json$/m);
});

test('address lookup reverse geocodes coordinates when the text query is empty', async () => {
  const source = await fs.readFile(path.join(gasRoot, 'domain', 'pricing', 'Pricing.gs'), 'utf8');
  const calls = [];
  const context = vm.createContext({
    Utils: {
      json: value => value,
      error: error => ({ ok: false, error }),
      log: (...args) => calls.push(args)
    },
    Maps: {
      newGeocoder: () => ({
        setLanguage: () => ({
          reverseGeocode: (latitude, longitude) => {
            calls.push([latitude, longitude]);
            return {
              status: 'OK',
              results: [{
                formatted_address: 'רחוב הדוגמה 5, ירושלים',
                address_components: [
                  { long_name: 'ירושלים', types: ['locality'] },
                  { long_name: 'מחוז ירושלים', types: ['administrative_area_level_2'] },
                  { long_name: 'מרכז העיר', types: ['sublocality'] }
                ]
              }]
            };
          }
        })
      })
    }
  });
  const service = vm.runInContext(`${source}\nPricingService`, context);

  const result = service.searchAddress({ q: '', lat: 31.7683, lon: 35.2137 }, {});
  assert.equal(result.ok, true);
  assert.equal(result.provider, 'GoogleGeocoder');
  assert.equal(result.data[0].display_name, 'רחוב הדוגמה 5, ירושלים');
  assert.equal(result.data[0].address.city, 'ירושלים');
  assert.equal(result.data[0].address.town, 'מחוז ירושלים');
  assert.deepEqual(calls[0], [31.7683, 35.2137]);

  const emptyResult = service.searchAddress({ q: '', lat: null, lon: null }, {});
  assert.deepEqual(JSON.parse(JSON.stringify(emptyResult.data)), []);
  assert.equal(calls.length, 1);
});

test('taxi registry classification prioritizes non-taxi and cancellation before expiry', async () => {
  const source = await fs.readFile(path.join(gasRoot, 'domain', 'drivers', 'VehicleLookup.gs'), 'utf8');
  const context = vm.createContext({
    Utils: { now: () => '2026-01-01 12:00:00' },
    Utilities: { formatDate: () => '2026-01-01' },
    DriverStatus: { ACTIVE: 'active', PENDING: 'pending_approval', DELETED: 'deleted' },
    isDriverApprovalRequired: () => false
  });
  const service = vm.runInContext(`${source}\nVehicleLookupService`, context);
  const baseRecord = {
    sug_rechev_nm: ' מונית ',
    shnat_yitzur: 2023,
    tozeret_nm: 'קיה ד. קוריאה',
    kinuy_mishari: 'NIRO PLUS',
    bitul_cd: 0,
    bitul_nm: 'לא מבוטל',
    bitul_dt: '',
    tokef_dt: '2027-10-15',
    mispar_mekomot: 3,
    mishkal_kolel: 1930
  };

  assert.equal(service.classifyRecord(baseRecord, '4012326').status, 'verified');
  assert.equal(service.classifyRecord({
    ...baseRecord,
    sug_rechev_nm: 'רכב פרטי',
    tokef_dt: '2020-01-01'
  }, '4012326').status, 'not_taxi');
  assert.equal(service.classifyRecord({
    ...baseRecord,
    bitul_cd: 1,
    bitul_nm: 'מבוטל',
    bitul_dt: '2024-01-01',
    tokef_dt: '2020-01-01'
  }, '4012326').status, 'cancelled');
  assert.equal(service.classifyRecord({ ...baseRecord, tokef_dt: '2020-01-01' }, '4012326').status, 'expired_test');
  assert.equal(service.classifyRecord({ ...baseRecord, tokef_dt: 'not-a-date' }, '4012326').status, 'unavailable_expiry');
});

test('taxi registry public response excludes internal vehicle fields and approval requires verified', async () => {
  const source = await fs.readFile(path.join(gasRoot, 'domain', 'drivers', 'VehicleLookup.gs'), 'utf8');
  const context = vm.createContext({
    Utils: { now: () => '2026-01-01 12:00:00' },
    Utilities: { formatDate: () => '2026-01-01' },
    DriverStatus: { ACTIVE: 'active', PENDING: 'pending_approval', DELETED: 'deleted' },
    isDriverApprovalRequired: () => false
  });
  const service = vm.runInContext(`${source}\nVehicleLookupService`, context);
  const publicVehicle = service.toPublic({
    status: 'cancelled',
    plate: '4012326',
    vehicleType: 'מונית',
    seats: 3,
    grossWeight: 1930,
    cancelledDate: '2024-01-01',
    color: 'לבן',
    source: 'data.gov.il/taxi'
  });
  assert.deepEqual(Object.keys(publicVehicle).sort(), [
    'checkedAt', 'manufacturer', 'model', 'plate', 'seats', 'status',
    'testExpired', 'testExpiry', 'vehicleType', 'year'
  ].sort());
  assert.equal(service.CACHE_PREFIX, 'veh2_');

  const verified = service.registrationPolicy(
    { status: 'verified' },
    { VEHICLE_CHECK_MODE: 'warn', VEHICLE_AUTO_APPROVE: 'TRUE' },
    false,
    false
  );
  assert.equal(verified.autoApproved, true);
  assert.equal(verified.status, 'active');
  const unavailable = service.registrationPolicy(
    { status: 'unavailable' },
    { VEHICLE_CHECK_MODE: 'block', VEHICLE_AUTO_APPROVE: 'TRUE' },
    false,
    false
  );
  assert.equal(unavailable.ok, true);
  assert.equal(unavailable.autoApproved, false);
  assert.equal(unavailable.status, 'pending_approval');
  const disabledCheck = service.registrationPolicy(
    { status: 'skipped' },
    { VEHICLE_CHECK_MODE: 'off', VEHICLE_AUTO_APPROVE: 'TRUE' },
    false,
    false
  );
  assert.equal(disabledCheck.autoApproved, false);
  assert.equal(disabledCheck.status, 'pending_approval');
  const duplicatePlate = service.registrationPolicy(
    { status: 'verified' },
    { VEHICLE_CHECK_MODE: 'warn', VEHICLE_AUTO_APPROVE: 'TRUE' },
    false,
    true
  );
  assert.equal(duplicatePlate.autoApproved, false);
  assert.equal(duplicatePlate.status, 'pending_approval');
  const blockedTaxi = service.registrationPolicy(
    { status: 'not_taxi' },
    { VEHICLE_CHECK_MODE: 'block' },
    false,
    false
  );
  assert.equal(blockedTaxi.error_code, 'VEHICLE_NOT_FOUND');
});

test('resending an unassigned order broadcasts it, while cancelled orders are rejected', async () => {
  const source = await fs.readFile(path.join(gasRoot, 'api', 'ActionHandlers.Orders.gs'), 'utf8');
  const sentBroadcasts = [];
  const sentAssignments = [];
  let order = { order_id: 'TAXI-1047', status: 'broadcasted' };
  const utils = {
    getDataMap: (sheet) => new Map(sheet === 'Orders'
      ? [[order.order_id, order]]
      : [['DRV-1001', { driver_id: 'DRV-1001' }]]),
    getLiteData: () => [order],
    compareIds: (left, right) => String(left) === String(right),
    normalizeStatus: value => String(value || '').trim().toLowerCase(),
    error: (error, code) => ({ ok: false, error, code }),
    json: value => value
  };
  const handlers = new Function(
    'Utils',
    'Schema',
    'OrderStatus',
    'OrderService',
    'NotificationService',
    `${source}; return _getOrdersActionHandlers();`
  )(
    utils,
    { Sheets: { DRIVERS: 'Drivers' }, Columns: { Orders: [] } },
    {
      PENDING: 'pending',
      BROADCASTED: 'broadcasted',
      NOTIFICATION_FAILED: 'notification_failed',
      CANCELLED: 'cancelled',
      COMPLETED: 'completed'
    },
    {
      resendDetails: (...args) => { sentBroadcasts.push(args); return { ok: true }; }
    },
    {
      sendOrderTakenInGroup: (...args) => { sentAssignments.push(args); return { ok: true }; }
    }
  );

  const broadcastResult = handlers.resendOrderDetails({ orderId: 'TAXI-1047' }, { setting: true });
  assert.equal(broadcastResult.ok, true);
  assert.equal(sentBroadcasts.length, 1);
  assert.deepEqual(sentBroadcasts[0], ['TAXI-1047', { setting: true }, true]);

  order = { order_id: 'TAXI-1047', status: 'cancelled' };
  const cancelledResult = handlers.resendOrderDetails({ orderId: 'TAXI-1047' }, {});
  assert.equal(cancelledResult.ok, false);
  assert.equal(sentBroadcasts.length, 1);
  assert.equal(sentAssignments.length, 0);
});

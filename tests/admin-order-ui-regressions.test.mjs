import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

const readSource = path => fs.readFile(new URL(path, import.meta.url), 'utf8');

const [adminAppSource, i18nSource, cityAutocompleteSource, createOrderSource, driversTableSource, driverApiSource, completeRideSource, stylesSource, driverAppSource, paymentPortalSource, driverLoginSource, driverPortalSource, identityFormSource, orderDetailsModalSource, stationPromoSource, driverRegistrationSource, passengerAppSource, googlePlacesSource, vehicleLookupHookSource] =
  await Promise.all([
    readSource('../apps/AdminApp.tsx'),
    readSource('../config/passengerI18n.tsx'),
    readSource('../components/CityAutocomplete.tsx'),
    readSource('../components/CreateOrderModal.tsx'),
    readSource('../components/DriversTable.tsx'),
    readSource('../services/driverApi.ts'),
    readSource('../pages/CompleteRide.tsx'),
    readSource('../index.css'),
    readSource('../apps/DriverApp.tsx'),
    readSource('../pages/PaymentPortal.tsx'),
    readSource('../pages/DriverLogin.tsx'),
    readSource('../pages/DriverPortal.tsx'),
    readSource('../components/accept-ride/DriverIdentityForm.tsx'),
    readSource('../components/OrderDetailsModal.tsx'),
    readSource('../components/StationPromoModal.tsx'),
    readSource('../pages/DriverRegistration.tsx'),
    readSource('../apps/PassengerApp.tsx'),
    readSource('../components/GooglePlacesAutocomplete.tsx'),
    readSource('../hooks/useVehicleLookup.ts')
  ]);

test('city autocomplete can render without the passenger-only i18n provider', () => {
  assert.match(i18nSource, /useOptionalPassengerI18n[\s\S]*useContext\(PassengerI18nContext\)/);
  assert.match(cityAutocompleteSource, /useOptionalPassengerI18n/);
  assert.doesNotMatch(cityAutocompleteSource, /usePassengerI18n\(\)/);
  assert.doesNotMatch(adminAppSource, /PassengerI18nProvider/);
});

test('admin order price is invalidated on route changes and auto-calculated only after required details', () => {
  assert.match(createOrderSource, /setValue\('price', 0/);
  assert.match(createOrderSource, /const watchedCustomerName = watch\('customerName'\)/);
  assert.match(createOrderSource, /const watchedCustomerPhone = watch\('customerPhone'\)/);
  assert.match(createOrderSource, /hasCompleteOrderForPricing = Boolean\(/);
  assert.match(createOrderSource, /watchedCustomerName\?\.trim\(\)/);
  assert.match(createOrderSource, /test\(watchedCustomerPhone \|\| ''\)/);
  assert.match(createOrderSource, /watchedPickupDate &&\s*watchedPickupTime/);
  assert.match(createOrderSource, /if \(!hasCompleteOrderForPricing\) return/);
  assert.match(createOrderSource, /window\.setTimeout\(\(\) => \{\s*void calculatePriceForRoute/);
  assert.match(createOrderSource, /requestId !== priceRequestId\.current/);
  assert.match(createOrderSource, /register\('pickupDate', \{ onChange: invalidatePrice \}\)/);
  assert.match(createOrderSource, /register\('pickupTime', \{ onChange: invalidatePrice \}\)/);
});

test('editing exact street addresses clears city-center coordinates before pricing', () => {
  assert.match(createOrderSource, /onChange=\{\(value\) => \{\s*field\.onChange\(value\);\s*invalidatePrice\(\);\s*setValue\('pickupBuildingNumber', ''\);\s*setValue\('pickupLat', 0\);\s*setValue\('pickupLng', 0\);/);
  assert.match(createOrderSource, /onChange=\{\(value\) => \{\s*field\.onChange\(value\);\s*invalidatePrice\(\);\s*setValue\('destinationBuildingNumber', ''\);\s*setValue\('destLat', 0\);\s*setValue\('destLng', 0\);/);
});

test('selected Google Places addresses stay closed and duplicate vehicle lookups are suppressed', () => {
  assert.match(googlePlacesSource, /!isOpen \|\| !scriptLoaded/);
  assert.match(googlePlacesSource, /requestId !== predictionRequestId\.current/);
  assert.match(googlePlacesSource, /predictionRequestId\.current \+= 1;\s*\/\/ Preserve a usable address/);
  assert.match(vehicleLookupHookSource, /activeLookup\.current\?\.plate === normalizedPlate/);
  assert.match(vehicleLookupHookSource, /completedLookup\.current\?\.plate === normalizedPlate/);
  assert.match(vehicleLookupHookSource, /force = false/);
});

test('driver search compares normalized phone numbers', () => {
  assert.match(driversTableSource, /import \{ normalizePhone \} from '\.\.\/utils\/phone'/);
  assert.match(driversTableSource, /phoneQuery = \/\s*\\d\s*\//);
  assert.match(driversTableSource, /normalizePhone\(driver\.phone \|\| ''\)\.includes\(phoneQuery\)/);
});

test('driver ride acceptance does not log the full phone number', () => {
  const acceptRideSource = driverApiSource.slice(
    driverApiSource.indexOf('acceptRide:'),
    driverApiSource.indexOf('/**', driverApiSource.indexOf('acceptRide:'))
  );
  const logStart = acceptRideSource.indexOf("console.log('[driverApi.acceptRide] Sending:'");
  const logEnd = acceptRideSource.indexOf('});', logStart);
  assert.ok(logStart >= 0 && logEnd > logStart);
  assert.doesNotMatch(acceptRideSource.slice(logStart, logEnd), /phone:\s*normalizedPhone/);
});

test('driver completion screen uses readable addresses and separate light and dark palettes', () => {
  assert.match(completeRideSource, /className="driver-ride-address-grid"/);
  assert.match(completeRideSource, /כתובת איסוף/);
  assert.match(completeRideSource, /כתובת יעד/);
  assert.match(completeRideSource, /pickupExactAddress \|\| rideDetails\?\.pickupAddress/);
  assert.match(stylesSource, /--driver-complete-text: #f8fafc/);
  assert.match(stylesSource, /--driver-complete-text: #0f172a/);
  assert.match(stylesSource, /@media \(min-width: 560px\)[\s\S]*driver-ride-address-grid[\s\S]*repeat\(2, minmax\(0, 1fr\)\)/);
});

test('all driver routes use matching theme palettes and accessible loading states', () => {
  for (const screen of ['driver-portal-shell', 'driver-auth-shell', 'driver-registration-shell', 'driver-accept-shell', 'driver-payment-shell', 'driver-state-page']) {
    assert.ok(stylesSource.includes(screen), `missing shared styles for ${screen}`);
  }
  assert.match(stylesSource, /--driver-ui-text-muted: #cbd5e1/);
  assert.match(stylesSource, /--driver-ui-text-muted: #475569/);
  assert.match(stylesSource, /--driver-ui-border: #64748b/);
  assert.match(stylesSource, /--driver-ui-border: #cbd5e1/);
  assert.match(stylesSource, /class~="text-\[9px\]"/);
  assert.doesNotMatch(stylesSource, /\.app-shell-driver\.driver-theme-light :is\(\s*\.bg-midnight-950,[\s\S]*?background-color: #fff;/);
  assert.match(driverAppSource, /theme=\{isDarkTheme \? 'dark' : 'light'\}/);
  assert.match(driverAppSource, /document\.body\.classList\.toggle\('driver-theme-light', !isDarkTheme\)/);
  assert.match(paymentPortalSource, /driver-payment-amount-label/);
});

test('passenger and driver OTP screens verify eight-digit codes entered on the website', () => {
  assert.match(driverLoginSource, /startWhatsAppLogin\(normalizedPhone, 'driver'\)/);
  assert.match(driverLoginSource, /completeWhatsAppLogin/);
  assert.match(driverLoginSource, /verifyWhatsAppLoginOtp/);
  assert.match(driverLoginSource, /maxLength=\{8\}/);
  assert.doesNotMatch(driverLoginSource, /waitForWhatsAppLogin|session\.waLink/);
  assert.doesNotMatch(driverLoginSource, /wa\.me/);
  assert.match(driverRegistrationSource, /startWhatsAppLogin\(normalizedData\.phone, 'driver'\)/);
  assert.match(driverRegistrationSource, /verifyWhatsAppLoginOtp/);
  assert.match(driverRegistrationSource, /maxLength=\{8\}/);
  assert.doesNotMatch(driverRegistrationSource, /waitForWhatsAppLogin|session\.waLink/);
  assert.match(driverRegistrationSource, /purpose: 'registration'/);
  assert.match(driverRegistrationSource, /taxi_ride_journey_token/);
  assert.match(passengerAppSource, /registerPassengerWithEmail/);
  assert.match(passengerAppSource, /loginPassengerWithEmail/);
  assert.match(passengerAppSource, /loginPassengerWithGoogle/);
  assert.doesNotMatch(passengerAppSource, /verifyWhatsAppLoginOtp|waitForWhatsAppLogin|authSession\.waLink/);
  assert.match(driverPortalSource, /driver-whatsapp-link/);
  assert.doesNotMatch(identityFormSource, /driver-whatsapp-link/);
  assert.match(paymentPortalSource, /driver-state-secondary-button driver-whatsapp-link/);
  assert.match(stylesSource, /\.app-shell-driver \.driver-whatsapp-link[\s\S]*background: #4ade80;[\s\S]*color: #052e16/);
  assert.match(stylesSource, /\.app-shell-driver\.driver-theme-light \.driver-whatsapp-link[\s\S]*background: #25d366;[\s\S]*color: #052e16/);
});

test('driver portal fixed navigation remains viewport-fixed inside animated routes', () => {
  const routeViewStyles = stylesSource.match(/\.app-shell-driver \.driver-route-view\s*\{[^}]*\}/)?.[0] || '';
  assert.match(routeViewStyles, /min-height:\s*100dvh/);
  assert.doesNotMatch(routeViewStyles, /will-change:/);
});

test('driver WhatsApp approval accepts query parameters from legacy URL formats', async () => {
  const [approvalPage, whatsappLogin] = await Promise.all([
    readSource('../pages/DriverWhatsAppApproval.tsx'),
    readSource('../services/whatsappLogin.ts')
  ]);

  assert.match(approvalPage, /new URLSearchParams\(window\.location\.search\)/);
  assert.match(approvalPage, /new URLSearchParams\(hashQuery\)/);
  assert.match(approvalPage, /searchParams\.get\(key\) \|\| outerQueryParams\.get\(key\) \|\| hashQueryParams\.get\(key\)/);
  assert.match(whatsappLogin, /getRenderUrlFromSettings/);
  assert.match(whatsappLogin, /approval link is invalid or expired[\s\S]*קישור ההתחברות/);
  assert.match(whatsappLogin, /class BridgeConnectionError extends Error/);
  assert.match(whatsappLogin, /await bridgeRequest\('\/whatsapp-auth\/verify', \{ sessionId, code \}\);[\s\S]*300/);
  assert.match(whatsappLogin, /הקוד נשמר; בדקו את החיבור ונסו שוב ללא בקשת קוד חדש/);
});

test('admin light mode is synchronized with the document body and WhatsApp actions use theme-aware green', () => {
  assert.match(adminAppSource, /document\.body\.classList\.toggle\('admin-theme-light', !isDarkTheme\)/);
  assert.match(adminAppSource, /document\.body\.style\.colorScheme = isDarkTheme \? 'dark' : 'light'/);
  assert.match(orderDetailsModalSource, /שליחת הודעה ללקוח ב־WhatsApp[\s\S]*admin-whatsapp-link/);
  assert.match(orderDetailsModalSource, /פתיחת WhatsApp עם הנהג[\s\S]*admin-whatsapp-link/);
  assert.match(stationPromoSource, /admin-whatsapp-link w-full py-4/);
  assert.match(stylesSource, /\.app-shell-admin \.admin-whatsapp-link[\s\S]*background: #4ade80;[\s\S]*color: #052e16/);
  assert.match(stylesSource, /\.app-shell-admin\.admin-theme-light \.admin-whatsapp-link[\s\S]*background: #25d366;[\s\S]*color: #052e16/);
  assert.match(stylesSource, /--admin-text-secondary: #3c4857/);
  assert.match(stylesSource, /--admin-text-secondary: #d1d8e0/);
});

test('admin pages share semantic theme tokens, typography, button variants, and responsive two-column layouts', () => {
  assert.match(stylesSource, /--admin-success-bg:[\s\S]*--admin-danger-bg:/);
  assert.match(stylesSource, /\.app-shell-admin :is\(\.admin-content, \.admin-login\) :is\(h1, h2, h3, h4\)/);
  assert.match(stylesSource, /\.app-shell-admin :is\(\.admin-content, \.admin-login\) button[\s\S]*?min-height: 44px;[\s\S]*?border-radius: 9px;/);
  assert.match(stylesSource, /button\.admin-danger-button/);
  assert.match(stylesSource, /\.admin-content :is\(button, a\[role="button"\], \[role="button"\]\) \[class\*="text-"\]\s*\{\s*color: inherit;/);
  assert.match(stylesSource, /\.admin-content \.grid\.grid-cols-1:not\(\[class\*="sm:grid-cols-"\]\)[\s\S]*?repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(stylesSource, /\.admin-content \.grid\.grid-cols-1:has\(> button:nth-of-type\(2\)\)[\s\S]*?repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(stylesSource, /\.flex\.flex-col:has\(> button:nth-of-type\(2\)\)[\s\S]*?repeat\(2, minmax\(0, 1fr\)\)/);
});

test('admin action colors are neutral by default with explicit confirmation and cancellation variants', async () => {
  const adminUxStylesSource = await readSource('../styles/ux-admin.css');
  assert.match(stylesSource, /Admin application design system: neutral surfaces and action-only colors/);
  assert.match(stylesSource, /\.app-shell-admin :is\(\.admin-content, \.admin-login\) button:not\(\.admin-confirm-button\)[\s\S]*?background: var\(--admin-control\)/);
  assert.match(stylesSource, /\.app-shell-admin \.admin-content button\.admin-confirm-button[\s\S]*?background: var\(--admin-control\)[\s\S]*?color: var\(--admin-confirm-text\)/);
  assert.match(stylesSource, /\.app-shell-admin \.admin-content button\.admin-danger-button[\s\S]*?background: var\(--admin-control\)[\s\S]*?color: var\(--admin-danger-text\)/);
  assert.match(adminUxStylesSource, /\.app-shell-admin :is\(\.admin-button-primary, \.admin-primary-button, \.btn-primary, \.btn-accent\)[\s\S]*?--admin-control: var\(--admin-primary\)/);
  assert.match(adminUxStylesSource, /\.app-shell-admin \.admin-content button\.admin-confirm-button[\s\S]*?background: var\(--admin-confirm\);[\s\S]*?color: #ffffff/);
  assert.match(adminUxStylesSource, /\.app-shell-admin \.admin-content button\.admin-danger-button[\s\S]*?background: transparent;[\s\S]*?color: var\(--admin-danger-text\)/);
  assert.match(stylesSource, /\.app-shell-admin \.admin-content button\.admin-action-sync[\s\S]*?color: var\(--admin-info\)/);
  assert.match(stylesSource, /\.app-shell-admin \.admin-content button\.admin-action-setup[\s\S]*?background: var\(--admin-control\)[\s\S]*?color: var\(--admin-setup-text\)/);
  assert.match(stylesSource, /button\.admin-danger-button\.admin-danger-button--solid[\s\S]*?background: var\(--admin-danger-fill\)/);
  assert.match(stylesSource, /--admin-control-text: #293645/);
  assert.match(stylesSource, /--admin-control-text: #eef2f6/);
  assert.match(stylesSource, /:not\(\.admin-action-setup\)/);
  assert.match(stylesSource, /:not\(\.admin-action-sync\)/);
  const settingsSource = await readSource('../pages/Settings.tsx');
  assert.match(settingsSource, /admin-action-setup admin-button-secondary[\s\S]*>\s*<Zap size=\{20\} \/>[\s\S]*התקן/);
  assert.match(stylesSource, /\.app-shell-admin \.admin-whatsapp-link,[\s\S]*?background: #25d366/);
  assert.match(orderDetailsModalSource, /admin-danger-button[\s\S]*?> ביטול/);
  assert.match(orderDetailsModalSource, /admin-confirm-button[\s\S]*handleApprovePayment/);
  assert.match(orderDetailsModalSource, /className="admin-confirm-button[^"]*"/);
  assert.match(adminAppSource, /document\.body\.classList\.toggle\('admin-theme-light', !isDarkTheme\)/);
});

test('payment reports show a global alert with driver, commission, order, and a sound cue', async () => {
  const paymentAlertsSource = await readSource('../components/AdminPaymentAlerts.tsx');
  const dashboardSource = await readSource('../pages/AdminDashboard.tsx');
  assert.match(adminAppSource, /<AdminPaymentAlerts enabled=\{isAuthenticated\} \/>/);
  assert.match(paymentAlertsSource, /listenToActiveOrders/);
  assert.match(paymentAlertsSource, /if \(!enabled\)/);
  assert.match(paymentAlertsSource, /hasInitialSnapshot\.current/);
  assert.match(paymentAlertsSource, /isWaitingForPaymentApproval/);
  assert.match(paymentAlertsSource, /driverName: order\.driverName/);
  assert.match(paymentAlertsSource, /order\.commission/);
  assert.match(paymentAlertsSource, /role="alertdialog"/);
  assert.match(paymentAlertsSource, /playPaymentAlertTone/);
  assert.doesNotMatch(paymentAlertsSource, /order\.price/);
  assert.doesNotMatch(dashboardSource, /new Notification\(['"]תשלום ממתין לאישור/);
});

test('accepting a ride can only navigate to payment once even when the manual CTA races the redirect', async () => {
  const successSource = await readSource('../components/accept-ride/AcceptRideSuccess.tsx');
  const acceptRideSource = await readSource('../pages/AcceptRide.tsx');
  assert.match(successSource, /const hasNavigated = useRef\(false\)/);
  assert.match(successSource, /const continueToPayment = useCallback/);
  assert.match(successSource, /window\.clearTimeout\(redirectTimer\.current\)/);
  assert.match(successSource, /setTimeout\(continueToPayment, 900\)/);
  assert.match(successSource, /onClick=\{continueToPayment\}/);
  assert.equal((successSource.match(/navigate\(paymentPath/g) || []).length, 1);
  assert.match(acceptRideSource, /acceptanceRequestInProgress\.current/);
});

test('payment route deduplicates the initial request across React strict-mode effect replay', async () => {
  const paymentSource = await readSource('../pages/PaymentPortal.tsx');
  assert.match(paymentSource, /paymentInfoRequestRef/);
  assert.match(paymentSource, /pendingRequest\.key !== requestKey/);
  assert.match(paymentSource, /const \{ request \} = pendingRequest/);
  assert.match(paymentSource, /let isActive = true/);
  assert.match(paymentSource, /isActive = false/);
});

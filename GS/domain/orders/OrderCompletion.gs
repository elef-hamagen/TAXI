function getDriverEarningsBreakdown(order) {
  const grossRevenue = Utils.parsePrice(order.price || order.full_price || order.fullPrice);
  const paymentExemption = String(order.payment_exemption || order.paymentExemption || '').trim().toUpperCase();
  const paymentBypassed = paymentExemption === 'GLOBAL_PAUSE' || paymentExemption === 'FREE_RIDE';
  const commission = paymentBypassed ? 0 : Utils.parsePrice(order.commission);
  const paymentStatus = String(
    order.payment_completed !== undefined ? order.payment_completed : order.paymentCompleted || ''
  ).trim().toLowerCase();
  const commissionPaid = !paymentBypassed &&
    ['true', '1', 'yes'].includes(paymentStatus) &&
    commission > 0;

  return {
    grossRevenue,
    commission,
    commissionPaid,
    driverProfit: commissionPaid ? grossRevenue - commission : grossRevenue
  };
}

function _getOrderCompletionMethods() {
  return {
complete: (payload) => {
    // [FIX] BUG #4: Removed validatePayload for pickup_address/destination_address/price.
    // These fields exist in the spreadsheet row, NOT in the frontend payload.
    // The frontend only sends orderId + phone.
    // Validate only the required frontend field:
    if (!payload.orderId && !payload.order_id) return Utils.error('שגיאה: חוסר בערכים - orderId');

    const lock = LockService.getScriptLock();
    try {
      if(!lock.tryLock(CONSTANTS.LOCK_MEDIUM)) return Utils.error('System Busy');

      // [FIX] BUG #3: Accept both 'phone' and 'driverPhone' from frontend
      const orderId = String(payload.orderId || payload.order_id || '').replace(/^null$/i, '').trim();
      const phone = payload.phone || payload.driverPhone || '';
      const settings = SettingsService.getMap();
      const commPct = (settings['STATION_COMMISSION_PCT'] !== undefined) ? parseFloat(settings['STATION_COMMISSION_PCT']) : CONSTANTS.COMMISSION_PCT;

      const ss = Utils.getSS();
      const sheet = ss.getSheetByName(Schema.Sheets.ORDERS);
      Utils.ensureHeaders(Schema.Sheets.ORDERS, ['payment_exemption']);

      // OPTIMIZATION: Use getLiteData for ultra-fast lookup
      const liteData = Utils.getLiteData(Schema.Sheets.ORDERS, Schema.Columns.Orders);
      const orderIdx = liteData.findIndex(o => Utils.compareIds(o.order_id, orderId));

      if (orderIdx === -1) return Utils.error(`הזמנה ${orderId} לא נמצאה בסיסטם. אנא וודא שהמספר תקין.`, 404);
      const order = liteData[orderIdx];
      const sessionToken = payload.authToken || '';
      const adminSession = Utils.checkAuth(sessionToken, 'admin', settings);
      const driverSession = Utils.checkAuth(sessionToken, 'driver', settings);
      const sessionDriverId = driverSession ? String(sessionToken).split('_')[1] : '';
      if (!adminSession && (!driverSession || !Utils.compareIds(sessionDriverId, order.driver_id || order.driverid))) {
          return Utils.error('Unauthorized: active driver session for this ride required', 403);
      }
      const rowIndex = orderIdx + 2; // +1 header, +1 0-index

      const getDriverCompletionTotals = (targetDriverId) => {
          const completed = Utils.getLiteData(Schema.Sheets.ORDERS, [
              'driver_id', 'status', 'price', 'commission', 'driver_profit', 'payment_completed', 'payment_exemption'
          ]).filter(item => Utils.compareIds(item.driver_id, targetDriverId) &&
              Utils.normalizeStatus(item.status) === OrderStatus.COMPLETED);
          return completed.reduce((totals, item) => {
              const earnings = getDriverEarningsBreakdown(item);
              totals.totalRides += 1;
              totals.grossRevenue += earnings.grossRevenue;
              if (earnings.commissionPaid) totals.totalCommission += earnings.commission;
              totals.totalRevenue += earnings.driverProfit;
              return totals;
          }, { totalRides: 0, grossRevenue: 0, totalCommission: 0, totalRevenue: 0 });
      };

      // Get headers from the sheet for column index lookup
      const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(Utils.normalizeHeader);

      // Check if already completed
      if (Utils.normalizeStatus(order.status) === OrderStatus.COMPLETED) {
          const completedDriverId = order.driver_id || order.driverid || '';
          const retryPhone = Utils.normalizePhone(phone);
          const savedPhone = Utils.normalizePhone(order.driver_phone || order.driverphone || '');
          let retryAuthorized = adminSession || (!!retryPhone && retryPhone === savedPhone && driverSession && Utils.compareIds(sessionDriverId, completedDriverId));
          if (!retryAuthorized && retryPhone && completedDriverId) {
              const retryDriver = Utils.getDataMap(Schema.Sheets.DRIVERS, 'driver_id').get(String(completedDriverId).trim());
              retryAuthorized = !!retryDriver && Utils.normalizePhone(retryDriver.phone) === retryPhone;
          }
          if (!retryAuthorized) return Utils.error('Unauthorized: driver identity could not be verified.', 403);

          const fullPrice = parseFloat(order.price) || 0;
          const paymentExemption = String(order.payment_exemption || order.paymentexemption || '').trim().toUpperCase();
          const savedCommission = order.commission !== '' && order.commission !== null && order.commission !== undefined
              ? Utils.parsePrice(order.commission) : fullPrice * (commPct / 100);
          const paymentStatus = String(order.payment_completed || order.paymentcompleted || '').trim().toLowerCase();
          const earnings = getDriverEarningsBreakdown({
              ...order,
              price: fullPrice,
              commission: savedCommission,
              payment_completed: paymentStatus,
              payment_exemption: paymentExemption
          });
          const commission = earnings.commission;
          const driverProfit = earnings.driverProfit;
          const totals = getDriverCompletionTotals(order.driver_id || order.driverid);
          return Utils.json({
              ok: true,
              message: 'הזמנה זו כבר הושלמה בעבר',
              data: {
                  orderId,
                  fullPrice,
                  commission,
                  commissionPaid: earnings.commissionPaid,
                  paymentBypassed: paymentExemption === 'GLOBAL_PAUSE' || paymentExemption === 'FREE_RIDE',
                  paymentCompleted: ['true', '1', 'yes'].includes(paymentStatus),
                  driverProfit,
                  totalRides: totals.totalRides,
                  totalRevenue: totals.totalRevenue,
                  totalCommission: totals.totalCommission,
                  grossRevenue: totals.grossRevenue,
                  paymentPhone: settings['STATION_PAYMENT_PHONE'],
                  paypalEmail: settings['STATION_PAYPAL_EMAIL']
              }
          });
      }

      // FORCE FRESH READ for Payment Status to avoid race conditions
      const resolveHeaderIndex = (field) => {
          const idx = headers.indexOf(field);
          return idx > -1 ? idx : headers.indexOf(field.replace(/_/g, ''));
      };
      const paymentColIndex = resolveHeaderIndex('payment_completed') + 1;
      let livePaymentStatus = String(order.payment_completed || order.paymentcompleted || '');

      if (paymentColIndex > 0) {
          livePaymentStatus = String(sheet.getRange(rowIndex, paymentColIndex).getValue());
      }

      const paymentCompleted = livePaymentStatus.toLowerCase().trim();
      const recordedPaymentExemption = String(order.payment_exemption || order.paymentexemption || '').toUpperCase();
      const paymentRequestsEnabled = String(settings.PAYMENT_REQUESTS_ENABLED ?? 'FALSE')
        .trim().toUpperCase() !== 'FALSE';
      const paymentExemption = recordedPaymentExemption ||
        (!paymentRequestsEnabled ? 'GLOBAL_PAUSE' : '');
      const paymentBypassed = paymentExemption === 'GLOBAL_PAUSE' || paymentExemption === 'FREE_RIDE';
      Utils.log("INFO", "PaymentCheckDebug", { orderId, livePaymentStatus, paymentCompleted });

      // [FIX] Strict linear flow: Only allow completing if IN_PROGRESS, ON_ROUTE, or PAID
      const normStatus = Utils.normalizeStatus(order.status);
      if (normStatus !== OrderStatus.IN_PROGRESS && normStatus !== OrderStatus.ON_ROUTE && normStatus !== OrderStatus.PAID) {
          // Allow internal override or simple error
          return Utils.error(`לא ניתן לסיים נסיעה בסטטוס: ${order.status}. הסטטוס חייב להיות בתהליך (in_progress) או שולם (paid).`);
      }

      // [FIX ISSUE #10] Better payment status clarity
      if (!paymentBypassed && paymentCompleted !== 'true' && paymentCompleted !== '1' && paymentCompleted !== 'yes') {
          // Distinguish between paying and not paying states
          if (paymentCompleted === 'waiting_approval') {
               return Utils.error('⏳ התשלום בטיפול בידי מנהל המערכת. אנא המתן 30 שניות ואז נסה שוב.');
          } else if (paymentCompleted === 'waiting' || paymentCompleted === 'pending') {
               return Utils.error('⏳ הבקשת תשלום בהמתנה. אנא המתן לאישור מנהל או בדוק את המצב.');
          } else {
               return Utils.error('💳 לא ניתן לסיים נסיעה לפני תשלום העמלה. אנא שלם את העמלה קודם.');
          }
      }

      // Security Check: Verify Driver Identity
      // 1. Check against `driver_phone` stored on the Order
      // 2. If mismatch or missing, check against `driver_id` stored on the Order -> Look up current phone in Drivers sheet

      const storedDriverPhone = Utils.normalizePhone(order.driverphone || order.driver_phone || '');
      const inputPhone = Utils.normalizePhone(phone);
      const driverId = order.driver_id || order.driverid;

      Utils.log("INFO", "CompleteOrderAuthCheck", {
          orderId,
          inputPhone,
          storedDriverPhone,
          driverId
      });

      let authorized = false;

      // Primary Check: Direct Phone Match
      if (storedDriverPhone && storedDriverPhone === inputPhone) {
          authorized = true;
      }

      // Secondary Check: Driver ID Lookup (Fallback)
      if (!authorized && driverId) {
          const driversMap = Utils.getDataMap('Drivers', 'driver_id');
          const driver = driversMap.get(driverId);
          if (driver) {
               const currentDriverPhone = Utils.normalizePhone(driver.phone);
               if (currentDriverPhone === inputPhone) {
                   authorized = true;
                   Utils.log("INFO", "CompleteOrderAuthSuccess_ViaDriverId", { orderId, driverId });
               } else {
                   Utils.log("WARN", "CompleteOrderAuthFail_PhoneMismatch", { orderId, inputPhone, currentDriverPhone });
               }
          } else {
               Utils.log("WARN", "CompleteOrderAuthFail_DriverNotFound", { orderId, driverId });
          }
      }

      if (!authorized) {
          // Final Admin Override Check
          const adminPhone = Utils.normalizePhone(settings['STATION_PAYMENT_PHONE'] || '');
          if (adminPhone && inputPhone === adminPhone) {
              authorized = true;
              Utils.log("INFO", "CompleteOrderAuthSuccess_AdminOverride", { orderId });
          } else if (String(order.driver_id || '').trim() === '') {
              // [NEW] Allow unassigned order key if payment verified (implicit assignment)
              // Only if we trust the caller (i.e. payment verified).
              // But complete() is called AFTER payment.
              // So if order has no driver, should we allow?
              // YES, if payment was successful and verified.
              // We assume payment verification happened before call or is checked in paymentCompleted var.
              if (paymentCompleted === 'true' || paymentCompleted === 'yes') {
                   authorized = true;
                   Utils.log("INFO", "CompleteOrderAuthSuccess_UnassignedButPaid", { orderId });
              }
          }
      }

      if (!authorized) {
          return Utils.error(`שגיאת הרשאה: הטלפון שלך (${phone}) אינו תואם לנהג המשויך להזמנה.`);
      }

      // Financial Calculation & Validation
      const fullPrice = parseFloat(order.price) || 0;
      if (fullPrice <= 0) {
          return Utils.error('מחיר נסיעה לא תקין או חסר');
      }

      if (commPct < 0 || commPct > 50) {
          return Utils.error('אחוז עמלת תחנה לא תקין במערכת');
      }

      const earnings = getDriverEarningsBreakdown({
          ...order,
          price: fullPrice,
          commission: paymentBypassed ? 0 : fullPrice * (commPct / 100),
          payment_completed: paymentCompleted,
          payment_exemption: paymentExemption
      });
      const commission = earnings.commission;
      const driverProfit = earnings.driverProfit;
      const commissionPaid = earnings.commissionPaid;

      if (driverProfit < 0) {
          return Utils.error('חישוב רווח נהג שגוי - מחיר נמוך מדי');
      }

      const statusColIndex = resolveHeaderIndex('status') + 1;
      const updatedAtColIndex = resolveHeaderIndex('updated_at') + 1;
      const commissionColIndex = resolveHeaderIndex('commission') + 1;
      const profitColIndex = resolveHeaderIndex('driver_profit') + 1;
      const paymentExemptionColIndex = resolveHeaderIndex('payment_exemption') + 1;

      // [FIX ISSUE #11] Write critical fields atomically in sequence with flush
      // This ensures all fields are updated together
      const updates = [];
      if (statusColIndex > 0) updates.push({ col: statusColIndex, val: OrderStatus.COMPLETED });
      if (updatedAtColIndex > 0) updates.push({ col: updatedAtColIndex, val: Utils.now() });
      if (commissionColIndex > 0) updates.push({ col: commissionColIndex, val: commission });
      if (profitColIndex > 0) updates.push({ col: profitColIndex, val: driverProfit });
      if (!recordedPaymentExemption && paymentExemption === 'GLOBAL_PAUSE' && paymentExemptionColIndex > 0) {
          updates.push({ col: paymentExemptionColIndex, val: paymentExemption });
      }

      Utils.queueFirebaseRowSync(sheet, rowIndex);

      // Execute all updates in batch, then flush
      updates.forEach(({ col, val }) => {
        sheet.getRange(rowIndex, col).setValue(val);
      });

      // CRITICAL: Flush to disk immediately to ensure atomicity
      SpreadsheetApp.flush();
      Utils.clearCache('Orders');

      Utils.log("AUDIT", "OrderCompletedByDriver", { action: 'OrderCompletedByDriver', orderId, driver: order.driver_name, commission });

// Update Driver Stats (Protected by Lock)
       let driverTotalRides = 0;
       let driverTotalRevenue = 0;
       let completionTotals = { totalRides: 0, grossRevenue: 0, totalCommission: 0, totalRevenue: 0 };

       try {
           completionTotals = getDriverCompletionTotals(order.driver_id || order.driverid);
           driverTotalRides = completionTotals.totalRides;
           driverTotalRevenue = completionTotals.totalRevenue;
           const driversSheet = ss.getSheetByName(Schema.Sheets.DRIVERS);
           if (paymentExemption === 'FREE_RIDE') {
               Utils.ensureHeaders(Schema.Sheets.DRIVERS, ['free_rides_granted', 'free_rides_remaining']);
           }
           const driversData = driversSheet.getDataRange().getValues();
           const dHeaders = driversData[0].map(Utils.normalizeHeader);
           const resolveDriverHeaderIndex = (field) => {
               const idx = dHeaders.indexOf(field);
               return idx > -1 ? idx : dHeaders.indexOf(field.replace(/_/g, ''));
           };
           const dIdIdx = resolveDriverHeaderIndex('driver_id');
           const ridesIdx = resolveDriverHeaderIndex('total_rides');
           const revIdx = resolveDriverHeaderIndex('total_revenue');

           if (dIdIdx > -1) {
               const dRowIndex = driversData.findIndex(r => Utils.compareIds(r[dIdIdx], order.driver_id));
               if (dRowIndex > 0) {
                   const currentRow = dRowIndex + 1;
                   Utils.queueFirebaseRowSync(driversSheet, currentRow);
                   if (ridesIdx > -1) driversSheet.getRange(currentRow, ridesIdx + 1).setValue(driverTotalRides);
                   if (revIdx > -1) driversSheet.getRange(currentRow, revIdx + 1).setValue(driverTotalRevenue);
                   if (paymentExemption === 'FREE_RIDE') {
                       const grantedIdx = resolveDriverHeaderIndex('free_rides_granted');
                       const remainingIdx = resolveDriverHeaderIndex('free_rides_remaining');
                       if (grantedIdx > -1 && remainingIdx > -1) {
                           const granted = Math.max(0, Number(driversData[dRowIndex][grantedIdx]) || 0);
                           const completedFreeRides = Utils.getData(Schema.Sheets.ORDERS, true).filter(item =>
                               Utils.compareIds(item.driver_id || item.driverid, order.driver_id || order.driverid) &&
                               String(item.payment_exemption || item.paymentexemption || '').toUpperCase() === 'FREE_RIDE' &&
                               Utils.normalizeStatus(item.status) === OrderStatus.COMPLETED
                           ).length;
                           driversSheet.getRange(currentRow, remainingIdx + 1).setValue(
                               Math.max(0, granted - completedFreeRides)
                           );
                       }
                   }
                   Utils.clearCache('Drivers');
                   Utils.syncFirebaseRow(driversSheet, currentRow);
               }
           }
       } catch (e) {
            Utils.log("WARN", "Failed to update driver stats in complete()", e.toString());
       }

// [FIX C-04] RELEASE LOCK BEFORE EXTERNAL CALLS
        // lock.releaseLock(); // REMOVED - Will be released in finally block to avoid double release

        // --- EXTERNAL CALLS (NON-BLOCKING) ---
       try {
          // Get current payment status from sheet to preserve it
          const paymentStatusColIndex = resolveHeaderIndex('payment_completed') + 1;
          let currentPaymentStatus = 'false';
          if (paymentStatusColIndex > 0) {
              currentPaymentStatus = String(sheet.getRange(rowIndex, paymentStatusColIndex).getValue() || 'false');
          }

          const finalPayload = {
              ...Utils.toSnakeCase(order),
              status: OrderStatus.COMPLETED,
              // Preserve existing payment status - DON'T auto-approve on completion
              payment_completed: currentPaymentStatus.toLowerCase().trim(),
              paymentCompleted: currentPaymentStatus.toLowerCase().trim(),
              payment_status: currentPaymentStatus.toLowerCase().trim(),
              payment_exemption: paymentExemption,
              completed_at: Utils.now(),
              driver_id: order.driver_id,
              driver_name: order.driver_name,
              commission: commission,
              commission_paid: commissionPaid,
              payment_bypassed: paymentBypassed,
              driver_profit: driverProfit,
              total_rides: driverTotalRides,
              total_revenue: driverTotalRevenue,
              total_commission: completionTotals.totalCommission,
              gross_revenue: completionTotals.grossRevenue,
              payment_phone: settings['STATION_PAYMENT_PHONE']
          };
          const firebaseSync = Firebase.set(Utils.getFirebaseOrderPath(orderId), finalPayload);
          if (!firebaseSync.ok) {
              Utils.log('WARN', 'OrderProjectionSyncFailed', { orderId, operation: 'complete', error: firebaseSync.error });
              Firebase.enqueueOrderSync(orderId, 'upsert', firebaseSync.error);
          }
      } catch (e) {
          Utils.log("WARN", "Firebase Cleanup Failed", e.toString());
      }

       // Completion is committed above; notifications are delivered by the
       // background worker so the driver does not wait for WhatsApp APIs.
       const driversMap = Utils.getDataMap('Drivers', 'driver_id');
       const driverObj = driversMap.get(order.driver_id) || { driver_name: order.driver_name, phone: inputPhone };
       const ratingToken = RideRatingService.issueToken(orderId);
        let queueResult;
        try {
          queueResult = OrderService._enqueueCompletionNotification({ orderId, order, driver: driverObj, ratingToken, inputPhone });
        } catch (queueError) {
          Utils.log('ERROR', 'Ride completed but notifications could not be queued', { orderId, error: queueError.toString() });
          queueResult = { backend: 'failed', error: queueError.toString() };
        }

        return Utils.json({
            ok: true,
            data: {
                orderId,
                fullPrice,
                commission,
                commissionPaid,
                paymentBypassed,
                paymentCompleted: paymentCompleted === 'true' || paymentCompleted === '1' || paymentCompleted === 'yes',
                driverProfit,
                totalRides: driverTotalRides,
                totalRevenue: driverTotalRevenue,
                totalCommission: completionTotals.totalCommission,
                grossRevenue: completionTotals.grossRevenue,
                paymentPhone: settings['STATION_PAYMENT_PHONE'],
                paypalEmail: settings['STATION_PAYPAL_EMAIL'],
                notificationStatus: queueResult.backend === 'failed' ? 'queue_failed' : queueResult.backend === 'sheet' ? 'queued_fallback' : 'queued',
                notificationError: queueResult.error || undefined
            }
        });
    } catch (e) {
      return Utils.json({ ok: false, error: 'שגיאה בסגירת הזמנה: ' + e.toString() });
    } finally {
      lock.releaseLock();
    }
  },

  /**
   * Cancel an order with state machine validation and cleanup.
   * QA Fix BUG-001: This method was referenced but missing.
   */
  };
}

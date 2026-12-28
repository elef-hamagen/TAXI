function _getOrderDetailQueriesMethods() {
  return {
  getOrderDetails: (payload, settings) => {
    const { phone } = payload;
    const lookupId = String(payload.order_id || payload.orderId || '').replace(/^null$/i, '').trim();
    if (!lookupId) return Utils.error('Order not found', 404);
    let order = null;

    // [OPTIMIZATION REMOVED] Sheets-First enforced for stability
    // try { const fbOrder = Firebase.get(...) } catch ...

    // Fallback: Use LiteData for ultra-fast lookup from Sheets
    const liteOrders = SheetRepository.getLite('Orders', Schema.Columns.Orders);
    let orderIdx = liteOrders.findIndex(o => Utils.compareIds(o.order_id, lookupId));

    // [FIX] Robust ID fallback: if frontend sends "1092" without "TAXI-" prefix, retry with prefix
    if (orderIdx === -1 && !lookupId.includes('-')) {
        orderIdx = liteOrders.findIndex(o => Utils.compareIds(o.order_id, `TAXI-${lookupId}`));
    }

    if (orderIdx === -1) return Utils.error('Order not found', 404);
    order = liteOrders[orderIdx];
    const rowIndex = orderIdx + 2;

    // Robust Driver Phone Lookup
    // Ensure empty fallback when neither header form exists.
    let driverPhone = Utils.normalizePhone(order.driver_phone || order.driverphone || '');
    const driverId = order.driver_id || order.driverid;

    // Fetch Driver Details (for Car Info & Phone Fallback)
    let driverObj = null;
    if (driverId) {
        const driversMap = Utils.getDataMap('Drivers', 'driver_id');
        driverObj = driversMap.get(String(driverId).trim());
        if (driverObj && !driverPhone) {
             driverPhone = Utils.normalizePhone(driverObj.phone);
        }
    }

    const inputPhone = Utils.normalizePhone(phone);

    let isAuthorized = false;
    // 1. Check Auth Token (Highest Priority for WebApp)
    const token = payload.authToken || (payload.request && payload.request.authToken);
    if (token && Utils.checkAuth(token, 'admin', settings)) {
        isAuthorized = true;
    } else if (token && Utils.checkAuth(token, 'driver', settings)) {
        // Valid driver token - does it match this order?
        const driverIdFromToken = String(token).split('_')[1];
        if (Utils.compareIds(driverIdFromToken, driverId)) {
            isAuthorized = true;
        }
    }

    // 2. Phone-based Check (e.g. from WhatsApp Redirect URL)
    // [FIX] Normalize both sides before comparing — avoids false negatives from format differences (e.g. 0533... vs 972533...)
    if (!isAuthorized && !token && inputPhone) {
        const normalizedDriverPhone = Utils.normalizePhone(driverPhone || '');

        if (normalizedDriverPhone && normalizedDriverPhone === inputPhone) {
            // Primary: verify phone belongs to an ACTIVE driver via phone-keyed map
            const driversMapByPhone = Utils.getDataMap(Schema.Sheets.DRIVERS, 'phone', { transformKey: k => Utils.normalizePhone(k) });
            const driverByPhone = driversMapByPhone.get(inputPhone);

            if (driverByPhone && driverByPhone.status === DriverStatus.ACTIVE) {
                isAuthorized = true;
            } else if (driverId && !isAuthorized) {
                // [FIX] Fallback: newly registered driver may have stale cache showing pending_approval.
                // Re-lookup by driverId (different cache key) to get fresh status.
                const driversMapById = Utils.getDataMap(Schema.Sheets.DRIVERS, 'driver_id');
                const driverById = driversMapById.get(String(driverId).trim());
                const freshPhone = driverById ? Utils.normalizePhone(driverById.phone) : '';
                if (freshPhone && freshPhone === inputPhone && driverById.status !== DriverStatus.DELETED && driverById.status !== DriverStatus.BLOCKED) {
                    isAuthorized = true;
                    Utils.log("DEBUG", "getOrderDetails: authorized via driverId fallback", { driverId, freshStatus: driverById.status });
                }
            }
        }
    }

    if (!isAuthorized) {
        // [FIX] Log driverPhone normalized to help diagnose future mismatches
        Utils.log("WARN", "Unauthorized getOrderDetails Attempt", {
            orderId: lookupId,
            phoneEntered: inputPhone,
            assignedPhoneRaw: driverPhone,
            assignedPhoneNorm: Utils.normalizePhone(driverPhone || ''),
            assignedId: driverId,
            hasToken: !!token
        });
        return Utils.error('Unauthorized - Access Denied', 403);
    }

    const paymentStatus = String(order.payment_completed || order.paymentcompleted || '').toLowerCase().trim();
    const paymentExemption = String(order.payment_exemption || order.paymentexemption || '').toUpperCase();
    const paymentBypassed = paymentExemption === 'GLOBAL_PAUSE' || paymentExemption === 'FREE_RIDE';
    const paymentApproved = ['true', '1', 'yes'].includes(paymentStatus) || paymentBypassed;
    // Only the admin approval path writes a completed payment; driver reports
    // are stored as WAITING_APPROVAL and must not reveal passenger details.
    const managerApproved = paymentApproved;
    const canRevealPassengerDetails = paymentApproved && managerApproved;
    const commPct = getCommissionPct(settings);
    const commission = paymentExemption === 'FREE_RIDE'
        || paymentExemption === 'GLOBAL_PAUSE'
        ? 0
        : Utils.parsePrice(order.commission) > 0
        ? Utils.parsePrice(order.commission)
        : calculateCommissionAmount(order.price, settings);
    const earnings = getDriverEarningsBreakdown({
      ...order,
      commission,
      payment_completed: paymentStatus,
      payment_exemption: paymentExemption
    });
    const driverProfit = Utils.normalizeStatus(order.status) === OrderStatus.COMPLETED || paymentBypassed
      ? earnings.driverProfit
      : order.driver_profit !== '' && order.driver_profit !== null && order.driver_profit !== undefined
        ? Utils.parsePrice(order.driver_profit)
        : Utils.parsePrice(order.price) - commission;
    const driverTotals = Utils.normalizeStatus(order.status) === OrderStatus.COMPLETED
      ? Utils.getLiteData(Schema.Sheets.ORDERS, [
          'driver_id', 'status', 'price', 'commission', 'driver_profit', 'payment_completed', 'payment_exemption'
        ]).filter(item => Utils.compareIds(item.driver_id, driverId) &&
            Utils.normalizeStatus(item.status) === OrderStatus.COMPLETED)
          .reduce((totals, item) => {
            const itemEarnings = getDriverEarningsBreakdown(item);
            totals.totalRides += 1;
            if (itemEarnings.commissionPaid) totals.totalCommission += itemEarnings.commission;
            totals.grossRevenue += itemEarnings.grossRevenue;
            totals.totalRevenue += itemEarnings.driverProfit;
            return totals;
          }, { totalRides: 0, totalCommission: 0, grossRevenue: 0, totalRevenue: 0 })
      : { totalRides: 0, totalCommission: 0, grossRevenue: 0, totalRevenue: 0 };

    return Utils.json({
        ok: true,
        data: {
            order_id: order.order_id || order.orderId || order.orderid,
            driver_id: order.driver_id ||  order.driverid,
            status: order.status,
            price: order.price,
            commission: commission,
            driver_profit: driverProfit,
            commission_paid: earnings.commissionPaid,
            total_rides: driverTotals.totalRides,
            total_revenue: driverTotals.totalRevenue,
            total_commission: driverTotals.totalCommission,
            gross_revenue: driverTotals.grossRevenue,
            pickup_datetime: order.pickup_datetime,
            pickup_address: order.pickup_address,
            destination_address: order.destination_address,
            payment_completed: paymentApproved,
            payment_exemption: paymentExemption || '',
            payment_bypassed: paymentBypassed,
            payment_approved: paymentApproved,
            manager_approved: managerApproved,
            customer_name: canRevealPassengerDetails ? order.customer_name : 'הושלם תשלום לחשיפה',
            customer_phone: canRevealPassengerDetails ? (order.customer_phone || order.customerPhone) : null,
            pickup_notes: canRevealPassengerDetails ? order.pickup_notes : null,
            destination_notes: canRevealPassengerDetails ? order.destination_notes : null,
            pickup_exact_address: canRevealPassengerDetails ? order.pickup_exact_address : null,
            destination_exact_address: canRevealPassengerDetails ? order.destination_exact_address : null,
            updated_at: order.updated_at || order.updatedat || order.created_at || order.createdat,
            server_time: new Date().getTime(),
            google_maps_api_key: settings['GOOGLE_MAPS_API_KEY'] || '',
            payment_phone: settings['STATION_PAYMENT_PHONE'] || '',
            paypal_email: settings['STATION_PAYPAL_EMAIL'] || '',
            distanceKm: order.distance_km || order.distancekm,
            duration: order.duration,
            pickupLat: order.pickup_lat || order.pickuplat,
            pickupLng: order.pickup_lng || order.pickuplng,
            destinationLat: order.destination_lat || order.destinationlat,
            destinationLng: order.destination_lng || order.destinationlng,
            passengers: order.passengers,
            luggage: order.luggage,
            flight_number: order.flight_number || order.flightnumber,
            payment_method: order.payment_method || order.paymentmethod,
            driver: driverObj ? {
                name: driverObj.driver_name,
                phone: driverObj.phone,
                carModel: driverObj.car_model || driverObj.carmodel,
                carColor: driverObj.car_color || driverObj.carcolor,
                plateNumber: driverObj.taxi_plate_number || driverObj.taxiplatenumber
            } : null
        }
    });
  },
  getOfferDetails: (payload, settings) => {
      // Public/Semi-public endpoint for drivers to view offer before accepting
      const orderId = String(payload.orderId || payload.order_id || '').replace(/^null$/i, '').trim();
      const phone = payload.phone;

      if (!orderId) return Utils.error('Order not found', 404);

      // If phone is provided, check if driver is blocked
      if (phone) {
          const normalizedPhone = Utils.normalizePhone(phone);
          const driversMap = Utils.getDataMap(Schema.Sheets.DRIVERS, 'phone', { transformKey: k => Utils.normalizePhone(k) });
          const driver = driversMap.get(normalizedPhone);
          if (driver && driver.status === DriverStatus.BLOCKED) {
              return Utils.error('Unauthorized: Driver blocked', 403);
          }
      }

      const ordersMap = Utils.getDataMap(Schema.Sheets.ORDERS, 'order_id');
      let order = ordersMap.get(orderId);
      if (!order && !orderId.includes('-')) {
          order = ordersMap.get(`TAXI-${orderId}`);
      }

      if (!order) return Utils.error('Order not found', 404);

      const offerStatus = Utils.normalizeStatus(order.status);
      const offerableStatuses = [OrderStatus.PENDING, OrderStatus.BROADCASTED, OrderStatus.NOTIFICATION_FAILED];
      if (!offerableStatuses.includes(offerStatus)) {
          Utils.log('WARN', 'RideOfferUnavailable', { orderId, status: offerStatus });
          return Utils.error('Ride offer is no longer available.', 409);
      }
      const pickupDate = Utils.parseDate(order.pickup_datetime || order.pickupdatetime);
      if (pickupDate && Number.isFinite(pickupDate.getTime()) && Date.now() > pickupDate.getTime() + NotificationService._inviteGraceAfterPickupMs) {
          return Utils.error('Ride offer has expired.', 410);
      }

      // Mask Sensitive Info? Maybe not necessary for Offer, but good practice.
      // We send coordinates for the Map.
      return Utils.json({
          ok: true,
          data: {
             orderId: order.order_id || order.orderId || order.orderid,
             price: order.price,
             pickup_address: order.pickup_address,
             pickup_exact_address: payload.includeExactAddresses
               ? order.pickup_exact_address || order.pickupexactaddress || ''
               : '',
             destination_address: order.destination_address,
             destination_exact_address: payload.includeExactAddresses
               ? order.destination_exact_address || order.destinationexactaddress || ''
               : '',
             pickupLat: order.pickup_lat || order.pickuplat,
             pickupLng: order.pickup_lng || order.pickuplng,
             destLat: order.destination_lat || order.destinationlat || order.dest_lat || order.destlat,
             destLng: order.destination_lng || order.destinationlng || order.dest_lng || order.destlng,
             google_maps_api_key: settings['GOOGLE_MAPS_API_KEY'] || '',
             passengers: order.passengers,
             luggage: order.luggage,
             payment_method: order.payment_method || order.paymentmethod
          }
      });
  },
  getPaymentInfo: (payload, settings) => {
    const oid = String(payload.orderId || payload.order_id || '').replace(/^null$/i, '').trim();
    if (!oid) return Utils.error('Invalid Order ID');

    // Payment authorization must see the just-committed driver assignment,
    // not a cached pre-assignment order snapshot.
    const order = Utils.getData(Schema.Sheets.ORDERS, true)
      .find(item => Utils.compareIds(item.order_id || item.orderid, oid));

    if (!order) {
        Utils.log("ERROR", "Order not found", { requestOrderId: oid });
        return Utils.error('הזמנה לא נמצאה', 404);
    }

    const token = payload.authToken || '';
    const authSettings = settings || SettingsService.getMap();
    const isAdmin = Utils.checkAuth(token, 'admin', authSettings);
    const isAssignedDriver = Utils.checkAuth(token, 'driver', authSettings) &&
      Utils.compareIds(String(token).split('_')[1], order.driver_id || order.driverid);
    const isOwningPassenger = Utils.checkAuth(token, 'passenger', authSettings) &&
      Utils.normalizePhone(String(token).split('_')[1] || '') === Utils.normalizePhone(order.customer_phone || order.customerphone || '');
    if (!isAdmin && !isAssignedDriver && !isOwningPassenger) {
      Utils.log('WARN', 'Unauthorized order payment lookup', {
        orderId: oid,
        hasToken: !!token,
        isValidDriverSession: Utils.checkAuth(token, 'driver', authSettings),
        tokenDriverId: Utils.checkAuth(token, 'driver', authSettings) ? String(token).split('_')[1] : '',
        assignedDriverId: String(order.driver_id || order.driverid || ''),
        isAdmin,
        isOwningPassenger
      });
      return Utils.error('Unauthorized order payment lookup', 403);
    }

    let paymentExemption = String(order.payment_exemption || order.paymentexemption || '').toUpperCase();
    const paymentRequestsEnabled = String(authSettings.PAYMENT_REQUESTS_ENABLED ?? 'FALSE')
      .trim().toUpperCase() !== 'FALSE';
    const paymentStatusBeforePause = String(order.payment_completed || order.paymentcompleted || '')
      .trim().toLowerCase();
    if (!paymentRequestsEnabled && !paymentExemption && isAssignedDriver &&
        Utils.normalizeStatus(order.status) === OrderStatus.ASSIGNED &&
        ['', 'false', '0'].includes(paymentStatusBeforePause)) {
      const lock = LockService.getScriptLock();
      try {
        if (!lock.tryLock(CONSTANTS.LOCK_MEDIUM)) {
          return Utils.error('המערכת עמוסה, נסה שוב בעוד רגע.', 503);
        }

        Utils.ensureHeaders(Schema.Sheets.ORDERS, ['payment_exemption']);
        const sheet = Utils.getSS().getSheetByName(Schema.Sheets.ORDERS);
        const rows = sheet.getDataRange().getValues();
        const canonicalMap = Utils.getCanonicalMap();
        const headers = rows[0].map(header => {
          const normalized = Utils.normalizeHeader(header);
          return canonicalMap[normalized] || normalized;
        });
        const idIdx = headers.indexOf('order_id');
        const statusIdx = headers.indexOf('status');
        const driverIdx = headers.indexOf('driver_id');
        const exemptionIdx = headers.indexOf('payment_exemption');
        const paymentIdx = headers.indexOf('payment_completed');
        const updatedIdx = headers.indexOf('updated_at');
        const rowIndex = rows.findIndex((row, index) => index > 0 && idIdx > -1 &&
          Utils.compareIds(row[idIdx], oid));
        if (rowIndex < 1 || statusIdx < 0 || driverIdx < 0 || exemptionIdx < 0) {
          return Utils.error('לא ניתן לעדכן את מצב בקשת התשלום להזמנה.', 500);
        }

        const liveStatus = Utils.normalizeStatus(rows[rowIndex][statusIdx]);
        const livePayment = paymentIdx > -1
          ? String(rows[rowIndex][paymentIdx] || '').trim().toLowerCase()
          : '';
        const liveExemption = String(rows[rowIndex][exemptionIdx] || '').toUpperCase();
        order.status = rows[rowIndex][statusIdx];
        if (liveExemption) {
          paymentExemption = liveExemption;
        } else if (liveStatus === OrderStatus.ASSIGNED &&
            ['', 'false', '0'].includes(livePayment) &&
            Utils.compareIds(rows[rowIndex][driverIdx], String(token).split('_')[1])) {
          Utils.queueFirebaseRowSync(sheet, rowIndex + 1);
          sheet.getRange(rowIndex + 1, exemptionIdx + 1).setValue('GLOBAL_PAUSE');
          sheet.getRange(rowIndex + 1, statusIdx + 1).setValue(OrderStatus.PAID);
          if (updatedIdx > -1) sheet.getRange(rowIndex + 1, updatedIdx + 1).setValue(Utils.now());
          SpreadsheetApp.flush();
          Utils.clearCache(Schema.Sheets.ORDERS);
          order.status = OrderStatus.PAID;
          order.payment_exemption = 'GLOBAL_PAUSE';
          paymentExemption = 'GLOBAL_PAUSE';

          try {
            const firebaseSync = Firebase.update(Utils.getFirebaseOrderPath(oid), {
              status: OrderStatus.PAID,
              payment_exemption: 'GLOBAL_PAUSE',
              payment_completed: false,
              updated_at: new Date().toISOString()
            });
            if (!firebaseSync.ok) {
              Firebase.enqueueOrderSync(oid, 'upsert', firebaseSync.error);
            }
          } catch (syncError) {
            Utils.log('WARN', 'Global payment pause Firebase sync failed', {
              orderId: oid,
              error: syncError.toString()
            });
          }
        }
      } catch (pauseError) {
        Utils.log('ERROR', 'Could not apply global payment pause to assigned ride', {
          orderId: oid,
          error: pauseError.toString()
        });
        return Utils.error('לא ניתן להחיל את השהיית התשלום כרגע.', 503);
      } finally {
        try { lock.releaseLock(); } catch (e) { /* already released */ }
      }
    }

    // Check Status for fail-fast
    const paymentBypassed = paymentExemption === 'GLOBAL_PAUSE' || paymentExemption === 'FREE_RIDE';
    const isPaid = String(order.payment_completed || '').toLowerCase() === 'true';

    const fullPrice = parseFloat(String(order.price || "0").replace(/[₪,]/g, '').trim()) || 0;
    const commPct = getCommissionPct(settings);
    const commission = paymentExemption === 'FREE_RIDE'
      ? 0
      : Number(order.commission) || Math.round(fullPrice * (commPct / 100));

    // [FIX] Return CamelCase for React Frontend
    return Utils.json({
      ok: true,
      data: {
        price: fullPrice,
        commission: commission,
        paymentPhone: settings['STATION_PAYMENT_PHONE'],
        paypalEmail: settings['STATION_PAYPAL_EMAIL'],
        orderId: order.order_id,
        status: order.status,
        paymentCompleted: isPaid || paymentBypassed,
        paymentBypassed,
        paymentExemption,
        createdAt: order.created_at,
        serverTime: Date.now()
      }
    });
  },

  /**
   * Increment total_rides for a driver
   */
  };
}

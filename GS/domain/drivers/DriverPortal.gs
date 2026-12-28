function _getDriverPortalMembers() {
  return {
  getPortalData: (token, payload = {}) => {
    if (!token) return Utils.json({ ok: false, error: 'No token' });

    // ISSUE-002 FIX: Fully validate the session secret
    const settings = SettingsService.getMap();
    if (!Utils.checkAuth(token, 'driver', settings)) {
      Utils.log('WARN', 'getPortalData: Invalid or expired token', { tokenPrefix: String(token).substring(0, 10) });
      return Utils.json({ ok: false, error: 'Invalid or expired token' });
    }

    // Extract driver_id from validated token (format: drv_DRVID_secret)
    const parts = String(token).split('_');
    const driverId = parts.length > 1 ? parts[1] : null;
    if (!driverId) return Utils.json({ ok: false, error: 'Malformed token' });

    const driversMap = Utils.getDataMap('Drivers', 'driver_id');
    const driver = driversMap.get(driverId);
    if (!driver || driver.status === DriverStatus.DELETED) return Utils.json({ ok: false, error: 'Driver not found' });
    const portalDriver = {
      driver_id: driver.driver_id || driver.driverid || driverId,
      driver_name: driver.driver_name || driver.drivername || driver.name || '',
      phone: driver.phone || '',
      service_area: driver.service_area || driver.servicearea || '',
      license_number: driver.license_number || driver.licensenumber || '',
      taxi_plate_number: driver.taxi_plate_number || driver.taxiplatenumber || '',
      vehicle_type: driver.vehicle_type || '',
      vehicle_seats: driver.vehicle_seats === undefined ? '' : driver.vehicle_seats,
      vehicle_check_status: driver.vehicle_check_status || '',
      vehicle_manufacturer: driver.vehicle_manufacturer || '',
      vehicle_model: driver.vehicle_model || '',
      vehicle_year: driver.vehicle_year === undefined ? '' : driver.vehicle_year,
      vehicle_test_expiry: driver.vehicle_test_expiry || '',
      vehicle_checked_at: driver.vehicle_checked_at || '',
      vehicle_cancelled: driver.vehicle_cancelled || false,
      vehicle_cancelled_date: driver.vehicle_cancelled_date || '',
      vehicle_flags: driver.vehicle_flags || '',
      average_rating: Utils.parsePrice(driver.average_rating || driver.averagerating) || 0,
      status: driver.status || ''
    };

    // MISSING-008 & PERF-002 FIX: Use getLiteData and implement pagination
    const page = Math.max(1, parseInt(payload.page) || 1);
    const limit = Math.min(Math.max(1, parseInt(payload.limit) || 20), 100);
    const offset = (page - 1) * limit;

    const allOrders = Utils.getLiteData('Orders', [
      'order_id', 'driver_id', 'status', 'pickup_address', 'destination_address',
      'price', 'commission', 'driver_profit', 'payment_completed', 'payment_exemption', 'created_at', 'completed_at'
    ]);

    const myRides = allOrders.filter(o => Utils.compareIds(o.driver_id, driverId));

    // Sort by Date Desc (created_at or completed_at)
    myRides.sort((a, b) => {
      const da = new Date(b.created_at || b.timestamp || 0).getTime();
      const db = new Date(a.created_at || a.timestamp || 0).getTime();
      return da - db;
    });

    const completedRides = myRides.filter(o => Utils.normalizeStatus(o.status) === OrderStatus.COMPLETED);
    const totals = completedRides.reduce((acc, ride) => {
      const earnings = getDriverEarningsBreakdown(ride);
      acc.grossRevenue += earnings.grossRevenue;
      if (earnings.commissionPaid) acc.totalCommission += earnings.commission;
      acc.totalEarnings += earnings.driverProfit;
      return acc;
    }, { grossRevenue: 0, totalCommission: 0, totalEarnings: 0 });

    const stats = {
      totalRides: completedRides.length,
      totalEarnings: totals.totalEarnings,
      grossRevenue: totals.grossRevenue,
      totalCommission: totals.totalCommission,
      // [FIX BUG-004] Calculate real completion rate instead of hardcoding 100
      completionRate: (() => {
        const completedRides = myRides.filter(o => {
          const s = Utils.normalizeStatus(o.status);
          return s === 'completed' || s === 'paid';
        }).length;
        const cancelledRides = myRides.filter(o => Utils.normalizeStatus(o.status) === 'cancelled').length;
        const totalClosed = completedRides + cancelledRides;
        return totalClosed > 0 ? Math.round((completedRides / totalClosed) * 100) : 100;
      })()
    };

    return Utils.json({
      ok: true,
      data: {
        driver: Utils.toSnakeCase(portalDriver),
        stats,
        recentRides: myRides.slice(offset, offset + limit).map(Utils.toSnakeCase),
        pagination: {
          page,
          limit,
          total: myRides.length,
          hasMore: offset + limit < myRides.length
        }
      }
    });
  },
  getAvailableRides: (token) => {
    if (!token || !Utils.checkAuth(token, 'driver', SettingsService.getMap())) {
      return Utils.error('Unauthorized: valid driver session required', 401);
    }

    const driverId = String(token).split('_')[1] || '';
    const driver = Utils.getDataMap('Drivers', 'driver_id').get(driverId);
    if (!driver || String(driver.status || '').toLowerCase() !== DriverStatus.ACTIVE) {
      return Utils.error('Driver is not active', 403);
    }

    const orders = Utils.getLiteData('Orders', [
      'order_id', 'driver_id', 'status', 'pickup_address', 'destination_address',
      'pickup_datetime', 'pickup_lat', 'pickup_lng', 'destination_lat',
      'destination_lng', 'price', 'passengers', 'luggage', 'payment_method', 'created_at'
    ]);
    const rides = orders
      .filter(order => {
        const status = String(order.status || '').toLowerCase();
        return !order.driver_id && (status === 'pending' || status === 'broadcasted');
      })
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
      .slice(0, 100)
      .map(Utils.toSnakeCase);

    return Utils.json({ ok: true, data: { items: rides } });
  },
  };
}

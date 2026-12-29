'use strict';

const DEFAULT_SUPABASE_URL = 'https://xdbnwjvxqtpkoaigedsk.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_WuihnHZo0ZJbVGCMe1sWJg_QVdRKw4z';

class AuthError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  return null;
}

function createSupabaseReadOnlyAdapters(options = {}) {
  const baseUrl = String(options.supabaseUrl || process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
  const apiKey = String(options.supabaseKey || process.env.SUPABASE_PUBLISHABLE_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY);

  async function supabaseGet(pathname, accessToken) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json'
      }
    });
    return res;
  }

  async function verifyAdminRequest(req) {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AuthError(401, 'AUTH_REQUIRED', 'Sesi login admin Workplace diperlukan.');
    }

    const userRes = await supabaseGet('/auth/v1/user', token);
    if (!userRes.ok) {
      throw new AuthError(401, 'SESSION_INVALID', 'Sesi login Workplace tidak valid atau telah berakhir.');
    }
    const user = await userRes.json();
    if (!user || !user.id) {
      throw new AuthError(401, 'SESSION_INVALID', 'Identitas admin tidak ditemukan.');
    }

    const profileRes = await supabaseGet(
      `/rest/v1/profiles?select=id,name,role,workplace_role&id=eq.${encodeURIComponent(user.id)}&limit=1`,
      token
    );
    if (!profileRes.ok) {
      throw new AuthError(403, 'PROFILE_VERIFY_FAILED', 'Gagal memverifikasi hak akses profil admin.');
    }
    const profiles = await profileRes.json();
    const profile = Array.isArray(profiles) ? profiles[0] : null;
    if (!profile || String(profile.role || '').toLowerCase() !== 'admin') {
      throw new AuthError(403, 'ADMIN_ROLE_REQUIRED', 'Akses hanya diizinkan untuk akun admin JOKI.IN Workplace.');
    }

    return {
      adminId: String(profile.id),
      email: String(user.email || ''),
      name: String(profile.name || 'Admin Workplace'),
      role: 'admin',
      workplaceRole: String(profile.workplace_role || 'admin'),
      accessToken: token
    };
  }

  function normalizeOrderRow(row, sourceTable, paymentsForOrder = []) {
    const custRaw = row.customer && typeof row.customer === 'object' ? row.customer : {};
    const orderId = String(row.id);
    const orderCode = String(row.order_code || orderId);
    const rawStatus = String(row.payment_status || '').trim();
    const hasPaidPayment =
      Boolean(row.paid_at) ||
      paymentsForOrder.some((p) => {
        const s = String(p.status || '').toLowerCase();
        return s === 'paid' || s === 'success';
      });

    const effectivePaymentStatus = rawStatus || (hasPaidPayment ? 'PAID' : 'UNPAID');
    const customerId = String(
      custRaw.id || row.user_id || row.customer_id || custRaw.email || `cust-${orderId}`
    );

    return {
      id: orderId,
      orderCode,
      sourceTable,
      serviceName: String(row.tipe || row.service_name || row.task?.title || 'Layanan JOKI.IN'),
      customer: {
        id: customerId,
        name: String(custRaw.name || custRaw.nama || 'Customer'),
        email: String(custRaw.email || '-')
      },
      totalPrice: Number(row.total_price || 0),
      paymentStatus: effectivePaymentStatus,
      paymentMethod: row.payment_method ? String(row.payment_method) : undefined,
      orderStatus: String(row.status || 'pending'),
      createdAt: String(row.created_at || new Date().toISOString()),
      paidAt: row.paid_at ? String(row.paid_at) : null
    };
  }

  async function querySingleOrder(table, orderKey, accessToken) {
    const key = String(orderKey || '').trim();
    if (!key) return null;
    const isNumeric = /^\d+$/.test(key);
    const filter = isNumeric
      ? `or=(id.eq.${encodeURIComponent(key)},order_code.eq.${encodeURIComponent(key)})`
      : `order_code=eq.${encodeURIComponent(key)}`;
    const columns =
      table === 'orders'
        ? 'id,order_code,customer,total_price,payment_status,payment_method,status,created_at,paid_at,task,user_id'
        : 'id,order_code,tipe,customer,total_price,payment_status,status,created_at,paid_at';
    const res = await supabaseGet(`/rest/v1/${table}?select=${columns}&${filter}&limit=1`, accessToken);
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  async function fetchOrderByKey(orderKey, adminSession) {
    const token = adminSession.accessToken;

    let row = await querySingleOrder('orders', orderKey, token);
    if (row) {
      let payments = [];
      try {
        const payRes = await supabaseGet(
          `/rest/v1/payments?select=id,order_id,status&order_id=eq.${encodeURIComponent(row.id)}`,
          token
        );
        if (payRes.ok) {
          const data = await payRes.json();
          if (Array.isArray(data)) payments = data;
        }
      } catch {
        // non-fatal read-only check
      }
      return normalizeOrderRow(row, 'orders', payments);
    }

    row = await querySingleOrder('payment_orders', orderKey, token);
    if (row) {
      return normalizeOrderRow(row, 'payment_orders', []);
    }

    return null;
  }

  async function listRecentOrders(adminSession) {
    const token = adminSession.accessToken;
    const [ordersRes, payOrdersRes] = await Promise.all([
      supabaseGet(
        '/rest/v1/orders?select=id,order_code,customer,total_price,payment_status,payment_method,status,created_at,paid_at,task,user_id&order=created_at.desc&limit=60',
        token
      ).catch(() => null),
      supabaseGet(
        '/rest/v1/payment_orders?select=id,order_code,tipe,customer,total_price,payment_status,status,created_at,paid_at&order=created_at.desc&limit=60',
        token
      ).catch(() => null)
    ]);

    const seen = new Map();
    if (ordersRes && ordersRes.ok) {
      const rows = await ordersRes.json();
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const mapped = normalizeOrderRow(r, 'orders', []);
          seen.set(mapped.orderCode, mapped);
        }
      }
    }
    if (payOrdersRes && payOrdersRes.ok) {
      const rows = await payOrdersRes.json();
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const mapped = normalizeOrderRow(r, 'payment_orders', []);
          if (!seen.has(mapped.orderCode)) {
            seen.set(mapped.orderCode, mapped);
          }
        }
      }
    }

    return Array.from(seen.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  return {
    verifyAdminRequest,
    fetchOrderByKey,
    listRecentOrders
  };
}

module.exports = {
  AuthError,
  extractBearerToken,
  createSupabaseReadOnlyAdapters
};

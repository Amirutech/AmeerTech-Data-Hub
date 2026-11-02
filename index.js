
require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');

const db = require('./store');
const { purchaseAirtime, purchaseData } = require('./vtu');

const app = express();
const isProduction = process.env.NODE_ENV === 'production';

const COOKIE_NAME = 'ath_session';
const ADMIN_COOKIE_NAME = 'ath_admin_session';
const SESSION_DAYS = 7;

const pepper = process.env.SESSION_PEPPER;

if (isProduction && (!pepper || pepper.length < 32)) {
  throw new Error('Set SESSION_PEPPER to a random secret of at least 32 characters.');
}

const sessionPepper = pepper || 'local-development-only-change-this-secret';

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(morgan('tiny'));
app.use(express.json({ limit: '20kb' }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait and try again.' }
});

const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many admin login attempts. Please wait.' }
});

const hashToken = token =>
  crypto.createHmac('sha256', sessionPepper).update(token).digest('hex');

function readCookie(req, name) {
  const header = req.headers.cookie || '';

  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;

    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }

  return null;
}

function setCookie(res, name, token) {
  const secure = isProduction ? '; Secure' : '';

  res.setHeader(
    'Set-Cookie',
    `${name}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`
  );
}

function clearCookie(res, name) {
  const secure = isProduction ? '; Secure' : '';

  res.setHeader(
    'Set-Cookie',
    `${name}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`
  );
}

function validOrigin(req, res, next) {
  const expected = process.env.PUBLIC_ORIGIN;
  const origin = req.get('origin');

  if (expected && origin && origin !== expected) {
    return res.status(403).json({ error: 'Request origin is not allowed.' });
  }

  next();
}

// CUSTOMER SESSIONS

function createSession(userId, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400000);

  db.prepare(`
    INSERT INTO sessions(user_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(
    userId,
    hashToken(token),
    expires.toISOString(),
    now.toISOString()
  );

  setCookie(res, COOKIE_NAME, token);
}

function currentUser(req) {
  const token = readCookie(req, COOKIE_NAME);

  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;

  return db.prepare(`
    SELECT users.id, users.name, users.email, sessions.id AS session_id
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(hashToken(token), new Date().toISOString()) || null;
}

function requireUser(req, res, next) {
  const user = currentUser(req);

  if (!user) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }

  req.user = user;
  next();
}

// ADMIN SESSIONS

function createAdminSession(adminId, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400000);

  db.prepare(`
    INSERT INTO admin_sessions(admin_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(
    adminId,
    hashToken(token),
    expires.toISOString(),
    now.toISOString()
  );

  setCookie(res, ADMIN_COOKIE_NAME, token);
}

function currentAdmin(req) {
  const token = readCookie(req, ADMIN_COOKIE_NAME);

  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;

  return db.prepare(`
    SELECT admins.id, admins.name, admins.username,
           admin_sessions.id AS session_id
    FROM admin_sessions
    JOIN admins ON admins.id = admin_sessions.admin_id
    WHERE admin_sessions.token_hash = ?
      AND admin_sessions.expires_at > ?
  `).get(hashToken(token), new Date().toISOString()) || null;
}

function requireAdmin(req, res, next) {
  const admin = currentAdmin(req);

  if (!admin) {
    return res.status(401).json({ error: 'Admin sign-in required.' });
  }

  req.admin = admin;
  next();
}

// HEALTH CHECK

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'AmeerTech Data Hub',
    mode: 'DEMO'
  });
});

// CUSTOMER REGISTRATION

app.post('/api/auth/register', authLimiter, validOrigin, async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string'
    ? req.body.email.trim().toLowerCase()
    : '';
  const password = typeof req.body?.password === 'string'
    ? req.body.password
    : '';

  if (name.length < 2 || name.length > 80) {
    return res.status(400).json({ error: 'Enter a name between 2 and 80 characters.' });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }

  if (password.length < 10 || password.length > 72) {
    return res.status(400).json({ error: 'Use a password between 10 and 72 characters.' });
  }

  const passwordHash = await bcrypt.hash(password, 12);

  try {
    const result = db.prepare(`
      INSERT INTO users(name, email, password_hash, created_at)
      VALUES (?, ?, ?, ?)
    `).run(name, email, passwordHash, new Date().toISOString());

    createSession(Number(result.lastInsertRowid), res);

    res.status(201).json({
      user: {
        id: Number(result.lastInsertRowid),
        name,
        email
      },
      message: 'Account created. Welcome to AmeerTech Data Hub.'
    });
  } catch (error) {
    if (String(error.code).includes('SQLITE_CONSTRAINT')) {
      return res.status(409).json({
        error: 'An account with this email already exists.'
      });
    }

    throw error;
  }
});

// CUSTOMER LOGIN

app.post('/api/auth/login', authLimiter, validOrigin, async (req, res) => {
  const email = typeof req.body?.email === 'string'
    ? req.body.email.trim().toLowerCase()
    : '';
  const password = typeof req.body?.password === 'string'
    ? req.body.password
    : '';

  const user = db.prepare(`
    SELECT id, name, email, password_hash
    FROM users WHERE email = ?
  `).get(email);

  const ok = user && await bcrypt.compare(password, user.password_hash);

  if (!ok) {
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }

  createSession(user.id, res);

  res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email
    },
    message: 'You are signed in.'
  });
});

// CUSTOMER SESSION CHECK

app.get('/api/auth/me', (req, res) => {
  const user = currentUser(req);

  if (!user) {
    return res.status(401).json({ error: 'Not signed in.' });
  }

  res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email
    }
  });
});

// CUSTOMER LOGOUT

app.post('/api/auth/logout', validOrigin, (req, res) => {
  const token = readCookie(req, COOKIE_NAME);

  if (token && /^[a-f0-9]{64}$/.test(token)) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?')
      .run(hashToken(token));
  }

  clearCookie(res, COOKIE_NAME);
  res.json({ message: 'You have signed out.' });
});

// ADMIN LOGIN

app.post('/api/admin/login', adminLimiter, validOrigin, async (req, res) => {
  const username = typeof req.body?.username === 'string'
    ? req.body.username.trim()
    : '';
  const password = typeof req.body?.password === 'string'
    ? req.body.password
    : '';

  if (!username || !password) {
    return res.status(400).json({ error: 'Enter your admin username and password.' });
  }

  const admin = db.prepare(`
    SELECT id, name, username, password_hash
    FROM admins WHERE username = ?
  `).get(username);

  const ok = admin && await bcrypt.compare(password, admin.password_hash);

  if (!ok) {
    return res.status(401).json({ error: 'Admin username or password is incorrect.' });
  }

  createAdminSession(admin.id, res);

  res.json({
    admin: {
      id: admin.id,
      name: admin.name,
      username: admin.username
    },
    message: 'Admin signed in successfully.'
  });
});

// ADMIN SESSION CHECK

app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({
    admin: {
      id: req.admin.id,
      name: req.admin.name,
      username: req.admin.username
    }
  });
});
// ADMIN: VIEW ONE CUSTOMER'S DETAILS
app.get('/api/admin/customers/:id', requireAdmin, (req, res) => {
  const customerId = Number(req.params.id);

  if (!Number.isInteger(customerId) || customerId < 1) {
    return res.status(400).json({
      error: 'Invalid customer ID.'
    });
  }

  const customer = db.prepare(`
    SELECT
      id,
      name,
      email,
      created_at
    FROM users
    WHERE id = ?
  `).get(customerId);

  if (!customer) {
    return res.status(404).json({
      error: 'Customer not found.'
    });
  }

  const transactions = db.prepare(`
    SELECT
      reference,
      type,
      network,
      plan_id,
      amount,
      status,
      created_at
    FROM orders
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT 50
  `).all(customerId);

  res.json({
    customer,
    transactions
  });
});
// ADMIN LOGOUT

app.post('/api/admin/logout', validOrigin, (req, res) => {
  const token = readCookie(req, ADMIN_COOKIE_NAME);

  if (token && /^[a-f0-9]{64}$/.test(token)) {
    db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?')
      .run(hashToken(token));
  }

  clearCookie(res, ADMIN_COOKIE_NAME);
  res.json({ message: 'Admin signed out.' });
});

// ADMIN STATISTICS

app.get('/api/admin/stats', requireAdmin, (_req, res) => {
  const customers = db.prepare(
    'SELECT COUNT(*) AS total FROM users'
  ).get().total;

  const transactions = db.prepare(
    'SELECT COUNT(*) AS total FROM orders'
  ).get().total;

  const demoAmount = db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM orders'
  ).get().total;

  const airtime = db.prepare(
    "SELECT COUNT(*) AS total FROM orders WHERE type = 'airtime'"
  ).get().total;

  const data = db.prepare(
    "SELECT COUNT(*) AS total FROM orders WHERE type = 'data'"
  ).get().total;

  res.json({
    customers,
    transactions,

    demoAmount,
    airtime,
    data,
    mode: 'DEMO'
  });
});

// ADMIN CUSTOMER LIST

app.get('/api/admin/customers', requireAdmin, (_req, res) => {
  const rows = db.prepare(`
    SELECT
      users.id,
      users.name,
      users.email,
      users.created_at,
      COUNT(orders.id) AS transaction_count
    FROM users
    LEFT JOIN orders ON orders.user_id = users.id
    GROUP BY users.id
    ORDER BY users.id DESC
    LIMIT 100
  `).all();

  res.json(rows);
});

// ADMIN TRANSACTION LIST

app.get('/api/admin/orders', requireAdmin, (_req, res) => {
  const rows = db.prepare(`
    SELECT
      orders.reference,
      orders.type,
      orders.network,
      orders.phone,
      orders.plan_id,
      orders.amount,
      orders.status,
      orders.created_at,
      users.name AS customer_name
    FROM orders
    LEFT JOIN users ON users.id = orders.user_id
    ORDER BY orders.id DESC
    LIMIT 100
  `).all();

  const safeRows = rows.map(row => ({
    ...row,
    phone: row.phone
      ? `${row.phone.slice(0, 3)}******${row.phone.slice(-2)}`
      : ''
  }));

  res.json(safeRows);
});

// ADMIN: VIEW FULL TRANSACTION DETAILS

app.get('/api/admin/orders/:reference', requireAdmin, (req, res) => {
  const reference = req.params.reference;

  const order = db.prepare(`
    SELECT
      orders.id,
      orders.reference,
      orders.user_id,
      orders.type,
      orders.network,
      orders.phone,
      orders.plan_id,
      orders.amount,
      orders.status,
      orders.created_at,
      users.name AS customer_name,
      users.email AS customer_email
    FROM orders
    LEFT JOIN users ON users.id = orders.user_id
    WHERE orders.reference = ?
  `).get(reference);

  if (!order) {
    return res.status(404).json({
      error: 'Transaction not found.'
    });
  }

  // Mask the phone number in the admin response.
  const safeOrder = {
    ...order,
    phone: order.phone
      ? `${order.phone.slice(0, 3)}******${order.phone.slice(-2)}`
      : ''
  };

  const history = db.prepare(`
    SELECT
      order_status_history.old_status,
      order_status_history.new_status,
      order_status_history.created_at,
      admins.name AS admin_name
    FROM order_status_history
    LEFT JOIN admins
      ON admins.id = order_status_history.admin_id
    WHERE order_status_history.order_id = ?
    ORDER BY order_status_history.id DESC
  `).all(order.id);

  res.json({
    order: safeOrder,
    history
  });
});


// ADMIN: CANCEL A DEMO TRANSACTION

app.patch(
  '/api/admin/orders/:reference/cancel',
  requireAdmin,
  validOrigin,
  (req, res) => {
    const reference = req.params.reference;

    const order = db.prepare(`
      SELECT id, reference, status
      FROM orders
      WHERE reference = ?
    `).get(reference);

    if (!order) {
      return res.status(404).json({
        error: 'Transaction not found.'
      });
    }

    if (order.status !== 'preview_only') {
      return res.status(400).json({
        error: 'Only preview transactions can be cancelled.'
      });
    }

    const now = new Date().toISOString();

    const updateTransaction = db.transaction(() => {
      db.prepare(`
        UPDATE orders
        SET status = 'cancelled'
        WHERE id = ?
      `).run(order.id);

      db.prepare(`
        INSERT INTO order_status_history (
          order_id,
          reference,
          old_status,
          new_status,
          admin_id,
          created_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        order.id,
        order.reference,
        order.status,
        'cancelled',
        req.admin.id,
        now
      );
    });

    updateTransaction();

    res.json({
      message: 'Demo transaction cancelled.',
      reference,
      oldStatus: order.status,
      newStatus: 'cancelled',
      mode: 'DEMO'
    });
  }
);


// ADMIN: VIEW TRANSACTION STATUS HISTORY

app.get(
  '/api/admin/orders/:reference/history',
  requireAdmin,
  (req, res) => {
    const history = db.prepare(`
      SELECT
        order_status_history.reference,
        order_status_history.old_status,
        order_status_history.new_status,
        order_status_history.created_at,
        admins.name AS admin_name
      FROM order_status_history
      LEFT JOIN orders
        ON orders.id = order_status_history.order_id
      LEFT JOIN admins
        ON admins.id = order_status_history.admin_id
      WHERE order_status_history.reference = ?
      ORDER BY order_status_history.id DESC
    `).all(req.params.reference);

    res.json(history);
  }
);

// CUSTOMER PRODUCTS

app.get('/api/products', (_req, res) => {
  res.json({
    networks: ['MTN', 'Airtel', 'Glo', '9mobile'],
    dataPlans: [
      { id: 'mtn-1gb', network: 'MTN', label: '1 GB', price: 500 },
      { id: 'airtel-1gb', network: 'Airtel', label: '1 GB', price: 500 },
      { id: 'glo-1gb', network: 'Glo', label: '1 GB', price: 450 },
      { id: '9mobile-1gb', network: '9mobile', label: '1 GB', price: 500 }
    ],
    note: 'Illustrative plans/prices only.'
  });
});

// CUSTOMER DEMO ORDERS

app.post('/api/orders', requireUser, (req, res) => {
  const { type, network, phone, planId, amount } = req.body || {};

  if (!['airtime', 'data'].includes(type)) {
    return res.status(400).json({ error: 'Choose airtime or data.' });
  }

  if (!['MTN', 'Airtel', 'Glo', '9mobile'].includes(network)) {
    return res.status(400).json({ error: 'Unsupported network.' });
  }

  if (typeof phone !== 'string' || !/^0\d{10}$/.test(phone)) {
    return res.status(400).json({
      error: 'Enter a valid 11-digit Nigerian phone number.'
    });
  }

  if (type === 'data' && (typeof planId !== 'string' || planId.length > 60)) {
    return res.status(400).json({ error: 'Choose a data plan.' });
  }

  const numericAmount = Number(amount);

  if (!Number.isInteger(numericAmount) || numericAmount < 50 || numericAmount > 50000) {
    return res.status(400).json({ error: 'Enter a valid demo amount.' });
  }

  const reference = `ATH-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const createdAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO orders(
      reference, user_id, type, network, phone,
      plan_id, amount, status, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    reference,
    req.user.id,
    type,
    network,
    phone,
    planId || null,
    numericAmount,
    'preview_only',
    createdAt
  );

  res.status(201).json({
    reference,
    status: 'preview_only',
    message: 'Demo only. No money was charged and no airtime or data was sent.'
  });
});

// CUSTOMER ORDER HISTORY

app.get('/api/orders', requireUser, (req, res) => {
  const rows = db.prepare(`
    SELECT reference, type, network, phone, plan_id,
           amount, status, created_at
    FROM orders
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT 30
  `).all(req.user.id);

  res.json(rows);
});

// PAYMENTS DISABLED

app.post('/api/payments/initialize', requireUser, (_req, res) => {
  res.status(503).json({
    error: 'Payments are not configured. No payment was started.'
  });
});

// VTU DEMO ROUTES

app.post('/api/vtu/airtime', requireUser, async (_req, res) => {
  try {
    res.json(await purchaseAirtime());
  } catch (error) {
    res.status(503).json({ error: error.message });
  }
});

app.post('/api/vtu/data', requireUser, async (_req, res) => {
  try {
    res.json(await purchaseData());
  } catch (error) {
    res.status(503).json({ error: error.message });
  }
});

// STATIC WEBSITE

app.use(express.static(path.join(__dirname, 'public'), {
  dotfiles: 'deny',
  index: 'index.html'
}));

// ERROR HANDLER

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({
    error: 'Something went wrong. Please try again.'
  });
});

const port = Number(process.env.PORT || 3000);

app.listen(port, () => {
  console.log(`AmeerTech Data Hub running on port ${port}`);
});

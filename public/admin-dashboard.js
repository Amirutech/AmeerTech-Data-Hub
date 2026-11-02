
const adminName = document.getElementById('adminName');
const customerCount = document.getElementById('customerCount');
const orderCount = document.getElementById('orderCount');
const totalAmount = document.getElementById('totalAmount');

const airtimeCount = document.getElementById('airtimeCount');
const dataCount = document.getElementById('dataCount');

const customerSearch = document.getElementById('customerSearch');
const transactionSearch = document.getElementById('transactionSearch');
const transactionStatusFilter =
  document.getElementById('transactionStatusFilter');

const customersTable = document.getElementById('customersTable');
const ordersTable = document.getElementById('ordersTable');

const customerDetails = document.getElementById('customerDetails');
const customerDetailsContent =
  document.getElementById('customerDetailsContent');
const closeCustomerDetails =
  document.getElementById('closeCustomerDetails');

const transactionDetails =
  document.getElementById('transactionDetails');
const transactionDetailsContent =
  document.getElementById('transactionDetailsContent');
const transactionHistoryContent =
  document.getElementById('transactionHistoryContent');
const cancelTransactionButton =
  document.getElementById('cancelTransactionButton');
const closeTransactionDetails =
  document.getElementById('closeTransactionDetails');

const dashboardMessage =
  document.getElementById('dashboardMessage');

const logoutBtn = document.getElementById('logoutButton');

let allCustomers = [];
let allOrders = [];
let selectedReference = null;

function money(value) {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN'
  }).format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) return 'Not available';

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString();
}

function showDashboardMessage(message) {
  if (dashboardMessage) {
    dashboardMessage.textContent = message;
  }
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  if (response.status === 401) {
    window.location.href = '/admin.html';
    throw new Error('Your admin session has expired.');
  }

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(result.error || 'Request failed.');
  }

  return result;
}

function showMessage(container, message, colspan = 4) {
  if (!container) return;

  container.replaceChildren();

  const row = document.createElement('tr');
  const cell = document.createElement('td');

  cell.colSpan = colspan;
  cell.textContent = message;

  row.appendChild(cell);
  container.appendChild(row);
}

function addParagraph(container, label, value) {
  const paragraph = document.createElement('p');
  paragraph.textContent = `${label}: ${value ?? 'Not available'}`;
  container.appendChild(paragraph);
}

function renderStats(stats) {
  if (adminName) {
    adminName.textContent = stats.adminName || 'Admin';
  }

  if (customerCount) {
    customerCount.textContent = stats.customers ?? 0;
  }

  if (orderCount) {
    orderCount.textContent = stats.transactions ?? 0;
  }

  if (totalAmount) {
    totalAmount.textContent = money(stats.demoAmount ?? 0);
  }

  if (airtimeCount) {
    airtimeCount.textContent = stats.airtime ?? 0;
  }

  if (dataCount) {
    dataCount.textContent = stats.data ?? 0;
  }
}

function renderCustomers(customers) {
  if (!customersTable) return;

  customersTable.replaceChildren();

  if (!customers.length) {
    showMessage(customersTable, 'No customers found.', 4);
    return;
  }

  customers.forEach(customer => {
    const row = document.createElement('tr');

    const nameCell = document.createElement('td');
    nameCell.textContent = customer.name || 'Unknown';

    const emailCell = document.createElement('td');
    emailCell.textContent = customer.email || 'Not available';

    const dateCell = document.createElement('td');
    dateCell.textContent = formatDate(customer.created_at);

    const actionCell = document.createElement('td');
    const viewButton = document.createElement('button');

    viewButton.type = 'button';
    viewButton.textContent = 'View Details';

    viewButton.addEventListener('click', () => {
      viewCustomer(customer.id);
    });

    actionCell.appendChild(viewButton);
    row.append(nameCell, emailCell, dateCell, actionCell);
    customersTable.appendChild(row);
  });
}

function renderOrders(orders) {
  if (!ordersTable) return;

  ordersTable.replaceChildren();

  if (!orders.length) {
    showMessage(ordersTable, 'No transactions found.', 7);
    return;
  }

  orders.forEach(order => {
    const row = document.createElement('tr');

    const values = [
      order.reference,
      order.customer_name || order.name || 'Customer',
      order.type,
      money(order.amount),
      order.status,
      formatDate(order.created_at)
    ];

    values.forEach(value => {
      const cell = document.createElement('td');
      cell.textContent = value ?? 'Not available';
      row.appendChild(cell);
    });

    const actionCell = document.createElement('td');
    const viewButton = document.createElement('button');

    viewButton.type = 'button';
    viewButton.textContent = 'View Details';

    viewButton.addEventListener('click', () => {
      viewTransaction(order.reference);
    });

    actionCell.appendChild(viewButton);
    row.appendChild(actionCell);
    ordersTable.appendChild(row);
  });
}

async function viewCustomer(customerId) {
  if (!customerDetails || !customerDetailsContent) return;

  customerDetails.hidden = false;
  customerDetailsContent.textContent = 'Loading customer details...';

  try {
    const result = await apiRequest(
      `/api/admin/customers/${encodeURIComponent(customerId)}`
    );

    const customer = result.customer;
    const transactions = result.transactions || [];

    customerDetailsContent.replaceChildren();

    addParagraph(customerDetailsContent, 'Name', customer.name);
    addParagraph(customerDetailsContent, 'Email', customer.email);
    addParagraph(customerDetailsContent, 'Customer ID', customer.id);
    addParagraph(
      customerDetailsContent,
      'Joined',
      formatDate(customer.created_at)
    );
    addParagraph(
      customerDetailsContent,
      'Transactions',
      transactions.length
    );

    const heading = document.createElement('h4');
    heading.textContent = 'Customer Transactions';
    customerDetailsContent.appendChild(heading);

    if (!transactions.length) {
      addParagraph(
        customerDetailsContent,
        'History',
        'This customer has no transactions.'
      );
      return;
    }

    transactions.forEach(transaction => {
      addParagraph(
        customerDetailsContent,
        transaction.reference,
        `${transaction.type} | ${money(transaction.amount)} | ${transaction.status}`
      );
    });

  } catch (error) {
    customerDetailsContent.textContent = error.message;
  }
}

async function viewTransaction(reference) {
  if (!transactionDetails || !transactionDetailsContent) return;

  selectedReference = reference;
  transactionDetails.hidden = false;
  transactionDetailsContent.textContent = 'Loading transaction...';
  transactionHistoryContent.textContent = 'Loading status history...';

  if (cancelTransactionButton) {
    cancelTransactionButton.hidden = true;
  }

  try {
    const result = await apiRequest(
      `/api/admin/orders/${encodeURIComponent(reference)}`
    );

    const order = result.order || result.transaction || result;

    transactionDetailsContent.replaceChildren();

    addParagraph(transactionDetailsContent, 'Reference', order.reference);
    addParagraph(transactionDetailsContent, 'Customer', order.customer_name || order.name);
    addParagraph(transactionDetailsContent, 'Customer email', order.email);
    addParagraph(transactionDetailsContent, 'Type', order.type);
    addParagraph(transactionDetailsContent, 'Network', order.network);
    addParagraph(transactionDetailsContent, 'Phone', order.phone);
    addParagraph(transactionDetailsContent, 'Amount', money(order.amount));
    addParagraph(transactionDetailsContent, 'Status', order.status);
    addParagraph(
      transactionDetailsContent,
      'Created',
      formatDate(order.created_at)
    );

    if (cancelTransactionButton) {
      cancelTransactionButton.hidden = order.status !== 'preview_only';
    }

    await loadTransactionHistory(reference);

  } catch (error) {
    transactionDetailsContent.textContent = error.message;
    transactionHistoryContent.textContent = 'History unavailable.';
  }
}

async function loadTransactionHistory(reference) {
  if (!transactionHistoryContent) return;

  try {
    const result = await apiRequest(
      `/api/admin/orders/${encodeURIComponent(reference)}/history`
    );

    const history = result.history || result;

    transactionHistoryContent.replaceChildren();

    if (!Array.isArray(history) || history.length === 0) {
      transactionHistoryContent.textContent = 'No status changes recorded.';
      return;
    }

    history.forEach(item => {
      const entry = document.createElement('p');

      entry.textContent =
        `${item.old_status || 'New'} → ${item.new_status} | ` +
        `${formatDate(item.created_at)}`;

      transactionHistoryContent.appendChild(entry);
    });

  } catch (error) {
    transactionHistoryContent.textContent = error.message;
  }
}

function searchCustomers() {
  const query = (customerSearch?.value || '').toLowerCase().trim();

  const filtered = allCustomers.filter(customer => {
    const name = (customer.name || '').toLowerCase();
    const email = (customer.email || '').toLowerCase();

    return name.includes(query) || email.includes(query);
  });

  renderCustomers(filtered);
}

function searchTransactions() {
  const query = (transactionSearch?.value || '').toLowerCase().trim();
  const statusFilter = transactionStatusFilter?.value || '';

  const filtered = allOrders.filter(order => {
    const reference = (order.reference || '').toLowerCase();
    const name = (order.customer_name || order.name || '').toLowerCase();
    const type = (order.type || '').toLowerCase();
    const status = (order.status || '').toLowerCase();

    const matchesSearch =
      reference.includes(query) ||
      name.includes(query) ||
      type.includes(query) ||
      status.includes(query);

    const matchesStatus =
      !statusFilter || status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  renderOrders(filtered);
}

async function cancelDemoTransaction() {
  if (!selectedReference) return;

  const confirmed = window.confirm(
    'Cancel this demo transaction? This will change its status to cancelled.'
  );

  if (!confirmed) return;

  cancelTransactionButton.disabled = true;

  try {
    const result = await apiRequest(
      `/api/admin/orders/${encodeURIComponent(selectedReference)}/cancel`,
      { method: 'PATCH' }
    );

    showDashboardMessage(result.message || 'Demo transaction cancelled.');

    await loadDashboard();
    await viewTransaction(selectedReference);

  } catch (error) {
    showDashboardMessage(error.message);
  } finally {
    if (cancelTransactionButton) {
      cancelTransactionButton.disabled = false;
    }
  }
}

async function loadDashboard() {
  try {
    const [admin, stats, customers, orders] = await Promise.all([
      apiRequest('/api/admin/me'),
      apiRequest('/api/admin/stats'),
      apiRequest('/api/admin/customers'),
      apiRequest('/api/admin/orders')
    ]);

    if (adminName) {
      adminName.textContent =
        admin.admin?.name ||
        admin.name ||
        stats.adminName ||
        'Admin';
    }

    renderStats(stats);

    allCustomers = Array.isArray(customers)
      ? customers
      : customers.customers || [];

    allOrders = Array.isArray(orders)
      ? orders
      : orders.orders || [];

    renderCustomers(allCustomers);
    searchTransactions();

  } catch (error) {
    console.error('Dashboard error:', error);
    showDashboardMessage(error.message || 'Could not load dashboard.');
  }
}

customerSearch?.addEventListener('input', searchCustomers);
transactionSearch?.addEventListener('input', searchTransactions);
transactionStatusFilter?.addEventListener('change', searchTransactions);

closeCustomerDetails?.addEventListener('click', () => {
  customerDetails.hidden = true;
});

closeTransactionDetails?.addEventListener('click', () => {
  transactionDetails.hidden = true;
  selectedReference = null;
});

cancelTransactionButton?.addEventListener(
  'click',
  cancelDemoTransaction
);

logoutBtn?.addEventListener('click', async () => {
  try {
    await apiRequest('/api/admin/logout', {
      method: 'POST'
    });
  } catch (error) {
    console.error('Logout error:', error);
  }

  window.location.href = '/admin.html';
});

loadDashboard();



















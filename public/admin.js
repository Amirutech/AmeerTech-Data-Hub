const loginForm = document.getElementById('loginForm');
const loginButton = document.getElementById('loginButton');
const message = document.getElementById('message');

async function checkAdminSession() {
  try {
    const response = await fetch('/api/admin/me');

    if (response.ok) {
      window.location.href = '/admin-dashboard.html';
    }
  } catch (error) {
    console.error('Session check failed.');
  }
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  message.textContent = '';
  loginButton.disabled = true;
  loginButton.textContent = 'Signing in...';

  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value;

  try {
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ username, password })
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || 'Login failed. Check your details.');
    }

    window.location.href = '/admin-dashboard.html';
  } catch (error) {
    message.textContent = error.message || 'Unable to connect. Try again.';
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = 'Sign In';
  }
});

checkAdminSession();

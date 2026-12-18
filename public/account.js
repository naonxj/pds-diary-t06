(() => {
  const isDiary = document.documentElement.hasAttribute('data-pds-diary');
  const originalFetch = window.fetch.bind(window);

  function returnToLogin() {
    document.documentElement.removeAttribute('data-auth-ready');
    location.replace('/');
  }

  if (isDiary) {
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      const path = new URL(response.url, location.href).pathname;

      if (response.status === 401 &&
          path.startsWith('/api/') &&
          path !== '/api/auth') {
        returnToLogin();
      }

      return response;
    };
  }

  async function auth(action, method = 'GET', body) {
    const response = await originalFetch(`/api/auth?action=${action}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    });

    return { ok: response.ok, status: response.status,
      data: await response.json() };
  }

  async function loginPage() {
    const form = document.getElementById('login-form');
    const message = document.getElementById('auth-message');

    form.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const result = await auth('login', 'POST', {
          email: document.getElementById('email').value,
          password: document.getElementById('password').value
        });

        document.getElementById('password').value = '';

        if (result.ok) {
          location.replace('/diary.html');
        } else {
          message.textContent = '이메일 또는 비밀번호를 확인해 주세요.';
        }
      } catch {
        message.textContent = '서버 연결에 실패했습니다.';
      }
    });

    document.getElementById('signup-button').addEventListener('click', async () => {
      if (!form.reportValidity()) return;

      try {
        const result = await auth('signup', 'POST', {
          email: document.getElementById('email').value,
          password: document.getElementById('password').value
        });

        document.getElementById('password').value = '';

        message.textContent = result.ok
          ? '회원가입이 완료되었습니다. 로그인해 주세요.'
          : '회원가입 실패. 이메일과 비밀번호를 확인해 주세요.';
      } catch {
        message.textContent = '서버 연결에 실패했습니다.';
      }
    });

    try {
      const session = await auth('me');
      if (session.ok) location.replace('/diary.html');
    } catch {}
  }

  async function diaryPage() {
    let session;

    try {
      session = await auth('me');
    } catch {
      return returnToLogin();
    }

    if (!session.ok) return returnToLogin();

    const toolbar = document.createElement('section');

    toolbar.innerHTML = `
      <style>
        #pds-account {
          background: #eff6ff;
          padding: 16px 20px;
          margin: 12px;
          border: 1px solid #bfdbfe;
          border-radius: 10px;
          font: 14px system-ui, sans-serif;
        }
        #pds-account button, #pds-account a {
          display: inline-block;
          padding: 8px 12px;
          margin: 4px;
          border: 1px solid #cbd5e1;
          border-radius: 6px;
          background: white;
          color: #1e293b;
          cursor: pointer;
          text-decoration: none;
        }
        #pds-account input {
          border: 1px solid #cbd5e1;
          border-radius: 6px;
          padding: 8px;
          margin: 4px;
        }
        #pds-account .danger { color: #b91c1c; }
      </style>
      <div id="pds-account">
        <strong id="account-email"></strong>
        <button type="button" id="logout">로그아웃</button>
        <a href="/api/export" download>내 자료 내보내기</a>

        <details>
          <summary>계정 관리</summary>

          <form id="password-form">
            <h4>비밀번호 변경</h4>
            <input name="current" type="password" placeholder="현재 비밀번호"
                   autocomplete="current-password" required>
            <input name="next" type="password" placeholder="새 비밀번호 (12자 이상)"
                   autocomplete="new-password" minlength="12" required>
            <button type="submit">변경</button>
          </form>

          <form id="delete-form">
            <h4 class="danger">계정 삭제</h4>
            <p>계정 삭제 시 모든 계획, 할 일, 실행 기록, 회고 및 세션이 함께 삭제됩니다.</p>
            <input name="password" type="password" placeholder="비밀번호 확인"
                   autocomplete="current-password" required>
            <button class="danger" type="submit">계정 삭제</button>
          </form>

          <p id="account-message" role="status"></p>
        </details>
      </div>`;

    document.body.prepend(toolbar);

    document.getElementById('account-email').textContent =
      session.data.user.email;

    const message = document.getElementById('account-message');

    document.getElementById('logout').addEventListener('click', async () => {
      try {
        const result = await auth('logout', 'POST');
        if (result.ok) returnToLogin();
        else alert('로그아웃 실패');
      } catch {
        alert('서버 연결 실패');
      }
    });

    document.getElementById('password-form').addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;

      try {
        const result = await auth('password', 'POST', {
          currentPassword: form.elements.current.value,
          newPassword: form.elements.next.value
        });

        form.reset();

        if (result.ok) {
          alert('비밀번호가 변경되었습니다. 다시 로그인해 주세요.');
          returnToLogin();
        } else {
          message.textContent = '비밀번호 변경 실패';
        }
      } catch {
        form.reset();
        message.textContent = '서버 연결 실패';
      }
    });

    document.getElementById('delete-form').addEventListener('submit', async event => {
      event.preventDefault();

      if (!confirm('계정과 모든 자료를 영구 삭제하시겠습니까?')) return;

      const form = event.currentTarget;

      try {
        const result = await auth('delete', 'POST', {
          password: form.elements.password.value
        });

        form.reset();

        if (result.ok) {
          alert('계정 및 자료가 삭제되었습니다.');
          returnToLogin();
        } else {
          message.textContent = '계정 삭제 실패';
        }
      } catch {
        form.reset();
        message.textContent = '서버 연결 실패';
      }
    });

    document.documentElement.setAttribute('data-auth-ready', '');
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (isDiary) diaryPage();
    else loginPage();
  });

  if (isDiary) {
    window.addEventListener('pageshow', async event => {
      if (!event.persisted) return;

      document.documentElement.removeAttribute('data-auth-ready');

      try {
        const session = await auth('me');
        if (!session.ok) returnToLogin();
        else document.documentElement.setAttribute('data-auth-ready', '');
      } catch {
        returnToLogin();
      }
    });
  }
})();

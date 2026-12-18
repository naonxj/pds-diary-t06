import { randomBytes, createHash } from 'node:crypto';
import { hashPassword, verifyPassword } from './password.mjs';

const TTL = 86400;

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

async function db(table, method = 'GET', query = {}, body) {
  const url = new URL(`/rest/v1/${table}`, process.env.SUPABASE_URL);
  url.search = new URLSearchParams(query);

  return fetch(url, {
    method,
    headers: {
      apikey: process.env.SUPABASE_SECRET_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
}

async function readJson(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) {
    return null;
  }

  if (req.body && typeof req.body === 'object') return req.body;

  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 8192) return null;
  }

  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function validPassword(password) {
  return typeof password === 'string' &&
    password.length >= 12 &&
    Buffer.byteLength(password, 'utf8') <= 128;
}

function validEmail(email) {
  return email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function getToken(req) {
  const match = String(req.headers.cookie || '')
    .match(/(?:^|;\s*)pds_session=([a-f0-9]{64})(?:;|$)/);

  return match?.[1] || null;
}

function setCookie(res, token, lifetime) {
  const secure = process.env.VERCEL === '1' ||
    process.env.NODE_ENV === 'production'
    ? '; Secure' : '';

  res.setHeader(
    'Set-Cookie',
    `pds_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${lifetime}${secure}`
  );
}

export async function getSession(req) {
  const token = getToken(req);
  if (!token) return null;

  const sessions = await db('pds7_sessions', 'GET', {
    token_hash: `eq.${tokenHash(token)}`,
    expires_at: `gt.${new Date().toISOString()}`,
    select: 'user_id,session_version,expires_at'
  });

  if (!sessions.ok) throw new Error('Session lookup failed');

  const [session] = await sessions.json();
  if (!session) return null;

  const accounts = await db('pds7_accounts', 'GET', {
    id: `eq.${session.user_id}`,
    select: 'id,email,session_version'
  });

  if (!accounts.ok) throw new Error('Account lookup failed');

  const [user] = await accounts.json();

  if (!user || user.session_version !== session.session_version) {
    return null;
  }

  return {
    id: user.id,
    email: user.email,
    version: user.session_version,
    expires_at: session.expires_at
  };
}

export async function handleAuth(req, res, url) {
  const action = url.searchParams.get('action');

  if (action === 'me') {
    if (req.method !== 'GET') {
      return json(res, 405, { error: 'Method not allowed' });
    }

    const user = await getSession(req);

    return user
      ? json(res, 200, { user: {
          id: user.id,
          email: user.email,
          expires_at: user.expires_at
        } })
      : json(res, 401, { error: 'Authentication required' });
  }

  if (req.method !== 'POST') {
    return json(res, 405, { error: 'Method not allowed' });
  }

  const origin = req.headers.origin;

  if (
    req.headers['sec-fetch-site'] === 'cross-site' ||
    (origin && new URL(origin).host !== req.headers.host)
  ) {
    return json(res, 403, { error: 'Forbidden origin' });
  }

  if (action === 'logout') {
    const token = getToken(req);

    if (token) {
      const deleted = await db('pds7_sessions', 'DELETE', {
        token_hash: `eq.${tokenHash(token)}`
      });

      if (!deleted.ok) {
        return json(res, 502, { error: 'Logout failed' });
      }
    }

    setCookie(res, '', 0);
    return json(res, 200, { message: 'Logged out' });
  }

  const input = await readJson(req);

  if (!input) {
    return json(res, 400, { error: 'Invalid request' });
  }


  if (action === 'delete') {
    const user = await getSession(req);

    if (!user) {
      return json(res, 401, { error: 'Authentication required' });
    }

    if (!validPassword(input.password)) {
      return json(res, 400, { error: 'Invalid password' });
    }

    const account = await db('pds7_accounts', 'GET', {
      id: `eq.${user.id}`,
      select: 'password_hash'
    });

    if (!account.ok) {
      throw new Error('Account lookup failed');
    }

    const [row] = await account.json();

    if (!row || !await verifyPassword(input.password, row.password_hash)) {
      return json(res, 403, { error: 'Invalid password' });
    }

    const deleted = await db('pds7_accounts', 'DELETE', {
      id: `eq.${user.id}`,
      session_version: `eq.${user.version}`
    });

    if (!deleted.ok || (await deleted.json()).length !== 1) {
      return json(res, 409, { error: 'Account deletion failed' });
    }

    setCookie(res, '', 0);

    return json(res, 200, {
      message: 'Account and all associated records deleted'
    });
  }

  if (action === 'password') {
    const user = await getSession(req);

    if (!user) {
      return json(res, 401, { error: 'Authentication required' });
    }

    if (!validPassword(input.currentPassword) ||
        !validPassword(input.newPassword)) {
      return json(res, 400, { error: 'Invalid password' });
    }

    const account = await db('pds7_accounts', 'GET', {
      id: `eq.${user.id}`,
      select: 'password_hash,session_version'
    });

    if (!account.ok) throw new Error('Account lookup failed');

    const [row] = await account.json();

    if (!row || !await verifyPassword(input.currentPassword, row.password_hash)) {
      return json(res, 403, { error: 'Invalid current password' });
    }

    const updated = await db('pds7_accounts', 'PATCH', {
      id: `eq.${user.id}`,
      session_version: `eq.${user.version}`
    }, {
      password_hash: await hashPassword(input.newPassword),
      session_version: user.version + 1
    });

    if (!updated.ok || (await updated.json()).length !== 1) {
      return json(res, 409, { error: 'Password change failed' });
    }

    setCookie(res, '', 0);
    return json(res, 200, { message: 'Password updated' });
  }

  const email = typeof input.email === 'string'
    ? input.email.trim().toLowerCase() : '';

  const password = input.password;

  if (!validEmail(email) || !validPassword(password)) {
    return json(res, 400, { error: 'Invalid email or password' });
  }

  if (action === 'signup') {
    const inserted = await db('pds7_accounts', 'POST', {}, {
      email,
      password_hash: await hashPassword(password)
    });

    if (inserted.status === 409) {
      return json(res, 409, { error: 'Account already exists' });
    }

    if (!inserted.ok) {
      return json(res, 502, { error: 'Signup failed' });
    }

    const [user] = await inserted.json();

    return json(res, 201, {
      user: { id: user.id, email: user.email }
    });
  }

  if (action === 'login') {
    const result = await db('pds7_accounts', 'GET', {
      email: `eq.${email}`,
      select: 'id,email,password_hash,session_version'
    });

    if (!result.ok) throw new Error('Account lookup failed');

    const [user] = await result.json();

    if (!user || !await verifyPassword(password, user.password_hash)) {
      return json(res, 401, { error: 'Invalid credentials' });
    }

    const token = randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + TTL * 1000).toISOString();

    const session = await db('pds7_sessions', 'POST', {}, {
      token_hash: tokenHash(token),
      user_id: user.id,
      session_version: user.session_version,
      expires_at: expires
    });

    if (!session.ok) {
      return json(res, 502, { error: 'Session creation failed' });
    }

    setCookie(res, token, TTL);

    return json(res, 200, {
      user: { id: user.id, email: user.email },
      expires_at: expires
    });
  }

  return json(res, 404, { error: 'Action not found' });
}

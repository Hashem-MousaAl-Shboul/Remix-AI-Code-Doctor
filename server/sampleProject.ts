export function getRealSampleProjectFiles(): { originalname: string; buffer: Buffer }[] {
  const entries: { path: string; content: string }[] = [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name: 'shopflow-starter',
          version: '1.0.0',
          private: true,
          scripts: {
            dev: 'vite',
            build: 'vite build',
          },
          dependencies: {
            react: '^19.0.0',
            'react-dom': '^18.2.0',
            '@supabase/supabase-js': '^2.45.0',
          },
        },
        null,
        2
      ),
    },
    {
      path: '.env.local',
      content: 'SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.sample\nGEMINI_API_KEY=AIzaSySampleSecretDoNotAnalyze\n',
    },
    {
      path: 'src/services/supabase.ts',
      content: `import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://your-project.supabase.co';
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabase = createClient(supabaseUrl, supabaseKey);

export async function signInWithGoogle() {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + '/auth/callback',
    },
  });
  return { data, error };
}
`,
    },
    {
      path: 'src/components/LoginPanel.tsx',
      content: `import React, { useState, useEffect } from 'react';
import { signInWithGoogle } from '../services/supabase';
import { formatUserBadge } from '../utils/formatUser';

interface LoginPanelProps {
  isOpen: boolean;
}

export function LoginPanel({ isOpen }: LoginPanelProps) {
  const [email, setEmail] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) {
    return null;
  }

  // Hook called conditionally after early return
  useEffect(() => {
    setErrorMsg(null);
  }, [email]);

  const handleGoogleLogin = async () => {
    const res = await signInWithGoogle();
    if (res.error) {
      setErrorMsg(res.error.message);
    }
  };

  return (
    <div className="login-box">
      <h2>Sign In</h2>
      <div dangerouslySetInnerHTML={{ __html: errorMsg ?? '' }} />
      <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
      <button onClick={handleGoogleLogin}>Continue with Google</button>
    </div>
  );
}
`,
    },
    {
      path: 'src/api/orders.ts',
      content: `import axios from 'axios';

export async function getUserOrders(db: any, userId: string) {
  const result = await db.query(\`SELECT * FROM orders WHERE user_id = '\${userId}'\`);
  return result.rows;
}

export async function syncExternalOrder(orderId: string) {
  const response = await axios.get('/api/orders/' + orderId);
  return response.data;
}
`,
    },
    {
      path: 'src/App.tsx',
      content: `import React from 'react';
import { LoginPanel } from './components/LoginPanel';

export default function App() {
  return (
    <main>
      <h1>ShopFlow</h1>
      <LoginPanel isOpen={true} />
    </main>
  );
}
`,
    },
  ];

  return entries.map((e) => ({
    originalname: e.path,
    buffer: Buffer.from(e.content, 'utf8'),
  }));
}

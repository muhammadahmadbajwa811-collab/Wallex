const fs = require('fs');
const path = require('path');
const https = require('https');

const state = JSON.parse(fs.readFileSync(path.join(process.env.USERPROFILE, '.expo', 'state.json'), 'utf8'));
const session = state.auth.sessionSecret;
const buildId = process.argv[2] || '7f2b5cb0-5571-4d11-bbde-e2255e1b7408';

const query = `
query BuildQuery($buildId: ID!) {
  builds {
    byId(buildId: $buildId) {
      id
      status
      error { errorCode message }
      logFiles
      appVersion
      appBuildVersion
    }
  }
}`;

const body = JSON.stringify({ query, variables: { buildId } });

const req = https.request(
  {
    hostname: 'api.expo.dev',
    path: '/graphql',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'expo-session': session,
      'Content-Length': Buffer.byteLength(body),
    },
  },
  (res) => {
    let data = '';
    res.on('data', (c) => (data += c));
    res.on('end', () => {
      console.log(data);
      try {
        const parsed = JSON.parse(data);
        const logs = parsed?.data?.builds?.byId?.logFiles;
        if (Array.isArray(logs) && logs[0]) {
          console.log('\nLOG_URL=' + logs[0]);
        }
      } catch {}
    });
  }
);
req.on('error', (e) => console.error(String(e)));
req.write(body);
req.end();

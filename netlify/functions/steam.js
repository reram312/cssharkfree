// netlify/functions/steam.js
const https = require('https');

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

function verifyOpenId(params) {
  return new Promise((resolve) => {
    const bodyParams = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      bodyParams.append(k, v);
    }
    bodyParams.set('openid.mode', 'check_authentication');
    const postData = bodyParams.toString();

    const req = https.request(
      'https://steamcommunity.com/openid/login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postData),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => resolve(raw.includes('is_valid:true')));
      }
    );
    req.on('error', () => resolve(false));
    req.write(postData);
    req.end();
  });
}

exports.handler = async (event) => {
  const host = event.headers['x-forwarded-host'] || event.headers.host || 'cssharkfree.netlify.app';
  const proto = event.headers['x-forwarded-proto'] || 'https';
  const siteUrl = `${proto}://${host}`;
  const callbackUrl = `${siteUrl}/.netlify/functions/steam?action=callback`;
  const qs = event.queryStringParameters || {};

  // 1. Перенаправлення на офіційний вхід Steam OpenID
  if (qs.action === 'login') {
    const openIdParams = new URLSearchParams({
      'openid.ns': 'http://specs.openid.net/auth/2.0',
      'openid.mode': 'checkid_setup',
      'openid.return_to': callbackUrl,
      'openid.realm': siteUrl,
      'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
      'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
    });

    return {
      statusCode: 302,
      headers: {
        Location: `https://steamcommunity.com/openid/login?${openIdParams.toString()}`,
      },
      body: '',
    };
  }

  // 2. Повернення зі Steam після натискання кнопки "Войти"
  if (qs.action === 'callback') {
    const isValid = await verifyOpenId(qs);
    const claimedId = qs['openid.claimed_id'] || '';
    const match = claimedId.match(/https?:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})/);

    if (!isValid || !match) {
      return {
        statusCode: 302,
        headers: { Location: `${siteUrl}/?steam_err=1` },
        body: '',
      };
    }

    const steamId = match[1];
    let personaName = 'Player_' + steamId.slice(-4);
    let avatarFull = '';

    const apiKey = process.env.STEAM_API_KEY;
    if (apiKey) {
      try {
        const apiUrl = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(apiKey)}&steamids=${steamId}`;
        const json = await fetchJson(apiUrl);
        const player = json && json.response && json.response.players && json.response.players[0];
        if (player) {
          personaName = player.personaname || personaName;
          avatarFull = player.avatarfull || player.avatarmedium || '';
        }
      } catch (e) {}
    }

    const userPayload = encodeURIComponent(
      JSON.stringify({
        steamId,
        nick: personaName,
        ava: avatarFull,
      })
    );

    return {
      statusCode: 302,
      headers: {
        Location: `${siteUrl}/#steam_auth=${userPayload}`,
      },
      body: '',
    };
  }

  return { statusCode: 400, body: 'Bad request' };
};
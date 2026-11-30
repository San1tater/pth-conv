const crypto = require('crypto');

const APPID = process.env.XUNFEI_APPID;
const API_KEY = process.env.XUNFEI_API_KEY;
const API_SECRET = process.env.XUNFEI_API_SECRET;
const IAT_URL = 'wss://iat-api.xfyun.cn/v2/iat';

function buildIatUrl() {
    const { host, pathname } = new URL(IAT_URL);
    const date = new Date().toUTCString();
    const signatureOrigin = `host: ${host}\ndate: ${date}\nGET ${pathname} HTTP/1.1`;
    const signature = crypto.createHmac('sha256', API_SECRET).update(signatureOrigin).digest('base64');
    const authorizationOrigin = `api_key="${API_KEY}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`;
    const authorization = Buffer.from(authorizationOrigin).toString('base64');
    return `wss://${host}${pathname}?authorization=${encodeURIComponent(authorization)}&host=${host}&date=${encodeURIComponent(date)}`;
}

module.exports = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cache-Control', 'no-store, max-age=0');

    if (req.method === 'OPTIONS') { res.status(200).end(); return; }
    if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed' }); return; }

    if (!APPID || !API_KEY || !API_SECRET) {
        res.status(500).json({ error: '伺服器未設定 XUNFEI_APPID / XUNFEI_API_KEY / XUNFEI_API_SECRET' });
        return;
    }

    try {
        res.status(200).json({ url: buildIatUrl(), appId: APPID });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

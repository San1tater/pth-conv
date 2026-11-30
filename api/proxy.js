const MAAS_URL = 'https://maas-api.cn-huabei-1.xf-yun.com/v2/chat/completions';
const MAAS_API_KEY = process.env.MAAS_API_KEY;
const MAAS_MODEL = process.env.MAAS_MODEL || 'spark-x2.5-1.7b';
const MAAS_TIMEOUT = 50000;
const MAX_ANSWER_CHARS = 1200;

/**
 * 根據語言生成評分提示詞（與原版完全一致）
 */
function buildPrompt(questionInfo, answerText, lang) {
    const isOpen = questionInfo.type === 'open';
    const refAnswer = questionInfo.refAnswer || '';
    const keywords = (questionInfo.keywords || []).join('、');
    const subQs = questionInfo.subQuestions || [];

    const coreInstructionZh = `你收到的是語音轉寫文字，非書面文字。評分時：
- 語音準確度：根據轉寫流暢度與相關性推斷發音清晰度。同音字（如「可譽」轉為「可遇」）視為正確，不扣分。
- 學生是看圖/看問題說話，嚴禁使用「聽」、「寫」、「錯字」等詞語。
- 評語必須使用標準繁體中文書面語，嚴禁任何粵語口語詞彙（例如：嘅、咁、佢、仲、乜、啲、攞、睇、食、話、冇、係、嚟、嘢、掂、點解、點樣）。請使用「的、這、他、還、什麼、些、拿、看、吃、說、沒有、是、來、東西、好、為什麼、怎樣」等對應書面語。
- 語氣須鼓勵、小學生能懂。
- 內容以參考答案為準，關鍵詞僅供參考（可能含干擾項），如學生答案出現與題目、參考答案的語境無關的內容，很可能離題，必須大量扣分。學生看不到參考答案，只能看到題目、關鍵詞，不要在評語中提到參考答案。`;

    const completenessRuleZh = `完整性：必須是完整句子（主謂賓齊全，複述問題主幹）。僅詞語或片語最高60分，部分句子60-90分，完整句子100分。只要提到與題目、參考答案的語境無關的內容，就視為離題，必須給0分！比如題目中只有彈鋼琴和看書，卻提到做運動，畫蛇添足的情況一律零分，不可視為合理補充！`;

    const richnessRuleZh = `豐富度（僅開放式）：綜合結構（時人地事、起承轉合）、情節擴充、詞彙多樣性、修飾語運用，四項平均。`;

    let prompt = '';

    if (isOpen) {
        prompt = `題目：開放式看圖說故事
參考答案：${refAnswer}
關鍵字（可能含干擾項）：${keywords}
學生轉寫：${answerText}

${coreInstructionZh}
${richnessRuleZh}

評分維度（0-10，一位小數）：
1. 內容相關性（accuracy）：緊扣主題與參考答案。
2. 豐富度（fluency）：按上述標準。
3. 語音準確度（integrity）：按上述標準。

輸出 JSON：{"accuracy":分數, "fluency":分數, "integrity":分數, "total_score":平均分, "suggestion":"建議"}`;
    } else {
        let subPrompt = '';
        subQs.forEach((sq, i) => {
            subPrompt += `子問題${i + 1}：${sq.question}\n參考答案：${sq.answer || ''}\n關鍵字：${(sq.keywords || []).join('、')}\n`;
        });

        prompt = `題目：半固定式看圖答問題
${subPrompt}
學生轉寫（逐題）：${answerText}

${coreInstructionZh}
${completenessRuleZh}

評分（每子題0-10，一位小數）：
- 內容相關性（accuracy）：是否切題、用關鍵字（但以參考答案為準）。
- 完整性（completeness）：按上述標準。
- 語音準確度（integrity）：按上述標準。

輸出 JSON：{"sub_scores":[{"accuracy":分數, "completeness":分數, "integrity":分數, "comment":"評語"}, ...], "total_score":平均分, "suggestion":"整體建議"}`;
    }

    if (lang === 'en') {
        prompt += `\n\n重要：請嚴格遵循上述所有中文評分規則，但所有評語、建議、comment 欄位必須以英文輸出。輸出 JSON 的鍵名保持不變（如 accuracy, fluency, integrity, total_score, suggestion, sub_scores, comment）。`;
    }

    return prompt;
}

/**
 * 呼叫星辰 MaaS（OpenAI 相容 HTTP 接口）進行評分
 */
async function scoreAnswer(questionInfo, answerText, lang) {
    if (!MAAS_API_KEY) throw new Error('伺服器未設定 MAAS_API_KEY');

    const truncated = answerText.length > MAX_ANSWER_CHARS
        ? answerText.substring(0, MAX_ANSWER_CHARS) + '...(截斷)'
        : answerText;

    const prompt = buildPrompt(questionInfo, truncated, lang);
    const systemContent = lang === 'zh'
        ? '你是一個專業的普通話口語評測助手，嚴格按JSON格式輸出，且必須使用標準書面語，嚴禁粵語口語。'
        : 'You are a professional Mandarin speaking assessment assistant. Follow the Chinese scoring rules above, but output all textual comments and suggestions in English. Output strictly in JSON.';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MAAS_TIMEOUT);

    let res, raw;
    try {
        res = await fetch(MAAS_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + MAAS_API_KEY
            },
            body: JSON.stringify({
                model: MAAS_MODEL,
                messages: [
                    { role: 'system', content: systemContent },
                    { role: 'user', content: prompt }
                ],
                stream: false,
                temperature: 0.3,
                max_tokens: 8192,
                enable_thinking: false
            }),
            signal: controller.signal
        });
        raw = await res.text();
    } catch (e) {
        if (e.name === 'AbortError') throw new Error('MaaS 請求逾時（50秒）');
        throw new Error('無法連接 MaaS：' + (e.message || '網路錯誤'));
    } finally {
        clearTimeout(timer);
    }

    let data = null;
    try { data = JSON.parse(raw); } catch (e) { /* 非 JSON */ }

    if (!res.ok) {
        const msg = data && data.error && (data.error.message || data.error.code);
        throw new Error('MaaS HTTP ' + res.status + '：' + (msg || raw.replace(/\s+/g, ' ').slice(0, 140)));
    }

    const choice = data && data.choices && data.choices[0];
    if (!choice || !choice.message) {
        throw new Error('MaaS 回應格式異常：' + raw.slice(0, 140));
    }

    const content = choice.message.content || '';
    if (!content.trim()) {
        if (choice.finish_reason === 'length') {
            throw new Error('模型思考耗盡輸出預算，未產生正式回答（該模型不支援關閉思考），請改用其他模型：設定 MAAS_MODEL');
        }
        throw new Error('MaaS 回應缺少內容：' + raw.slice(0, 140));
    }
    if (choice.finish_reason === 'length') {
        throw new Error('評分回應被截斷（max_tokens 不足），請重試');
    }
    return content;
}

module.exports = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cache-Control', 'no-store, max-age=0');

    if (req.method === 'OPTIONS') { res.status(200).end(); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: '不允許的 HTTP 方法' }); return; }

    try {
        const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
        const { question, textAnswer, lang } = body;

        if (!question || !textAnswer) {
            res.status(400).json({ error: '缺少 question 或 textAnswer' });
            return;
        }

        const useLang = (lang === 'en') ? 'en' : 'zh';
        const hasChinese = /[\u4e00-\u9fa5]/.test(textAnswer);

        if (!hasChinese) {
            const subScores = (question.subQuestions || []).map(() => ({
                accuracy: 0.0, completeness: 0.0, integrity: 0.0,
                comment: useLang === 'zh' ? '未使用普通話作答' : 'Not answered in Mandarin'
            }));
            res.status(200).json({
                score: {
                    total_score: 0.0,
                    suggestion: useLang === 'zh' ? '檢測到英文或非中文回應，請以普通話作答。' : 'English or non-Chinese detected, please answer in Mandarin.',
                    sub_scores: subScores
                },
                model: MAAS_MODEL
            });
            return;
        }

        const scoreRaw = await scoreAnswer(question, textAnswer, useLang);
        let jsonStr = scoreRaw.trim().replace(/^```json\s*/, '').replace(/\s*```$/, '');
        const match = jsonStr.match(/\{[\s\S]*\}/);
        if (match) jsonStr = match[0];

        let scoreJSON;
        try { scoreJSON = JSON.parse(jsonStr); } catch (e) {
            throw new Error('評分回應解析失敗：' + scoreRaw.slice(0, 120));
        }

        res.status(200).json({ score: scoreJSON, model: MAAS_MODEL });
    } catch (err) {
        res.status(500).json({ error: err.message || '評分服務異常' });
    }
};

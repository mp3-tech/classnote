const sample = '下週五要交期末報告請記得附上參考資聊 社團博覽會的海抱也要在星期三以前送印';
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent';
document.querySelector('#sample').textContent = sample;
document.querySelector('#trial').addEventListener('submit', async event => {
  event.preventDefault();
  const field = document.querySelector('#key');
  const result = document.querySelector('#result');
  const run = document.querySelector('#run');
  if (run.disabled || !field.value.trim()) return;
  const key = field.value.trim();
  field.value = '';
  run.disabled = true;
  result.textContent = 'Gemini 正在校字…';
  try {
    const response = await fetch(endpoint, {
      method: 'POST', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.timeout(45000),
      headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
      body: JSON.stringify({contents:[{parts:[{text:'請用繁體中文校正下面的虛構逐字稿。僅修正明顯錯字及標點，保留資訊與原意。只輸出校正後的段落。\n'+sample}]}]})
    });
    if (!response.ok) {
      const errors = {400:'請確認 API 金鑰有效。',401:'請確認 API 金鑰有效。',403:'此金鑰沒有使用模型的權限。',429:'已達使用額度，請稍後再試。'};
      throw new Error(errors[response.status] || 'Google 目前無法提供校字服務，請稍後再試。');
    }
    const data = await response.json();
    const answer = data.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text||'').join('').trim();
    if (!answer) throw new Error('Google 沒有回傳校正文字。');
    result.textContent = answer;
  } catch (error) {
    result.textContent = error.name==='TimeoutError'?'連線逾時，請再試一次。':error instanceof TypeError?'連線失敗，請檢查網路後重試。':error.message;
  } finally { run.disabled = false; }
});

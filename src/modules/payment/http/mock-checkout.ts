/** Static shell; all payment values are fetched with a fragment capability and rendered as text. */
export const mockCheckoutHtml = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MilktyWay · Thanh toán giả lập</title><link rel="stylesheet" href="/payments/mock/style.css">
<script src="/payments/mock/app.js" defer></script></head><body><main>
<span class="badge">MILKTYWAY · MÔ PHỎNG</span><h1>Xác nhận thanh toán</h1>
<p>Trang kiểm thử nội bộ. Không chuyển tiền thật.</p>
<div id="details" hidden><dl><dt>Đơn hàng</dt><dd id="order"></dd><dt>Phương thức</dt><dd id="method"></dd>
<dt>Số tiền</dt><dd id="amount"></dd><dt>Nội dung chuyển khoản</dt><dd id="reference"></dd>
<dt>Thời gian còn lại</dt><dd id="countdown"></dd><dt>Trạng thái</dt><dd id="status"></dd></dl>
<p id="demo">Tài khoản nhận: MILKTYWAY-DEMO · Dữ liệu giả lập.</p>
<div id="actions"><button data-outcome="SUCCEEDED">Đã chuyển tiền · Thành công</button>
<button data-outcome="FAILED" class="secondary">Mô phỏng thất bại</button>
<button data-outcome="CANCELLED" class="secondary">Hủy thanh toán</button></div></div>
<p id="message" role="status" aria-live="polite">Đang tải giao dịch…</p>
<small>Sau khi xác nhận, quay lại trang đặt hàng để kiểm tra trạng thái.</small>
</main></body></html>`;

export const mockCheckoutCss = `*{box-sizing:border-box}body{margin:0;background:#f1f5f0;color:#193d31;font:16px system-ui,sans-serif;min-height:100vh;display:grid;place-items:center;padding:24px}main{width:100%;max-width:480px;background:white;border-radius:24px;padding:32px;box-shadow:0 18px 65px #153b3014}.badge{font-size:11px;letter-spacing:2px;background:#e1eee6;border-radius:8px;padding:8px 10px;font-weight:750}h1{font-size:28px;margin-top:26px}p,small{color:#53685d;line-height:1.6}dl{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:28px 0}dt{color:#61766a;font-size:13px}dd{margin:0;text-align:right;font-weight:650;overflow-wrap:anywhere}#amount{font-size:23px}#actions{display:grid;gap:10px}button{border:0;border-radius:12px;padding:16px;background:#245f48;color:#fff;font:inherit;font-weight:600;cursor:pointer}.secondary{background:#f0f4ef;color:#365345}button:disabled{opacity:.5;cursor:default}#message{font-weight:600}small{display:block;margin-top:22px;font-size:12px}#demo{font-size:13px;padding:12px;background:#fff7df;border-radius:10px}[hidden]{display:none!important}`;

export const mockCheckoutJs = `"use strict";
(() => {
  const id = location.pathname.split('/').pop();
  const token = location.hash.slice(1);
  const message = document.getElementById('message');
  const buttons = Array.from(document.querySelectorAll('button'));
  let payment;
  let busy = false;
  const labels = {PENDING:'Chờ thanh toán',SUCCEEDED:'Thanh toán thành công',FAILED:'Thanh toán thất bại',CANCELLED:'Đã hủy',VOIDED:'Đã hủy thu tiền'};
  function render() {
    document.getElementById('details').hidden = false;
    for (const [field, value] of Object.entries({order:payment.orderCode,method:payment.method,amount:new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND'}).format(payment.amountVnd),reference:'MW-' + payment.id.slice(0,8),status:labels[payment.status]})) document.getElementById(field).textContent = value;
    const remaining = Math.max(0, Math.ceil((Date.parse(payment.expiresAt) - Date.now()) / 1000));
    document.getElementById('countdown').textContent = String(Math.floor(remaining/60)).padStart(2,'0') + ':' + String(remaining%60).padStart(2,'0');
    buttons.forEach(b => b.disabled = busy || payment.status !== 'PENDING' || !remaining);
    message.textContent = payment.status === 'PENDING' ? remaining ? 'Chọn kết quả để mô phỏng giao dịch.' : 'Phiên đã hết hạn. Quay lại trang đặt hàng.' : labels[payment.status];
  }
  async function load(outcome) {
    if (busy) return;
    busy = true; buttons.forEach(b => b.disabled = true);
    try {
      const response = await fetch('/api/v1/payments/' + encodeURIComponent(id) + '/mock', {method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'MilktyWay'},body:JSON.stringify({token,...(outcome ? {outcome} : {})})});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Không thể tải giao dịch.');
      payment = result.data;
      busy = false; render();
    } catch (error) {busy = false; message.textContent = error.message; if(payment) buttons.forEach(b => b.disabled = payment.status !== 'PENDING');}
  }
  buttons.forEach(b => b.addEventListener('click',() => load(b.dataset.outcome)));
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {message.textContent = 'Link thanh toán không hợp lệ hoặc thiếu mã truy cập.';return;}
  load();
  setInterval(() => {if(payment && !busy) render();},1000);
  setInterval(() => {if(payment?.status === 'PENDING') load();},5000);
})();`;

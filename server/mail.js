// Отправка писем кабинета (подтверждение почты, сброс пароля) через Resend (https://resend.com) — один HTTPS-запрос, без зависимостей.
// Env: RESEND_API_KEY (ключ), MAIL_FROM (по умолчанию «Apex Auto <noreply@apexauto.md>»; домен apexauto.md должен быть подтверждён в Resend).
// Без RESEND_API_KEY письма не уходят, а кабинет работает как раньше (почту тогда не требуем подтверждать).
const SITE = "https://apexauto.md";
const configured = () => !!process.env.RESEND_API_KEY;
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

let lastError = "";
async function send({to, subject, html, text}){
  lastError = "";
  if(!configured()){ lastError = "RESEND_API_KEY не задан"; return false; }
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
  try{
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: ctl.signal,
      headers: {"content-type": "application/json", authorization: "Bearer " + process.env.RESEND_API_KEY},
      body: JSON.stringify({from: process.env.MAIL_FROM || "Apex Auto <noreply@apexauto.md>", to: [to], subject, html, text, reply_to: "apexauto.import@gmail.com"})
    });
    if(!r.ok){ let t = ""; try{ t = (await r.text()).slice(0, 300); }catch(_){} lastError = "Resend " + r.status + ": " + t; }
    return r.ok;
  }catch(e){ lastError = "сеть: " + String((e && e.message) || e); return false; }
  finally{ clearTimeout(timer); }
}

const T = {
  verify: {
    ru: {s: "Подтвердите почту — Apex Auto", h: "Подтвердите почту", p: "Нажмите кнопку, чтобы подтвердить адрес и завершить заявку на доступ к закрытому кабинету.", b: "Подтвердить почту", n: "Ссылка действует 48 часов. Если вы не оставляли заявку — просто проигнорируйте письмо."},
    ro: {s: "Confirmă emailul — Apex Auto", h: "Confirmă emailul", p: "Apasă butonul pentru a confirma adresa și a finaliza cererea de acces la contul privat.", b: "Confirmă emailul", n: "Linkul este valabil 48 de ore. Dacă nu ai trimis cererea, ignoră acest mesaj."},
    en: {s: "Confirm your email — Apex Auto", h: "Confirm your email", p: "Press the button to confirm your address and complete the access request for the private account.", b: "Confirm email", n: "The link is valid for 48 hours. If you did not make this request, simply ignore this email."}
  },
  reset: {
    ru: {s: "Сброс пароля — Apex Auto", h: "Сброс пароля", p: "Вы запросили сброс пароля для закрытого кабинета. Нажмите кнопку и задайте новый пароль.", b: "Задать новый пароль", n: "Ссылка действует 1 час. Если вы не запрашивали сброс — проигнорируйте письмо, пароль не изменится."},
    ro: {s: "Resetare parolă — Apex Auto", h: "Resetare parolă", p: "Ai cerut resetarea parolei pentru contul privat. Apasă butonul și setează o parolă nouă.", b: "Setează parola nouă", n: "Linkul este valabil 1 oră. Dacă nu ai cerut resetarea, ignoră mesajul — parola nu se schimbă."},
    en: {s: "Password reset — Apex Auto", h: "Password reset", p: "You requested a password reset for the private account. Press the button and set a new password.", b: "Set a new password", n: "The link is valid for 1 hour. If you did not request this, ignore the email — your password stays the same."}
  }
};
function render(kind, lang, url){
  const t = (T[kind] || T.verify)[lang] || (T[kind] || T.verify).ru;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#14181f">
<div style="font-size:22px;font-weight:800;margin-bottom:18px"><span style="color:#14181f">Apex</span> <span style="color:#ed0012">Auto</span></div>
<h1 style="font-size:22px;margin:0 0 10px">${esc(t.h)}</h1><p style="font-size:15px;line-height:1.55;margin:0 0 20px">${esc(t.p)}</p>
<p style="margin:0 0 20px"><a href="${esc(url)}" style="display:inline-block;background:#ed0012;color:#fff;text-decoration:none;font-weight:700;padding:13px 24px;border-radius:12px">${esc(t.b)}</a></p>
<p style="font-size:12.5px;color:#6b7280;line-height:1.5;margin:0 0 6px">${esc(t.n)}</p><p style="font-size:12px;color:#9ca3af;word-break:break-all;margin:0">${esc(url)}</p></div>`;
  return {subject: t.s, html, text: `${t.h}\n\n${t.p}\n${url}\n\n${t.n}`};
}
const sendVerify = (to, lang, token) => { const m = render("verify", lang, `${SITE}/manheim?verify=${token}`); return send({to, ...m}); };
const sendReset = (to, lang, token) => { const m = render("reset", lang, `${SITE}/manheim?reset=${token}`); return send({to, ...m}); };

module.exports = {configured, send, sendVerify, sendReset, render, lastError: () => lastError};

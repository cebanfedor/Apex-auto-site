// Аналитика заявок: воронка «заявка → сделка → деньги», подписи каналов, чистка данных поиска, недельная сводка.
const test = require("node:test");
const assert = require("node:assert");
const ss = require("../server/site-stats");
const track = require("../api/track");

test("chLabel: человеческие названия каналов", () => {
  assert.equal(ss.chLabel("google/organic"), "Google · поиск");
  assert.equal(ss.chLabel("google/cpc"), "Google · реклама");
  assert.equal(ss.chLabel("(direct)/(none)"), "Прямой заход");
  assert.equal(ss.chLabel("telegram/channel"), "Telegram · канал");
  assert.equal(ss.chLabel("some.site/referral"), "some.site · ссылка с сайта");
  assert.equal(ss.chLabel(""), "до включения учёта");
});

test("cleanCh / cleanX: только безопасные символы, без VIN, номеров и почты", () => {
  assert.equal(track.cleanCh("google/organic"), "google/organic");
  assert.equal(track.cleanCh("(direct)/(none)"), "(direct)/(none)");
  assert.equal(track.cleanCh("<script>"), null);
  assert.equal(track.cleanCh(5), null);
  const x = track.cleanX({l:"BMW X5 5UXKR0C58H0X12345 test@mail.com 3735000123 · 2018", n:"12", s:"us", evil:"x"});
  assert.deepEqual(x, {l:"BMW X5 · 2018", n:12, s:"us"});
  assert.equal(track.cleanX({l:"   "}), null);
  assert.equal(track.cleanX(null), null);
  assert.equal(track.cleanX({l:"Audi A4", n:-4, s:"<b>"}).n, undefined);
});

test("buildFunnel: заявки по каналам → люди → сделки → деньги", () => {
  const leads = [
    {id:1, customer_id:10, channel:"google/organic", created_at:"2026-11-28T10:00:00Z"},
    {id:2, customer_id:10, channel:"instagram/social", created_at:"2026-11-29T10:00:00Z"},      // тот же человек — канал первой заявки
    {id:3, customer_id:11, channel:"instagram/social", created_at:"2026-11-30T10:00:00Z"},
    {id:4, customer_id:12, channel:null, created_at:"2026-12-01T10:00:00Z"},
    {id:5, customer_id:null, channel:"google/cpc", created_at:"2026-12-01T11:00:00Z"}            // без телефона — со сделками не сопоставляется
  ];
  const customers = [{id:10, phone:"+373 68 832 032"}, {id:11, phone:"068832033"}, {id:12, phone:"+37369111222"}];
  const deals = [
    {id:100, phone_key:"68832032", total_usd:20000, paid_usd:5000, created_at:"2026-12-02T10:00:00Z"},
    {id:101, phone_key:"68832033", total_usd:15000, paid_usd:15000, created_at:"2026-11-01T10:00:00Z"},   // заведена задолго до заявки — клиент уже был
    {id:102, phone_key:"99999999", total_usd:8000, paid_usd:1000, created_at:"2026-12-02T10:00:00Z"}     // чужая сделка периода без заявки
  ];
  const f = ss.buildFunnel(leads, customers, deals, Date.parse("2026-11-27T00:00:00Z"));
  const by = Object.fromEntries(f.byChannel.map(r => [r.ch, r]));
  assert.equal(by["google/organic"].leads, 2);      // обе заявки человека записаны на канал первой
  assert.equal(by["google/organic"].people, 1);
  assert.equal(by["google/organic"].deals, 1);
  assert.equal(by["google/organic"].paid, 5000);
  assert.equal(by["instagram/social"].deals, 0);
  assert.equal(by["(unknown)"].leads, 1);
  assert.equal(by["google/cpc"].people, 1);
  assert.equal(f.totals.leads, 5);
  assert.equal(f.totals.people, 4);
  assert.equal(f.totals.deals, 1);
  assert.deepEqual(f.other, {deals:1, total:8000, paid:1000});     // сделка 101 раньше периода — не считается, 102 — без заявки
});

test("buildDigest: собирает текст из статистики, каналов и воронки", async () => {
  const sb = async (path) => {
    if(path.startsWith("/rpc/site_stats")) return {period:{visitors:120, views:400}, events:[{ev:"lead_sent:home", n:3, visitors:3}, {ev:"contact_click:tg", n:9, visitors:7}, {ev:"calc_result", n:30, visitors:20}]};
    if(path.startsWith("/rpc/site_attr_stats")) return {channels:[{ch:"google/organic", visitors:60, leads:2}, {ch:"(unknown)", visitors:5, leads:0}], zero:[{q:"BMW X5 · 2024 [US]", n:4}], searches:[{q:"Toyota Camry [US]", n:11}]};
    if(path.startsWith("/leads")) return [{id:1, customer_id:1, channel:"google/organic", created_at:new Date().toISOString()}];
    if(path.startsWith("/customers")) return [{id:1, phone:"+37368832032"}];
    if(path.startsWith("/cab_deals")) return [];
    return [];
  };
  const d = await ss.buildDigest(sb, 7);
  assert.match(d.text, /Итоги недели/);
  assert.match(d.text, /Визитов: <b>120<\/b>/);
  assert.match(d.text, /Google · поиск/);
  assert.doesNotMatch(d.text, /до включения учёта/);                 // неизвестный канал в сводку не попадает
  assert.match(d.text, /BMW X5/);
  assert.match(d.text, /Искали, но не нашли/);
});

test("isoWeek: ключ недели для защиты от повторной отправки", () => {
  assert.equal(ss.isoWeek(Date.parse("2026-12-07T10:00:00Z")), "2026-W50");
  assert.equal(ss.isoWeek(Date.parse("2027-01-04T10:00:00Z")), "2027-W01");
});

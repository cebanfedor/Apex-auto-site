// Готовит логотипы для водяного знака кабинета: убирает белый фон (заливка от краёв — блики внутри букв остаются),
// обрезает поля, добавляет тонкий белый ореол (читается и на тёмных, и на светлых фото) и пишет server/wm-assets.js (base64).
// Запуск: node scripts/build-wm.js <feduk.webp> <apex.png>
const sharp = require("sharp"), fs = require("fs"), path = require("path");
const [feduk, apex] = process.argv.slice(2);
if(!feduk || !apex){ console.error("usage: node scripts/build-wm.js feduk.webp apex.png"); process.exit(1); }

async function prep(file, {cropBottom, width}){
  let {data, info} = await sharp(file).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  let W = info.width, H = info.height;
  if(cropBottom){ H = Math.round(H * cropBottom); data = data.subarray(0, W * H * 4); }
  const isBg = i => data[i + 3] < 12 || (Math.min(data[i], data[i + 1], data[i + 2]) >= 238 && Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) < 18);
  const bg = new Uint8Array(W * H), stack = [];
  const push = (x, y) => { const p = y * W + x; if(!bg[p] && isBg(p * 4)){ bg[p] = 1; stack.push(p); } };
  for(let x = 0; x < W; x++){ push(x, 0); push(x, H - 1); }
  for(let y = 0; y < H; y++){ push(0, y); push(W - 1, y); }
  while(stack.length){ const p = stack.pop(), x = p % W, y = (p / W) | 0; if(x > 0) push(x - 1, y); if(x < W - 1) push(x + 1, y); if(y > 0) push(x, y - 1); if(y < H - 1) push(x, y + 1); }
  const out = Buffer.alloc(W * H * 4);
  for(let p = 0; p < W * H; p++){
    const i = p * 4;
    out[i] = data[i]; out[i + 1] = data[i + 1]; out[i + 2] = data[i + 2];
    out[i + 3] = bg[p] ? 0 : 255;
  }
  // сглаживание края: лёгкий блюр альфы
  let img = sharp(out, {raw: {width: W, height: H, channels: 4}});
  const alpha = await sharp(out, {raw: {width: W, height: H, channels: 4}}).extractChannel(3).blur(0.8).raw().toBuffer();
  for(let p = 0; p < W * H; p++) out[p * 4 + 3] = alpha[p];
  img = sharp(out, {raw: {width: W, height: H, channels: 4}}).png();
  const trimmed = await sharp(await img.toBuffer()).trim({threshold: 1}).toBuffer();
  const tm = await sharp(trimmed).metadata();
  // ореол: расширенная альфа → белый слой под логотипом
  const pad = Math.round(tm.width * 0.018);
  const padded = await sharp(trimmed).extend({top: pad * 2, bottom: pad * 2, left: pad * 2, right: pad * 2, background: {r: 0, g: 0, b: 0, alpha: 0}}).toBuffer();
  const pm = await sharp(padded).metadata();
  const mask = await sharp(padded).extractChannel(3).blur(pad * 0.9).threshold(20).blur(pad * 0.35).raw().toBuffer();
  const white = await sharp(Buffer.concat([Buffer.alloc(pm.width * pm.height * 3, 255)].concat([])) , {raw: {width: pm.width, height: pm.height, channels: 3}}).joinChannel(mask, {raw: {width: pm.width, height: pm.height, channels: 1}}).png().toBuffer();
  const comp = await sharp(white).composite([{input: padded}]).png().toBuffer();
  const final = await sharp(comp).resize({width}).png({compressionLevel: 9}).toBuffer();
  return final;
}
(async () => {
  const f = await prep(feduk, {cropBottom: 0.665, width: 520});   // без мелкой подписи «Auto din America, Canada»
  const a = await prep(apex, {width: 420});
  for(const [n, b] of [["feduk", f], ["apex", a]]) fs.writeFileSync(path.join(__dirname, "..", "scratch-" + n + ".png"), b);
  fs.writeFileSync(path.join(__dirname, "..", "server", "wm-assets.js"),
    "// Сгенерировано scripts/build-wm.js — логотипы Feduk.USA и Apex Auto для водяного знака (PNG с прозрачностью и белым ореолом)\n" +
    "module.exports = {\n  feduk: \"" + f.toString("base64") + "\",\n  apex: \"" + a.toString("base64") + "\"\n};\n");
  const [fm, am] = await Promise.all([sharp(f).metadata(), sharp(a).metadata()]);
  console.log("feduk", fm.width, fm.height, f.length, "apex", am.width, am.height, a.length);
})();

// Apoio do juiz: Chrome escondido (headless) com a GPU real. Nunca abre janela.
import { chromium } from "playwright-core";
export const URL = "http://127.0.0.1:8080/jogar";
export const OUT = "qa/juiz/";
export async function open(query = "", opt = {}) {
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=d3d11", "--autoplay-policy=no-user-gesture-required", ...(opt.args ?? [])] });
  const ctx = await browser.newContext({ viewport: opt.viewport ?? { width: 1280, height: 720 }, hasTouch: !!opt.touch, isMobile: !!opt.touch, deviceScaleFactor: 1 });
  const page = await ctx.newPage(); const errors = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text().slice(0, 220)}`); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  if (opt.init) await page.addInitScript(opt.init);
  await page.goto(URL + query, { waitUntil: "domcontentloaded", timeout: 90000 });
  return { browser, page, errors, shot: (n) => page.screenshot({ path: `${OUT}${n}.jpg`, type: "jpeg", quality: 70 }) };
}
export const ready = (page) => page.waitForFunction(() => window.__futebol?.state, null, { timeout: 60000 });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function start(page) { // pelo menu, como uma pessoa
  const b = page.getByRole("button", { name: /^jogar/i }).first(); await b.waitFor({ timeout: 60000 }); await sleep(1500); await b.click(); await ready(page);
}
/** Junta quadros [{buf,label}] numa folha só. */
export async function sheet(page, frames, name, cols = 3, w = 640) {
  const p = await page.context().newPage(); await p.setViewportSize({ width: cols * w, height: 400 });
  await p.setContent(`<body style="margin:0;background:#000;color:#fff;font:14px sans-serif;display:grid;grid-template-columns:repeat(${cols},1fr);gap:2px">${frames.map((f) => `<div style="position:relative"><img style="width:100%;display:block" src="data:image/jpeg;base64,${f.buf.toString("base64")}"><b style="position:absolute;left:4px;bottom:4px;background:#000c;padding:2px 6px">${f.label}</b></div>`).join("")}</body>`);
  await sleep(300); await p.screenshot({ path: `${OUT}${name}.jpg`, type: "jpeg", quality: 68, fullPage: true }); await p.close();
}

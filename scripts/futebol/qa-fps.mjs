// fps escondido (headless) na GT 730 a 1920x1080. Uso: node qa-fps.mjs [qualidade] [segundos]
import { open, ready, sleep } from "./qa-lib.mjs";
const q = process.argv[2] ?? "auto", sec = +(process.argv[3] ?? 60);
const { browser, page, errors } = await open(`?qa=1&auto=1&min=6&seed=8&q=${q}`, { viewport: { width: 1920, height: 1080 } }); await ready(page);
await page.evaluate(() => { window.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: "longtask" }); });
await sleep(4000); console.log("primeiros 4 s", JSON.stringify(await page.evaluate(() => [window.__futebol.fps(), window.__futebol.renderInfo]))); await page.evaluate(() => window.__futebol.resetFps());
for (let i = 0; i < sec / 15; i++) { await sleep(15000); console.log(`${(i + 1) * 15}s`, JSON.stringify(await page.evaluate(() => window.__futebol.fps()))); }
console.log(JSON.stringify(await page.evaluate(() => [window.__futebol.renderInfo, "tarefas longas ms", window.__long])), "erros", errors.length); await browser.close();

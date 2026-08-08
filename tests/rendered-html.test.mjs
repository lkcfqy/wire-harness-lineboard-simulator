import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the line-board simulator shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /汽车线束产线看板盒子/);
  assert.match(html, /汽车线束组装流水线信息化系统/);
  assert.match(html, /计划生产总量/);
  assert.match(html, /现在生产目标/);
  assert.match(html, /实际生产数量/);
  assert.match(html, /总计划达成率/);
  assert.match(html, /节拍倒计提醒/);
  assert.doesNotMatch(html, /aria-label="清零/);
  assert.doesNotMatch(html, /<i>设置<\/i>/);
  assert.match(html, /设备仿真台/);
  assert.match(html, /3路无源常开触点/);
  assert.match(html, /正在启动V1数字样机/);
  assert.doesNotMatch(html, /Your site is taking shape/);
});

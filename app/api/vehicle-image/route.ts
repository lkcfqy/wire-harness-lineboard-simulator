export const dynamic = "force-dynamic";

interface RuntimeEnv {
  MEDIA: R2Bucket;
}

const imageKey = "line-board/vehicle-current";

async function getBucket() {
  const { env } = await import("cloudflare:workers");
  const runtime = env as unknown as RuntimeEnv;
  if (!runtime.MEDIA) throw new Error("本地图片存储未绑定");
  return runtime.MEDIA;
}

export async function GET() {
  try {
    const bucket = await getBucket();
    const object = await bucket.get(imageKey);
    if (!object) return new Response("Not found", { status: 404 });
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("cache-control", "no-store");
    return new Response(object.body, { headers });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "读取车型图片失败" },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) {
      return Response.json({ ok: false, error: "只允许上传图片文件" }, { status: 415 });
    }
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > 3 * 1024 * 1024) {
      return Response.json({ ok: false, error: "图片必须小于3MB" }, { status: 413 });
    }
    const bucket = await getBucket();
    await bucket.put(imageKey, bytes, {
      httpMetadata: { contentType },
      customMetadata: { uploadedAt: String(Date.now()) },
    });
    return Response.json({ ok: true, version: Date.now() });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "保存车型图片失败" },
      { status: 500 },
    );
  }
}

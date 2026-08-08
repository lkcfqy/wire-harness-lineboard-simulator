import { NextResponse } from "next/server";
import { loadLatestSnapshot, saveSnapshot } from "@/db/simulator-store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await loadLatestSnapshot();
    return NextResponse.json({ ok: true, snapshot });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "读取持久化状态失败" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { state?: unknown };
    if (!body || typeof body.state !== "object" || body.state === null) {
      return NextResponse.json({ ok: false, error: "状态数据格式错误" }, { status: 400 });
    }
    const encoded = JSON.stringify(body.state);
    if (encoded.length > 1_000_000) {
      return NextResponse.json({ ok: false, error: "状态数据超过1MB限制" }, { status: 413 });
    }
    const snapshot = await saveSnapshot(body.state);
    return NextResponse.json({ ok: true, snapshot });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "保存持久化状态失败" },
      { status: 500 },
    );
  }
}

import type { Metadata } from "next";
import { LineBoardSimulator } from "./components/LineBoardSimulator";

export const metadata: Metadata = {
  title: "汽车线束产线看板盒子 · V1数字样机",
  description: "三路无源触点、产量节拍、班次目标与断电恢复的本地仿真系统。",
};

export default function Home() {
  return <LineBoardSimulator />;
}

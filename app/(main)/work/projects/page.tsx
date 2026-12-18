import { redirect } from "next/navigation";

// 旧「项目」页已并入目标(work-life-parity D7):项目 = work 域目标
export default function WorkProjectsRedirect() {
  redirect("/work/goals");
}

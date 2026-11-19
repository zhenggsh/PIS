"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { isDateStr } from "@/lib/date";
import { computeSchedule } from "@/lib/scheduler";
import { DEFAULT_WORKWEEK_MASK, isProjectStatus } from "@/lib/domain/types";
import { loadPlan, persistSchedule, toSchedulerInput } from "@/server/plan";
import type { Prisma } from "@/generated/prisma/client";
import { fail, runChange } from "./shared";
import type { ActionResult, CreateProjectInput, UpdateProjectInput } from "@/server/types";

function autoKey(): string {
  return `PIS-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

/** 新建项目：落开工会 → 需求调研 → 功能设计 → 产品研发 → 初验点，并串成 FS 依赖链 */
export async function createProjectAction(input: CreateProjectInput): Promise<ActionResult> {
  const name = input.name?.trim();
  if (!name) return fail("请填写项目名称");
  if (!isDateStr(input.kickoffDate) || !isDateStr(input.preAcceptDate)) {
    return fail("请填写合法的开工会起点与初验点日期");
  }
  if (input.preAcceptDate < input.kickoffDate) {
    return fail("初验点不能早于开工会起点");
  }

  const key = input.key?.trim() || autoKey();
  const duplicate = await db.project.findUnique({ where: { key } });
  if (duplicate) return fail(`项目代号「${key}」已存在，请更换`);

  const project = await db.project.create({
    data: {
      key,
      name,
      description: input.description?.trim() || null,
      kickoffDate: input.kickoffDate,
      preAcceptDate: input.preAcceptDate,
      workweekMask: input.workweekMask ?? DEFAULT_WORKWEEK_MASK,
      maxLeafDays: input.maxLeafDays ?? 3,
    },
  });

  const seedTasks = [
    {
      wbsCode: "1",
      sortOrder: 0,
      name: "项目开工会",
      description: "项目启动会（起始里程碑，全项目第一个任务）",
      taskType: "MILESTONE" as const,
      durationDays: 0,
      isKickoff: true,
      isPreAccept: false,
    },
    {
      wbsCode: "2",
      sortOrder: 1,
      name: "需求调研",
      description: "需求调研阶段",
      taskType: "TASK" as const,
      durationDays: 5,
      isKickoff: false,
      isPreAccept: false,
    },
    {
      wbsCode: "3",
      sortOrder: 2,
      name: "功能设计",
      description: "功能设计阶段",
      taskType: "TASK" as const,
      durationDays: 5,
      isKickoff: false,
      isPreAccept: false,
    },
    {
      wbsCode: "4",
      sortOrder: 3,
      name: "产品研发",
      description: "产品研发阶段",
      taskType: "TASK" as const,
      durationDays: 5,
      isKickoff: false,
      isPreAccept: false,
    },
    {
      wbsCode: "5",
      sortOrder: 4,
      name: "项目初验点",
      description: "项目初验（目标里程碑，排期锚点）",
      taskType: "MILESTONE" as const,
      durationDays: 0,
      isKickoff: false,
      isPreAccept: true,
    },
  ];

  const createdIds: string[] = [];
  for (const seed of seedTasks) {
    const task = await db.task.create({
      data: {
        projectId: project.id,
        wbsCode: seed.wbsCode,
        sortOrder: seed.sortOrder,
        name: seed.name,
        description: seed.description,
        taskType: seed.taskType,
        durationDays: seed.durationDays,
        isKickoff: seed.isKickoff,
        isPreAccept: seed.isPreAccept,
      },
    });
    createdIds.push(task.id);
  }

  for (let i = 1; i < createdIds.length; i += 1) {
    await db.dependency.create({
      data: {
        projectId: project.id,
        predId: createdIds[i - 1],
        succId: createdIds[i],
        lagDays: 0,
      },
    });
  }

  const plan = await loadPlan(project.id);
  if (plan) await persistSchedule(computeSchedule(toSchedulerInput(plan)));

  revalidatePath("/");
  return { ok: true, projectId: project.id, message: `项目「${name}」已创建` };
}

/** 项目设置变更（含工作日历与节假日），走同一套校验 + 重算闭环 */
export async function updateProjectAction(input: UpdateProjectInput): Promise<ActionResult> {
  if (input.kickoffDate && !isDateStr(input.kickoffDate)) return fail("开工会起点日期不合法");
  if (input.preAcceptDate && !isDateStr(input.preAcceptDate)) return fail("初验点日期不合法");
  if (input.holidays?.some((date) => !isDateStr(date))) return fail("节假日日期不合法");
  if (input.status && !isProjectStatus(input.status)) return fail("项目状态取值不合法");

  const data: Prisma.ProjectUpdateInput = {};
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.description !== undefined) data.description = input.description?.trim() || null;
  if (input.status !== undefined) data.status = input.status;
  if (input.kickoffDate !== undefined) data.kickoffDate = input.kickoffDate;
  if (input.preAcceptDate !== undefined) data.preAcceptDate = input.preAcceptDate;
  if (input.workweekMask !== undefined) data.workweekMask = input.workweekMask;
  if (input.maxLeafDays !== undefined) data.maxLeafDays = input.maxLeafDays;

  const holidays = input.holidays;

  const result = await runChange(input.projectId, {
    action: "PROJECT_UPDATE",
    targetType: "Project",
    targetId: input.projectId,
    acknowledgedIssueCodes: input.acknowledgedIssueCodes,
    mutate: async (tx) => {
      if (Object.keys(data).length > 0) {
        await tx.project.update({ where: { id: input.projectId }, data });
      }
      if (holidays) {
        await tx.holiday.deleteMany({ where: { projectId: input.projectId } });
        for (const date of [...new Set(holidays)].sort()) {
          await tx.holiday.create({ data: { projectId: input.projectId, date } });
        }
      }
    },
  });

  if (result.ok) revalidatePath(`/projects/${input.projectId}`);
  return result;
}

export async function deleteProjectAction(projectId: string): Promise<ActionResult> {
  const exists = await db.project.findUnique({ where: { id: projectId } });
  if (!exists) return fail("项目不存在");
  await db.project.delete({ where: { id: projectId } });
  revalidatePath("/");
  return { ok: true, message: "项目已删除" };
}
